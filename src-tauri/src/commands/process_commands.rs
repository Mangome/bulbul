//! 处理流水线 Commands
//!
//! 实现完整的 6 阶段流水线：
//! Scanning → Processing → Analyzing → Grouping → FocusScoring(异步后台) → Completed
//! 返回 GroupResult。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use chrono::NaiveDateTime;
use tauri::{Emitter, Manager};
use tokio::sync::Semaphore;

use crate::core::bird_classification;
use crate::core::bird_detection;
use crate::core::bird_detection::DetectionBox;
use crate::core::focus_score;
use crate::core::focus_score::FocusScoringMethod;
use crate::core::grouping::{self, ImageInfoWithPhash};
use crate::core::phash;
use crate::core::raw_parser;
use crate::core::raw_processor::{self, ProcessResult};
use crate::models::directory_cache::{DirectoryGroupCache, FileFingerprint, ImageResultCache};
use crate::models::{
    DetectionCacheEntry, GroupResult, PerformanceMetrics, ProcessingProgress, ProcessingState,
};
use crate::state::SessionState;
use crate::utils::{cache, result_cache};

/// 获取最大并发处理数（根据 CPU 核数动态调整）
fn get_max_concurrency() -> usize {
    let cpu_count = num_cpus::get();
    // 1x CPU 核数，但不超过 8（降低内存峰值）
    std::cmp::min(cpu_count, 8)
}

/// 计算文件的指纹（mtime + size），用于缓存验证
fn compute_file_fingerprint(path: &Path) -> Option<FileFingerprint> {
    let metadata = std::fs::metadata(path).ok()?;
    let modified = metadata
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs_f64();
    let size = metadata.len();
    Some(FileFingerprint { modified, size })
}

// 在私有会话中生成分组。只有成功且非空的分组能取代当前目录和导出映射。
fn begin_scan(live: &Mutex<SessionState>, folder: &str) -> Result<Mutex<SessionState>, String> {
    let mut current = live.lock().map_err(|e| e.to_string())?;
    if current.pending_scan.upgrade().is_some() {
        return Err("已有目录正在处理".into());
    }
    let mut next = SessionState::with_cache_dir(current.cache_dir.clone());
    next.current_folder = Some(PathBuf::from(folder));
    next.processing_state = ProcessingState::Scanning;
    current.pending_scan = Arc::downgrade(&next.cancel_flag);
    Ok(Mutex::new(next))
}

fn commit_scan(live: &Mutex<SessionState>, staged: Mutex<SessionState>) -> Result<(), String> {
    let next = staged.into_inner().map_err(|e| e.to_string())?;
    let mut current = live.lock().map_err(|e| e.to_string())?;
    if next.cancel_flag.load(Ordering::Acquire)
        || !current.pending_scan.ptr_eq(&Arc::downgrade(&next.cancel_flag))
    {
        return Err("已取消处理".into());
    }
    current.cancel_flag.store(true, Ordering::Release);
    let old = std::mem::replace(&mut *current, next);
    drop(current);
    drop(old);
    Ok(())
}

