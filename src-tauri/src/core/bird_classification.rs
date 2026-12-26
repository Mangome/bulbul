//! 鸟种分类模块
//!
//! ResNet34 INT8 模型输入为 ImageNet 归一化的 RGB [1, 3, 224, 224]。
//! 模型输出 11,000 个 logits，随包数据库按顺序映射前 10,964 类。
//! 先保留每个检测框的视觉概率，单帧和连拍融合分别应用一次地域权重。

use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use crate::core::bird_detection::{self, DetectionBox};
mod ranking;
use crate::models::AppError;
pub use ranking::SpeciesRanking;
use ranking::TightCrop;

/// 分类器输入尺寸
const CLASSIFIER_INPUT_SIZE: u32 = 224;

/// 低于此值不标注物种名称。前端鸟种统计另有 0.85 门槛。
const SPECIES_CONFIDENCE_THRESHOLD: f32 = 0.10;

/// 分类器推理线程数
const CLASSIFIER_INTRA_THREADS: usize = 2;

pub type Region = (f64, f64, f64, f64);

/// 无有效边界时跳过网格加权。全国权重由独立选项控制。
pub fn region(bounds: (Option<f64>, Option<f64>, Option<f64>, Option<f64>)) -> Option<Region> {
    let (south, north, west, east) = bounds;
    let bounds = (south?, north?, west?, east?);
    let (s, n, w, e) = bounds;
    (s >= -90.0 && s < n && n <= 90.0 && w >= -180.0 && w < e && e <= 180.0).then_some(bounds)
}

/// 物种数据库条目
#[derive(Debug, Clone, Deserialize)]
struct SpeciesEntry {
    /// 类别 ID（1-indexed，对应 ONNX 输出 logit 索引 class_id - 1）
    class_id: usize,
    /// 学名（用于调试，不参与显示名称选择）
    #[allow(dead_code)]
    scientific_name: String,
    /// 英文俗名
    common_name_en: String,
    /// 中文俗名（缺失时为 null）
    common_name_zh: Option<String>,
    /// 目（用于调试）
    #[allow(dead_code)]
    order: String,
    /// 科（用于调试）
    #[allow(dead_code)]
    family: String,
    /// 属（用于调试）
    #[allow(dead_code)]
    genus: String,
}

impl SpeciesEntry {
    /// 显示名称：优先中文名，fallback 英文名
    fn display_name(&self) -> &str {
        self.common_name_zh
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or(&self.common_name_en)
    }
}

// ─── ONNX 模型与物种数据库缓存 ────────────────────────────────────

lazy_static::lazy_static! {
    static ref CLASSIFIER_SESSION: Mutex<Option<ort::session::Session>> = Mutex::new(None);
    static ref SPECIES_DATABASE: Mutex<Option<Vec<SpeciesEntry>>> = Mutex::new(None);
}

/// 加载分类器 ONNX 模型到内存缓存
fn load_classifier_model(model_path: &Path) -> Result<(), AppError> {
    let mut session = CLASSIFIER_SESSION
        .lock()
        .map_err(|_| AppError::ClassificationFailed("分类器模型缓存锁定失败".to_string()))?;

    if session.is_some() {
        return Ok(());
    }

    let new_session = ort::session::Session::builder()
        .map_err(|e| AppError::ClassificationFailed(format!("Session 构建失败: {}", e)))?
        .with_intra_threads(CLASSIFIER_INTRA_THREADS)
        .map_err(|e| AppError::ClassificationFailed(format!("线程配置失败: {}", e)))?
        .commit_from_file(model_path)
        .map_err(|e| AppError::ClassificationFailed(format!("分类器模型加载失败: {}", e)))?;

    *session = Some(new_session);
    Ok(())
}

/// 加载物种数据库到内存缓存
fn load_species_database(db_path: &Path) -> Result<(), AppError> {
    let mut db = SPECIES_DATABASE
        .lock()
        .map_err(|_| AppError::ClassificationFailed("物种数据库缓存锁定失败".to_string()))?;

    if db.is_some() {
        return Ok(());
    }

    let content = std::fs::read_to_string(db_path)
        .map_err(|e| AppError::ClassificationFailed(format!("物种数据库读取失败: {}", e)))?;

    let entries: Vec<SpeciesEntry> = serde_json::from_str(&content)
        .map_err(|e| AppError::ClassificationFailed(format!("物种数据库解析失败: {}", e)))?;

    if entries.is_empty()
        || entries
            .iter()
            .enumerate()
            .any(|(i, entry)| entry.class_id != i + 1)
    {
        return Err(AppError::ClassificationFailed(
            "物种库类别索引不连续".into(),
        ));
    }

    log::info!("物种数据库已加载: {} 个物种", entries.len());
    *db = Some(entries);
    Ok(())
}

// ─── 图像预处理 ────────────────────────────────────

/// 常规裁剪保留背景，低置信结果再用更紧的鸟体裁剪复核。
const CROP_PADDING_RATIO: f32 = 0.25;
const TIGHT_PADDING_RATIO: f32 = 0.07;
const REFINE_BELOW: f32 = 0.85;

fn crop_bbox_region(img: &image::DynamicImage, bbox: &DetectionBox) -> image::DynamicImage {
    crop_with_padding(img, bbox, CROP_PADDING_RATIO)
}

