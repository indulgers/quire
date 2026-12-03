use tauri::{Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;

#[cfg(desktop)]
mod desktop;
mod outgoing;
#[cfg(any(target_os = "android", test))]
mod shares;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = desktop::configure(builder).invoke_handler(tauri::generate_handler![
        desktop::set_auto_hide_paused,
        desktop::open_temp_file,
        desktop::export_temp_file
    ]);
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(outgoing::plugin())
        .invoke_handler(tauri::generate_handler![
            outgoing::open_temp_file,
            outgoing::share_temp_file,
            outgoing::export_temp_file,
            outgoing::share_text,
            shares::take_pending_shares,
            shares::read_share_file,
            shares::acknowledge_share
        ]);
    #[cfg(target_os = "ios")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        outgoing::open_temp_file,
        outgoing::share_temp_file,
        outgoing::export_temp_file,
        outgoing::share_text
    ]);
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            #[cfg(any(target_os = "linux", all(windows, debug_assertions)))]
            if let Err(error) = app.deep_link().register_all() {
                eprintln!("Quire pairing link registration failed: {error}");
            }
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
        .expect("failed to build Quire")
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