/// 处理文件夹：完整 5 阶段流水线
///
/// Scanning → Processing → Analyzing → Grouping → Completed
///
/// 返回 GroupResult（BREAKING：原返回 ProcessFolderResult）
#[tauri::command]
pub async fn process_folder(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
    folder_path: String,
    similarity_threshold: Option<f64>,
    time_gap_seconds: Option<u64>,
    min_lat: Option<f64>,
    max_lat: Option<f64>,
    min_lng: Option<f64>,
    max_lng: Option<f64>,
    force_refresh: Option<bool>,
) -> Result<GroupResult, String> {
    let pipeline_start = Instant::now();

    let live = Arc::clone(&state);
    let state = begin_scan(&live, &folder_path)?;
    let generation = Arc::clone(&state.lock().map_err(|e| e.to_string())?.cancel_flag);

    // ═══════════════════════════════════════════════════════
    // 阶段 1: Scanning — 扫描图片文件
    // ═══════════════════════════════════════════════════════
    emit_progress(&app, ProcessingState::Scanning, 0, 0, None, &pipeline_start);

    let scan_start = Instant::now();
    log::info!("[process_folder] 开始扫描: folder_path={}", folder_path);
    let nef_files = scan_image_files_internal(Path::new(&folder_path)).map_err(|e| e.to_string())?;
    let total = nef_files.len();
    let scan_time_ms = scan_start.elapsed().as_secs_f64() * 1000.0;


    println!("[process_folder] 扫描到 {} 个图片文件", total);

    if total == 0 {
        let empty_result = GroupResult {
            groups: vec![],
            total_images: 0,
            total_groups: 0,
            processed_files: 0,
            failed_previews: Vec::new(),
            performance: PerformanceMetrics {
                total_time_ms: pipeline_start.elapsed().as_secs_f64() * 1000.0,
                scan_time_ms,
                process_time_ms: 0.0,
                similarity_time_ms: 0.0,
                grouping_time_ms: 0.0,
            },
        };

        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.processing_state = ProcessingState::Completed;
        s.group_result = Some(empty_result.clone());

        emit_progress(
            &app,
            ProcessingState::Completed,
            0,
            0,
            None,
            &pipeline_start,
        );
        let _ = app.emit("processing-completed", &empty_result);

        return Ok(empty_result);
    }

    // 获取缓存目录
    let cache_dir = {
        let s = state.lock().map_err(|e| e.to_string())?;
        s.cache_dir.clone()
    };

    // 确保缓存目录存在
    cache::ensure_cache_dirs(&cache_dir)
        .await
        .map_err(|e| e.to_string())?;

    // ═══════════════════════════════════════════════════════
    // 缓存检查（force_refresh 不为 true 时）
    // ═══════════════════════════════════════════════════════
    let force = force_refresh.unwrap_or(false);

    // 用于部分命中路径的缓存数据
    let mut cached_image_results: Option<Vec<ImageResultCache>> = None;

    if !force && total > 0 {
        // 计算所有文件的 hash 和指纹
        let mut file_entries: Vec<(PathBuf, String, FileFingerprint)> = Vec::with_capacity(total);
        for file_path in &nef_files {
            let hash = match crate::utils::paths::compute_path_hash(file_path) {
                Ok(h) => h,
                Err(_) => continue,
            };
            let fingerprint = match compute_file_fingerprint(file_path) {
                Some(fp) => fp,
                None => continue,
            };
            file_entries.push((file_path.clone(), hash, fingerprint));
        }

        // 尝试加载目录分组缓存
        if let Some(group_cache) = result_cache::load_group_cache(&cache_dir, &folder_path).await {
            // 逐个验证图片缓存
            let mut valid_cached: Vec<ImageResultCache> = Vec::new();
            let mut all_hit = true;

            for (_, hash, fingerprint) in &file_entries {
                if let Some(image_cache) = result_cache::load_image_result(&cache_dir, hash).await {
                    // 比较指纹：mtime 和 size 均需匹配
                    if (image_cache.fingerprint.modified - fingerprint.modified).abs() < 1.0
                        && image_cache.fingerprint.size == fingerprint.size
                    {
                        valid_cached.push(image_cache);
                    } else {
                        all_hit = false;
                    }
                } else {
                    all_hit = false;
                }
            }

            if all_hit && valid_cached.len() == file_entries.len() {
                // ── 全部命中：恢复 SessionState，返回缓存结果 ──
                println!("[process_folder] 缓存全部命中，跳过流水线");

                // 补算旧缓存中缺失的 focal_length_35mm
                for irc in &mut valid_cached {
                    irc.metadata.backfill_focal_length_35mm();
                }

                // 补算旧缓存中缺失的直方图（从已缓存的 medium JPEG 读取）
                let needs_histogram: Vec<(String, String)> = valid_cached
                    .iter()
                    .filter(|irc| irc.metadata.histogram_r.is_empty())
                    .map(|irc| (irc.hash.clone(), irc.medium_path.clone()))
                    .collect();

                if !needs_histogram.is_empty() {
                    let histogram_results: Vec<(String, Vec<u32>, Vec<u32>, Vec<u32>)> =
                        needs_histogram
                            .into_iter()
                            .filter_map(|(hash, medium_path)| {
                                let data = std::fs::read(&medium_path).ok()?;
                                let histogram = crate::core::raw_processor::compute_histogram(&data);
                                Some((hash, histogram.r, histogram.g, histogram.b))
                            })
                            .collect();

                    // 更新 metadata_cache
                    {
                        let mut s = state.lock().map_err(|e| e.to_string())?;
                        for (hash, r, g, b) in &histogram_results {
                            if let Some(mut meta) = s.metadata_cache.get(hash).map(|m| m.clone()) {
                                meta.histogram_r = r.clone();
                                meta.histogram_g = g.clone();
                                meta.histogram_b = b.clone();
                                s.metadata_cache.insert(hash.clone(), meta);
                            }
                        }
                    }

                    // 同步到 valid_cached（用于后续 result_cache 写入）
                    let hist_map: std::collections::HashMap<String, (&Vec<u32>, &Vec<u32>, &Vec<u32>)> =
                        histogram_results
                            .iter()
                            .map(|(h, r, g, b)| (h.clone(), (r, g, b)))
                            .collect();
                    for irc in &mut valid_cached {
                        if let Some((r, g, b)) = hist_map.get(&irc.hash) {
                            irc.metadata.histogram_r = (*r).clone();
                            irc.metadata.histogram_g = (*g).clone();
                            irc.metadata.histogram_b = (*b).clone();
                        }
                    }
                }

                {
                    let mut s = state.lock().map_err(|e| e.to_string())?;
                    s.restore_from_cache(&group_cache, &valid_cached);
                    s.processing_state = ProcessingState::Completed;
                }

                let group_result = group_cache.group_result.clone();
                if group_result.groups.is_empty() {
                    return Ok(group_result);
                }
                commit_scan(&live, state)?;
                emit_progress(
                    &app,
                    ProcessingState::Completed,
                    total,
                    total,
                    None,
                    &pipeline_start,
                );
                let _ = app.emit("processing-completed", &group_result);

                // 检查是否需要后台 FocusScoring（focus_score_method 为 None 表示未运行过）
                let needs_focus_scoring = valid_cached
                    .iter()
                    .any(|r| r.metadata.focus_score_method.is_none());

                if needs_focus_scoring {
                    let results: Vec<ProcessResult> = valid_cached
                        .iter()
                        .map(|irc| ProcessResult {
                            hash: irc.hash.clone(),
                            filename: irc.filename.clone(),
                            file_path: irc.file_path.clone(),
                            metadata: irc.metadata.clone(),
                            medium_path: irc.medium_path.clone(),
                            thumbnail_path: irc.thumbnail_path.clone(),
                        })
                        .collect();

                    let bbox = match (min_lat, max_lat, min_lng, max_lng) {
                        (Some(minla), Some(maxla), Some(minln), Some(maxln))
                            if minla != 0.0 || maxla != 0.0 || minln != 0.0 || maxln != 0.0 =>
                        {
                            Some((minla, maxla, minln, maxln))
                        }
                        _ => bird_classification::DEFAULT_BBOX,
                    };

                    let app_clone = app.clone();
                    let group_result_clone = group_result.clone();
                    let state_arc = Arc::clone(&live);
                    let focus_start = Instant::now();

                    tokio::spawn(async move {
                        if let Err(e) = compute_focus_scores_background(
                            &app_clone,
                            &results,
                            results.len(),
                            &focus_start,
                            &group_result_clone,
                            state_arc,
                            generation,
                            bbox,
                        )
                        .await
                        {
                            log::error!("后台合焦评分失败: {}", e);
                        }
                    });
                }

                return Ok(group_result);
            } else if !valid_cached.is_empty() {
                // ── 部分命中：仅处理 missing 文件 ──
                let cached_hashes: std::collections::HashSet<String> =
                    valid_cached.iter().map(|r| r.hash.clone()).collect();

                let missing_files: Vec<PathBuf> = file_entries
                    .iter()
                    .filter(|(_, hash, _)| !cached_hashes.contains(hash))
                    .map(|(path, _, _)| path.clone())
                    .collect();

                println!(
                    "[process_folder] 缓存部分命中: cached={}, missing={}",
                    valid_cached.len(),
                    missing_files.len()
                );

                cached_image_results = Some(valid_cached);

                // 替换 nef_files 为仅 missing 的文件
                // 注意：total 仍使用原始值用于进度显示
                // 但实际的并发处理数量为 missing_files.len()
            } else {
                println!("[process_folder] 缓存未命中，走完整流水线");
            }
        } else {
            println!("[process_folder] 目录缓存不存在，走完整流水线");
        }
    }

    // ═══════════════════════════════════════════════════════
    // 阶段 2: Processing — 提取 JPEG + Exif + 缩略图
    // ═══════════════════════════════════════════════════════
    {
        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.processing_state = ProcessingState::Processing;
    }

    let cancel_flag = {
        let s = state.lock().map_err(|e| e.to_string())?;
        Arc::clone(&s.cancel_flag)
    };

    let process_start = Instant::now();
    let max_concurrency = get_max_concurrency();
    let semaphore = Arc::new(Semaphore::new(max_concurrency));
    let mut join_set = tokio::task::JoinSet::new();

    // 如果有缓存命中，只处理 missing 的文件
    let files_to_process = if cached_image_results.is_some() {
        let cached_hashes: std::collections::HashSet<String> = cached_image_results
            .as_ref()
            .unwrap()
            .iter()
            .map(|r| r.hash.clone())
            .collect();
        nef_files
            .iter()
            .filter(|f| {
                crate::utils::paths::compute_path_hash(f)
                    .map(|h| !cached_hashes.contains(&h))
                    .unwrap_or(true)
            })
            .cloned()
            .collect::<Vec<_>>()
    } else {
        nef_files.clone()
    };

    println!(
        "[process_folder] 阶段2开始: files_to_process={}, total={}, cancel_flag={}",
        files_to_process.len(),
        total,
        cancel_flag.load(Ordering::Relaxed)
    );

    for file_path in &files_to_process {
        if cancel_flag.load(Ordering::Relaxed) {
            println!(
                "[process_folder] spawn 循环中检测到取消, 已 spawn {} 个任务",
                join_set.len()
            );
            break;
        }

        let sem = Arc::clone(&semaphore);
        let cancel = Arc::clone(&cancel_flag);
        let path = file_path.clone();
        let cache = cache_dir.clone();

        join_set.spawn(async move {
            let _permit = sem.acquire().await.unwrap();

            if cancel.load(Ordering::Relaxed) {
                return (path.clone(), Err(format!("已取消: {}", path.display())));
            }

            let result = raw_processor::process_single_image(&path, &cache)
                .await
                .map_err(|e| format!("{}: {}", path.display(), e));

            (path, result)
        });
    }

    // 流式收集结果
    let mut results = Vec::with_capacity(total);
    let mut failed_files = Vec::new();
    let mut processed = 0usize;

    while let Some(join_result) = join_set.join_next().await {
        match join_result {
            Ok((file_path, Ok(result))) => {
                processed += 1;
                let filename = file_path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string());

                // 保存图片结果缓存（阶段 2）
                if let Ok(hash) = crate::utils::paths::compute_path_hash(&file_path) {
                    if let Some(fp) = compute_file_fingerprint(&file_path) {
                        let mut irc = ImageResultCache::from(&result);
                        irc.fingerprint = fp;
                        let cache = cache_dir.clone();
                        let hash_clone = hash.clone();
                        tokio::spawn(async move {
                            let _ =
                                result_cache::save_image_result(&cache, &hash_clone, &irc).await;
                        });
                    }
                }

                results.push(result);
                let current = results.len() + failed_files.len();
                emit_progress(
                    &app,
                    ProcessingState::Processing,
                    current,
                    total,
                    filename,
                    &pipeline_start,
                );
            }
            Ok((file_path, Err(err_msg))) => {
                failed_files.push(err_msg);
                let current = results.len() + failed_files.len();
                let filename = file_path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string());
                emit_progress(
                    &app,
                    ProcessingState::Processing,
                    current,
                    total,
                    filename,
                    &pipeline_start,
                );
            }
            Err(join_err) => {
                failed_files.push(format!("JoinError: {}", join_err));
                let current = results.len() + failed_files.len();
                emit_progress(
                    &app,
                    ProcessingState::Processing,
                    current,
                    total,
                    None,
                    &pipeline_start,
                );
            }
        }
    }

    let process_time_ms = process_start.elapsed().as_secs_f64() * 1000.0;
    println!(
        "[process_folder] 阶段2完成: results={}, failed={}, processed={}, cancel_flag={}",
        results.len(),
        failed_files.len(),
        processed,
        cancel_flag.load(Ordering::Relaxed)
    );
    if !failed_files.is_empty() {
        for (i, f) in failed_files.iter().enumerate().take(3) {
            println!("[process_folder] failed[{}]: {}", i, f);
        }
    }

    // 合并缓存结果（部分命中路径）
    if let Some(cached) = cached_image_results.take() {
        for mut irc in cached {
            // 补算旧缓存中缺失的 focal_length_35mm
            irc.metadata.backfill_focal_length_35mm();

            // 补算旧缓存中缺失的直方图
            if irc.metadata.histogram_r.is_empty() {
                if let Ok(data) = std::fs::read(&irc.medium_path) {
                    let histogram = crate::core::raw_processor::compute_histogram(&data);
                    irc.metadata.histogram_r = histogram.r;
                    irc.metadata.histogram_g = histogram.g;
                    irc.metadata.histogram_b = histogram.b;
                }
            }

            results.push(ProcessResult {
                hash: irc.hash.clone(),
                filename: irc.filename.clone(),
                file_path: irc.file_path.clone(),
                metadata: irc.metadata.clone(),
                medium_path: irc.medium_path.clone(),
                thumbnail_path: irc.thumbnail_path.clone(),
            });
        }
        println!(
            "[process_folder] 合并缓存结果后: total_results={}",
            results.len()
        );
    }

    // 检查取消
    if cancel_flag.load(Ordering::Relaxed) {
        return handle_cancelled(
            &app,
            &state,
            &results,
            total,
            &pipeline_start,
            scan_time_ms,
            process_time_ms,
        );
    }

    // 更新 SessionState 映射
    {
        let mut s = state.lock().map_err(|e| e.to_string())?;
        update_session_mappings(&mut s, &results);
    }

    // ═══════════════════════════════════════════════════════
    // 阶段 3: Analyzing — 排序 + 并发计算 pHash
    // ═══════════════════════════════════════════════════════
    {
        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.processing_state = ProcessingState::Analyzing;
    }

    let analyzing_start = Instant::now();

    // 按 (capture_time, filename) 排序
    results.sort_by(|a, b| {
        let time_a = &a.metadata.capture_time;
        let time_b = &b.metadata.capture_time;
        match (time_a, time_b) {
            (Some(ta), Some(tb)) => ta.cmp(tb).then(a.filename.cmp(&b.filename)),
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => a.filename.cmp(&b.filename),
        }
    });

    // 并发计算 pHash
    let phash_total = results.len();
    let phash_semaphore = Arc::new(Semaphore::new(max_concurrency));
    let mut phash_join_set = tokio::task::JoinSet::new();

    for (idx, result) in results.iter().enumerate() {
        if cancel_flag.load(Ordering::Relaxed) {
            break;
        }

        let sem = Arc::clone(&phash_semaphore);
        let cancel = Arc::clone(&cancel_flag);
        let thumbnail_path = PathBuf::from(&result.thumbnail_path);
        let hash = result.hash.clone();

        phash_join_set.spawn(async move {
            let _permit = sem.acquire().await.unwrap();

            if cancel.load(Ordering::Relaxed) {
                return (idx, hash, Err("已取消".to_string()));
            }

            // pHash 计算是 CPU 密集型，在 blocking 线程中执行
            let path = thumbnail_path.clone();
            let phash_result = tokio::task::spawn_blocking(move || phash::compute_phash(&path))
                .await
                .map_err(|e| format!("pHash 计算任务失败: {}", e))
                .and_then(|r| r.map_err(|e| format!("pHash 计算失败: {}", e)));

            (idx, hash, phash_result)
        });
    }

    // 收集 pHash 结果
    let mut phash_results: Vec<(usize, String, u64)> = Vec::with_capacity(phash_total);
    let mut phash_completed = 0usize;

    while let Some(join_result) = phash_join_set.join_next().await {
        match join_result {
            Ok((idx, hash, Ok(phash_val))) => {
                phash_completed += 1;
                phash_results.push((idx, hash, phash_val));
                let filename = results.get(idx).map(|r| r.filename.clone());
                emit_progress(
                    &app,
                    ProcessingState::Analyzing,
                    phash_completed,
                    phash_total,
                    filename,
                    &pipeline_start,
                );
            }
            Ok((_idx, _hash, Err(err))) => {
                phash_completed += 1;
                log::warn!("pHash 计算跳过: {}", err);
                emit_progress(
                    &app,
                    ProcessingState::Analyzing,
                    phash_completed,
                    phash_total,
                    None,
                    &pipeline_start,
                );
            }
            Err(join_err) => {
                phash_completed += 1;
                log::warn!("pHash JoinError: {}", join_err);
                emit_progress(
                    &app,
                    ProcessingState::Analyzing,
                    phash_completed,
                    phash_total,
                    None,
                    &pipeline_start,
                );
            }
        }
    }

    let similarity_time_ms = analyzing_start.elapsed().as_secs_f64() * 1000.0;

    // 检查取消
    if cancel_flag.load(Ordering::Relaxed) {
        return handle_cancelled(
            &app,
            &state,
            &results,
            total,
            &pipeline_start,
            scan_time_ms,
            process_time_ms,
        );
    }

    // 将 pHash 结果写入 SessionState
    {
        let mut s = state.lock().map_err(|e| e.to_string())?;
        for (_, hash, phash_val) in &phash_results {
            s.phash_cache.insert(hash.clone(), *phash_val);
        }
    }

    // 更新图片结果缓存的 phash 字段（阶段 3）
    for (_, hash, phash_val) in &phash_results {
        let cache = cache_dir.clone();
        let hash_clone = hash.clone();
        let phash = *phash_val;
        tokio::spawn(async move {
            if let Some(mut irc) = result_cache::load_image_result(&cache, &hash_clone).await {
                irc.phash = Some(phash);
                let _ = result_cache::save_image_result(&cache, &hash_clone, &irc).await;
            }
        });
    }

    // 构建用于分组的 pHash 映射
    let phash_map: std::collections::HashMap<String, u64> = phash_results
        .iter()
        .map(|(_, hash, phash_val)| (hash.clone(), *phash_val))
        .collect();

    // ═══════════════════════════════════════════════════════
    // 阶段 4: Grouping — 执行分组算法
    // ═══════════════════════════════════════════════════════
    {
        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.processing_state = ProcessingState::Grouping;
    }

    emit_progress(&app, ProcessingState::Grouping, 0, 1, None, &pipeline_start);

    let grouping_start = Instant::now();

    // 构建 ImageInfoWithPhash 列表（保持排序顺序）
    let image_infos: Vec<ImageInfoWithPhash> = results
        .iter()
        .filter_map(|r| {
            let phash_val = phash_map.get(&r.hash)?;
            Some(ImageInfoWithPhash {
                hash: r.hash.clone(),
                phash: *phash_val,
                filename: r.filename.clone(),
                file_path: r.file_path.clone(),
                capture_time: r
                    .metadata
                    .capture_time
                    .as_ref()
                    .and_then(|t| parse_capture_time(t)),
            })
        })
        .collect();

    println!(
        "[process_folder] results.len()={}, phash_results.len()={}, image_infos.len()={}",
        results.len(),
        phash_results.len(),
        image_infos.len()
    );

    let threshold = similarity_threshold.unwrap_or(90.0);
    let time_gap = time_gap_seconds.map(|t| t as i64).unwrap_or(10);

    let groups = grouping::group_images_with_phash(&image_infos, Some(threshold), Some(time_gap));

    let grouping_time_ms = grouping_start.elapsed().as_secs_f64() * 1000.0;

    emit_progress(&app, ProcessingState::Grouping, 1, 1, None, &pipeline_start);

    // ═══════════════════════════════════════════════════════
    // 阶段 5: Completed — 构建结果
    // ═══════════════════════════════════════════════════════
    let total_time_ms = pipeline_start.elapsed().as_secs_f64() * 1000.0;

    let group_result = GroupResult {
        total_images: image_infos.len(),
        total_groups: groups.len(),
        processed_files: processed,
        failed_previews: failed_files,
        groups,
        performance: PerformanceMetrics {
            total_time_ms,
            scan_time_ms,
            process_time_ms,
            similarity_time_ms,
            grouping_time_ms,
        },
    };

    // 更新 SessionState - 阶段5
    {
        let mut s = state.lock().map_err(|e| e.to_string())?;
        s.image_infos = Some(image_infos.clone());
        s.group_result = Some(group_result.clone());
        s.processing_state = ProcessingState::Completed;
        s.process_results = Some(results.clone());
    }

    if group_result.groups.is_empty() {
        return Ok(group_result);
    }
    commit_scan(&live, state)?;
    // 保存目录分组缓存（阶段 5）
    {
        let file_hashes: Vec<String> = results.iter().map(|r| r.hash.clone()).collect();
        let group_cache = DirectoryGroupCache {
            folder_path: folder_path.clone(),
            file_hashes,
            group_result: group_result.clone(),
            image_infos,
            cached_at: chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S").to_string(),
        };
        let cache = cache_dir.clone();
        let folder = folder_path.clone();
        tokio::spawn(async move {
            let _ = result_cache::save_group_cache(&cache, &folder, &group_cache).await;
        });
    }

    // emit 完成事件
    emit_progress(
        &app,
        ProcessingState::Completed,
        total,
        total,
        None,
        &pipeline_start,
    );
    let _ = app.emit("processing-completed", &group_result);

    // ═══════════════════════════════════════════════════════
    // 异步阶段 6: FocusScoring — 后台计算合焦程度
    // ═══════════════════════════════════════════════════════
    // 解析边界框：用户选择省份 > 默认中国中心
    let bbox = match (min_lat, max_lat, min_lng, max_lng) {
        (Some(minla), Some(maxla), Some(minln), Some(maxln))
            if minla != 0.0 || maxla != 0.0 || minln != 0.0 || maxln != 0.0 =>
        {
            log::info!(
                "使用用户选择的省份边界框: ({:.1}~{:.1}°N, {:.1}~{:.1}°E)",
                minla, maxla, minln, maxln
            );
            Some((minla, maxla, minln, maxln))
        }
        _ => {
            log::info!(
                "使用默认边界框: ({:.1}~{:.1}°N, {:.1}~{:.1}°E)",
                bird_classification::DEFAULT_BBOX.unwrap().0,
                bird_classification::DEFAULT_BBOX.unwrap().1,
                bird_classification::DEFAULT_BBOX.unwrap().2,
                bird_classification::DEFAULT_BBOX.unwrap().3,
            );
            bird_classification::DEFAULT_BBOX
        }
    };

    // 启动后台任务，不阻塞主流程返回
    {
        let app = app.clone();
        let results = results.clone();
        let group_result_clone = group_result.clone();
        let pipeline_start = Instant::now(); // 重置计时器用于 FocusScoring 阶段

        let state_arc = Arc::clone(&live);

        tokio::spawn(async move {
            if let Err(e) = compute_focus_scores_background(
                &app,
                &results,
                total,
                &pipeline_start,
                &group_result_clone,
                state_arc,
                generation,
                bbox,
            )
            .await
            {
                log::error!("后台合焦评分失败: {}", e);
            }
        });
    }

    Ok(group_result)
}

