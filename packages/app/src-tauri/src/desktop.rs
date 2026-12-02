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
    let toggle = MenuItem::with_id(app, "toggle", "显示 / 隐藏 Quire", true, None::<&str>)?;
    let search = MenuItem::with_id(app, "search", "搜索", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &search, &quit])?;
    TrayIconBuilder::new()
        .icon_templated(Image::from_bytes(include_bytes!("../icons/tray-icon.png"))?)
        .tooltip("Quire")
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
