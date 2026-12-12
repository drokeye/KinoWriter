#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod store;

use tauri::Manager;

fn script_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("script.json"))
}

// not async: commands run one at a time, so two saves never share the temp file
#[tauri::command]
fn load(app: tauri::AppHandle) -> Result<Option<String>, String> {
    store::load(&script_path(&app)?).map_err(|e| e.to_string())
}

#[tauri::command]
fn save(app: tauri::AppHandle, data: String) -> Result<(), String> {
    store::save(&script_path(&app)?, &data).map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .invoke_handler(tauri::generate_handler![load, save])
        .run(tauri::generate_context!())
        .expect("error while running KinoWriter");
}