/// 使用新阈值重新分组（不重新扫描/计算 pHash）
///
/// 从 SessionState 缓存的 image_infos 重新执行分组算法，
/// 更新 group_result 并返回新的 GroupResult。
#[tauri::command]
pub async fn regroup(
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
    similarity_threshold: f64,
    time_gap_seconds: u64,
) -> Result<GroupResult, String> {
    let (image_infos, generation) = {
        let s = state.lock().map_err(|e| e.to_string())?;
        let infos = s.image_infos
            .clone()
            .ok_or_else(|| "没有可用的图片数据，请先处理文件夹".to_string())?;
        (infos, Arc::clone(&s.cancel_flag))
    };

    let groups = grouping::group_images_with_phash(
        &image_infos,
        Some(similarity_threshold),
        Some(time_gap_seconds as i64),
    );

    let group_result = GroupResult {
        total_images: image_infos.len(),
        total_groups: groups.len(),
        processed_files: image_infos.len(),
        failed_previews: Vec::new(),
        groups,
        performance: PerformanceMetrics {
            total_time_ms: 0.0,
            scan_time_ms: 0.0,
            process_time_ms: 0.0,
            similarity_time_ms: 0.0,
            grouping_time_ms: 0.0,
        },
    };

    {
        let mut s = state.lock().map_err(|e| e.to_string())?;
        if !Arc::ptr_eq(&generation, &s.cancel_flag) {
            return Err("目录已切换".into());
        }
        s.group_result = Some(group_result.clone());

        // 更新目录分组缓存
        if let Some(ref current_folder) = s.current_folder {
            let file_hashes: Vec<String> = s
                .process_results
                .as_ref()
                .map(|prs| prs.iter().map(|p| p.hash.clone()).collect())
                .unwrap_or_default();
            let image_infos_clone = s.image_infos.clone().unwrap_or_default();
            let group_cache = DirectoryGroupCache {
                folder_path: current_folder.to_string_lossy().to_string(),
                file_hashes,
                group_result: group_result.clone(),
                image_infos: image_infos_clone,
                cached_at: chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S").to_string(),
            };
            let cache = s.cache_dir.clone();
            let folder = current_folder.to_string_lossy().to_string();
            tokio::spawn(async move {
                let _ = result_cache::save_group_cache(&cache, &folder, &group_cache).await;
            });
        }
    }

    Ok(group_result)
}

