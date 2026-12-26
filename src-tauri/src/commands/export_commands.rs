// ============================================================
// 导出命令
//
// - select_export_dir: 打开文件夹选择对话框
// - export_images: 批量复制 RAW 文件到目标目录
//   支持冲突重命名、进度推送、错误收集
// ============================================================

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::Serialize;
use tauri::{Emitter, Window};

use crate::state::SessionState;

// ─── 返回类型 ─────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub exported_count: usize,
    pub total_count: usize,
    pub target_dir: String,
    pub failed_files: Vec<String>,
    pub failed_hashes: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub current: usize,
    pub total: usize,
    pub current_file: Option<String>,
    pub elapsed_ms: f64,
}

// ─── select_export_dir ────────────────────────────────

#[tauri::command]
pub async fn select_export_dir(app: tauri::AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let dir = app
        .dialog()
        .file()
        .set_title("选择导出目录")
        .blocking_pick_folder();

    Ok(dir.map(|p| p.to_string()))
}

// ─── export_images ────────────────────────────────────

#[tauri::command]
pub async fn export_images(
    hashes: Vec<String>,
    target_dir: String,
    window: Window,
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
) -> Result<ExportResult, String> {
    let total = hashes.len();

    // 从 SessionState 获取 hash → 路径映射
    let hash_path_map: HashMap<String, PathBuf> = {
        let session = state
            .lock()
            .map_err(|e| format!("无法获取会话状态锁: {}", e))?;
        hashes
            .iter()
            .filter_map(|h| session.hash_path_map.get(h).map(|p| (h.clone(), p.clone())))
            .collect()
    };

    // 确保目标目录存在
    let target = PathBuf::from(&target_dir);
    tokio::fs::create_dir_all(&target)
        .await
        .map_err(|e| format!("无法创建目标目录: {}", e))?;

    let mut exported_count = 0usize;
    let mut failed_files: Vec<String> = Vec::new();
    let mut failed_hashes = Vec::new();
    let start = Instant::now();

    for (idx, hash) in hashes.iter().enumerate() {
        let src_path = match hash_path_map.get(hash) {
            Some(p) => p,
            None => {
                failed_hashes.push(hash.clone());
                failed_files.push(format!("hash {} 未找到源文件", hash));
                let _ = window.emit(
                    "export-progress",
                    ExportProgress {
                        current: idx + 1,
                        total,
                        current_file: None,
                        elapsed_ms: start.elapsed().as_millis() as f64,
                    },
                );
                continue;
            }
        };

        // 获取源文件名
        let file_name = src_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| {
                let ext = src_path
                    .extension()
                    .map(|e| format!(".{}", e.to_string_lossy()))
                    .unwrap_or_default();
                format!("{}{}", hash, ext)
            });

        match copy_unique(src_path, &target, &file_name).await {
            Ok(_) => {
                exported_count += 1;
            }
            Err(e) => {
                failed_hashes.push(hash.clone());
                failed_files.push(format!("{}: {}", file_name, e));
            }
        }

        let _ = window.emit(
            "export-progress",
            ExportProgress {
                current: idx + 1,
                total,
                current_file: Some(file_name),
                elapsed_ms: start.elapsed().as_millis() as f64,
            },
        );
    }

    state.lock().map_err(|e| e.to_string())?.last_export = Some(target);
    Ok(ExportResult {
        exported_count,
        total_count: total,
        target_dir,
        failed_files,
        failed_hashes,
    })
}

/// 只打开本会话实际导出的目录，不接受来自 WebView 的任意路径。
#[tauri::command]
pub fn open_export_folder(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<Mutex<SessionState>>>,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = state.lock().map_err(|e| e.to_string())?.last_export.clone()
        .filter(|path| path.is_dir()).ok_or("导出目录不可用")?;
    app.opener().open_path(dir.to_string_lossy().to_string(), None::<String>)
        .map_err(|e| e.to_string())
}

// ─── 辅助函数 ─────────────────────────────────────────

