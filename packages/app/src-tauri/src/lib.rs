use tauri::{Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;

#[cfg(desktop)]
mod desktop;
#[cfg(any(mobile, test))]
mod shares;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init());
    #[cfg(desktop)]
    let builder = desktop::configure(builder)
        .invoke_handler(tauri::generate_handler![desktop::set_auto_hide_paused]);
    #[cfg(mobile)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        shares::take_pending_shares,
        shares::read_share_file,
        shares::acknowledge_share
    ]);
    builder
        .setup(|app| {
            #[cfg(desktop)]
            desktop::install(app)?;
            #[cfg(target_os = "android")]
            shares::attach(app.handle());
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    if url.scheme() == "quire" && url.host_str() == Some("connect") {
                        if let Some(window) = handle.get_webview_window("main") {
                            #[cfg(desktop)]
                            desktop::show(&window);
                            let _ = window.emit("quire:connect", url.as_str());
                        }
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start Quire")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                if let Some(window) = _app.get_webview_window("main") {
                    desktop::show(&window);
                    let _ = window.emit("quire:focus", ());
                }
            }
        });
}