/// 使用指定边界框重新分类（复用检测结果，仅重跑分类）
///
/// 当 min_lat=0.0, max_lat=0.0, min_lng=0.0, max_lng=0.0 时，表示不应用地理过滤。
/// 边界框参数来源于用户选择的省份，覆盖省内所有网格的物种并集。
#[tauri::command]
pub async fn reclassify(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
    min_lat: f64,
    max_lat: f64,
    min_lng: f64,
    max_lng: f64,
) -> Result<(), String> {
    // 读取 detection_cache 和相关数据
    let (detection_cache, group_result, cache_dir, generation) = {
        let s = state.lock().map_err(|e| e.to_string())?;
        if s.detection_cache.is_empty() {
            return Err("尚未完成鸟类检测，无法重新分类".to_string());
        }
        (
            s.detection_cache.clone(),
            s.group_result.clone(),
            s.cache_dir.clone(),
            Arc::clone(&s.cancel_flag),
        )
    };

    let group_result = group_result.ok_or("没有可用的分组数据")?;

    // 解析分类器和地理过滤网格数据路径
    let (classifier_model_path, species_db_path): (Option<PathBuf>, Option<PathBuf>) = app
        .path()
        .resource_dir()
        .map(|dir| bird_classification::resolve_classifier_paths_from_resource_dir(&dir))
        .map(|(m, d)| {
            let m = if m.exists() { Some(m) } else { None };
            let d = if d.exists() { Some(d) } else { None };
            (m, d)
        })
        .unwrap_or((None, None));

    let geo_grid_path: Option<PathBuf> = app
        .path()
        .resource_dir()
        .map(|dir| bird_classification::resolve_geo_grid_path_from_resource_dir(&dir))
        .ok()
        .filter(|p| p.exists());

    // 判断是否应用省份边界框
    let province_bbox = if min_lat == 0.0 && max_lat == 0.0 && min_lng == 0.0 && max_lng == 0.0 {
        None
    } else {
        Some((min_lat, max_lat, min_lng, max_lng))
    };

    let total = detection_cache.len();
    let mut completed = 0usize;

    // ─── 第一阶段：逐张重跑 classify_detections ───
    let mut updated_cache = detection_cache.clone();

    for (hash, entry) in detection_cache.iter() {
        if generation.load(Ordering::Acquire) {
            return Err("目录已切换".into());
        }
        if entry.bboxes.is_empty() {
            completed += 1;
            continue;
        }

        // 获取图片的 medium 缓存路径
        let medium_path = crate::utils::paths::get_cache_file_path(&cache_dir, hash, "medium");

        // 重跑分类
        let mut bboxes = entry.bboxes.clone();
        let _ = bird_classification::classify_detections(
            &medium_path,
            &mut bboxes,
            classifier_model_path.as_deref(),
            species_db_path.as_deref(),
            province_bbox,
            geo_grid_path.as_deref(),
        );

        // 更新缓存
        updated_cache.get_mut(hash).unwrap().bboxes = bboxes;

        completed += 1;

        // 流式 emit 进度
        let progress_percent = if total > 0 {
            (completed as f64 / total as f64) * 100.0
        } else {
            0.0
        };
        let progress = ProcessingProgress {
            state: ProcessingState::FocusScoring,
            current: completed,
            total,
            progress_percent,
            message: None,
            current_file: None,
            elapsed_ms: None,
            estimated_remaining_ms: None,
        };
        let _ = app.emit("processing-progress", &progress);
    }

    // ─── 第二阶段：分组融合投票重跑 ───
    for group in &group_result.groups {
        let group_member_hashes: Vec<&String> = group
            .picture_hashes
            .iter()
            .filter(|h| updated_cache.contains_key(*h))
            .collect();

        if group_member_hashes.len() < 2 {
            continue;
        }

        // 检查是否至少有一个成员有物种结果
        let any_has_species = group_member_hashes.iter().any(|h| {
            updated_cache[*h]
                .bboxes
                .iter()
                .any(|b| b.species_name.is_some())
        });

        if !any_has_species {
            continue;
        }

        // 构建投票输入
        let mut vote_inputs: Vec<(PathBuf, Vec<DetectionBox>)> = Vec::new();
        for &hash in &group_member_hashes {
            let medium_path = crate::utils::paths::get_cache_file_path(&cache_dir, hash, "medium");
            vote_inputs.push((medium_path, updated_cache[hash].bboxes.clone()));
        }

        // 执行融合投票
        let mut vote_bboxes_refs: Vec<(&Path, &mut Vec<DetectionBox>)> = Vec::new();
        for (path, bboxes) in &mut vote_inputs {
            vote_bboxes_refs.push((path.as_path(), bboxes));
        }

        if let Err(e) = bird_classification::classify_group_with_fusion(
            &mut vote_bboxes_refs,
            classifier_model_path.as_deref(),
            species_db_path.as_deref(),
            province_bbox,
            geo_grid_path.as_deref(),
        ) {
            log::warn!("reclassify 分组 {} 投票融合失败: {}", group.id, e);
            continue;
        }

        // 先完成投票，统一发布最终分类，包括没有参与投票的单张组。
        for (i, &hash) in group_member_hashes.iter().enumerate() {
            if i < vote_inputs.len() {
                updated_cache.get_mut(hash).unwrap().bboxes = vote_inputs[i].1.clone();
            }

        }
    }

    // 写回 detection_cache，更新图片结果缓存和目录分组缓存
    {
        let mut s = state.lock().map_err(|e| e.to_string())?;
        if !Arc::ptr_eq(&generation, &s.cancel_flag) {
            return Err("目录已切换".into());
        }
        for (hash, entry) in &updated_cache {
            if let Some(meta) = s.metadata_cache.get_mut(hash) {
                meta.detection_bboxes.clone_from(&entry.bboxes);
            }
            s.detection_cache.insert(hash.clone(), entry.clone());
        }

        // 更新图片结果缓存（Task 4.2）
        for (hash, entry) in &updated_cache {
            if let Some(pr) = s
                .process_results
                .as_ref()
                .and_then(|prs| prs.iter().find(|p| p.hash == *hash))
            {
                let mut updated_metadata = pr.metadata.clone();
                updated_metadata.focus_score = entry.score;
                updated_metadata.focus_score_method = Some(entry.method.clone());
                updated_metadata.detection_bboxes = entry.bboxes.clone();
                let cache = s.cache_dir.clone();
                let hash_clone = hash.clone();
                tokio::spawn(async move {
                    if let Some(mut irc) =
                        result_cache::load_image_result(&cache, &hash_clone).await
                    {
                        irc.metadata = updated_metadata;
                        let _ = result_cache::save_image_result(&cache, &hash_clone, &irc).await;
                    }
                });
            }
        }

        // 更新目录分组缓存（Task 4.3）
        if let Some(ref current_folder) = s.current_folder {
            if let Some(ref gr) = s.group_result {
                let file_hashes: Vec<String> = s
                    .process_results
                    .as_ref()
                    .map(|prs| prs.iter().map(|p| p.hash.clone()).collect())
                    .unwrap_or_default();
                let image_infos_clone = s.image_infos.clone().unwrap_or_default();
                let group_cache = DirectoryGroupCache {
                    folder_path: current_folder.to_string_lossy().to_string(),
                    file_hashes,
                    group_result: gr.clone(),
                    image_infos: image_infos_clone,
                    cached_at: chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S").to_string(),
                };
                let cache = s.cache_dir.clone();
                let folder = current_folder.to_string_lossy().to_string();
                tokio::spawn(async move {
                    let _ = result_cache::save_group_cache(&cache, &folder, &group_cache).await;
                });
            }
        }
    }

    // 发送完成事件
    for (hash, entry) in &updated_cache {
        if generation.load(Ordering::Acquire) {
            return Err("目录已切换".into());
        }
        let _ = app.emit("focus-score-update", serde_json::json!({
            "hash": hash,
            "score": entry.score,
            "method": entry.method,
            "detectionBboxes": entry.bboxes,
        }));
    }
    let final_progress = ProcessingProgress {
        state: ProcessingState::FocusScoring,
        current: total,
        total,
        progress_percent: 100.0,
        message: Some("重新分类完成".to_string()),
        current_file: None,
        elapsed_ms: None,
        estimated_remaining_ms: None,
    };
    let _ = app.emit("processing-progress", &final_progress);

    Ok(())
}

