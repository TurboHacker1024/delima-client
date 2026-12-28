#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod sign_in;
mod updater;

use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse,
};
use tauri_plugin_opener::OpenerExt;

fn local_app_url(url: &Url) -> bool {
    let local = url.username().is_empty() && url.password().is_none() && url.port().is_none();
    (local && url.scheme() == "https" && url.host_str() == Some("tauri.localhost"))
        || (local
            && cfg!(any(target_os = "linux", target_os = "macos"))
            && url.scheme() == "tauri"
            && url.host_str() == Some("localhost"))
        || (cfg!(debug_assertions)
            && url.username().is_empty()
            && url.password().is_none()
            && url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port() == Some(1420))
}

fn open_web_link(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "https" | "http")
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
    {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

#[cfg(any(target_os = "windows", target_os = "linux", target_os = "macos"))]
fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn set_tray_unread(app: AppHandle, count: u32) -> Result<(), String> {
    #[cfg(any(target_os = "windows", target_os = "linux", target_os = "macos"))]
    if let Some(tray) = app.tray_by_id("main-tray") {
        let tooltip = if count == 0 { "Delima".to_string() } else { format!("Delima — {count} unread") };
        tray.set_tooltip(Some(tooltip)).map_err(|e| e.to_string())?;
        if let Some(icon) = app.default_window_icon() {
            let mut pixels = icon.rgba().to_vec();
            let (width, height) = (icon.width(), icon.height());
            if count > 0 {
                let radius = (width.min(height) as f32 * 0.18).max(2.0);
                let (cx, cy) = (width as f32 - radius - 1.0, radius + 1.0);
                for y in 0..height {
                    for x in 0..width {
                        if (x as f32 - cx).powi(2) + (y as f32 - cy).powi(2) <= radius.powi(2) {
                            let offset = ((y * width + x) * 4) as usize;
                            pixels[offset..offset + 4].copy_from_slice(&[220, 38, 38, 255]);
                        }
                    }
                }
            }
            tray.set_icon(Some(tauri::image::Image::new_owned(pixels, width, height))).map_err(|e| e.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    if let Some(window) = app.get_webview_window("main") {
        window.set_badge_count((count > 0).then_some(i64::from(count))).map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    let _ = (app, count);
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(updater::plugin())
        .manage(sign_in::DesktopSignIn::default())
        .on_window_event(|window, event| {
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            if window.label() == "main" && window.app_handle().tray_by_id("main-tray").is_some() {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            #[cfg(target_os = "macos")]
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
            let _ = (window, event);
        })
        .setup(|app| {
            #[cfg(any(target_os = "windows", target_os = "linux", target_os = "macos"))]
            {
                use tauri::{
                    menu::{Menu, MenuItem},
                    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
                };
                let show = MenuItem::with_id(app, "show", "Open Delima", true, None::<&str>)?;
                let quit = MenuItem::with_id(app, "quit", "Quit Delima", true, None::<&str>)?;
                #[cfg(target_os = "linux")]
                let hide = MenuItem::with_id(app, "hide", "Hide to tray", true, None::<&str>)?;
                #[cfg(target_os = "linux")]
                let menu = Menu::with_items(app, &[&show, &hide, &quit])?;
                #[cfg(any(target_os = "windows", target_os = "macos"))]
                let menu = Menu::with_items(app, &[&show, &quit])?;
                let mut tray = TrayIconBuilder::with_id("main-tray")
                    .menu(&menu)
                    .tooltip("Delima")
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "show" => show_main(app),
                        #[cfg(target_os = "linux")]
                        "hide" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.hide();
                            }
                        }
                        "quit" => app.exit(0),
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if matches!(
                            event,
                            TrayIconEvent::Click {
                                button: MouseButton::Left,
                                button_state: MouseButtonState::Up,
                                ..
                            }
                        ) {
                            show_main(tray.app_handle());
                        }
                    });
                if let Some(icon) = app.default_window_icon() {
                    tray = tray.icon(icon.clone());
                }
                #[cfg(any(target_os = "windows", target_os = "macos"))]
                tray.build(app)?;
                // Some Linux desktop sessions do not provide a tray host. The
                // window should still open and closing it still quits normally.
                #[cfg(target_os = "linux")]
                if let Err(error) = tray.build(app) {
                    eprintln!("Could not create the system tray: {error}");
                }
            }
            let navigation_app = app.handle().clone();
            let popup_app = app.handle().clone();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Delima")
                .inner_size(1280.0, 820.0)
                .min_inner_size(420.0, 500.0)
                .use_https_scheme(true)
                .on_navigation(move |url| {
                    if local_app_url(url) {
                        return true;
                    }
                    open_web_link(&navigation_app, url);
                    false
                })
                .on_new_window(move |url, _features| {
                    open_web_link(&popup_app, &url);
                    NewWindowResponse::Deny
                })
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_tray_unread,
            sign_in::prepare_desktop_sign_in,
            sign_in::receive_desktop_sign_in,
            sign_in::cancel_desktop_sign_in,
            updater::desktop_app_version,
            updater::desktop_update_check,
            updater::desktop_update_install,
        ])
        .build(tauri::generate_context!())
        .expect("Delima could not start")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                show_main(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod navigation_tests {
    use super::*;

    #[test]
    fn accepts_only_the_expected_local_origins() {
        let parse = |value: &str| Url::parse(value).unwrap();
        assert!(local_app_url(&parse("https://tauri.localhost/index.html")));
        assert_eq!(
            local_app_url(&parse("tauri://localhost/index.html")),
            cfg!(any(target_os = "linux", target_os = "macos"))
        );
        assert!(!local_app_url(&parse("tauri://elsewhere/index.html")));
        assert!(!local_app_url(&parse(
            "https://tauri.localhost.evil.example/"
        )));
        assert!(!local_app_url(&parse("https://user@tauri.localhost/")));
        assert!(!local_app_url(&parse("https://tauri.localhost:444/")));
        assert_eq!(
            local_app_url(&parse("http://127.0.0.1:1420/")),
            cfg!(debug_assertions)
        );
    }
}