// Claim each destination atomically, even if two exports race for the same name.
async fn copy_unique(src: &Path, dir: &Path, file_name: &str) -> std::io::Result<()> {
    let mut input = tokio::fs::File::open(src).await?;
    for n in 0.. {
        let path = numbered_path(dir, file_name, n);
        let mut output = match tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .await
        {
            Ok(f) => f,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        };
        let result = async {
            use tokio::io::AsyncWriteExt;
            tokio::io::copy(&mut input, &mut output).await?;
            output.flush().await
        }
        .await;
        if result.is_err() {
            drop(output);
            let _ = tokio::fs::remove_file(&path).await;
        }
        return result;
    }
    unreachable!()
}

fn numbered_path(dir: &Path, file_name: &str, n: usize) -> PathBuf {
    if n == 0 {
        return dir.join(file_name);
    }
    let file = Path::new(file_name);
    let stem = file.file_stem().unwrap_or_default().to_string_lossy();
    let ext = file
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    dir.join(format!("{stem}_{n}{ext}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_resolve_conflict_no_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source");
        std::fs::write(&source, b"original").unwrap();
        copy_unique(&source, dir.path(), "IMG_001.nef")
            .await
            .unwrap();
        assert_eq!(
            std::fs::read(dir.path().join("IMG_001.nef")).unwrap(),
            b"original"
        );
    }

    #[tokio::test]
    async fn test_resolve_conflict_single() {
        let dir = tempfile::tempdir().unwrap();
        // 创建已存在的文件
        std::fs::write(dir.path().join("IMG_001.nef"), b"").unwrap();
        let source = dir.path().join("source");
        std::fs::write(&source, b"original").unwrap();
        copy_unique(&source, dir.path(), "IMG_001.nef")
            .await
            .unwrap();
        assert_eq!(
            std::fs::read(dir.path().join("IMG_001_1.nef")).unwrap(),
            b"original"
        );
    }

    #[tokio::test]
    async fn test_resolve_conflict_multiple() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("IMG_001.nef"), b"").unwrap();
        std::fs::write(dir.path().join("IMG_001_1.nef"), b"").unwrap();
        let source = dir.path().join("source");
        std::fs::write(&source, b"original").unwrap();
        copy_unique(&source, dir.path(), "IMG_001.nef")
            .await
            .unwrap();
        assert_eq!(
            std::fs::read(dir.path().join("IMG_001_2.nef")).unwrap(),
            b"original"
        );
    }

    #[tokio::test]
    async fn test_resolve_conflict_no_extension() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("README"), b"").unwrap();
        let source = dir.path().join("source");
        std::fs::write(&source, b"original").unwrap();
        copy_unique(&source, dir.path(), "README").await.unwrap();
        assert_eq!(
            std::fs::read(dir.path().join("README_1")).unwrap(),
            b"original"
        );
    }

    #[tokio::test]
    async fn concurrent_exports_do_not_overwrite_existing_files() {
        let dir = tempfile::tempdir().unwrap();
        let src = dir.path().join("bird.nef");
        std::fs::write(&src, b"never change").unwrap();
        let (first, second) = tokio::join!(
            copy_unique(&src, dir.path(), "bird.nef"),
            copy_unique(&src, dir.path(), "bird.nef")
        );
        first.unwrap();
        second.unwrap();
        for name in ["bird.nef", "bird_1.nef", "bird_2.nef"] {
            assert_eq!(
                std::fs::read(dir.path().join(name)).unwrap(),
                b"never change"
            );
        }
    }

    #[test]
    fn test_export_result_serialization() {
        let result = ExportResult {
            exported_count: 5,
            total_count: 7,
            target_dir: "/exports".into(),
            failed_hashes: vec!["failed-id".into()],
            failed_files: vec!["bad.nef: not found".into()],
        };
        let json = serde_json::to_value(&result).unwrap();
        assert_eq!(json["exportedCount"], 5);
        assert_eq!(json["totalCount"], 7);
        assert_eq!(json["targetDir"], "/exports");
        assert_eq!(json["failedHashes"][0], "failed-id");
        assert_eq!(json["failedFiles"][0], "bad.nef: not found");
    }
}