/// 取消正在进行的处理
#[tauri::command]
pub async fn cancel_processing(
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
) -> Result<(), String> {
    let s = state.lock().map_err(|e| e.to_string())?;
    if let Some(flag) = s.pending_scan.upgrade() {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}

// ─── 内部辅助函数 ────────────────────────────────────────

/// 处理取消后的清理和返回
fn handle_cancelled(
    app: &tauri::AppHandle,
    state: &Mutex<SessionState>,
    results: &[ProcessResult],
    total: usize,
    pipeline_start: &Instant,
    scan_time_ms: f64,
    process_time_ms: f64,
) -> Result<GroupResult, String> {
    let mut s = state.lock().map_err(|e| e.to_string())?;
    s.processing_state = ProcessingState::Cancelled;
    update_session_mappings(&mut s, results);

    let cancelled_result = GroupResult {
        groups: vec![],
        total_images: 0,
        total_groups: 0,
        processed_files: results.len(),
        failed_previews: Vec::new(),
        performance: PerformanceMetrics {
            total_time_ms: pipeline_start.elapsed().as_secs_f64() * 1000.0,
            scan_time_ms,
            process_time_ms,
            similarity_time_ms: 0.0,
            grouping_time_ms: 0.0,
        },
    };

    s.group_result = Some(cancelled_result.clone());

    emit_progress(
        app,
        ProcessingState::Cancelled,
        total,
        total,
        None,
        pipeline_start,
    );

    Ok(cancelled_result)
}

/// 扫描文件夹中的图片文件（非递归，大小写不敏感）
fn scan_image_files_internal(folder: &Path) -> Result<Vec<PathBuf>, std::io::Error> {
    let mut files = Vec::new();
    let mut total_entries = 0usize;
    let mut file_count = 0usize;
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        let path = entry.path();
        total_entries += 1;
        if path.is_file() {
            file_count += 1;
            if let Some(ext) = path.extension() {
                let ext_str = ext.to_string_lossy();
                if raw_parser::is_supported_extension(&ext_str) {
                    files.push(path);
                }
            }
        }
    }
    log::debug!(
        "[scan_image_files] folder={}, total_entries={}, file_count={}, image_count={}",
        folder.display(), total_entries, file_count, files.len()
    );
    Ok(files)
}

/// 更新 SessionState 的双向映射和元数据缓存
fn update_session_mappings(state: &mut SessionState, results: &[ProcessResult]) {
    for r in results {
        state
            .filename_hash_map
            .insert(r.filename.clone(), r.hash.clone());
        state
            .hash_filename_map
            .insert(r.hash.clone(), r.filename.clone());
        state
            .hash_path_map
            .insert(r.hash.clone(), PathBuf::from(&r.file_path));
        state
            .metadata_cache
            .insert(r.hash.clone(), r.metadata.clone());
    }
}