fn crop_with_padding(
    img: &image::DynamicImage,
    bbox: &DetectionBox,
    padding: f32,
) -> image::DynamicImage {
    let (img_w, img_h) = (img.width() as f32, img.height() as f32);

    // bbox 像素尺寸
    let bbox_pw = (bbox.x2 - bbox.x1) * img_w;
    let bbox_ph = (bbox.y2 - bbox.y1) * img_h;

    // 向外扩展 padding，clamp 到图片边界
    let pad_x = bbox_pw * padding;
    let pad_y = bbox_ph * padding;

    let x1 = (((bbox.x1 * img_w) - pad_x).floor().max(0.0) as u32).min(img.width());
    let y1 = (((bbox.y1 * img_h) - pad_y).floor().max(0.0) as u32).min(img.height());
    let x2 = (((bbox.x2 * img_w) + pad_x).ceil().min(img_w) as u32).min(img.width());
    let y2 = (((bbox.y2 * img_h) + pad_y).ceil().min(img_h) as u32).min(img.height());

    let crop_w = x2.saturating_sub(x1);
    let crop_h = y2.saturating_sub(y1);

    if crop_w == 0 || crop_h == 0 {
        // 退化为全图
        return img.clone();
    }

    img.crop_imm(x1, y1, crop_w, crop_h)
}

/// 将 RGB 图片转换为 NCHW f32 张量，使用 ImageNet 标准预处理
///
/// 预处理流程与 ResNet34/MetaFGNet 训练时一致：
/// 1. 直接 Resize 到 224×224（不保持宽高比）
/// 2. RGB 像素值除以 255.0
/// 3. 减去 ImageNet 均值 [0.485, 0.456, 0.406]
/// 4. 除以 ImageNet 标准差 [0.229, 0.224, 0.225]
/// 5. HWC → CHW 通道排列
///
/// 返回 (shape, flat_data)，shape = [1, 3, 224, 224]
fn image_to_classifier_input(img: &image::DynamicImage) -> (Vec<i64>, Vec<f32>) {
    // 1. 直接 Resize 到 224×224
    let resized = img.resize_exact(
        CLASSIFIER_INPUT_SIZE,
        CLASSIFIER_INPUT_SIZE,
        image::imageops::FilterType::Lanczos3,
    );

    // ImageNet 归一化参数
    let mean = [0.485f32, 0.456, 0.406];
    let std = [0.229f32, 0.224, 0.225];

    // 2-5. 归一化 + HWC→CHW
    let rgb = resized.to_rgb8();
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    let mut data = vec![0.0f32; 3 * h * w];

    for y in 0..h {
        for x in 0..w {
            let pixel = rgb.get_pixel(x as u32, y as u32);
            data[0 * h * w + y * w + x] = (pixel[0] as f32 / 255.0 - mean[0]) / std[0]; // R
            data[1 * h * w + y * w + x] = (pixel[1] as f32 / 255.0 - mean[1]) / std[1]; // G
            data[2 * h * w + y * w + x] = (pixel[2] as f32 / 255.0 - mean[2]) / std[2];
            // B
        }
    }

    (vec![1, 3, h as i64, w as i64], data)
}

// ─── 推理与后处理 ────────────────────────────────────

/// 对 logits 做 softmax，返回概率分布
fn softmax(logits: &[f32]) -> Vec<f32> {
    let max_logit = logits.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
    let exps: Vec<f32> = logits.iter().map(|&x| (x - max_logit).exp()).collect();
    let sum: f32 = exps.iter().sum();
    if sum == 0.0 {
        return vec![0.0; logits.len()];
    }
    exps.iter().map(|&e| e / sum).collect()
}

fn classify_crop(crop: &image::DynamicImage, classes: usize) -> Option<Vec<f32>> {
    let (shape, data) = image_to_classifier_input(crop);
    let input = ort::value::Tensor::from_array((shape, data)).ok()?;
    let logits = {
        // 只有 ONNX 推理需要独占 Session，缩放、归一化和后处理可以并行。
        let mut guard = CLASSIFIER_SESSION.lock().ok()?;
        let outputs = guard.as_mut()?.run(ort::inputs!["images" => input]).ok()?;
        let (_, data) = outputs.get("output0")?.try_extract_tensor::<f32>().ok()?;
        data.get(..classes)?.to_vec()
    };
    logits
        .iter()
        .all(|x| x.is_finite())
        .then(|| softmax(&logits))
}

fn species_label(top: &[(usize, f32)]) -> Option<(String, f32)> {
    let (idx, confidence) = top.first().copied()?;
    if confidence < SPECIES_CONFIDENCE_THRESHOLD {
        return None;
    }
    Some((lookup_species_name(idx)?, confidence))
}

/// 根据类别索引查找物种显示名称
///
/// class_id 在数据库中为 1-indexed，ONNX 输出索引为 0-indexed
/// 数据库按 class_id 升序排列，class_id = idx + 1，可直接索引访问
fn lookup_species_name(class_idx_0: usize) -> Option<String> {
    let db = SPECIES_DATABASE.lock().ok()?;
    let db = db.as_ref()?;

    // 直接索引：class_id = idx + 1，数据库按 class_id 严格升序
    if class_idx_0 >= db.len() {
        log::warn!(
            "类别索引 {} 超出物种数据库范围 (len={})",
            class_idx_0,
            db.len()
        );
        return None;
    }
    let entry = &db[class_idx_0];
    debug_assert_eq!(entry.class_id, class_idx_0 + 1, "class_id 应为 idx+1");
    Some(entry.display_name().to_string())
}

// ─── 路径解析 ────────────────────────────────────

