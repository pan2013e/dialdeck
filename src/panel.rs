//! UI lifecycle. The Rust event loop and device registrations outlive the WebView.
use super::{EventMsg, actions::Theme};
use tao::{event_loop::EventLoopProxy, window::Window};
use wry::{WebContext, WebView, WebViewBuilder};

pub fn native(theme: Theme) -> Option<tao::window::Theme> {
    match theme {
        Theme::System => None,
        Theme::Light => Some(tao::window::Theme::Light),
        Theme::Dark => Some(tao::window::Theme::Dark),
    }
}

fn theme_name(theme: Theme) -> &'static str {
    match theme {
        Theme::System => "system",
        Theme::Light => "light",
        Theme::Dark => "dark",
    }
}

#[cfg(windows)]
fn browser_theme(theme: Theme) -> wry::Theme {
    match theme {
        Theme::System => wry::Theme::Auto,
        Theme::Dark => wry::Theme::Dark,
        Theme::Light => wry::Theme::Light,
    }
}

pub fn apply(window: &Window, view: &Option<WebView>, theme: Theme) {
    window.set_theme(native(theme));
    #[cfg(windows)]
    if let Some(web) = view {
        use wry::WebViewExtWindows;
        let _ = web.set_theme(browser_theme(theme));
    }
    #[cfg(not(windows))]
    let _ = view;
}

/// Load CodeMirror only when a script or the API reference is actually opened.
/// The source is compiled into the executable. IPC accepts no URL or source text.
pub fn load_editor(view: &Option<WebView>) -> anyhow::Result<()> {
    if let Some(web) = view {
        web.evaluate_script(concat!(
            "if (!window.mountEditor) {\n",
            include_str!("../ui/editor.bundle.js"),
            "\n}\nwindow.editorReady();"
        ))?;
    }
    Ok(())
}

pub fn idle(view: &Option<WebView>, idle: bool) {
    #[cfg(windows)]
    if let Some(web) = view {
        use wry::{MemoryUsageLevel, WebViewExtWindows};
        let level = if idle {
            MemoryUsageLevel::Low
        } else {
            MemoryUsageLevel::Normal
        };
        // WebView2 versions without this hint should still render normally.
        let _ = web.set_memory_usage_level(level);
    }
    #[cfg(not(windows))]
    let _ = (view, idle);
}

pub fn open(
    window: &Window,
    context: &mut WebContext,
    proxy: &EventLoopProxy<EventMsg>,
    config: &crate::actions::Config,
) -> anyhow::Result<WebView> {
    let theme = config.theme;
    let sender = proxy.clone();
    let html = include_str!("../ui/index.html")
        .replace("/*STYLE*/", include_str!("../ui/style.css"))
        .replace("/*THEME*/", include_str!("../ui/theme.css"))
        .replace("/*PREFERENCE*/", theme_name(theme))
        .replace("/*LIBRARY*/", include_str!("../ui/library.js"))
        .replace("/*ICONS*/", include_str!("../ui/icons.js"))
        .replace("/*LIGHTS*/", include_str!("../ui/lights.js"))
        .replace("/*LOGIC*/", include_str!("../ui/app.js"))
        .replace("/*MENUS*/", include_str!("../ui/menus.js"));
    let wv = WebViewBuilder::new_with_web_context(context)
        .with_devtools(false)
        .with_html(html)
        .with_navigation_handler(|u| u == "about:blank" || u.starts_with("data:text/html"))
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_ipc_handler(move |req| {
            let _ = sender.send_event(EventMsg::Ipc(req.body().clone()));
        });
    #[cfg(windows)]
    let wv = {
        use wry::WebViewBuilderExtWindows;
        let builder = wv
            .with_theme(browser_theme(theme))
            .with_default_context_menus(false)
            .with_browser_accelerator_keys(false);
        // Optional, per-DialDeck WebView2 environment only. Keep the default
        // renderer unless the local user opts in. No global Edge settings.
        if config.software_rendering {
            builder.with_additional_browser_args("--disable-gpu")
        } else {
            builder
        }
    };
    #[cfg(target_os = "linux")]
    let web = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        wv.build_gtk(window.default_vbox().unwrap())?
    };
    #[cfg(not(target_os = "linux"))]
    let web = wv.build(window)?;
    Ok(web)
}