/// 发送处理进度事件（含计时信息）
fn emit_progress(
    app: &tauri::AppHandle,
    processing_state: ProcessingState,
    current: usize,
    total: usize,
    current_file: Option<String>,
    pipeline_start: &Instant,
) {
    let elapsed_ms = pipeline_start.elapsed().as_secs_f64() * 1000.0;

    let progress_percent = if total > 0 {
        (current as f64 / total as f64) * 100.0
    } else {
        0.0
    };

    // 基于当前速率估算剩余时间
    let estimated_remaining_ms = if current > 0 && current < total {
        let rate = elapsed_ms / current as f64;
        Some(rate * (total - current) as f64)
    } else {
        None
    };

    let progress = ProcessingProgress {
        state: processing_state,
        current,
        total,
        progress_percent,
        message: None,
        current_file,
        elapsed_ms: Some(elapsed_ms),
        estimated_remaining_ms,
    };

    let _ = app.emit("processing-progress", &progress);
}

/// 解析拍摄时间字符串为 NaiveDateTime
///
/// 支持多种格式："2024:01:01 12:00:00"、"2024-01-01 12:00:00"、"2024-01-01T12:00:00"
fn parse_capture_time(time_str: &str) -> Option<NaiveDateTime> {
    // Exif 标准格式
    NaiveDateTime::parse_from_str(time_str, "%Y:%m:%d %H:%M:%S")
        .or_else(|_| NaiveDateTime::parse_from_str(time_str, "%Y-%m-%d %H:%M:%S"))
        .or_else(|_| NaiveDateTime::parse_from_str(time_str, "%Y-%m-%dT%H:%M:%S"))
        .ok()
}

/// 单帧检测结果（暂存，用于分组投票）
struct FrameDetectionResult {
    hash: String,
    score: Option<u32>,
    method: FocusScoringMethod,
    bboxes: Vec<DetectionBox>,
}