/// 获取分类器模型和物种数据库路径
///
/// 查找顺序：
/// 1. 显式传入的路径（来自 Tauri resource_dir 解析）
/// 2. 相对路径 candidates（开发模式）
/// 3. 可执行文件目录相对路径（Windows 安装模式）
fn get_classifier_paths(
    explicit_model_path: Option<&Path>,
    explicit_db_path: Option<&Path>,
) -> Result<(PathBuf, PathBuf), AppError> {
    let model_path = resolve_path(
        explicit_model_path,
        &[
            "resources/models/bird_classifier.onnx",
            "src-tauri/resources/models/bird_classifier.onnx",
        ],
        "resources/models/bird_classifier.onnx",
        "bird_classifier.onnx",
    )?;

    let db_path = resolve_path(
        explicit_db_path,
        &[
            "resources/models/species_database.json",
            "src-tauri/resources/models/species_database.json",
        ],
        "resources/models/species_database.json",
        "species_database.json",
    )?;

    Ok((model_path, db_path))
}

/// 通用路径解析：显式路径 → 相对候选 → exe 相对路径
fn resolve_path(
    explicit: Option<&Path>,
    relative_candidates: &[&str],
    exe_relative: &str,
    file_name: &str,
) -> Result<PathBuf, AppError> {
    // 1. 显式路径
    if let Some(path) = explicit {
        if path.exists() {
            return Ok(path.to_path_buf());
        }
        log::warn!("显式指定的路径不存在: {}", path.display());
    }

    // 2. 相对路径候选
    for path_str in relative_candidates {
        let p = PathBuf::from(path_str);
        if p.exists() {
            return Ok(p);
        }
    }

    // 3. exe 相对路径
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(parent) = exe_path.parent() {
            let rel_path = parent.join(exe_relative);
            if rel_path.exists() {
                return Ok(rel_path);
            }
        }
    }

    Err(AppError::ClassificationFailed(format!(
        "文件 {} 未找到",
        file_name
    )))
}

// ─── 公开 API ────────────────────────────────────

/// 基于 Tauri resource_dir 解析分类器模型和物种数据库路径
pub fn resolve_classifier_paths_from_resource_dir(resource_dir: &Path) -> (PathBuf, PathBuf) {
    let model = resource_dir
        .join("resources")
        .join("models")
        .join("bird_classifier.onnx");
    let db = resource_dir
        .join("resources")
        .join("models")
        .join("species_database.json");
    (model, db)
}

/// 基于 Tauri resource_dir 解析地理过滤网格数据路径
pub fn resolve_geo_grid_path_from_resource_dir(resource_dir: &Path) -> PathBuf {
    resource_dir
        .join("resources")
        .join("models")
        .join("species_grid_1deg.json.gz")
}

fn open_image(path: &Path) -> Result<image::DynamicImage, AppError> {
    image::open(path)
        .map_err(|e| AppError::ImageProcessError(format!("无法加载图片 {}: {}", path.display(), e)))
}

/// 分块阶段已要求检测分数 ≥ 0.60。复核时只用尚未施加地域权重的视觉概率。
const TILE_MIN_VISUAL: f32 = 0.25;
const WEAK_MIN_VISUAL: f32 = 0.70;

#[derive(Debug, Clone, PartialEq)]
struct VisualScores {
    raw: Vec<f32>,
    tight: Option<TightCrop>,
}

impl VisualScores {
    fn close_score(&self, id: usize) -> Option<f32> {
        self.tight.as_ref()?.score(id)
    }
}

/// 概率与检测框一一对应。推理失败保留空位，避免后面的鸟错位。
#[derive(Default)]
pub struct ClassifiedFrame {
    pub bboxes: Vec<DetectionBox>,
    probabilities: Vec<Option<VisualScores>>,
}

impl ClassifiedFrame {
    pub fn new(mut bboxes: Vec<DetectionBox>) -> Self {
        // 重分类时即使低于阈值或模型不可用，也不能继续显示旧地域的鸟名。
        for b in &mut bboxes {
            b.species_name = None;
            b.species_confidence = None;
        }
        Self {
            bboxes,
            probabilities: Vec::new(),
        }
    }

    /// 仅用于新检测的单个弱候选。地域和连拍信息不能把背景提升为有效鸟框。
    fn verify_candidate(&mut self, min_visual: f32) {
        let confirmed = self
            .probabilities
            .first()
            .and_then(Option::as_ref)
            .is_some_and(|probs| probs.raw.iter().any(|&p| p >= min_visual));
        if !confirmed {
            self.bboxes.clear();
            self.probabilities.clear();
        }
    }

    /// 首次分析只解码一次中图。返回值表示是否通过分块补检找回了主鸟。
    pub fn detect_and_classify(
        &mut self,
        image_path: &Path,
        detector_path: Option<&Path>,
        model_path: Option<&Path>,
        db_path: Option<&Path>,
        ranking: &SpeciesRanking,
        cancelled: &AtomicBool,
    ) -> Result<bool, AppError> {
        let img = open_image(image_path)?;
        let (boxes, weak) =
            bird_detection::detect_birds(&img, detector_path)?.into_classification_input();
        *self = Self::new(boxes);
        if cancelled.load(Ordering::Acquire) {
            return Err(AppError::Cancelled);
        }
        if !self.bboxes.is_empty() {
            let result = self.classify_image(&img, model_path, db_path, ranking);
            if weak {
                self.verify_candidate(WEAK_MIN_VISUAL);
            }
            // 模型出错时保留整图强框，不发布未经复核的候选。
            result?;
            if !self.bboxes.is_empty() {
                return Ok(false);
            }
        }
        let Some(bbox) = bird_detection::tiled_candidate(&img, cancelled)? else {
            return Ok(false);
        };
        if cancelled.load(Ordering::Acquire) {
            return Err(AppError::Cancelled);
        }
        // 局部检测可能把枝叶和昆虫放大成高分框。用原图坐标裁剪，先验不参与确认。
        *self = Self::new(vec![bbox]);
        let result = self.classify_image(&img, model_path, db_path, ranking);
        self.verify_candidate(TILE_MIN_VISUAL);
        result?;
        Ok(!self.bboxes.is_empty())
    }

