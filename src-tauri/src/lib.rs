mod backend;

use backend::{ManagedBackend, ManagedBackendStatus};
use serde::Serialize;
use std::path::Path;
use tauri::Manager;

const MAX_DROPPED_FILE_BYTES: u64 = 50 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum DroppedPathInfo {
    Directory { path: String, name: String },
    File { path: String, name: String, bytes: Vec<u8> },
}

fn dropped_display_name(path: &Path, raw: &str) -> String {
    path.file_name().and_then(|n| n.to_str()).filter(|s| !s.is_empty()).unwrap_or(raw).to_string()
}

pub(crate) fn inspect_dropped_path_inner(raw_path: &str) -> Result<DroppedPathInfo, String> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err("拖入路径为空。".to_string());
    }
    let path = Path::new(trimmed);
    let meta = std::fs::metadata(path).map_err(|e| format!("无法访问拖入路径「{trimmed}」：{e}"))?;
    let name = dropped_display_name(path, trimmed);
    if meta.is_dir() {
        return Ok(DroppedPathInfo::Directory { path: trimmed.to_string(), name });
    }
    if meta.is_file() {
        if meta.len() > MAX_DROPPED_FILE_BYTES {
            return Err(format!("文件「{name}」超过 50 MiB 上限，无法作为观察附件读取。"));
        }
        let bytes = std::fs::read(path).map_err(|e| format!("读取文件「{name}」失败：{e}"))?;
        if bytes.len() as u64 > MAX_DROPPED_FILE_BYTES {
            return Err(format!("文件「{name}」超过 50 MiB 上限，无法作为观察附件读取。"));
        }
        return Ok(DroppedPathInfo::File { path: trimmed.to_string(), name, bytes });
    }
    Err(format!("暂不支持拖入特殊路径类型：「{name}」。"))
}

#[tauri::command]
fn get_managed_backend_status(state: tauri::State<'_, ManagedBackend>) -> ManagedBackendStatus { state.status() }

#[tauri::command]
fn restart_managed_backend(state: tauri::State<'_, ManagedBackend>) -> ManagedBackendStatus { state.restart() }

#[tauri::command]
async fn install_managed_backend(state: tauri::State<'_, ManagedBackend>) -> Result<ManagedBackendStatus, String> {
    let backend = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || backend.install_official_and_start())
        .await
        .map_err(|e| format!("安装任务异常中断：{e}"))
}

#[tauri::command]
fn use_local_backend_bin(state: tauri::State<'_, ManagedBackend>, path: String) -> ManagedBackendStatus {
    state.use_local_bin(&path)
}

#[tauri::command]
fn inspect_dropped_path(path: String) -> Result<DroppedPathInfo, String> { inspect_dropped_path_inner(&path) }

pub fn run() {
    let app = tauri::Builder::default()
        .manage(ManagedBackend::new())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.state::<ManagedBackend>().restart();
            #[cfg(target_os = "macos")]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title_bar_style(tauri::TitleBarStyle::Overlay);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_managed_backend_status,
            restart_managed_backend,
            install_managed_backend,
            use_local_backend_bin,
            inspect_dropped_path
        ])
        .build(tauri::generate_context!())
        .expect("error while building Clinical-OS Studio");
    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
            app_handle.state::<ManagedBackend>().shutdown();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inspects_directory_and_file_and_rejects_missing_or_empty() {
        assert!(inspect_dropped_path_inner("   ").is_err());
        let base = std::env::temp_dir().join(format!("clinical-os-drop-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).expect("create temp dir");
        let file_path = base.join("sample.txt");
        std::fs::write(&file_path, b"hello-clinical").expect("write temp file");

        let dir_info = inspect_dropped_path_inner(base.to_str().unwrap()).expect("inspect dir");
        match dir_info {
            DroppedPathInfo::Directory { name, .. } => {
                assert!(name.starts_with("clinical-os-drop-test-"));
            }
            other => panic!("expected directory, got {other:?}"),
        }

        let file_info = inspect_dropped_path_inner(file_path.to_str().unwrap()).expect("inspect file");
        match file_info {
            DroppedPathInfo::File { name, bytes, .. } => {
                assert_eq!(name, "sample.txt");
                assert_eq!(bytes, b"hello-clinical");
            }
            other => panic!("expected file, got {other:?}"),
        }

        let missing = base.join("missing.bin");
        assert!(inspect_dropped_path_inner(missing.to_str().unwrap()).is_err());
        let _ = std::fs::remove_dir_all(&base);
    }
}
