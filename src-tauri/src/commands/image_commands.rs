//! 图片查询 Commands
//!
//! 提供预览、元数据和按需鸟眼定位。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::OnceLock;
use std::sync::{Arc, Mutex};

use crate::core::bird_eye::{BirdEye, EyeDetector};
use crate::models::{AppError, ImageMetadata};
use crate::state::SessionState;
use crate::utils::paths::get_cache_file_path;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

/// 每次只提交当前组的一张。模型串行复用，解码和推理均不持有会话锁。
#[tauri::command]
pub async fn get_bird_eye(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
    hash: String,
) -> Result<Option<BirdEye>, String> {
    static DETECTOR: OnceLock<Result<Mutex<EyeDetector>, String>> = OnceLock::new();
    let (medium, cache, bird, cancelled) = {
        let s = state.lock().map_err(|e| e.to_string())?;
        let Some(meta) = s.metadata_cache.get(&hash) else {
            return Ok(None);
        };
        // 多鸟时单个姿态候选可能属于另一只鸟，保留手动定位。
        let [bird] = meta.detection_bboxes.as_slice() else {
            return Ok(None);
        };
        (
            get_cache_file_path(&s.cache_dir, &hash, "medium"),
            s.cache_dir.join("result").join(format!("{hash}.eye.json")),
            bird.clone(),
            s.cancel_flag.clone(),
        )
    };
    let path = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("bulbul/models/bird_eye_416.onnx");
    tokio::task::spawn_blocking(move || {
        if cancelled.load(Ordering::Acquire) {
            return Ok(None);
        }
        let detector = DETECTOR
            .get_or_init(|| {
                EyeDetector::load(&path)
                    .map(Mutex::new)
                    .map_err(|e| format!("鸟眼模型不可用: {e}"))
            })
            .as_ref()
            .map_err(Clone::clone)?;
        let mut detector = detector.lock().map_err(|e| e.to_string())?;
        let eye = detector
            .locate(&medium, &cache, &bird, &cancelled)
            .unwrap_or_else(|e| {
                log::warn!("鸟眼定位失败 {hash}: {e}");
                None
            });
        Ok(eye.filter(|p| !cancelled.load(Ordering::Acquire) && p.matches(&bird)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 获取图片缓存文件路径
///
/// 根据 hash 和 size（"medium" | "thumbnail" | "original"）构建缓存文件路径，
/// 验证文件存在后返回。前端通过 `convertFileSrc` 转为 `asset://` URL。
///
/// size="original" 时按需提取：若缓存不存在，从源文件提取嵌入 JPEG 原尺寸并写入缓存。
#[tauri::command]
pub async fn get_image_url(
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
    hash: String,
    size: Option<String>,
) -> Result<String, String> {
    let size = size.unwrap_or_else(|| "thumbnail".to_string());

    let (cache_dir, file_path) = {
        let s = state.lock().map_err(|e| e.to_string())?;
        let cache_dir = s.cache_dir.clone();
        let file_path = s.hash_path_map.get(&hash).cloned();
        (cache_dir, file_path)
    };

    if size == "original" {
        let file_path = file_path.ok_or_else(|| {
            format!("未找到 hash '{}' 对应的源文件路径", hash)
        })?;

        let path: PathBuf = crate::core::raw_processor::extract_original_jpeg(
            &file_path, &hash, &cache_dir,
        )
        .await
        .map_err(|e: AppError| e.to_string())?;

        return Ok(path.to_string_lossy().to_string());
    }

    if size != "medium" && size != "thumbnail" {
        return Err(format!(
            "无效的 size 参数: {}, 期望 'medium'、'thumbnail' 或 'original'",
            size
        ));
    }

    let path = get_cache_file_path(&cache_dir, &hash, &size);

    if !path.exists() {
        log::warn!(
            "缓存文件不存在: {} (cache_dir: {})",
            path.display(),
            cache_dir.display()
        );
        return Err(
            AppError::FileNotFound(format!("缓存文件不存在: {}", path.display())).to_string(),
        );
    }

    let result = path.to_string_lossy().to_string();
    Ok(result)
}

/// 获取单张图片的元数据
#[tauri::command]
pub async fn get_metadata(
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
    hash: String,
) -> Result<ImageMetadata, String> {
    let s = state.lock().map_err(|e| e.to_string())?;
    s.metadata_cache
        .get(&hash)
        .cloned()
        .ok_or_else(|| format!("未找到 hash '{}' 对应的元数据", hash))
}

/// 批量获取元数据，跳过不存在的 hash
#[tauri::command]
pub async fn get_batch_metadata(
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
    hashes: Vec<String>,
) -> Result<HashMap<String, ImageMetadata>, String> {
    let s = state.lock().map_err(|e| e.to_string())?;
    let mut result = HashMap::new();

    for hash in &hashes {
        if let Some(meta) = s.metadata_cache.get(hash) {
            result.insert(hash.clone(), meta.clone());
        }
    }

    Ok(result)
}

/// 用系统默认程序打开原图
///
/// 直接打开源文件（NEF/CR2 等 RAW 或 JPEG），由系统关联程序处理。
#[tauri::command]
pub async fn open_original(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
    hash: String,
) -> Result<(), String> {
    let file_path = {
        let s = state.lock().map_err(|e| e.to_string())?;
        s.hash_path_map.get(&hash).cloned()
    };

    let file_path = file_path.ok_or_else(|| {
        format!("未找到 hash '{}' 对应的源文件路径", hash)
    })?;

    app.opener()
        .open_path(file_path.to_string_lossy().to_string(), None::<String>)
        .map_err(|e| format!("打开文件失败: {}", e))?;

    Ok(())
}

/// 在系统文件管理器中显示原图
///
/// 打开资源管理器 / Finder 并选中对应源文件。
#[tauri::command]
pub async fn reveal_original(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
    hash: String,
) -> Result<(), String> {
    let file_path = {
        let s = state.lock().map_err(|e| e.to_string())?;
        s.hash_path_map.get(&hash).cloned()
    };

    let file_path = file_path.ok_or_else(|| {
        format!("未找到 hash '{}' 对应的源文件路径", hash)
    })?;

    app.opener()
        .reveal_item_in_dir(file_path.to_string_lossy().to_string())
        .map_err(|e| format!("打开文件管理器失败: {}", e))?;

    Ok(())
}