    /// 切换地域和命中缓存时直接使用已有检测框，不重新补检。
    pub fn classify(
        &mut self,
        image_path: &Path,
        model_path: Option<&Path>,
        db_path: Option<&Path>,
        ranking: &SpeciesRanking,
    ) -> Result<(), AppError> {
        if self.bboxes.is_empty() {
            return Ok(());
        }
        self.classify_image(&open_image(image_path)?, model_path, db_path, ranking)
    }

    fn classify_image(
        &mut self,
        img: &image::DynamicImage,
        model_path: Option<&Path>,
        db_path: Option<&Path>,
        ranking: &SpeciesRanking,
    ) -> Result<(), AppError> {
        let (model, db) = get_classifier_paths(model_path, db_path)?;
        load_classifier_model(&model)?;
        load_species_database(&db)?;
        let classes = SPECIES_DATABASE
            .lock()
            .ok()
            .and_then(|db| db.as_ref().map(Vec::len))
            .ok_or_else(|| AppError::ClassificationFailed("无法读取物种库".into()))?;

        self.probabilities = self
            .bboxes
            .iter_mut()
            .map(|bbox| {
                if bbox.area() <= 0.0 {
                    return None;
                }
                let crop = crop_bbox_region(img, bbox);
                let mut probs = classify_crop(&crop, classes)?;
                let mut detail = None;
                if !probs.iter().any(|&p| p >= REFINE_BELOW) {
                    let tight = crop_with_padding(img, bbox, TIGHT_PADDING_RATIO);
                    if (tight.width(), tight.height()) != (crop.width(), crop.height()) {
                        if let Some(second) = classify_crop(&tight, classes) {
                            for (p, q) in probs.iter_mut().zip(&second) {
                                *p = (*p + q) * 0.5;
                            }
                            detail = Some(second);
                        }
                    }
                }
                let mut top = ranking.candidates(&probs);
                let scores = VisualScores {
                    raw: probs,
                    tight: detail.as_deref().and_then(|v| TightCrop::capture(&top, v)),
                };
                ranking.review(&mut top, &scores.raw, |id| scores.close_score(id));
                if let Some((name, confidence)) = species_label(&top) {
                    bbox.species_name = Some(name);
                    bbox.species_confidence = Some(confidence);
                }
                Some(scores)
            })
            .collect();
        if self
            .bboxes
            .iter()
            .zip(&self.probabilities)
            .any(|(b, p)| b.area() > 0.0 && p.is_none())
        {
            return Err(AppError::ClassificationFailed("部分检测框推理失败".into()));
        }
        Ok(())
    }
}

/// 仅连接相邻帧中双方都只有一个合理匹配的框。检测置信度次序不代表鸟的身份。
fn unique_overlap(bbox: &DetectionBox, candidates: &[DetectionBox]) -> Option<usize> {
    const MIN_IOU: f32 = 0.30;
    let mut matches = candidates
        .iter()
        .enumerate()
        .filter(|(_, b)| bbox.iou(b) >= MIN_IOU);
    let (index, _) = matches.next()?;
    matches.next().is_none().then_some(index)
}

fn matched_tracks(frames: &[ClassifiedFrame]) -> Vec<Vec<(usize, usize)>> {
    let mut tracks: Vec<Vec<(usize, usize)>> = Vec::new();
    let mut previous = Vec::new();
    for (i, frame) in frames.iter().enumerate() {
        let mut current = vec![None; frame.bboxes.len()];
        for (j, bbox) in frame.bboxes.iter().enumerate() {
            if !matches!(frame.probabilities.get(j), Some(Some(_))) {
                continue;
            }
            let matched = i.checked_sub(1).and_then(|prev| {
                let boxes = &frames[prev].bboxes;
                let k = unique_overlap(bbox, boxes)?;
                if unique_overlap(&boxes[k], &frame.bboxes) != Some(j) {
                    return None;
                }
                previous[k]
            });
            let track = matched.unwrap_or_else(|| {
                tracks.push(Vec::new());
                tracks.len() - 1
            });
            tracks[track].push((i, j));
            current[j] = Some(track);
        }
        previous = current;
    }
    tracks
}

/// 使用单帧阶段的原始概率。只回写参与融合的框，遮挡或漏检时断开轨迹。
pub fn fuse_group(frames: &mut [ClassifiedFrame], ranking: &SpeciesRanking) {
    for track in matched_tracks(frames) {
        if track.len() < 2 {
            continue;
        }
        let mut sum = Vec::<f32>::new();
        for &(i, j) in &track {
            let probs = &frames[i].probabilities[j].as_ref().unwrap().raw;
            if sum.is_empty() {
                sum.resize(probs.len(), 0.0);
            }
            for (acc, p) in sum.iter_mut().zip(probs) {
                *acc += p;
            }
        }
        for p in &mut sum {
            *p /= track.len() as f32;
        }
        let mut top = ranking.candidates(&sum);
        // 只有整条轨迹都包含该类别的紧裁剪证据时，才按类别 ID 求均值。
        ranking.review(&mut top, &sum, |id| {
            let total = track.iter().try_fold(0.0, |total, &(i, j)| {
                Some(total + frames[i].probabilities[j].as_ref()?.close_score(id)?)
            })?;
            Some(total / track.len() as f32)
        });
        let Some((name, confidence)) = species_label(&top) else {
            continue;
        };
        // 位置重叠的鸟也可能换位。若单帧已明确指向另一种鸟，保留整段原判。
        if track.iter().any(|&(i, j)| {
            let b = &frames[i].bboxes[j];
            b.species_confidence.is_some_and(|c| c >= 0.5)
                && b.species_name.as_deref() != Some(name.as_str())
        }) {
            continue;
        }
        for (i, j) in track {
            let b = &mut frames[i].bboxes[j];
            b.species_name = Some(name.clone());
            b.species_confidence = Some(confidence);
        }
    }
}

