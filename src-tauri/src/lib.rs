mod backend;

use backend::{ManagedBackend, ManagedBackendStatus};
use tauri::Manager;

#[tauri::command]
fn get_managed_backend_status(state: tauri::State<'_, ManagedBackend>) -> ManagedBackendStatus {
    state.status()
}

#[tauri::command]
fn restart_managed_backend(state: tauri::State<'_, ManagedBackend>) -> ManagedBackendStatus {
    state.restart()
}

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
            restart_managed_backend
        ])
        .build(tauri::generate_context!())
        .expect("error while building Clinical-OS Studio");

    app.run(|app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
            app_handle.state::<ManagedBackend>().shutdown();
        }
    });
}
