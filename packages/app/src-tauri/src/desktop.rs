use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Builder, Emitter, Manager, State, WebviewWindow, WindowEvent, Wry,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[tauri::command]
pub fn set_auto_hide_paused(paused: bool, state: State<'_, AtomicBool>) {
    state.store(paused, Ordering::SeqCst);
}

pub fn show(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    let _ = window.app_handle().show();
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

fn panel(app: &AppHandle, search: bool) {
    if let Some(window) = app.get_webview_window("main") {
        if !search
            && window.is_visible().unwrap_or(false)
            && !window.is_minimized().unwrap_or(false)
        {
            let _ = window.hide();
        } else {
            show(&window);
            let _ = window.emit(
                if search {
                    "quire:search"
                } else {
                    "quire:focus"
                },
                (),
            );
        }
    }
}

pub fn configure(builder: Builder<Wry>) -> Builder<Wry> {
    builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                show(&window);
            }
        }))
        .manage(AtomicBool::new(false))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .on_window_event(|window, event| match event {
            WindowEvent::Focused(false) if !window.state::<AtomicBool>().load(Ordering::SeqCst) => {
                let _ = window.hide();
            }
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
            }
            _ => {}
        })
}

pub fn install(app: &App) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    if let Some(window) = app.get_webview_window("main") {
        use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior};
        // Setup runs on the AppKit main thread and the webview owns this NSWindow.
        let panel = unsafe { &*window.ns_window()?.cast::<NSWindow>() };
        panel.setCollectionBehavior(
            panel.collectionBehavior() | NSWindowCollectionBehavior::MoveToActiveSpace,
        );
    }

    let toggle = MenuItem::with_id(app, "toggle", "显示 / 隐藏 Quire", true, None::<&str>)?;
    let search = MenuItem::with_id(app, "search", "搜索", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &search, &quit])?;
    let tray = TrayIconBuilder::new();
    #[cfg(target_os = "macos")]
    let tray = tray.icon_templated(Image::from_bytes(include_bytes!("../icons/tray-icon.png"))?);
    #[cfg(not(target_os = "macos"))]
    let tray = tray.icon(Image::from_bytes(include_bytes!("../icons/32x32.png"))?);
    tray.tooltip("Quire")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle" => panel(app, false),
            "search" => panel(app, true),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                panel(tray.app_handle(), false);
            }
        })
        .build(app)?;
    let shortcut = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyV);
    if let Err(error) = app
        .global_shortcut()
        .on_shortcut(shortcut, |app, _, event| {
            if event.state() == ShortcutState::Pressed {
                panel(app, false);
            }
        })
    {
        eprintln!("Quire shortcut unavailable: {error}");
    }
    Ok(())
}

#[tauri::command]
pub async fn open_temp_file(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    #[cfg(not(windows))]
    use tauri_plugin_opener::OpenerExt;
    let path = crate::outgoing::stage(&app, &request)?;
    #[cfg(windows)]
    {
        // Ask Windows for a handler instead of executing an attachment as a program.
        std::process::Command::new("rundll32.exe")
            .arg("shell32.dll,OpenAs_RunDLL")
            .arg(path)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

fn export_to_downloads(
    source: &std::path::Path,
    downloads: &std::path::Path,
) -> std::io::Result<()> {
    use std::{fs, io};
    fs::create_dir_all(downloads)?;
    let mut temp = tempfile::NamedTempFile::new_in(downloads)?;
    io::copy(&mut fs::File::open(source)?, temp.as_file_mut())?;
    let name = source.file_name().unwrap();
    let stem = source.file_stem().unwrap().to_string_lossy();
    let extension = source
        .extension()
        .map(|ext| format!(".{}", ext.to_string_lossy()))
        .unwrap_or_default();
    for i in 0.. {
        let path = if i == 0 {
            downloads.join(name)
        } else {
            downloads.join(format!("{stem} ({i}){extension}"))
        };
        match temp.persist_noclobber(path) {
            Ok(_) => return Ok(()),
            Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => temp = e.file,
            Err(e) => return Err(e.error),
        }
    }
    unreachable!()
}

#[tauri::command]
pub async fn export_temp_file(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let path = crate::outgoing::stage(&app, &request)?;
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    export_to_downloads(&path, &dir).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn export_keeps_existing_download_and_original_bytes() {
        let folder = tempfile::tempdir().unwrap();
        let downloads = folder.path().join("downloads");
        let source = folder.path().join("合同.docx");
        std::fs::write(&source, b"first").unwrap();
        super::export_to_downloads(&source, &downloads).unwrap();
        std::fs::write(&source, b"second").unwrap();
        super::export_to_downloads(&source, &downloads).unwrap();
        assert_eq!(
            std::fs::read(downloads.join("合同.docx")).unwrap(),
            b"first"
        );
        assert_eq!(
            std::fs::read(downloads.join("合同 (1).docx")).unwrap(),
            b"second"
        );
    }
}