#[cfg(test)]
mod evaluation;

// ─── 单元测试 ────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(boxes: &[(f32, Option<f32>)]) -> ClassifiedFrame {
        load_species_database(Path::new("resources/models/species_database.json")).unwrap();
        let mut frame = ClassifiedFrame::default();
        for &(x, p) in boxes {
            let mut b = DetectionBox::new(x, 0.1, x + 0.2, 0.4, 0.95);
            let probs = p.map(|p| vec![p, 1.0 - p]);
            if let Some((name, confidence)) = probs
                .as_deref()
                .and_then(|p| species_label(&SpeciesRanking::default().candidates(p)))
            {
                b.species_name = Some(name);
                b.species_confidence = Some(confidence);
            }
            frame.bboxes.push(b);
            frame
                .probabilities
                .push(probs.map(|raw| VisualScores { raw, tight: None }));
        }
        frame
    }

    #[test]
    fn fusion_follows_birds_when_confidence_order_changes() {
        let mut frames = [
            frame(&[]),
            frame(&[(0.1, Some(0.95)), (0.6, Some(0.10))]),
            frame(&[(0.61, Some(0.30)), (0.12, Some(0.55))]),
        ];
        fuse_group(&mut frames, &SpeciesRanking::default());
        for (i, j, expected) in [(1, 0, 0.75), (2, 1, 0.75), (1, 1, 0.80), (2, 0, 0.80)] {
            assert!((frames[i].bboxes[j].species_confidence.unwrap() - expected).abs() < 1e-6);
        }
        assert_ne!(
            frames[1].bboxes[0].species_name,
            frames[1].bboxes[1].species_name
        );
    }

    #[test]
    fn failed_predictions_do_not_shift_boxes_or_bridge_gaps() {
        let mut frames = [
            frame(&[(0.1, Some(0.95)), (0.6, Some(0.1))]),
            frame(&[(0.1, None), (0.6, Some(0.3))]),
            frame(&[]),
            frame(&[(0.1, Some(0.7))]),
        ];
        fuse_group(&mut frames, &SpeciesRanking::default());
        assert_eq!(frames[0].bboxes[0].species_confidence, Some(0.95));
        assert!(frames[1].bboxes[0].species_name.is_none());
        assert!((frames[1].bboxes[1].species_confidence.unwrap() - 0.8).abs() < 1e-6);
        assert_eq!(frames[3].bboxes[0].species_confidence, Some(0.7));
    }

    #[test]
    fn ambiguous_overlap_and_conflicting_species_keep_individual_predictions() {
        let mut frames = [
            frame(&[(0.1, Some(0.99)), (0.6, Some(0.1))]),
            frame(&[(0.1, Some(0.1)), (0.54, Some(0.3)), (0.66, Some(0.4))]),
        ];
        let original: Vec<_> = frames.iter().map(|f| f.bboxes.clone()).collect();
        fuse_group(&mut frames, &SpeciesRanking::default());
        assert_eq!(frames[0].bboxes, original[0]);
        assert_eq!(frames[1].bboxes, original[1]);
    }

    #[test]
    fn provincial_review_uses_the_original_track_probabilities() {
        let mut frames = [frame(&[(0.1, None)]), frame(&[(0.1, None)])];
        let mut raw = vec![0.; 10964];
        raw[9090] = 0.87;
        raw[9091] = 0.13;
        for f in &mut frames {
            f.probabilities[0] = Some(VisualScores {
                raw: raw.clone(),
                tight: None,
            });
        }
        let national = SpeciesRanking::new(&[], true);
        assert_eq!(national.candidates(&raw)[0].0, 9090);
        let province = national.with_region(Some((20.2, 25.5, 109.7, 117.3)));
        fuse_group(&mut frames, &province);
        for f in &frames {
            assert_eq!(f.bboxes[0].species_name, lookup_species_name(9091));
            assert_eq!(f.probabilities[0].as_ref().unwrap().raw, raw);
        }
    }

    #[test]
    fn fused_review_averages_raw_scores_and_requires_tight_evidence_across_the_track() {
        let ranking = SpeciesRanking::new(&[], true);
        let mut group = [frame(&[(0.1, None)]), frame(&[(0.1, None)])];
        for (i, frame) in group.iter_mut().enumerate() {
            let mut raw = vec![0.; 10964];
            raw[6364] = if i == 0 { 0.58 } else { 0.39 };
            raw[6365] = 0.37;
            raw[6369] = 1. - raw[6364] - raw[6365];
            let mut tight = raw.clone();
            tight[6364] = 0.12;
            tight[6365] = 0.66;
            let top = ranking.candidates(&raw);
            let detail = TightCrop::capture(&top, &tight);
            frame.probabilities[0] = Some(VisualScores { raw, tight: detail });
        }
        let before = group[0].probabilities.clone();
        fuse_group(&mut group, &ranking);
        assert_eq!(group[0].bboxes[0].species_name, lookup_species_name(6365));
        assert_eq!(group[0].probabilities, before);
        group[1].probabilities[0].as_mut().unwrap().tight = None;
        for f in &mut group {
            f.bboxes[0].species_confidence = None;
        }
        fuse_group(&mut group, &ranking);
        assert_eq!(group[0].bboxes[0].species_name, lookup_species_name(6364));
    }

    #[test]
    fn region_applies_once_to_mean_and_keeps_visual_probabilities() {
        let mut frames = [frame(&[(0.1, Some(0.70))]), frame(&[(0.1, Some(0.9))])];
        let before = frames[0].probabilities.clone();
        let ranking = SpeciesRanking::new(&[0], false);
        fuse_group(&mut frames, &ranking);
        let (_, expected) = ranking.candidates(&[0.80, 0.20])[0];
        assert!((frames[1].bboxes[0].species_confidence.unwrap() - expected).abs() < 1e-6);
        assert_eq!(frames[0].probabilities, before);
    }

    #[test]
    fn tiled_candidate_needs_raw_class_confidence_and_never_keeps_an_unverified_box() {
        let mut uncertain = ClassifiedFrame::new(vec![DetectionBox::new(0.3, 0.3, 0.4, 0.4, 0.88)]);
        uncertain.bboxes[0].species_confidence = Some(0.90);
        uncertain.probabilities = vec![Some(VisualScores {
            raw: vec![0.20; 5],
            tight: None,
        })];
        uncertain.verify_candidate(TILE_MIN_VISUAL);
        assert!(uncertain.bboxes.is_empty() && uncertain.probabilities.is_empty());
        let mut accepted = ClassifiedFrame::new(vec![DetectionBox::new(0.3, 0.3, 0.4, 0.4, 0.65)]);
        accepted.probabilities = vec![Some(VisualScores {
            raw: vec![0.25; 4],
            tight: None,
        })];
        accepted.verify_candidate(TILE_MIN_VISUAL);
        assert_eq!(accepted.bboxes[0].confidence, 0.65);
    }

    #[test]
    fn weak_candidate_requires_visual_support_even_with_a_strong_regional_label() {
        let mut weak = frame(&[(0.1, Some(0.69))]);
        weak.bboxes[0].species_confidence = Some(0.94);
        weak.verify_candidate(0.70);
        assert!(weak.bboxes.is_empty() && weak.probabilities.is_empty());
        let mut accepted = frame(&[(0.1, Some(0.70))]);
        accepted.verify_candidate(0.70);
        assert_eq!(accepted.bboxes.len(), 1);
        let mut failed = ClassifiedFrame::new(accepted.bboxes);
        failed.verify_candidate(0.70);
        assert!(failed.bboxes.is_empty());
    }

    #[test]
    fn reclassification_drops_stale_species_on_failure_or_abstention() {
        let old = frame(&[(0.1, Some(0.95))]);
        let mut new = ClassifiedFrame::new(old.bboxes);
        assert!(new
            .classify(
                Path::new("missing.jpg"),
                None,
                None,
                &SpeciesRanking::default()
            )
            .is_err());
        assert_eq!(new.bboxes[0].species_name, None);
        assert_eq!(new.bboxes[0].species_confidence, None);
        assert_eq!(
            species_label(&SpeciesRanking::default().candidates(&[0.05; 20])),
            None
        );
    }

    // ── SpeciesEntry 测试 ──

    #[test]
    fn test_species_entry_deserialize() {
        let json = r#"{
            "class_id": 1,
            "scientific_name": "Accipiter badius",
            "common_name_en": "Shikra",
            "common_name_zh": "褐耳鹰",
            "order": "Accipitriformes",
            "family": "Accipitridae",
            "genus": "Accipiter"
        }"#;
        let entry: SpeciesEntry = serde_json::from_str(json).unwrap();
        assert_eq!(entry.class_id, 1);
        assert_eq!(entry.scientific_name, "Accipiter badius");
        assert_eq!(entry.common_name_en, "Shikra");
        assert_eq!(entry.common_name_zh, Some("褐耳鹰".to_string()));
    }

    #[test]
    fn test_species_entry_null_chinese_name() {
        let json = r#"{
            "class_id": 2,
            "scientific_name": "Some bird",
            "common_name_en": "English Name",
            "common_name_zh": null,
            "order": "Order",
            "family": "Family",
            "genus": "Genus"
        }"#;
        let entry: SpeciesEntry = serde_json::from_str(json).unwrap();
        assert!(entry.common_name_zh.is_none());
    }

    #[test]
    fn test_display_name_chinese_preferred() {
        let entry = SpeciesEntry {
            class_id: 1,
            scientific_name: "Accipiter badius".to_string(),
            common_name_en: "Shikra".to_string(),
            common_name_zh: Some("褐耳鹰".to_string()),
            order: "Accipitriformes".to_string(),
            family: "Accipitridae".to_string(),
            genus: "Accipiter".to_string(),
        };
        assert_eq!(entry.display_name(), "褐耳鹰");
    }

    #[test]
    fn test_display_name_fallback_english() {
        let entry = SpeciesEntry {
            class_id: 2,
            scientific_name: "Some bird".to_string(),
            common_name_en: "English Name".to_string(),
            common_name_zh: None,
            order: "Order".to_string(),
            family: "Family".to_string(),
            genus: "Genus".to_string(),
        };
        assert_eq!(entry.display_name(), "English Name");
    }

    #[test]
    fn test_display_name_empty_chinese_fallback() {
        let entry = SpeciesEntry {
            class_id: 3,
            scientific_name: "Test".to_string(),
            common_name_en: "English".to_string(),
            common_name_zh: Some("".to_string()),
            order: "O".to_string(),
            family: "F".to_string(),
            genus: "G".to_string(),
        };
        assert_eq!(entry.display_name(), "English");
    }

    // ── softmax 测试 ──

    #[test]
    fn test_softmax_sums_to_one() {
        let logits = vec![1.0, 2.0, 3.0, 4.0];
        let probs = softmax(&logits);
        let sum: f32 = probs.iter().sum();
        assert!(
            (sum - 1.0).abs() < 1e-5,
            "softmax 概率和应为 1.0，实际 {}",
            sum
        );
    }

    #[test]
    fn test_softmax_all_equal() {
        let logits = vec![2.0, 2.0, 2.0];
        let probs = softmax(&logits);
        for p in &probs {
            assert!((p - 1.0 / 3.0).abs() < 1e-5);
        }
    }

    #[test]
    fn test_softmax_single_dominant() {
        let logits = vec![0.0, 0.0, 100.0];
        let probs = softmax(&logits);
        assert!(probs[2] > 0.99, "最大 logit 应占主导，实际 {}", probs[2]);
    }

    #[test]
    fn test_softmax_negative_logits() {
        let logits = vec![-5.0, -3.0, -1.0];
        let probs = softmax(&logits);
        let sum: f32 = probs.iter().sum();
        assert!((sum - 1.0).abs() < 1e-5);
        assert!(probs[2] > probs[1]);
        assert!(probs[1] > probs[0]);
    }

    // ── 图像预处理测试 ──

    #[test]
    fn test_image_to_classifier_input_shape() {
        let img = image::DynamicImage::ImageRgb8(image::ImageBuffer::from_pixel(
            300,
            200,
            image::Rgb([128u8, 64u8, 32u8]),
        ));
        let (shape, data) = image_to_classifier_input(&img);
        assert_eq!(shape, vec![1, 3, 224, 224]);
        assert_eq!(data.len(), 3 * 224 * 224);
    }

    #[test]
    fn test_image_to_classifier_input_imagenet_normalization() {
        // 像素 (128, 64, 32) → ImageNet 归一化后:
        // R = (128/255 - 0.485) / 0.229 ≈ 0.073
        // G = (64/255 - 0.456) / 0.224 ≈ -0.860
        // B = (32/255 - 0.406) / 0.225 ≈ -1.234
        // 使用 224×224 避免 resize 插值误差
        let img = image::DynamicImage::ImageRgb8(image::ImageBuffer::from_pixel(
            224,
            224,
            image::Rgb([128u8, 64u8, 32u8]),
        ));
        let (_, data) = image_to_classifier_input(&img);
        let hw = (224 * 224) as usize;
        let center = 112 * 224 + 112;
        let r = data[0 * hw + center];
        let g = data[1 * hw + center];
        let b = data[2 * hw + center];
        let expected_r = (128.0f32 / 255.0 - 0.485) / 0.229;
        let expected_g = (64.0f32 / 255.0 - 0.456) / 0.224;
        let expected_b = (32.0f32 / 255.0 - 0.406) / 0.225;
        assert!(
            (r - expected_r).abs() < 1e-4,
            "R 通道应为 {}, 实际 {}",
            expected_r,
            r
        );
        assert!(
            (g - expected_g).abs() < 1e-4,
            "G 通道应为 {}, 实际 {}",
            expected_g,
            g
        );
        assert!(
            (b - expected_b).abs() < 1e-4,
            "B 通道应为 {}, 实际 {}",
            expected_b,
            b
        );
    }

    #[test]
    fn test_image_to_classifier_input_channel_order() {
        // 纯红像素 (255, 0, 0) → R=(1.0-0.485)/0.229, G=(0.0-0.456)/0.224, B=(0.0-0.406)/0.225
        let img = image::DynamicImage::ImageRgb8(image::ImageBuffer::from_pixel(
            100,
            100,
            image::Rgb([255u8, 0u8, 0u8]),
        ));
        let (_, data) = image_to_classifier_input(&img);
        let hw = (224 * 224) as usize;
        let center = 112 * 224 + 112;
        let expected_r = (255.0f32 / 255.0 - 0.485) / 0.229; // ≈ 2.251
        let expected_g = (0.0f32 / 255.0 - 0.456) / 0.224; // ≈ -2.036
        let expected_b = (0.0f32 / 255.0 - 0.406) / 0.225; // ≈ -1.804
        assert!(
            (data[0 * hw + center] - expected_r).abs() < 1e-4,
            "R 通道应为 {}",
            expected_r
        );
        assert!(
            (data[1 * hw + center] - expected_g).abs() < 1e-4,
            "G 通道应为 {}",
            expected_g
        );
        assert!(
            (data[2 * hw + center] - expected_b).abs() < 1e-4,
            "B 通道应为 {}",
            expected_b
        );
    }

    // ── 裁剪测试 ──

    #[test]
    fn test_crop_bbox_region_normal() {
        let img = image::DynamicImage::ImageRgb8(image::ImageBuffer::from_pixel(
            800,
            600,
            image::Rgb([100u8, 100u8, 100u8]),
        ));
        let bbox = DetectionBox {
            x1: 0.25,
            y1: 0.25,
            x2: 0.75,
            y2: 0.75,
            confidence: 0.9,
            species_name: None,
            species_confidence: None,
        };
        let crop = crop_bbox_region(&img, &bbox);
        // bbox 像素: 400×300，向外扩展 25% → 各方向加 100/75
        // x1 = 200-100=100, y1 = 150-75=75, x2 = 600+100=700, y2 = 450+75=525
        assert_eq!(crop.width(), 600);
        assert_eq!(crop.height(), 450);
    }

    #[test]
    fn test_crop_bbox_region_full_image() {
        let img = image::DynamicImage::ImageRgb8(image::ImageBuffer::from_pixel(
            800,
            600,
            image::Rgb([100u8, 100u8, 100u8]),
        ));
        let bbox = DetectionBox {
            x1: 0.0,
            y1: 0.0,
            x2: 1.0,
            y2: 1.0,
            confidence: 0.9,
            species_name: None,
            species_confidence: None,
        };
        let crop = crop_bbox_region(&img, &bbox);
        // 全图 bbox，padding 超出边界时 clamp 到图片范围
        assert_eq!(crop.width(), 800);
        assert_eq!(crop.height(), 600);
    }

    #[test]
    fn test_crop_bbox_region_near_edge() {
        let img = image::DynamicImage::ImageRgb8(image::ImageBuffer::from_pixel(
            800,
            600,
            image::Rgb([100u8, 100u8, 100u8]),
        ));
        // bbox 紧贴左上角，padding 应被 clamp
        let bbox = DetectionBox {
            x1: 0.0,
            y1: 0.0,
            x2: 0.25,
            y2: 0.25,
            confidence: 0.9,
            species_name: None,
            species_confidence: None,
        };
        let crop = crop_bbox_region(&img, &bbox);
        // bbox: 200×150，padding: 50×37.5
        // x1 = max(0-50, 0) = 0, y1 = max(0-37.5, 0) = 0  (-37.5).floor()=-38, max(0,0)=0
        // x2 = min(200+50, 800) = 250, y2 = min(150+37.5, 600) = 188  (187.5).ceil()=188
        assert_eq!(crop.width(), 250);
        assert_eq!(crop.height(), 188);
    }

    #[test]
    fn test_crop_bbox_region_zero_size_fallback() {
        let img = image::DynamicImage::ImageRgb8(image::ImageBuffer::from_pixel(
            800,
            600,
            image::Rgb([100u8, 100u8, 100u8]),
        ));
        // x1 == x2，裁剪区域宽度为 0
        let bbox = DetectionBox {
            x1: 0.5,
            y1: 0.5,
            x2: 0.5,
            y2: 0.5,
            confidence: 0.9,
            species_name: None,
            species_confidence: None,
        };
        let crop = crop_bbox_region(&img, &bbox);
        // 退化为全图
        assert_eq!(crop.width(), 800);
        assert_eq!(crop.height(), 600);
    }

    // ── classify_detections 测试 ──

    #[test]
    fn test_classify_detections_empty_bboxes() {
        let result = ClassifiedFrame::default().classify(
            Path::new("nonexistent.jpg"),
            None,
            None,
            &SpeciesRanking::default(),
        );
        // 空 bboxes 直接返回 Ok，不需要路径存在
        assert!(result.is_ok());
    }

    // ── 路径解析测试 ──

    #[test]
    fn test_resolve_classifier_paths_from_resource_dir() {
        let (model, db) = resolve_classifier_paths_from_resource_dir(Path::new("/app"));
        assert!(model.to_string_lossy().contains("bird_classifier.onnx"));
        assert!(db.to_string_lossy().contains("species_database.json"));
    }

    // ── 量化模型加载测试 ──

    #[test]
    fn test_load_quantized_model() {
        // 验证 随包的 INT8 量化模型
        // 能否被 Rust ort crate 正常加载和推理
        let model_path = Path::new("resources/models/bird_classifier.onnx");
        if !model_path.exists() {
            eprintln!("跳过: 模型文件不存在 ({:?})", model_path);
            return;
        }

        let session = ort::session::Session::builder()
            .expect("Session builder 创建失败")
            .with_intra_threads(2)
            .expect("线程配置失败")
            .commit_from_file(model_path);

        match session {
            Ok(mut sess) => {
                let input_info = &sess.inputs()[0];
                let output_info = &sess.outputs()[0];
                println!(
                    "量化模型加载成功! 输入: {}, 输出: {}",
                    input_info.name(),
                    output_info.name()
                );

                // 构造全零输入进行推理测试（与 classify_crop 相同的 API）
                let shape = vec![1i64, 3, 224, 224];
                let data = vec![0.0f32; 3 * 224 * 224];
                let input_tensor =
                    ort::value::Tensor::from_array((shape, data)).expect("Tensor 创建失败");

                let inputs = ort::inputs!["images" => input_tensor];
                let outputs = sess.run(inputs).expect("推理失败");

                let output = outputs.get("output0").expect("未找到 output0");
                let (out_shape, out_data) = output
                    .try_extract_tensor::<f32>()
                    .expect("提取输出 tensor 失败");
                println!("推理成功! 输出形状: {:?}", out_shape);
                assert_eq!(out_data.len(), 11000);
                let db: Vec<SpeciesEntry> = serde_json::from_str(
                    &std::fs::read_to_string("resources/models/species_database.json").unwrap(),
                )
                .unwrap();
                assert_eq!(db.len(), 10964);
                assert!(db.iter().enumerate().all(|(idx, e)| e.class_id == idx + 1));
            }
            Err(e) => {
                panic!("量化模型加载失败: {}", e);
            }
        }
    }
}
