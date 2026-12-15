use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    borrow::Cow,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager,
};

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(target_os = "android")]
    let dir = app
        .path()
        .app_cache_dir()
        .map(|dir| dir.join("quire-share"));
    // Linux system temp directories are shared between users.
    #[cfg(target_os = "linux")]
    let dir = app
        .path()
        .app_cache_dir()
        .map(|dir| dir.join("quire-preview"));
    #[cfg(not(any(target_os = "android", target_os = "linux")))]
    let dir = app.path().temp_dir().map(|dir| dir.join("quire-preview"));
    dir.map_err(|e| e.to_string())
}

fn safe_name(name: &str) -> String {
    let leaf = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = leaf
        .chars()
        .filter(|c| !c.is_control() && !"<>:\"|?*".contains(*c))
        .collect();
    let cleaned = cleaned
        .trim()
        .trim_end_matches([' ', '.'])
        .replace("..", "_");
    let cleaned = cleaned.as_str();
    if cleaned.is_empty() {
        return "attachment".into();
    }
    let (stem, extension) = cleaned
        .rsplit_once('.')
        .filter(|(_, ext)| ext.len() <= 32)
        .unwrap_or((cleaned, ""));
    let mut stem: String = stem
        .chars()
        .scan(0, |n, c| {
            *n += c.len_utf8();
            (*n <= 200).then_some(c)
        })
        .collect();
    let first = stem
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    if matches!(
        first.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        first.strip_prefix(prefix).is_some_and(|n| {
            matches!(
                n,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    }) {
        stem.insert(0, '_');
    }
    if !extension.is_empty() {
        stem.push('.');
        stem.push_str(extension);
    }
    stem
}

fn save(dir: &Path, name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    fs::create_dir_all(dir)?;
    for entry in fs::read_dir(dir)?.flatten() {
        if entry.file_name().to_string_lossy().starts_with("item-")
            && entry.file_type().is_ok_and(|t| t.is_dir())
            && entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age > Duration::from_secs(86400))
        {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
    let mut builder = tempfile::Builder::new();
    builder.prefix("item-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    let folder = builder.tempdir_in(dir)?;
    let path = folder.path().join(safe_name(name));
    fs::write(&path, bytes)?;
    let _ = folder.keep();
    Ok(path)
}

pub fn stage(app: &AppHandle, request: &Request<'_>) -> Result<PathBuf, String> {
    let name = match request
        .headers()
        .get("x-quire-name")
        .and_then(|s| s.to_str().ok())
    {
        Some(header) => percent_encoding::percent_decode_str(header).decode_utf8_lossy(),
        None => match request.body() {
            // Named Tauri calls can also pass { filename, bytes }.
            InvokeBody::Json(value) => Cow::Borrowed(
                value
                    .get("filename")
                    .and_then(|v| v.as_str())
                    .ok_or("附件缺少文件名")?,
            ),
            _ => return Err("附件缺少文件名".into()),
        },
    };
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => Cow::Borrowed(bytes.as_slice()),
        InvokeBody::Json(value) => Cow::Owned(
            if let Some(data) = value.get("base64").and_then(|v| v.as_str()) {
                STANDARD.decode(data).map_err(|e| e.to_string())?
            } else {
                // Tauri can retry binary IPC over the JSON transport.
                serde_json::from_value::<Vec<u8>>(value.get("bytes").unwrap_or(value).clone())
                    .map_err(|e| e.to_string())?
            },
        ),
    };
    save(&directory(app)?, &name, &bytes).map_err(|e| e.to_string())
}

#[cfg(mobile)]
mod mobile {
    use super::*;
    use tauri::WebviewWindow;

    #[derive(Clone, Copy, serde::Serialize)]
    #[serde(rename_all = "lowercase")]
    #[repr(u8)]
    enum Action {
        Share,
        Open,
        Export,
    }

    #[cfg(target_os = "android")]
    pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
        tauri::plugin::Builder::new("quire-outgoing")
            .setup(|app, api| {
                app.manage(api.register_android_plugin("app.quire.flow", "OutgoingPlugin")?);
                Ok(())
            })
            .build()
    }

    #[cfg(target_os = "android")]
    async fn present(
        window: WebviewWindow,
        action: Action,
        path: Option<PathBuf>,
        mime: &str,
        title: &str,
        text: &str,
    ) -> Result<(), String> {
        window.state::<tauri::plugin::PluginHandle<tauri::Wry>>()
            .run_mobile_plugin_async("present", serde_json::json!({ "action": action, "path": path, "mime": mime, "title": title, "text": text }))
            .await.map_err(|e| e.to_string())
    }

    #[cfg(target_os = "ios")]
    async fn present(
        window: WebviewWindow,
        action: Action,
        path: Option<PathBuf>,
        _mime: &str,
        _title: &str,
        text: &str,
    ) -> Result<(), String> {
        use std::ffi::{c_char, c_void, CString};
        extern "C" {
            fn quire_present(
                controller: *mut c_void,
                path: *const c_char,
                text: *const c_char,
                action: u8,
            ) -> bool;
        }
        let path = CString::new(path.as_deref().and_then(Path::to_str).unwrap_or_default())
            .map_err(|e| e.to_string())?;
        let text = CString::new(text).map_err(|e| e.to_string())?;
        let (send, recv) = std::sync::mpsc::sync_channel(1);
        window
            .with_webview(move |view| {
                // Tauri supplies this UIViewController on the main thread. UIKit retains the items.
                let _ = send.send(unsafe {
                    quire_present(view.view_controller(), path.as_ptr(), text.as_ptr(), action as u8)
                });
            })
            .map_err(|e| e.to_string())?;
        match tauri::async_runtime::spawn_blocking(move || recv.recv()).await {
            Ok(Ok(true)) => Ok(()),
            _ => Err("系统分享面板无法打开".into()),
        }
    }

    async fn file(
        window: WebviewWindow,
        request: Request<'_>,
        action: Action,
    ) -> Result<(), String> {
        let path = stage(window.app_handle(), &request)?;
        let mime = request
            .headers()
            .get("x-quire-type")
            .and_then(|s| s.to_str().ok())
            .unwrap_or("application/octet-stream");
        let text = match (action, request.body()) {
            (Action::Share, InvokeBody::Json(value)) => {
                value.get("text").and_then(|v| v.as_str()).unwrap_or_default()
            }
            _ => "",
        };
        present(window, action, Some(path), mime, "", text).await
    }

    #[tauri::command]
    pub async fn open_temp_file(window: WebviewWindow, request: Request<'_>) -> Result<(), String> {
        file(window, request, Action::Open).await
    }
    #[tauri::command]
    pub async fn share_temp_file(
        window: WebviewWindow,
        request: Request<'_>,
    ) -> Result<(), String> {
        file(window, request, Action::Share).await
    }
    #[tauri::command]
    pub async fn export_temp_file(
        window: WebviewWindow,
        request: Request<'_>,
    ) -> Result<(), String> {
        file(window, request, Action::Export).await
    }

    #[tauri::command]
    pub async fn share_text(
        window: WebviewWindow,
        title: String,
        text: String,
    ) -> Result<(), String> {
        present(window, Action::Share, None, "", &title, &text).await
    }
}
#[cfg(mobile)]
pub use mobile::*;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stage_originals_privately_with_portable_names() {
        let dir = tempfile::tempdir().unwrap();
        let first = save(dir.path(), "../outside\\合同?.docx", b"one").unwrap();
        let second = save(dir.path(), "合同.docx", b"two").unwrap();
        assert!(first.starts_with(dir.path()));
        assert_eq!(first.file_name().unwrap(), "合同.docx");
        assert_ne!(first.parent(), second.parent());
        assert_eq!(fs::read(first).unwrap(), b"one");
        assert_eq!(fs::read(second).unwrap(), b"two");
        assert_eq!(safe_name(".."), "attachment");
        assert_eq!(safe_name("NUL.txt"), "_NUL.txt");
        assert_eq!(safe_name("a\n..b.rtf"), "a_b.rtf");
        assert!(safe_name(&format!("{}.xlsx", "测".repeat(200))).ends_with(".xlsx"));
    }
}
