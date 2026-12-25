use std::fs;
use std::path::PathBuf;
use tauri::Manager;

fn store_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("failed to create data dir: {e}"))?;
    Ok(dir.join("store.json"))
}

#[tauri::command]
fn wayditor_load_store(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = store_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let data = fs::read_to_string(&path).map_err(|e| format!("failed to read store: {e}"))?;
    Ok(Some(data))
}

#[tauri::command]
fn wayditor_save_store(app: tauri::AppHandle, payload: String) -> Result<(), String> {
    let path = store_path(&app)?;
    // write tmp + rename so a crash mid-save never leaves truncated json
    let tmp = path.with_extension("json.tmp");
    let bak = path.with_extension("json.bak");
    fs::write(&tmp, payload.as_bytes()).map_err(|e| format!("failed to write temp store: {e}"))?;
    if path.exists() {
        let _ = fs::copy(&path, &bak);
    }
    fs::rename(&tmp, &path).map_err(|e| format!("failed to commit store: {e}"))?;
    Ok(())
}

#[tauri::command]
fn wayditor_data_path(app: tauri::AppHandle) -> Result<String, String> {
    Ok(store_path(&app)?.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    builder
        .invoke_handler(tauri::generate_handler![
            wayditor_load_store,
            wayditor_save_store,
            wayditor_data_path
        ])
        .run(tauri::generate_context!())
        .expect("error while running wayditor");
}
