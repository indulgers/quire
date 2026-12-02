use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
};

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Part {
    Text {
        value: String,
    },
    File {
        name: String,
        mime: String,
        size: u64,
    },
}

#[derive(Serialize, Deserialize)]
pub struct Batch {
    id: uuid::Uuid,
    parts: Vec<Part>,
}

fn list(root: &Path) -> io::Result<Vec<Batch>> {
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut batches = Vec::new();
    for entry in entries {
        let entry = entry?;
        if let Ok(id) = entry.file_name().to_string_lossy().parse::<uuid::Uuid>() {
            let parts = serde_json::from_slice(&fs::read(entry.path().join("parts.json"))?)?;
            batches.push((entry.metadata()?.modified()?, Batch { id, parts }));
        }
    }
    batches.sort_by_key(|(time, batch)| (*time, batch.id));
    Ok(batches.into_iter().map(|(_, batch)| batch).collect())
}

fn chunk(root: &Path, id: uuid::Uuid, index: usize, offset: u64) -> io::Result<Vec<u8>> {
    let mut file = fs::File::open(root.join(id.to_string()).join(index.to_string()))?;
    file.seek(SeekFrom::Start(offset))?;
    let mut bytes = Vec::new();
    file.take(512 * 1024).read_to_end(&mut bytes)?;
    Ok(bytes)
}

#[cfg(mobile)]
fn root(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    // Android's Context.filesDir is dataDir/files. The intake needs no running WebView.
    #[cfg(target_os = "android")]
    let dir = app.path().data_dir().map(|p| p.join("files"));
    #[cfg(not(target_os = "android"))]
    let dir = app.path().app_data_dir();
    dir.map(|p| p.join("pending-shares"))
        .map_err(|e| e.to_string())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn take_pending_shares(app: tauri::AppHandle) -> Result<Vec<Batch>, String> {
    list(&root(&app)?).map_err(|e| e.to_string())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn read_share_file(
    app: tauri::AppHandle,
    id: uuid::Uuid,
    index: usize,
    offset: u64,
) -> Result<tauri::ipc::Response, String> {
    chunk(&root(&app)?, id, index, offset)
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

#[cfg(mobile)]
#[tauri::command]
pub async fn acknowledge_share(app: tauri::AppHandle, id: uuid::Uuid) -> Result<(), String> {
    fs::remove_dir_all(root(&app)?.join(id.to_string())).map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

#[cfg(target_os = "android")]
pub fn attach(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
}

#[cfg(target_os = "android")]
#[no_mangle]
pub extern "system" fn Java_app_quire_flow_MainActivity_notifyInbox(
    _env: *mut std::ffi::c_void,
    _activity: *mut std::ffi::c_void,
) {
    use tauri::Emitter;
    if let Some(app) = APP.get() {
        let _ = app.emit_to("main", "quire:capture", ());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_committed_shares_until_acknowledged() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("pending-shares");
        assert!(list(&root).unwrap().is_empty());
        let id: uuid::Uuid = "8707051f-f4c9-4852-b3d8-24404e790daa".parse().unwrap();
        let dir = root.join(id.to_string());
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("parts.json"), br#"[{"kind":"text","value":"idea"},{"kind":"file","name":"notes.pdf","mime":"application/pdf","size":5}]"#).unwrap();
        fs::write(dir.join("1"), b"bytes").unwrap();
        assert_eq!(list(&root).unwrap()[0].parts.len(), 2);
        assert_eq!(chunk(&root, id, 1, 2).unwrap(), b"tes");
        assert_eq!(list(&root).unwrap()[0].id, id);
        fs::remove_dir_all(dir).unwrap();
        assert!(list(&root).unwrap().is_empty());
    }
}
