#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
mod actions;
mod device;
mod input;
use actions::{Binding, Config};
use anyhow::{Context, Result, ensure};
use directories::ProjectDirs;
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Window, WindowBuilder},
};
use tray_icon::{
    TrayIconBuilder,
    menu::{Menu, MenuEvent, MenuItem},
};
use wry::{WebView, WebViewBuilder};
#[derive(Debug)]
enum EventMsg {
    Ipc(String),
    Key(u8, bool),
    Device(Value),
    Show,
    Exit,
    Pause,
}

fn emit(web: &WebView, msg: Value) {
    let _ = web.evaluate_script(&format!("window.receive && window.receive({msg})"));
}
fn info(web: &WebView, msg: &str) {
    emit(web, json!({"notice":msg}))
}
fn folder() -> Result<PathBuf> {
    let dirs = ProjectDirs::from("io", "DialDeck", "DialDeck").context("找不到本地配置目录")?;
    let dir = dirs.config_local_dir().to_owned();
    fs::create_dir_all(&dir)?;
    Ok(dir)
}
fn save(dir: &Path, cfg: &Config) -> Result<()> {
    cfg.validate()?;
    let tmp = dir.join("profiles.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(cfg)?)?;
    fs::rename(tmp, dir.join("profiles.json"))?;
    Ok(())
}
fn get_active() -> Option<(String, String, bool)> {
    let w = active_win_pos_rs::get_active_window().ok()?;
    let app = actions::canonical(&w.process_path.to_string_lossy(), &w.app_name);
    Some((app, w.title, w.process_id == std::process::id() as u64))
}
fn icon() -> Vec<u8> {
    let mut rgba = Vec::new();
    for y in 0i32..64 {
        for x in 0i32..64 {
            let d = (x - 32).pow(2) + (y - 32).pow(2);
            let color = if d > 990 {
                [0, 0, 0, 0]
            } else if (340..=580).contains(&d) || ((29..36).contains(&x) && (7..32).contains(&y)) {
                [200, 242, 119, 255]
            } else {
                [25, 30, 27, 255]
            };
            rgba.extend(color);
        }
    }
    rgba
}
struct App {
    dir: PathBuf,
    config: Config,
    states: Vec<Value>,
    busy: bool,
    cal: Arc<AtomicBool>,
    codes: Vec<u8>,
    held: [bool; 6],
    last: Option<(String, usize)>,
    proxy: EventLoopProxy<EventMsg>,
    smoke: bool,
    visible: bool,
}
impl App {
    fn config(&self, web: &WebView) {
        emit(
            web,
            json!({"config":self.config,"platform":std::env::consts::OS,"smoke":self.smoke}),
        )
    }
    fn hardware(&mut self, cmd: &str) -> Result<()> {
        ensure!(!self.busy, "设备忙，请稍候");
        let job = match cmd {
            "bind" => {
                ensure!(
                    self.cal.load(Ordering::Relaxed) && self.codes.len() == 6,
                    "请完成校准"
                );
                Some(Some(<[u8; 6]>::try_from(self.codes.clone()).unwrap()))
            }
            "restore" => Some(None),
            _ => None,
        };
        ensure!(!self.smoke || job.is_none(), "只读自检");
        self.cal.store(false, Ordering::Relaxed);
        self.codes.clear();
        self.held.fill(false);
        self.busy = true;
        let proxy = self.proxy.clone();
        let dir = self.dir.clone();
        std::thread::spawn(move || {
            let change = job.map(|c| device::change(&dir, c));
            let read = device::probe();
            let error = match change {
                Some(Err(e)) => Some(format!("{e:#}")),
                _ => read.as_ref().err().map(|e| format!("{e:#}")),
            };
            let _=proxy.send_event(EventMsg::Device(json!({"device":{"codes":read.ok(),"backup":dir.join("original.json").is_file(),"error":error,"changed":job.is_some()}})));
        });
        Ok(())
    }
    fn handle(
        &mut self,
        web: &WebView,
        cmd: &str,
        window: &Window,
        flow: &mut ControlFlow,
    ) -> Result<()> {
        let req: Value = serde_json::from_str(cmd)?;
        match req["op"].as_str().unwrap_or_default() {
            "ready" => {
                self.config(web);
                self.hardware("read")?;
            }
            "read" => self.hardware("read")?,
            "calibrate" => {
                ensure!(!self.busy, "设备忙");
                self.codes.clear();
                self.cal.store(true, Ordering::Relaxed);
                emit(web, json!({"learn":[]}));
            }
            "cancel" => {
                self.cal.store(false, Ordering::Relaxed);
                self.codes.clear();
            }
            #[cfg(not(windows))]
            "letter" => {
                if self.cal.load(Ordering::Relaxed) && self.visible {
                    let k = req["code"].as_u64().unwrap_or(0);
                    if (4..=29).contains(&k) {
                        self.learn(web, k as u8)
                    }
                }
            }
            "bind" | "restore" => {
                ensure!(self.visible && req["confirmed"] == true, "需要确认");
                self.hardware(req["op"].as_str().unwrap())?;
            }
            "pause" => {
                self.proxy.send_event(EventMsg::Pause).ok();
            }
            "save" => {
                let cfg: Config = serde_json::from_value(req["config"].clone())?;
                if !self.smoke {
                    save(&self.dir, &cfg)?
                } else {
                    cfg.validate()?
                }
                self.states = vec![json!({}); cfg.profiles.len()];
                self.config = cfg;
                self.last = None;
                self.config(web);
                info(web, "已保存，配置即时生效");
            }
            "reset" => emit(web, json!({"defaults":actions::defaults()})),
            "test" => {
                let b: Binding = serde_json::from_value(req["binding"].clone())?;
                let idx = req["index"].as_u64().context("动作无效")? as usize;
                let plan = actions::plan(
                    &b,
                    req["app"].as_str().unwrap_or(""),
                    req["profile"].as_str().unwrap_or(""),
                    idx,
                    &json!({}),
                )?;
                emit(web, json!({"preview":plan}));
            }
            "hide" => {
                self.hide(window);
            }
            "quit" => {
                ensure!(!self.busy, "请等待设备操作结束");
                *flow = ControlFlow::Exit;
            }
            "smoke" if self.smoke => {
                let msg = req["result"].as_str().context("missing result")?;
                fs::write(self.dir.join("smoke.txt"), msg)?;
                *flow = ControlFlow::Exit;
            }
            _ => {}
        }
        Ok(())
    }
    fn hide(&mut self, w: &Window) {
        self.cal.store(false, Ordering::Relaxed);
        self.visible = false;
        w.set_visible(false)
    }
    fn learn(&mut self, web: &WebView, k: u8) {
        if self.codes.len() == 6 {
            return;
        }
        if self.codes.contains(&k) {
            info(web, "检测到重复键值，请操作下一项");
            return;
        }
        self.codes.push(k);
        emit(web, json!({"learn":self.codes}));
    }
    fn key(&mut self, web: &WebView, k: u8, down: bool) -> Result<()> {
        if self.smoke || self.busy {
            return Ok(());
        }
        if self.cal.load(Ordering::Relaxed) && self.visible {
            if down && (4..=29).contains(&k) && get_active().is_some_and(|a| a.2) {
                self.learn(web, k)
            }
            return Ok(());
        }
        if !(104..=109).contains(&k) {
            return Ok(());
        }
        let i = (k - 104) as usize;
        let was = std::mem::replace(&mut self.held[i], down);
        if !down || was {
            return Ok(());
        }
        let (app, title, own) = get_active().context("无法识别前台窗口")?;
        emit(web, json!({"hit":i}));
        if own || self.config.paused {
            return Ok(());
        }
        let n = self.config.select(&app, &title);
        let p = &self.config.profiles[n];
        let b = &p.bindings[i];
        let plan = actions::plan(b, &app, &p.name, i, &self.states[n])?;
        ensure!(
            get_active()
                .is_some_and(|(a, t, own)| !own && a == app && self.config.select(&a, &t) == n),
            "前台应用已改变，跳过本次动作"
        );
        actions::execute(&plan)?;
        self.states[n] = plan.state;
        emit(
            web,
            json!({"activity":format!("{} · {}  {}",p.name,b.label,plan.note)}),
        );
        Ok(())
    }
}
fn main() -> Result<()> {
    let smoke = std::env::args().any(|v| v == "--smoke-test");
    let dir = if smoke {
        let d = std::env::current_dir()?.join("target/selftest");
        fs::create_dir_all(&d)?;
        d
    } else {
        folder()?
    };
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join("instance.lock"))?;
    if fs2::FileExt::try_lock_exclusive(&lock).is_err() {
        fs::write(dir.join("show"), [])?;
        return Ok(());
    }
    let path = dir.join("profiles.json");
    let mut warning = String::new();
    let config = if path.exists() {
        (|| -> Result<Config> {
            let c: Config = serde_json::from_slice(&fs::read(&path)?)?;
            c.validate()?;
            Ok(c)
        })()
        .unwrap_or_else(|e| {
            warning = format!("配置读取失败，已暂停。{e}");
            Config {
                paused: true,
                ..actions::defaults()
            }
        })
    } else {
        actions::defaults()
    };
    let cal = Arc::new(AtomicBool::new(false));
    let mut builder = EventLoopBuilder::<EventMsg>::with_user_event();
    #[cfg(windows)]
    let rx = {
        use tao::platform::windows::EventLoopBuilderExtWindows;
        let flag = cal.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        builder.with_msg_hook(move |ptr| {
            // SAFETY: callback receives the current MSG from the native Windows loop.
            if let Some(ev) = unsafe { input::decode(ptr, flag.load(Ordering::Relaxed)) } {
                let _ = tx.send(ev);
            }
            false
        });
        rx
    };
    let event_loop = builder.build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new()
        .with_title("DialDeck")
        .with_visible(!smoke)
        .with_inner_size(LogicalSize::new(1080., 735.))
        .with_min_inner_size(LogicalSize::new(840., 620.))
        .with_window_icon(Some(tao::window::Icon::from_rgba(icon(), 64, 64)?))
        .build(&event_loop)?;
    let sender = proxy.clone();
    let mut context = wry::WebContext::new(Some(dir.join("webview")));
    let html = include_str!("../ui/index.html")
        .replace("/*STYLE*/", include_str!("../ui/style.css"))
        .replace("/*LOGIC*/", include_str!("../ui/app.js"));
    let wv = WebViewBuilder::new_with_web_context(&mut context)
        .with_html(html)
        .with_navigation_handler(|u| u == "about:blank" || u.starts_with("data:text/html"))
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_ipc_handler(move |req| {
            let _ = sender.send_event(EventMsg::Ipc(req.body().clone()));
        });
    #[cfg(target_os = "linux")]
    let web = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        wv.build_gtk(window.default_vbox().unwrap())?
    };
    #[cfg(not(target_os = "linux"))]
    let web = wv.build(&window)?;
    #[cfg(windows)]
    input::register(&window)?;
    #[cfg(not(windows))]
    let _hotkeys = if !smoke {
        match input::register(proxy.clone()) {
            Ok(manager) => Some(manager),
            Err(err) => {
                warning = format!("F13–F18 注册失败，请关闭冲突程序后重启。{err}");
                None
            }
        }
    } else {
        None
    };
    let menu = Menu::new();
    let show = MenuItem::new("打开 DialDeck", true, None);
    let pause = MenuItem::new("暂停 / 恢复", true, None);
    let quit = MenuItem::new("退出", true, None);
    menu.append_items(&[&show, &pause, &quit])?;
    let tray = if !smoke {
        TrayIconBuilder::new()
            .with_icon(tray_icon::Icon::from_rgba(icon(), 64, 64)?)
            .with_tooltip("DialDeck")
            .with_menu(Box::new(menu))
            .with_menu_on_left_click(true)
            .build()
            .ok()
    } else {
        None
    };
    let sender = proxy.clone();
    let q = quit.id().clone();
    let p = pause.id().clone();
    MenuEvent::set_event_handler(Some(Arc::new(move |ev: MenuEvent| {
        let msg = if ev.id == q {
            EventMsg::Exit
        } else if ev.id == p {
            EventMsg::Pause
        } else {
            EventMsg::Show
        };
        let _ = sender.send_event(msg);
    })));
    let mut app = App {
        dir,
        states: vec![json!({}); config.profiles.len()],
        config,
        busy: false,
        cal,
        codes: vec![],
        held: [false; 6],
        last: None,
        proxy,
        smoke,
        visible: !smoke,
    };
    let mut tick = Instant::now();
    let start = tick;
    event_loop.run(move |event, _, flow| {
        let _keep = (&lock, &context, &tray);
        #[cfg(not(windows))]
        let _ = &_hotkeys;
        *flow = ControlFlow::WaitUntil(tick);
        let report = |e: anyhow::Error| emit(&web, json!({"error":format!("{e:#}")}));
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                if tray.is_some() {
                    app.hide(&window);
                    emit(&web, json!({"hidden":true}))
                } else if !app.busy {
                    *flow = ControlFlow::Exit
                }
            }
            Event::UserEvent(msg) => match msg {
                EventMsg::Ipc(text) => {
                    if let Err(e) = app.handle(&web, &text, &window, flow) {
                        report(e)
                    }
                    if !warning.is_empty() {
                        info(&web, &std::mem::take(&mut warning))
                    }
                }
                EventMsg::Device(data) => {
                    app.busy = false;
                    emit(&web, data);
                }
                EventMsg::Key(k, down) => {
                    if let Err(e) = app.key(&web, k, down) {
                        report(e)
                    }
                }
                EventMsg::Show => {
                    app.visible = true;
                    window.set_visible(true);
                    window.set_minimized(false);
                    window.set_focus();
                }
                EventMsg::Exit => {
                    if !app.busy {
                        *flow = ControlFlow::Exit
                    }
                }
                EventMsg::Pause => {
                    app.config.paused = !app.config.paused;
                    if let Err(e) = save(&app.dir, &app.config) {
                        report(e)
                    }
                    app.last = None;
                    emit(&web, json!({"paused":app.config.paused}));
                }
            },
            Event::MainEventsCleared => {
                #[cfg(windows)]
                for (k, down) in rx.try_iter() {
                    let _ = app.proxy.send_event(EventMsg::Key(k, down));
                }
                if Instant::now() >= tick {
                    if smoke && start.elapsed() > Duration::from_secs(15) {
                        std::process::exit(2)
                    }
                    tick = Instant::now() + Duration::from_millis(650);
                    *flow = ControlFlow::WaitUntil(tick);
                    if app.dir.join("show").is_file() {
                        let _ = fs::remove_file(app.dir.join("show"));
                        let _ = app.proxy.send_event(EventMsg::Show);
                    }
                    if let Some((name, title, false)) = get_active() {
                        let n = app.config.select(&name, &title);
                        if app.last.as_ref() != Some(&(name.clone(), n)) {
                            if let Some(t) = &tray {
                                let _ = t.set_tooltip(Some(if app.config.paused {
                                    "DialDeck · 已暂停".into()
                                } else {
                                    format!("DialDeck · {}", app.config.profiles[n].name)
                                }));
                            }
                            emit(&web, json!({"active":n,"app":name}));
                            app.last = Some((name, n));
                        }
                    }
                }
            }
            _ => {}
        }
    })
}