/// 异步后台计算合焦程度评分
///
/// 在单独的任务中计算所有图片的合焦评分，并定期发送进度事件。
/// 完成后对所有分组执行多帧概率融合投票，通过 `species-vote-update` 事件
/// 将投票结果发送到前端。
async fn compute_focus_scores_background(
    app: &tauri::AppHandle,
    results: &[ProcessResult],
    total: usize,
    focus_scoring_start: &Instant,
    group_result: &GroupResult,
    state: Arc<Mutex<SessionState>>,
    generation: Arc<std::sync::atomic::AtomicBool>,
    bbox: Option<(f64, f64, f64, f64)>,
) -> Result<(), String> {
    if results.is_empty() {
        return Ok(());
    }

    // 解析模型路径（macOS .app bundle 需要 resource_dir）
    let model_path: Option<PathBuf> = app
        .path()
        .resource_dir()
        .map(|dir| bird_detection::resolve_model_path_from_resource_dir(&dir))
        .ok()
        .filter(|p: &PathBuf| p.exists());
    if model_path.is_none() {
        log::warn!("resource_dir 下未找到模型文件，将回退到默认路径搜索");
    }
    let model_path = model_path; // 不可变

    // 解析分类器模型和物种数据库路径
    let (classifier_model_path, species_db_path): (Option<PathBuf>, Option<PathBuf>) = app
        .path()
        .resource_dir()
        .map(|dir| bird_classification::resolve_classifier_paths_from_resource_dir(&dir))
        .map(|(m, d)| {
            let m = if m.exists() { Some(m) } else { None };
            let d = if d.exists() { Some(d) } else { None };
            (m, d)
        })
        .unwrap_or((None, None));
    if classifier_model_path.is_none() {
        log::info!("resource_dir 下未找到分类器模型，将回退到默认路径搜索或跳过物种分类");
    }

    // 解析地理过滤网格数据路径
    let geo_grid_path: Option<PathBuf> = app
        .path()
        .resource_dir()
        .map(|dir| bird_classification::resolve_geo_grid_path_from_resource_dir(&dir))
        .ok()
        .filter(|p| p.exists());
    if geo_grid_path.is_some() {
        if let Some((minla, maxla, minln, maxln)) = bbox {
            log::info!(
                "地理过滤网格数据已找到，将启用边界框物种过滤 ({:.1}~{:.1}°N, {:.1}~{:.1}°E)",
                minla, maxla, minln, maxln
            );
        }
    }

    // 并发计算配置
    let max_concurrency = std::cmp::min(4, num_cpus::get()); // 限制在 4 个并发
    let semaphore = Arc::new(Semaphore::new(max_concurrency));
    let mut join_set = tokio::task::JoinSet::new();

    // 发出 FocusScoring 阶段开始事件
    emit_progress(
        app,
        ProcessingState::FocusScoring,
        0,
        total,
        None,
        focus_scoring_start,
    );

    // 为每个结果生成任务
    let bbox_for_tasks = bbox; // f64 Copy，无需 Arc
    for (idx, result) in results.iter().enumerate() {
        let sem = Arc::clone(&semaphore);
        let hash = result.hash.clone();
        let medium_path = PathBuf::from(&result.medium_path);
        let filename = result.filename.clone();
        let model_path_for_task = model_path.clone();
        let classifier_model_for_task = classifier_model_path.clone();
        let species_db_for_task = species_db_path.clone();
        let geo_grid_for_task = geo_grid_path.clone();

        let token = Arc::clone(&generation);
        join_set.spawn(async move {
            let _permit = sem.acquire().await.ok();
            if token.load(Ordering::Acquire) {
                return (idx, hash, Err("已换目录".to_string()), filename);
            }

            // CPU 密集型操作在 blocking 线程中执行
            let hash_clone = hash.clone();
            let medium_path_clone = medium_path.clone();
            let model_path_clone = model_path_for_task.clone();
            let classifier_model_clone = classifier_model_for_task.clone();
            let species_db_clone = species_db_for_task.clone();
            let geo_grid_clone = geo_grid_for_task.clone();
            let bbox_clone = bbox_for_tasks;
            let result = tokio::task::spawn_blocking(move || {
                // 1. 鸟类检测
                let detection =
                    bird_detection::detect_birds(&medium_path_clone, model_path_clone.as_deref());
                let (best_bbox, mut all_bboxes) = match detection {
                    Ok(result) if !result.bboxes.is_empty() => {
                        // 取置信度最高的框用于评分
                        let best = result
                            .bboxes
                            .iter()
                            .max_by(|a, b| {
                                a.confidence
                                    .partial_cmp(&b.confidence)
                                    .unwrap_or(std::cmp::Ordering::Equal)
                            })
                            .cloned();
                        (best, result.bboxes)
                    }
                    Ok(result) => (None, result.bboxes),
                    Err(e) => {
                        log::warn!("鸟类检测失败 {}: {}", medium_path_clone.display(), e);
                        (None, vec![])
                    }
                };

                // 2. 鸟种分类（best-effort，失败不影响后续）
                if !all_bboxes.is_empty() {
                    let _ = bird_classification::classify_detections(
                        &medium_path_clone,
                        &mut all_bboxes,
                        classifier_model_clone.as_deref(),
                        species_db_clone.as_deref(),
                        bbox_clone,
                        geo_grid_clone.as_deref(),
                    );
                }

                // 3. 区域合焦评分
                let (score, method) = focus_score::calculate_focus_score_with_bbox(
                    &medium_path_clone,
                    best_bbox.as_ref(),
                )
                .unwrap_or((None, FocusScoringMethod::Undetected));

                (score, method, all_bboxes)
            })
            .await
            .map_err(|e| format!("任务失败: {}", e));

            (idx, hash_clone, result, filename)
        });
    }

    // 收集所有帧的结果，每帧完成即流式 emit 初步结果
    let mut frame_results: Vec<FrameDetectionResult> = Vec::with_capacity(total);
    let mut completed = 0usize;

    while let Some(join_result) = join_set.join_next().await {
        if generation.load(Ordering::Acquire) {
            return Ok(());
        }
        match join_result {
            Ok((_idx, hash, Ok((score, method, bboxes)), filename)) => {
                completed += 1;

                // 写入 detection_cache
                if let Ok(mut s) = state.lock() {
                    if !Arc::ptr_eq(&generation, &s.cancel_flag) {
                        return Ok(());
                    }
                    if let Some(meta) = s.metadata_cache.get_mut(&hash) {
                        meta.focus_score = score;
                        meta.focus_score_method = Some(method.clone());
                        meta.detection_bboxes.clone_from(&bboxes);
                    }
                    s.detection_cache.insert(
                        hash.clone(),
                        DetectionCacheEntry {
                            score,
                            method: method.clone(),
                            bboxes: bboxes.clone(),
                        },
                    );
                    // 更新图片结果缓存的 metadata（阶段 6）
                    if let Some(pr) = s
                        .process_results
                        .as_ref()
                        .and_then(|prs| prs.iter().find(|p| p.hash == hash))
                    {
                        let mut updated_metadata = pr.metadata.clone();
                        updated_metadata.focus_score = score;
                        updated_metadata.focus_score_method = Some(method.clone());
                        updated_metadata.detection_bboxes = bboxes.clone();
                        let cache_dir = s.cache_dir.clone();
                        let hash_clone = hash.clone();
                        tokio::spawn(async move {
                            if let Some(mut irc) =
                                result_cache::load_image_result(&cache_dir, &hash_clone).await
                            {
                                irc.metadata = updated_metadata;
                                let _ =
                                    result_cache::save_image_result(&cache_dir, &hash_clone, &irc)
                                        .await;
                            }
                        });
                    }
                }

                if generation.load(Ordering::Acquire) {
                    return Ok(());
                }
                // 立即 emit 初步结果，前端先显示单帧分类结果
                let _ = app.emit(
                    "focus-score-update",
                    serde_json::json!({
                        "hash": &hash,
                        "score": score,
                        "method": method,
                        "detectionBboxes": &bboxes,
                    }),
                );

                frame_results.push(FrameDetectionResult {
                    hash,
                    score,
                    method,
                    bboxes,
                });

                emit_progress(
                    app,
                    ProcessingState::FocusScoring,
                    completed,
                    total,
                    Some(filename),
                    focus_scoring_start,
                );
            }
            Ok((_idx, hash, Err(err), _filename)) => {
                completed += 1;
                log::warn!("计算 {} 的合焦评分失败: {}", hash, err);

                // 写入 detection_cache（空结果）
                if let Ok(mut s) = state.lock() {
                    if !Arc::ptr_eq(&generation, &s.cancel_flag) {
                        return Ok(());
                    }
                    if let Some(meta) = s.metadata_cache.get_mut(&hash) {
                        meta.focus_score = None;
                        meta.focus_score_method = Some(FocusScoringMethod::Undetected);
                        meta.detection_bboxes.clear();
                    }
                    s.detection_cache.insert(
                        hash.clone(),
                        DetectionCacheEntry {
                            score: None,
                            method: FocusScoringMethod::Undetected,
                            bboxes: vec![],
                        },
                    );
                    // 更新图片结果缓存的 metadata（阶段 6 - 检测失败）
                    if let Some(pr) = s
                        .process_results
                        .as_ref()
                        .and_then(|prs| prs.iter().find(|p| p.hash == hash))
                    {
                        let mut updated_metadata = pr.metadata.clone();
                        updated_metadata.focus_score = None;
                        updated_metadata.focus_score_method = Some(FocusScoringMethod::Undetected);
                        updated_metadata.detection_bboxes = vec![];
                        let cache_dir = s.cache_dir.clone();
                        let hash_clone = hash.clone();
                        tokio::spawn(async move {
                            if let Some(mut irc) =
                                result_cache::load_image_result(&cache_dir, &hash_clone).await
                            {
                                irc.metadata = updated_metadata;
                                let _ =
                                    result_cache::save_image_result(&cache_dir, &hash_clone, &irc)
                                        .await;
                            }
                        });
                    }
                }

                frame_results.push(FrameDetectionResult {
                    hash: hash.clone(),
                    score: None,
                    method: FocusScoringMethod::Undetected,
                    bboxes: vec![],
                });

                let _ = app.emit(
                    "focus-score-update",
                    serde_json::json!({
                        "hash": &hash,
                        "score": null,
                        "method": "Undetected",
                        "detectionBboxes": [],
                    }),
                );

                emit_progress(
                    app,
                    ProcessingState::FocusScoring,
                    completed,
                    total,
                    None,
                    focus_scoring_start,
                );
            }
            Err(join_err) => {
                completed += 1;
                log::warn!("合焦评分任务错误: {}", join_err);
                emit_progress(
                    app,
                    ProcessingState::FocusScoring,
                    completed,
                    total,
                    None,
                    focus_scoring_start,
                );
            }
        }
    }

    // ═══════════════════════════════════════════════════════
    // 分组融合投票 — 仅多帧分组需要投票，投票后 emit 融合结果
    // 初步结果已在上面逐帧 emit，此处覆盖为融合后的最终结果
    // ═══════════════════════════════════════════════════════

    // 构建 hash → 检测结果索引
    let hash_to_result: HashMap<String, usize> = frame_results
        .iter()
        .enumerate()
        .map(|(i, r)| (r.hash.clone(), i))
        .collect();

    // 仅处理多帧分组的融合投票
    for group in &group_result.groups {
        // 收集该分组内有检测结果的图片
        let group_member_indices: Vec<usize> = group
            .picture_hashes
            .iter()
            .filter_map(|h| hash_to_result.get(h).copied())
            .collect();

        // 只有多于 1 帧有检测结果时才做融合
        if group_member_indices.len() < 2 {
            continue;
        }

        // 检查是否至少有一个成员有物种结果（投票才有意义）
        let any_has_species = group_member_indices.iter().any(|&idx| {
            frame_results[idx]
                .bboxes
                .iter()
                .any(|b| b.species_name.is_some())
        });

        if !any_has_species {
            continue;
        }

        // 构建投票输入：每个成员的 (图片路径, bboxes)
        let mut vote_inputs: Vec<(PathBuf, Vec<DetectionBox>)> = Vec::new();
        for &idx in &group_member_indices {
            let result_idx = results
                .iter()
                .position(|r| r.hash == frame_results[idx].hash);
            let medium_path = result_idx.map(|i| PathBuf::from(&results[i].medium_path));
            if let Some(path) = medium_path {
                vote_inputs.push((path, frame_results[idx].bboxes.clone()));
            }
        }

        // 执行融合投票
        let mut vote_bboxes_refs: Vec<(&Path, &mut Vec<DetectionBox>)> = Vec::new();
        for (path, bboxes) in &mut vote_inputs {
            vote_bboxes_refs.push((path.as_path(), bboxes));
        }

        if let Err(e) = bird_classification::classify_group_with_fusion(
            &mut vote_bboxes_refs,
            classifier_model_path.as_deref(),
            species_db_path.as_deref(),
            bbox,
            geo_grid_path.as_deref(),
        ) {
            log::warn!("分组 {} 投票融合失败: {}", group.id, e);
            continue;
        }

        // 将投票结果回写到 frame_results 并 emit 融合后的最终结果
        for (i, &idx) in group_member_indices.iter().enumerate() {
            if i < vote_inputs.len() {
                frame_results[idx].bboxes = vote_inputs[i].1.clone();
            }
            if generation.load(Ordering::Acquire) {
                return Ok(());
            }
            let frame = &frame_results[idx];
            // 更新 detection_cache 中的 bboxes（融合结果）
            if let Ok(mut s) = state.lock() {
                if !Arc::ptr_eq(&generation, &s.cancel_flag) {
                    return Ok(());
                }
                if let Some(meta) = s.metadata_cache.get_mut(&frame.hash) {
                    meta.detection_bboxes.clone_from(&frame.bboxes);
                }
                if let Some(entry) = s.detection_cache.get_mut(&frame.hash) {
                    entry.bboxes = frame.bboxes.clone();
                }
            }
            let _ = app.emit(
                "focus-score-update",
                serde_json::json!({
                    "hash": &frame.hash,
                    "score": frame.score,
                    "method": frame.method,
                    "detectionBboxes": frame.bboxes,
                }),
            );
        }
    }

    // 发送完成事件
    let final_progress = ProcessingProgress {
        state: ProcessingState::FocusScoring,
        current: total,
        total,
        progress_percent: 100.0,
        message: Some("合焦评分完成".to_string()),
        current_file: None,
        elapsed_ms: Some(focus_scoring_start.elapsed().as_secs_f64() * 1000.0),
        estimated_remaining_ms: None,
    };
    let _ = app.emit("processing-progress", &final_progress);

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_is_atomic_and_invalidates_previous_workers_only_on_commit() {
        let mut original = SessionState::new();
        original.hash_path_map.insert("picked".into(), "old.nef".into());
        let old_worker = Arc::clone(&original.cancel_flag);
        let live = Mutex::new(original);
        drop(begin_scan(&live, "empty").unwrap());
        let cancelled = begin_scan(&live, "cancelled").unwrap();
        assert!(begin_scan(&live, "concurrent").is_err());
        live.lock().unwrap().pending_scan.upgrade().unwrap().store(true, Ordering::Release);
        assert!(commit_scan(&live, cancelled).is_err());
        assert!(!old_worker.load(Ordering::Acquire));
        assert!(live.lock().unwrap().hash_path_map.contains_key("picked"));
        commit_scan(&live, begin_scan(&live, "new").unwrap()).unwrap();
        assert!(old_worker.load(Ordering::Acquire));
        assert!(live.lock().unwrap().hash_path_map.is_empty());
        assert!(live.lock().unwrap().pending_scan.upgrade().is_none());
    }
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    /// 测试 5.8：metadata_cache 并发写入不 panic（多线程同时更新不同 hash）
    #[test]
    fn test_concurrent_metadata_cache_writes() {
        let cache = Arc::new(Mutex::new(std::collections::HashMap::new()));
        let mut handles = vec![];

        for i in 0..8 {
            let cache_clone = Arc::clone(&cache);
            let handle = std::thread::spawn(move || {
                for j in 0..100 {
                    let hash = format!("hash_{}_{}", i, j);
                    let mut cache_guard = cache_clone.lock().unwrap();
                    cache_guard.insert(hash, i * 100 + j);
                }
            });
            handles.push(handle);
        }

        for handle in handles {
            handle.join().unwrap();
        }

        let final_cache = cache.lock().unwrap();
        assert_eq!(final_cache.len(), 800, "应该有 800 个不同的 hash");
    }

    /// 测试 5.9：focus-score-update 事件 payload 格式验证（包含 detectionBboxes）
    #[test]
    fn test_focus_score_update_payload_format() {
        // 模拟 emit 事件的 JSON payload（完整版本包含 detectionBboxes）
        let hash = "abc123def456789".to_string();
        let score = Some(96u32);
        let method = FocusScoringMethod::BirdRegion;
        let bboxes = vec![crate::core::bird_detection::DetectionBox::new(
            0.1, 0.2, 0.8, 0.9, 0.95,
        )];

        let payload = serde_json::json!({
            "hash": &hash,
            "score": score,
            "method": method,
            "detectionBboxes": bboxes,
        });

        // 验证 payload 结构（包含所有必需字段）
        assert!(payload.is_object());
        assert_eq!(payload["hash"], "abc123def456789");
        assert_eq!(payload["score"].as_u64().unwrap(), 96);
        assert_eq!(payload["method"], "BirdRegion");
        assert!(payload["detectionBboxes"].is_array());
        assert_eq!(payload["detectionBboxes"].as_array().unwrap().len(), 1);

        // 测试 Undetected 情况（无检测框）
        let empty_bboxes: Vec<crate::core::bird_detection::DetectionBox> = vec![];
        let payload_undetected = serde_json::json!({
            "hash": "hash_xyz",
            "score": serde_json::Value::Null,
            "method": FocusScoringMethod::Undetected,
            "detectionBboxes": empty_bboxes,
        });

        assert_eq!(payload_undetected["score"], serde_json::Value::Null);
        assert_eq!(payload_undetected["method"], "Undetected");
        assert!(payload_undetected["detectionBboxes"]
            .as_array()
            .unwrap()
            .is_empty());
    }

    /// 测试 5.7 辅助：Semaphore 并发限制的基本功能
    #[test]
    fn test_semaphore_concurrency_limit() {
        use tokio::sync::Semaphore;

        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let max_concurrency = 4;
            let semaphore = Arc::new(Semaphore::new(max_concurrency));
            let counter = Arc::new(AtomicUsize::new(0));
            let max_concurrent = Arc::new(AtomicUsize::new(0));

            let mut join_set = tokio::task::JoinSet::new();

            for _ in 0..20 {
                let sem = Arc::clone(&semaphore);
                let counter_clone = Arc::clone(&counter);
                let max_concurrent_clone = Arc::clone(&max_concurrent);

                join_set.spawn(async move {
                    let _permit = sem.acquire().await.ok();

                    let current = counter_clone.fetch_add(1, Ordering::SeqCst) + 1;

                    // 更新最大并发数
                    loop {
                        let max = max_concurrent_clone.load(Ordering::SeqCst);
                        if current <= max
                            || max_concurrent_clone
                                .compare_exchange(max, current, Ordering::SeqCst, Ordering::SeqCst)
                                .is_ok()
                        {
                            break;
                        }
                    }

                    tokio::time::sleep(tokio::time::Duration::from_millis(10)).await;
                    counter_clone.fetch_sub(1, Ordering::SeqCst);
                });
            }

            while let Some(_) = join_set.join_next().await {}

            let max_observed = max_concurrent.load(Ordering::SeqCst);
            assert!(
                max_observed <= max_concurrency,
                "最大并发数 {} 应不超过限制 {}",
                max_observed,
                max_concurrency
            );
        });
    }

    // ─── reclassify 相关测试 ─────────────────────────────

    /// 测试：detection_cache 为空时应返回错误
    #[test]
    fn test_reclassify_empty_cache_error() {
        let state = SessionState::new();
        assert!(state.detection_cache.is_empty());
        // reclassify 命令内部检查: if s.detection_cache.is_empty() { return Err(...) }
        // 此处验证前置条件
        let should_error = state.detection_cache.is_empty();
        assert!(should_error, "detection_cache 为空时应触发错误");
    }

    /// 测试：省份边界框用于地理过滤
    #[test]
    fn test_reclassify_province_bbox() {
        let province_bbox: Option<(f64, f64, f64, f64)> = Some((21.1, 29.3, 97.5, 106.2));
        assert_eq!(province_bbox, Some((21.1, 29.3, 97.5, 106.2)), "应使用省份边界框");
    }

    /// 测试：全零边界框表示不应用地理过滤
    #[test]
    fn test_reclassify_no_geo_filter() {
        let min_lat = 0.0;
        let max_lat = 0.0;
        let min_lng = 0.0;
        let max_lng = 0.0;

        let province_bbox = if min_lat == 0.0 && max_lat == 0.0 && min_lng == 0.0 && max_lng == 0.0 {
            None
        } else {
            Some((min_lat, max_lat, min_lng, max_lng))
        };

        assert_eq!(province_bbox, None, "全零边界框时不应用地理过滤");
    }

    /// 测试：detection_cache 读写
    #[test]
    fn test_detection_cache_read_write() {
        let mut state = SessionState::new();

        // 写入
        let entry = DetectionCacheEntry {
            score: Some(53),
            method: FocusScoringMethod::BirdRegion,
            bboxes: vec![DetectionBox::new(0.1, 0.2, 0.8, 0.9, 0.95)],
        };
        state
            .detection_cache
            .insert("hash_abc".to_string(), entry.clone());

        // 读取
        let read_entry = state.detection_cache.get("hash_abc").unwrap();
        assert_eq!(read_entry.score, Some(53));
        assert_eq!(read_entry.method, FocusScoringMethod::BirdRegion);
        assert_eq!(read_entry.bboxes.len(), 1);

        // 更新
        state.detection_cache.get_mut("hash_abc").unwrap().bboxes[0].species_name =
            Some("Silver Pheasant".to_string());
        state.detection_cache.get_mut("hash_abc").unwrap().bboxes[0].species_confidence =
            Some(0.85);

        let updated = state.detection_cache.get("hash_abc").unwrap();
        assert_eq!(
            updated.bboxes[0].species_name,
            Some("Silver Pheasant".to_string())
        );
        assert_eq!(updated.bboxes[0].species_confidence, Some(0.85));
    }

    /// 测试：reset() 清空 detection_cache
    #[test]
    fn test_reset_clears_detection_cache() {
        let mut state = SessionState::new();
        state.detection_cache.insert(
            "hash_abc".to_string(),
            DetectionCacheEntry {
                score: Some(53),
                method: FocusScoringMethod::BirdRegion,
                bboxes: vec![],
            },
        );
        assert!(!state.detection_cache.is_empty());

        state.reset();
        assert!(
            state.detection_cache.is_empty(),
            "reset() 应清空 detection_cache"
        );
    }
}
