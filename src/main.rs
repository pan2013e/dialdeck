#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
mod actions;
mod debounce;
mod device;
mod foreground;
use foreground::active as get_active;
mod hook;
mod input;
mod lighting;
use lighting::Palette;
mod panel;
mod transfer;
#[cfg(windows)]
mod wireless;
use actions::{Binding, Config};
use anyhow::{Context, Result, ensure};
use directories::ProjectDirs;
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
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
use wry::WebView;
#[derive(Debug)]
enum EventMsg {
    Ipc(String),
    #[cfg(not(windows))]
    Key(u8, bool, Instant),
    Device(Value, device::LayerMap),
    Light(Result<(u8, Palette), String>, bool),
    Wireless((u64, Option<u8>)),
    Refresh,
    Show,
    Exit,
    Pause,
    Notice(String),
    #[cfg(windows)]
    Park,
}

fn emit(web: &Option<WebView>, msg: Value) {
    let Some(web) = web else { return };
    let _ = web.evaluate_script(&format!("window.receive && window.receive({msg})"));
}

fn info(web: &Option<WebView>, msg: &str) {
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

fn chinese(pref: &str) -> bool {
    if pref == "zh" {
        return true;
    }
    if pref == "en" {
        return false;
    }
    sys_locale::get_locale().is_some_and(|s| s.to_ascii_lowercase().starts_with("zh"))
}

struct App {
    follower: lighting::Follower,
    last_light: Option<Instant>,
    light_mode: Option<u8>,
    palette: Palette,
    light_pending: bool,
    device_ready: bool,
    last_hook: Option<Instant>,
    recent: Vec<String>,
    dir: PathBuf,
    config: Config,
    states: Vec<Value>,
    busy: bool,
    refresh_pending: bool,
    reading: bool,
    cal: Arc<AtomicBool>,
    inspecting: bool,
    layers: device::LayerMap,
    recent_layers: u8,
    letters: Arc<AtomicU32>,
    wireless: Arc<AtomicU64>,
    battery: Option<u8>,
    codes: Vec<u8>,
    gate: debounce::Debounce,
    chords: [input::Chord; 2],
    chord_focus: [Option<(String, String, bool)>; 2],
    last: Option<(String, usize)>,
    last_match: Option<(String, usize)>,
    proxy: EventLoopProxy<EventMsg>,
    smoke: bool,
    demo: bool,
    visible: bool,
    selection: (usize, usize),
}

impl App {
    fn config(&self, web: &Option<WebView>) {
        emit(
            web,
            json!({
                "config": self.config,
                "catalog": actions::catalog().profiles,
                "zh": chinese(&self.config.language),
                "first": !self.dir.join("welcomed").exists(),
                "recent": self.recent,
                "platform": std::env::consts::OS,
                "lastMatch":self.last_match,
                "selection":self.selection,
                "lighting":self.light_status(),
                "bluetooth":self.wireless.load(Ordering::Relaxed)!=0,
                "battery":self.battery,
                "demo":self.demo,
                "smoke": self.smoke
            }),
        )
    }

    fn light_status(&self) -> Value {
        let wait_ms = self.last_light.map_or(0, |at| {
            Duration::from_secs(5)
                .saturating_sub(at.elapsed())
                .as_millis()
        });
        json!({"mode": self.light_mode, "wait": wait_ms, "palette": self.palette})
    }

    fn reserve_light(&mut self) -> Result<()> {
        ensure!(!self.smoke && !self.demo, "只读自检");
        ensure!(!self.busy, "设备忙，请稍候");
        ensure!(
            self.last_light
                .is_none_or(|t| t.elapsed() >= Duration::from_secs(5)),
            "LED cooldown: 5 s"
        );
        self.last_light = Some(Instant::now());
        Ok(())
    }

    fn manual_light(&mut self, req: &Value) -> Result<()> {
        ensure!(
            self.visible && self.device_ready && !self.cal.load(Ordering::Relaxed),
            "未检测到 514C:8850，请用 USB 连接"
        );
        let enabled = req["enabled"].as_bool().context("Expected on/off")?;
        let mut palette = self.palette;
        if enabled {
            palette = match req.get("palette") {
                Some(value) => serde_json::from_value(value.clone())?,
                None => palette.power_on(),
            };
            palette.validate()?;
        }
        self.start_light(enabled, palette, true)
    }

    fn follow(&mut self, profile: usize) {
        if self.demo
            || self.smoke
            || !self.device_ready
            || self.config.paused
            || self.config.pinned.is_some()
            || (self.recent_layers != 0 && self.recent_layers & 1 == 0)
            || self.cal.load(Ordering::Relaxed)
        {
            self.follower.reset();
            return;
        }
        let target = self.config.profiles[profile]
            .scene
            .filter(|s| profile != 0 && s.enabled)
            .map(|s| (profile, s.palette));
        let ready = !self.busy
            && self
                .last_light
                .is_none_or(|t| t.elapsed() >= Duration::from_secs(5));
        if let Some(palette) = self.follower.poll(target, ready, Instant::now()) {
            let _ = self.start_light(true, palette, false);
        }
    }

    fn start_light(&mut self, enabled: bool, palette: Palette, manual: bool) -> Result<()> {
        self.reserve_light()?;
        if manual {
            self.follower.interrupt();
        }
        self.busy = true;
        // No binding transaction is in progress. Keep input processing active.
        self.light_pending = true;
        let proxy = self.proxy.clone();
        let hardware = palette.oriented(self.config.knob_left);
        std::thread::spawn(move || {
            let mode = u8::from(enabled);
            let result = device::set_effect(mode, hardware)
                .map(|()| (mode, palette))
                .map_err(|e| format!("{e:#}"));
            let _ = proxy.send_event(EventMsg::Light(result, manual));
        });
        Ok(())
    }

    fn hardware(&mut self, cmd: &str) -> Result<()> {
        ensure!(!self.busy, "设备忙，请稍候");
        let radio = matches!(cmd, "bindRadio" | "restoreRadio");
        let restore_radio = cmd == "restoreRadio";
        let job = match cmd {
            "bind" => {
                ensure!(
                    self.cal.load(Ordering::Relaxed) && self.codes.len() == 6,
                    "请完成校准"
                );
                Some(Some(std::array::from_fn(|i| {
                    self.codes[self.config.position(i)]
                })))
            }
            "restore" | "bindRadio" | "restoreRadio" => Some(None),
            _ => None,
        };
        ensure!(!(self.smoke || self.demo) || job.is_none(), "只读自检");
        self.cal.store(false, Ordering::Relaxed);
        self.codes.clear();
        self.gate = Default::default();
        self.chords = Default::default();
        self.chord_focus = Default::default();
        self.reading = job.is_none();
        self.busy = true;
        let proxy = self.proxy.clone();
        let dir = self.dir.clone();
        let reconnect = cmd == "refresh";
        std::thread::spawn(move || {
            let change = job.map(|c| {
                if radio {
                    device::change_radio(&dir, restore_radio)
                } else {
                    device::change(&dir, c)
                }
            });
            let mut read = device::probe();
            if read.is_err() && job.is_none() && reconnect {
                std::thread::sleep(Duration::from_millis(320));
                read = device::probe();
            }
            let error = match change {
                Some(Err(e)) => Some(format!("{e:#}")),
                _ => read.as_ref().err().map(|e| format!("{e:#}")),
            };
            let layers = read.unwrap_or_default();
            let device = json!({
                "codes": (!layers.codes.is_empty()).then_some(&layers.codes),
                "backup": dir.join("original.json").is_file(),
                "radioBackup":dir.join("wireless-layer.json").is_file(),
                "error": error,
                "changed": job.is_some(),
                "reconnected": reconnect
            });
            let _ = proxy.send_event(EventMsg::Device(json!({"device": device}), layers));
        });
        Ok(())
    }

    fn handle(
        &mut self,
        web: &Option<WebView>,
        cmd: &str,
        window: &Window,
        flow: &mut ControlFlow,
    ) -> Result<()> {
        let req: Value = serde_json::from_str(cmd)?;
        match req["op"].as_str().unwrap_or_default() {
            "ready" => {
                self.last = None;
                self.config(web);
                if !self.busy {
                    self.hardware("read")?;
                }
            }
            "read" => self.hardware("read")?,
            "backlight" => {
                if let Err(e) = self.manual_light(&req) {
                    emit(
                        web,
                        json!({"lighting":self.light_status(),"lightError":format!("{e:#}")}),
                    );
                }
            }
            "welcomed" => {
                if !self.smoke {
                    fs::write(self.dir.join("welcomed"), [])?;
                }
            }
            "editor" if web.is_some() => {
                panel::load_editor(web)?;
            }
            "memory" => {
                panel::idle(web, req["idle"].as_bool().unwrap_or(false));
            }
            #[cfg(windows)]
            "renderMode" => {
                let mut next = self.config.clone();
                next.software_rendering = req["software"]
                    .as_bool()
                    .context("Invalid rendering setting")?;
                if !self.smoke {
                    save(&self.dir, &next)?;
                }
                self.config.software_rendering = next.software_rendering;
                emit(web, json!({"software":next.software_rendering}));
            }
            "theme" => {
                let mut next = self.config.clone();
                next.theme = serde_json::from_value(req["theme"].clone())?;
                if !self.smoke {
                    save(&self.dir, &next)?
                }
                self.config.theme = next.theme;
                panel::apply(window, web, next.theme);
                emit(web, json!({"theme":next.theme}));
            }
            "park" if !self.visible && !self.smoke && !self.demo => {
                self.selection = serde_json::from_value(req["selection"].clone())?;
                #[cfg(windows)]
                let _ = self.proxy.send_event(EventMsg::Park);
            }
            "language" => {
                let pref = req["language"].as_str().unwrap_or("system");
                ensure!(
                    matches!(pref, "en" | "zh" | "system"),
                    "Unsupported language"
                );
                let mut next = self.config.clone();
                next.language = pref.into();
                if !self.smoke {
                    save(&self.dir, &next)?;
                }
                self.config.language = next.language;
                emit(web, json!({"zh":chinese(pref),"language":pref}));
            }

            "inspect" => {
                let enabled = self.visible && req["enabled"] == true;
                self.inspecting = enabled;
                if enabled {
                    self.gate = Default::default();
                }
            }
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
            "bind" | "restore" | "bindRadio" | "restoreRadio" => {
                ensure!(self.visible && req["confirmed"] == true, "需要确认");
                self.hardware(req["op"].as_str().unwrap())?;
            }
            "edit" if self.visible && get_active().is_some_and(|a| a.2) => {
                let chord = match req["action"].as_str() {
                    Some("undo") => "Mod+Z",
                    Some("redo") => "Mod+Shift+Z",
                    Some("cut") => "Mod+X",
                    Some("copy") => "Mod+C",
                    Some("paste") => "Mod+V",
                    Some("all") => "Mod+A",
                    _ => return Ok(()),
                };
                actions::execute(&actions::Plan {
                    steps: vec![actions::Step::Key(chord.into())],
                    note: String::new(),
                    state: json!({}),
                    led: None,
                    rgb: None,
                    http: None,
                })?;
            }
            "show" => {
                self.proxy.send_event(EventMsg::Show).ok();
            }
            "pause" => {
                self.proxy.send_event(EventMsg::Pause).ok();
            }
            "import" if !self.smoke && self.visible => {
                if let Some(file) = rfd::FileDialog::new()
                    .add_filter("DialDeck", &["json"])
                    .pick_file()
                {
                    let c = transfer::load(&file)?;
                    emit(web, json!({"imported":c.profiles}));
                }
            }
            "export" if !self.smoke && self.visible => {
                let cfg: Config = serde_json::from_value(req["config"].clone())?;
                let text = transfer::export(&cfg)?;
                if let Some(file) = rfd::FileDialog::new()
                    .add_filter("DialDeck", &["json"])
                    .set_file_name("dialdeck.json")
                    .save_file()
                {
                    ensure!(
                        file.extension()
                            .is_some_and(|x| x.eq_ignore_ascii_case("json"))
                            && !file.starts_with(&self.dir),
                        "Choose a JSON file outside the settings folder"
                    );
                    fs::write(file, text)?;
                    info(
                        web,
                        if chinese(&self.config.language) {
                            "已导出配置"
                        } else {
                            "Profiles exported"
                        },
                    );
                }
            }
            "save" => {
                let rev = &req["revision"];
                let result = (|| -> Result<Config> {
                    let mut cfg: Config = serde_json::from_value(req["config"].clone())?;
                    // Tray and locale changes can arrive while the editor is debouncing.
                    cfg.paused = self.config.paused;
                    cfg.language = self.config.language.clone();
                    cfg.theme = self.config.theme;
                    cfg.software_rendering = self.config.software_rendering;
                    if self.smoke {
                        cfg.validate()?;
                    } else {
                        let path = self.dir.join("profiles.json");
                        if path.exists() {
                            fs::copy(&path, self.dir.join("previous.json"))?;
                        }
                        save(&self.dir, &cfg)?;
                    }
                    Ok(cfg)
                })();
                match result {
                    Ok(cfg) => {
                        self.states = vec![json!({}); cfg.profiles.len()];
                        if self.config.knob_left != cfg.knob_left {
                            self.follower.reset();
                        }
                        self.config = cfg;
                        self.last = None;
                        // Acknowledge without replacing the editor (caret, history and newer changes).
                        emit(web, json!({"saved":rev}));
                    }
                    Err(e) => emit(web, json!({"saveError":format!("{e:#}"),"revision":rev})),
                }
            }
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
                ensure!(!self.busy || self.reading, "请等待设备操作结束");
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
        self.inspecting = false;
        self.visible = false;
        w.set_visible(false)
    }

    fn learn(&mut self, web: &Option<WebView>, k: u8) {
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

    fn key(
        &mut self,
        web: &Option<WebView>,
        k: u8,
        down: bool,
        at: Instant,
        bluetooth: bool,
    ) -> Result<()> {
        if self.smoke || self.demo || (self.busy && !self.reading && !self.light_pending) {
            return Ok(());
        }
        if self.cal.load(Ordering::Relaxed) && self.visible {
            if !bluetooth && down && (4..=29).contains(&k) && get_active().is_some_and(|a| a.2) {
                self.learn(web, k)
            }
            return Ok(());
        }
        let radio = matches!(k, 63..=68 | 224..=226);
        let transport = usize::from(bluetooth);
        let (k, down) = if radio {
            let Some((code, pressed)) = self.chords[transport].push(k, down) else {
                return Ok(());
            };
            (104 + code - 63, pressed)
        } else {
            (k, down)
        };
        if down {
            let mask = if radio {
                4
            } else if bluetooth && !self.device_ready {
                if (104..=109).contains(&k) { 1 } else { 0 }
            } else {
                self.layers.candidates(k)
            };
            if mask != self.recent_layers {
                self.recent_layers = mask;
                if self.visible {
                    emit(web, json!({"layers":mask}));
                }
            }
        }
        let inspecting = self.visible && self.inspecting && get_active().is_some_and(|a| a.2);
        if inspecting {
            emit(web, json!({"signal":k,"down":down}));
        }
        if !(104..=109).contains(&k) {
            return Ok(());
        }
        let physical = (k - 104) as usize;
        let i = self.config.position(physical);
        let accepted = self.gate.accept_input(physical, down, at, bluetooth);
        if radio {
            if down {
                self.chord_focus[transport] = if accepted && !inspecting && !self.config.paused {
                    get_active()
                } else {
                    None
                };
                return Ok(());
            }
            let orig = self.chord_focus[transport].take();
            if orig.is_none() || orig != get_active() {
                return Ok(());
            }
        } else if !accepted {
            return Ok(());
        }
        if inspecting {
            return Ok(());
        }
        let (app, title, own) = get_active().context("无法识别前台窗口")?;
        if own || self.config.paused {
            if self.visible {
                emit(web, json!({"hit":i}));
            }
            return Ok(());
        }
        let n = self.config.select(&app, &title);
        let p = &self.config.profiles[n];
        let b = &p.bindings[i];
        let mut plan = actions::plan(b, &app, &p.name, i, &self.states[n])?;
        if bluetooth {
            plan.led = None;
            plan.rgb = None;
        }
        ensure!(
            get_active()
                .is_some_and(|(a, t, own)| !own && a == app && self.config.select(&a, &t) == n),
            "前台应用已改变，跳过本次动作"
        );
        actions::authorize(p, n, &app, &title, &plan)?;
        if let Some(mode) = plan.led {
            ensure!(self.device_ready, "Lighting requires USB");
            self.reserve_light()?;
            self.follower.interrupt();
            self.light_mode = None;
            let palette = plan
                .rgb
                .map_or(self.palette, |patch| self.palette.with_patch(patch));
            let result = device::set_effect(mode, palette.oriented(self.config.knob_left));
            if result.is_ok() {
                self.light_mode = Some(mode);
                if mode == 1 {
                    self.palette = palette;
                }
            }
            emit(web, json!({"lighting":self.light_status()}));
            result?;
        }
        let p = &self.config.profiles[n];
        let b = &p.bindings[i];
        if let (Some(event), Some(port)) = (&plan.http, p.port) {
            ensure!(
                self.last_hook
                    .is_none_or(|t| t.elapsed() >= Duration::from_millis(250)),
                "HTTP cooldown: 250 ms"
            );
            self.last_hook = Some(Instant::now());
            let proxy = self.proxy.clone();
            let event = event.clone();
            std::thread::spawn(move || {
                if let Err(e) = hook::post(port, &event) {
                    let _ = proxy.send_event(EventMsg::Notice(format!("HTTP · {e}")));
                }
            });
        }
        actions::execute(&plan)?;
        self.states[n] = plan.state;
        if self.visible {
            let activity = if plan.note.is_empty() {
                format!("{} · {}", p.name, b.label)
            } else {
                format!("{} · {} · {}", p.name, b.label, plan.note)
            };
            emit(
                web,
                json!({
                    "hit": i,
                    "active":n,
                    "app":app,
                    "activity": activity
                }),
            );
        }
        Ok(())
    }
}

fn main() -> Result<()> {
    let mut args = std::env::args_os().skip(1);
    if args.next().is_some_and(|v| v == "--validate") {
        let file = args.next().context("Usage: dialdeck --validate FILE")?;
        let check = transfer::load(Path::new(&file));
        if let Some(output) = args.next() {
            let report = match &check {
                Ok(c) => json!({"valid":true,"profiles":c.profiles.len()}),
                Err(e) => json!({"valid":false,"error":format!("{e:#}")}),
            };
            use std::io::Write;
            fs::File::create_new(output)?.write_all(report.to_string().as_bytes())?;
        }
        println!("{} profiles", check?.profiles.len());
        return Ok(());
    }
    let smoke = std::env::args().any(|v| v == "--smoke-test");
    let demo = std::env::args().any(|v| v == "--demo");
    let dir = if demo {
        let d = std::env::temp_dir().join(format!("dialdeck-demo-{}", std::process::id()));
        fs::create_dir_all(&d)?;
        d
    } else if smoke {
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
    let letters = Arc::new(AtomicU32::new(0));
    let wireless = Arc::new(AtomicU64::new(0));
    let (wake, changes) = std::sync::mpsc::sync_channel(1);
    let mut builder = EventLoopBuilder::<EventMsg>::with_user_event();
    #[cfg(windows)]
    let rx = {
        use tao::platform::windows::EventLoopBuilderExtWindows;
        let flag = cal.clone();
        let guide = letters.clone();
        let paired = wireless.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        let signal = wake.clone();
        let mut source = input::SourceCache::default();
        builder.with_msg_hook(move |ptr| {
            use windows_sys::Win32::UI::WindowsAndMessaging::{MSG, WM_INPUT_DEVICE_CHANGE};
            // SAFETY: the hook receives a valid borrowed MSG during dispatch.
            if unsafe { (*ptr.cast::<MSG>()).message } == WM_INPUT_DEVICE_CHANGE {
                source = Default::default();
                let _ = signal.try_send(());
            }
            // SAFETY: callback receives the current MSG from the native Windows loop.
            if let Some(ev) = unsafe {
                input::decode(
                    ptr,
                    flag.load(Ordering::Relaxed),
                    guide.load(Ordering::Relaxed),
                    paired.load(Ordering::Relaxed),
                    &mut source,
                )
            } {
                let _ = tx.send((ev, Instant::now()));
            }
            false
        });
        rx
    };
    let event_loop = builder.build();
    let proxy = event_loop.create_proxy();
    let size = if (demo || smoke) && std::env::args().any(|x| x == "--compact") {
        LogicalSize::new(840., 620.)
    } else {
        LogicalSize::new(1080., 735.)
    };
    let window = WindowBuilder::new()
        .with_title(if demo {
            "DialDeck · Preview"
        } else {
            "DialDeck"
        })
        .with_theme(panel::native(config.theme))
        .with_visible(!smoke)
        .with_inner_size(size)
        .with_min_inner_size(LogicalSize::new(840., 620.))
        .with_window_icon(Some(tao::window::Icon::from_rgba(icon(), 64, 64)?))
        .build(&event_loop)?;
    let mut context = wry::WebContext::new(Some(dir.join("webview")));
    let mut web = Some(panel::open(&window, &mut context, &proxy, &config)?);
    #[cfg(windows)]
    input::register(&window)?;
    #[cfg(not(windows))]
    let _hotkeys = if !smoke && !demo {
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
    let zh = chinese(&config.language);
    let show = MenuItem::new(
        if zh {
            "打开 DialDeck"
        } else {
            "Open DialDeck"
        },
        true,
        None,
    );
    let pause = MenuItem::new(
        if zh {
            "暂停 / 恢复"
        } else {
            "Pause / Resume"
        },
        true,
        None,
    );
    let quit = MenuItem::new(if zh { "退出" } else { "Quit" }, true, None);
    menu.append_items(&[&show, &pause, &quit])?;
    let tray = if !smoke && !demo {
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
        follower: Default::default(),
        last_light: None,
        light_mode: None,
        palette: Palette::load(&dir),
        light_pending: false,
        device_ready: false,
        last_hook: None,
        recent: vec![],
        dir,
        states: vec![json!({}); config.profiles.len()],
        config,
        busy: false,
        refresh_pending: false,
        reading: false,
        cal,
        letters,
        wireless,
        battery: None,
        layers: Default::default(),
        recent_layers: 0,
        inspecting: false,
        codes: vec![],
        gate: Default::default(),
        chords: Default::default(),
        chord_focus: Default::default(),
        last: None,
        last_match: None,
        proxy,
        smoke,
        demo,
        visible: !smoke,
        selection: (0, 0),
    };
    let parked = Arc::new(AtomicBool::new(false));
    if !smoke {
        let idle = parked.clone();
        let sender = app.proxy.clone();
        std::thread::spawn(move || {
            device::watch(changes, &idle, |bluetooth| {
                sender
                    .send_event(bluetooth.map_or(EventMsg::Refresh, EventMsg::Wireless))
                    .is_ok()
            })
        });
    }
    let mut tick = Instant::now();
    let start = tick;
    event_loop.run(move |event, _, flow| {
        let _keep = (&lock, &tray, &wake);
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
                } else if !app.busy || app.reading {
                    emit(&web, json!({"exitRequested":true}));
                }
            }
            Event::UserEvent(msg) => match msg {
                EventMsg::Notice(s) => info(&web, &s),
                #[cfg(windows)]
                EventMsg::Park => {
                    if !app.visible {
                        // The frontend only acknowledges parking after the last save succeeds.
                        web.take();
                        parked.store(true, Ordering::Relaxed);
                    }
                }
                EventMsg::Ipc(text) => {
                    let old_lang = app.config.language.clone();
                    if let Err(e) = app.handle(&web, &text, &window, flow) {
                        report(e)
                    }
                    if old_lang != app.config.language {
                        let zh = chinese(&app.config.language);
                        show.set_text(if zh {
                            "打开 DialDeck"
                        } else {
                            "Open DialDeck"
                        });
                        pause.set_text(if zh {
                            "暂停 / 恢复"
                        } else {
                            "Pause / Resume"
                        });
                        quit.set_text(if zh { "退出" } else { "Quit" });
                        app.last = None;
                    }
                    if !warning.is_empty() {
                        info(&web, &std::mem::take(&mut warning))
                    }
                }
                EventMsg::Wireless((address, battery)) => {
                    app.battery = battery;
                    if app.wireless.swap(address, Ordering::Relaxed) == address {
                        emit(&web, json!({"battery":battery}));
                        return;
                    }
                    app.gate = Default::default();
                    app.chords = Default::default();
                    app.chord_focus = Default::default();
                    app.recent_layers = 0;
                    emit(
                        &web,
                        json!({"bluetooth":address!=0,"layers":0,"battery":battery}),
                    );
                }
                EventMsg::Refresh => {
                    if app.busy {
                        app.refresh_pending = true;
                    } else if let Err(e) = app.hardware("refresh") {
                        report(e)
                    }
                }
                EventMsg::Light(result, manual) => {
                    app.busy = false;
                    app.light_pending = false;
                    app.light_mode = result.as_ref().ok().map(|(mode, p)| {
                        if p.0.iter().all(|z| z.rgb() == [0; 3]) {
                            0
                        } else {
                            *mode
                        }
                    });
                    let mut err = result.as_ref().err().cloned();
                    if result.is_err() {
                        app.follower.interrupt();
                    }
                    if manual && let Ok((1, palette)) = result {
                        app.palette = palette;
                        if let Err(e) = palette.save(&app.dir) {
                            err = Some(format!(
                                "{} · {e}",
                                if chinese(&app.config.language) {
                                    "指令已发出，但配色未保存"
                                } else {
                                    "Command sent but palette not saved"
                                }
                            ));
                        }
                    }
                    emit(
                        &web,
                        json!({
                            "lighting": app.light_status(),
                            "lightError": err,
                            "manualLight": manual
                        }),
                    );
                    if std::mem::take(&mut app.refresh_pending) {
                        let _ = app.proxy.send_event(EventMsg::Refresh);
                    }
                }
                EventMsg::Device(mut data, layers) => {
                    app.letters.store(layers.letters, Ordering::Relaxed);
                    if app.layers.masks != layers.masks
                        || data["device"]["reconnected"] == true
                        || data["device"]["changed"] == true
                        || !data["device"]["codes"].is_array()
                    {
                        app.recent_layers = 0;
                    }
                    app.layers = layers;
                    data["layers"] = json!(app.recent_layers);
                    app.busy = false;
                    app.reading = false;
                    app.device_ready = data["device"]["codes"].is_array();
                    if !app.device_ready || data["device"]["reconnected"] == true {
                        app.light_mode = None;
                        app.follower.reset();
                    }
                    data["lighting"] = app.light_status();
                    emit(&web, data);
                    if std::mem::take(&mut app.refresh_pending) {
                        let _ = app.proxy.send_event(EventMsg::Refresh);
                    }
                }
                #[cfg(not(windows))]
                EventMsg::Key(k, down, at) => {
                    if let Err(e) = app.key(&web, k, down, at, false) {
                        report(e)
                    }
                }
                EventMsg::Show => {
                    if web.is_none() {
                        match panel::open(&window, &mut context, &app.proxy, &app.config) {
                            Ok(view) => web = Some(view),
                            Err(e) => {
                                if let Some(t) = &tray {
                                    let _ = t.set_tooltip(Some(format!("DialDeck · {e}")));
                                }
                                return;
                            }
                        }
                    }
                    parked.store(false, Ordering::Relaxed);
                    emit(&web, json!({"shown":true,"layers":app.recent_layers}));
                    app.last = None;
                    app.visible = true;
                    window.set_visible(true);
                    window.set_minimized(false);
                    window.set_focus();
                }
                EventMsg::Exit => {
                    if !app.busy || app.reading {
                        if web.is_none() {
                            *flow = ControlFlow::Exit;
                        } else {
                            emit(&web, json!({"exitRequested":true}));
                        }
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
                for ((k, down, bluetooth), at) in rx.try_iter() {
                    // Already on the event-loop thread. Do not post the input a second time.
                    if let Err(e) = app.key(&web, k, down, at, bluetooth) {
                        report(e)
                    }
                }
                if Instant::now() >= tick {
                    if smoke && start.elapsed() > Duration::from_secs(15) {
                        std::process::exit(2)
                    }
                    tick =
                        Instant::now() + Duration::from_millis(if app.visible { 125 } else { 400 });
                    *flow = ControlFlow::WaitUntil(tick);
                    if app.dir.join("show").is_file() {
                        let _ = fs::remove_file(app.dir.join("show"));
                        let _ = app.proxy.send_event(EventMsg::Show);
                    }
                    if let Some((name, title, own)) = get_active() {
                        let n = app.config.select(&name, &title);
                        app.follow(if own || name.is_empty() { 0 } else { n });
                        if own {
                            // Switching back to the same app after editing is still a new focus event.
                            app.last = None;
                            return;
                        }
                        if app.last.as_ref() != Some(&(name.clone(), n)) {
                            if let Some(t) = &tray {
                                let _ = t.set_tooltip(Some(if app.config.paused {
                                    if chinese(&app.config.language) {
                                        "DialDeck · 已暂停".into()
                                    } else {
                                        "DialDeck · Paused".into()
                                    }
                                } else {
                                    format!(
                                        "DialDeck · {}",
                                        if n == 0
                                            && app.config.profiles[0].name == "日常"
                                            && !chinese(&app.config.language)
                                        {
                                            "Everyday"
                                        } else {
                                            &app.config.profiles[n].name
                                        }
                                    )
                                }));
                            }
                            if !name.is_empty() && !app.smoke {
                                app.recent.retain(|s| s != &name);
                                app.recent.insert(0, name.clone());
                                app.recent.truncate(12);
                            }
                            if app.visible {
                                emit(&web, json!({"active":n,"app":name,"recent":app.recent}));
                            }
                            app.last_match = Some((name.clone(), n));
                            app.last = Some((name, n));
                        }
                    } else {
                        app.follower.reset();
                    }
                }
            }
            _ => {}
        }
    })
}

// Manual benchmark. No hardware writes, key injection or network calls.
#[cfg(test)]
mod timings {
    use super::*;
    use std::hint::black_box;

    fn sample<T>(name: &str, n: usize, mut task: impl FnMut() -> T) {
        for _ in 0..20 {
            black_box(task());
        }
        let mut times = Vec::with_capacity(n);
        for _ in 0..n {
            let start = Instant::now();
            black_box(task());
            times.push(start.elapsed().as_nanos());
        }
        times.sort_unstable();
        println!(
            "{name} n={n} median={} ns p95={} ns",
            times[n / 2],
            times[n * 95 / 100]
        );
    }

    #[test]
    #[ignore = "local performance check with a desktop session"]
    fn dispatch_latency() {
        let cfg = actions::catalog();
        let title = "Workspace";
        let app = "codex";
        let state = json!({});
        let p = &cfg.profiles[1];
        let mut gate = debounce::Debounce::default();
        let mut now = Instant::now();
        sample("shortcut", 5000, || {
            now += Duration::from_millis(40);
            gate.accept_input(1, false, now, false);
            assert!(gate.accept_input(1, true, now, false));
            let idx = cfg.select(black_box(app), title);
            let plan = actions::plan(&p.bindings[1], app, &p.name, 1, &state).unwrap();
            actions::authorize(p, idx, app, title, &plan).unwrap();
            plan
        });
        let script = Binding {
            label: "test".into(),
            key: "".into(),
            script: "state.n=(state.n||0)+1; deck.agent('review'); deck.show(state.n)".into(),
        };
        sample("quickjs", 400, || {
            actions::plan(&script, app, &p.name, 1, &state).unwrap()
        });
        sample("foreground", 1000, get_active);
        sample("profile", 5000, || cfg.select(black_box(app), title));
    }
}
