#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod library;
mod presence;
mod store;

use std::{fs, path::PathBuf, sync::mpsc::Sender, sync::Mutex};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

type App = tauri::AppHandle;
type Result<T> = std::result::Result<T, String>;
const MAX_IMPORT: u64 = 20 * 1024 * 1024;

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}
fn data_dir(app: &App) -> Result<PathBuf> {
    app.path().app_data_dir().map_err(text)
}
fn root(app: &App) -> Result<PathBuf> {
    Ok(data_dir(app)?.join("library"))
}

// Commands that write are not async: they run one at a time, so two saves never share a temp file.

#[tauri::command]
fn list(app: App) -> Result<Vec<library::Project>> {
    Ok(library::list(&root(&app)?))
}
#[tauri::command]
fn open(app: App, project: &str, script: &str) -> Result<library::Opened> {
    library::open(&root(&app)?, project, script)
}
#[tauri::command]
fn create(app: App, project: &str, script: &str, data: &str) -> Result<u64> {
    library::create(&root(&app)?, project, script, data)
}

#[derive(serde::Serialize)]
struct Saved {
    modified: u64,
    /// the second copy failed; the main save did not
    warning: Option<String>,
}

#[tauri::command]
fn save(app: App, project: &str, script: &str, data: &str, expected: Option<u64>) -> Result<Saved> {
    let modified = library::save(&root(&app)?, project, script, data, expected)?;
    let warning = backup_folder(&app).and_then(|dir| {
        library::script_path(&dir, project, script)
            .and_then(|path| store::save(&path, data).map_err(text))
            .err()
            .map(|e| format!("The backup copy failed: {e}"))
    });
    Ok(Saved { modified, warning })
}

#[tauri::command]
fn rename(app: App, project: &str, script: Option<String>, to: &str) -> Result<()> {
    library::rename(&root(&app)?, project, script.as_deref(), to)
}
#[tauri::command]
fn archive(app: App, project: &str, archived: bool) -> Result<()> {
    library::archive(&root(&app)?, project, archived)
}
#[tauri::command]
fn remove(app: App, project: &str, script: Option<String>, archived: bool) -> Result<()> {
    trash::delete(library::target(&root(&app)?, project, script.as_deref(), archived)?).map_err(text)
}
#[tauri::command]
fn search(app: App, query: &str) -> Result<Vec<(String, String)>> {
    Ok(library::search(&root(&app)?, query))
}
#[tauri::command]
fn snapshot(app: App, project: &str, script: &str, data: &str, label: &str) -> Result<()> {
    library::snapshot(&root(&app)?, project, script, data, label)
}
#[tauri::command]
fn snapshots(app: App, project: &str, script: &str) -> Result<Vec<library::Snapshot>> {
    library::snapshots(&root(&app)?, project, script)
}
#[tauri::command]
fn read_snapshot(app: App, project: &str, script: &str, id: &str) -> Result<String> {
    library::read_snapshot(&root(&app)?, project, script, id)
}

/// The single script of the first release, so it can be brought into the library.
#[tauri::command]
fn legacy(app: App) -> Result<Option<String>> {
    store::load(&data_dir(&app)?.join("script.json")).map_err(text)
}

#[tauri::command]
fn settings_load(app: App) -> Result<Option<String>> {
    store::load(&data_dir(&app)?.join("settings.json")).map_err(text)
}
#[tauri::command]
fn settings_save(app: App, data: &str) -> Result<()> {
    store::save(&data_dir(&app)?.join("settings.json"), data).map_err(text)
}

// the backup folder is only ever chosen in a system dialog, never passed in by the UI
fn backup_folder(app: &App) -> Option<PathBuf> {
    let saved = store::load(&data_dir(app).ok()?.join("backup.txt")).ok()??;
    (!saved.is_empty()).then(|| PathBuf::from(saved))
}
#[tauri::command]
fn backup_get(app: App) -> Option<String> {
    backup_folder(&app).map(|p| p.display().to_string())
}
#[tauri::command]
async fn backup_choose(app: App, window: tauri::WebviewWindow, off: bool) -> Result<Option<String>> {
    let chosen = if off {
        String::new()
    } else {
        let Some(folder) = app.dialog().file().set_parent(&window).blocking_pick_folder() else { return Ok(backup_get(app)) };
        folder.into_path().map_err(text)?.display().to_string()
    };
    store::save(&data_dir(&app)?.join("backup.txt"), &chosen).map_err(text)?;
    Ok((!chosen.is_empty()).then_some(chosen))
}

/// Writes wherever the writer picks in the system's save dialog.
#[tauri::command]
async fn export(app: App, window: tauri::WebviewWindow, name: &str, extension: &str, bytes: Vec<u8>) -> Result<Option<String>> {
    let Some(file) = app
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(format!("{name}.{extension}"))
        .add_filter(extension.to_uppercase(), &[extension])
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = file.into_path().map_err(text)?;
    fs::write(&path, bytes).map_err(text)?;
    Ok(Some(path.display().to_string()))
}

#[derive(serde::Serialize)]
struct Imported {
    name: String,
    extension: String,
    data: String,
}

#[tauri::command]
async fn import(app: App, window: tauri::WebviewWindow) -> Result<Option<Imported>> {
    let Some(file) = app
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Screenplays", &["fountain", "fdx", "kwr", "json", "txt", "spmd"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = file.into_path().map_err(text)?;
    if fs::metadata(&path).map_err(text)?.len() > MAX_IMPORT {
        return Err("That file is larger than 20 MB".into());
    }
    let part = |s: Option<&std::ffi::OsStr>| s.map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(Some(Imported {
        name: part(path.file_stem()),
        extension: part(path.extension()).to_lowercase(),
        data: fs::read_to_string(&path).map_err(|_| "That file is not text (UTF-8)".to_string())?,
    }))
}

#[tauri::command]
fn print(window: tauri::WebviewWindow) -> Result<()> {
    window.print().map_err(text)
}

struct Presence(Mutex<Sender<presence::Lines>>);

#[tauri::command]
fn discord(state: tauri::State<Presence>, lines: presence::Lines) -> Result<()> {
    state.0.lock().map_err(text)?.send(lines).map_err(text)
}

fn main() {
    tauri::Builder::default()
        // two windows would overwrite each other's work
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(Presence(Mutex::new(presence::start())))
        .invoke_handler(tauri::generate_handler![
            list, open, create, save, rename, archive, remove, search, snapshot, snapshots, read_snapshot,
            legacy, settings_load, settings_save, backup_get, backup_choose, export, import, print, discord
        ])
        .run(tauri::generate_context!())
        .expect("error while running KinoWriter");
}
