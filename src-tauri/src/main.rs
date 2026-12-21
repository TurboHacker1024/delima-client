#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod sign_in;

use std::{env, fs, path::PathBuf};
use tauri::{
    AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse,
};
use tauri_plugin_opener::OpenerExt;

fn local_app_url(url: &Url) -> bool {
    (url.scheme() == "https" && url.host_str() == Some("tauri.localhost") && url.port().is_none())
        || (cfg!(debug_assertions)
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

fn configured_giphy_key(path: Option<PathBuf>) -> Option<String> {
    let clean = |value: &str| {
        let value = value.trim();
        (!value.is_empty()
            && value.len() <= 256
            && value
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        .then(|| value.to_owned())
    };
    if let Some(key) = env::var("DELIMA_GIPHY_API_KEY")
        .ok()
        .and_then(|value| clean(&value))
    {
        return Some(key);
    }
    let content = fs::read_to_string(path?).ok()?;
    content
        .lines()
        .find_map(|line| clean(line.strip_prefix("DELIMA_GIPHY_API_KEY=")?))
}

#[tauri::command]
fn desktop_giphy_key() -> Option<String> {
    let path = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .map(|directory| directory.join("Delima").join("giphy.env"));
    configured_giphy_key(path)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .manage(sign_in::DesktopSignIn::default())
        .setup(|app| {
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
            desktop_giphy_key,
            sign_in::prepare_desktop_sign_in,
            sign_in::receive_desktop_sign_in,
            sign_in::cancel_desktop_sign_in,
        ])
        .run(tauri::generate_context!())
        .expect("Delima could not start");
}
