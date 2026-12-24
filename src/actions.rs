use anyhow::{Result, anyhow, bail, ensure};
use enigo::{Axis, Direction, Enigo, Key, Keyboard, Mouse};
use rquickjs::{CatchResultExt, Context, Runtime};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Binding {
    pub label: String,
    pub key: String,
    pub script: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Profile {
    #[serde(default)]
    pub disabled: bool,
    #[serde(default)]
    pub lighting: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scene: Option<crate::lighting::Scene>,
    #[serde(default)]
    pub port: Option<u16>,
    pub name: String,
    pub app: String,
    pub title: String,
    pub bindings: [Binding; 6],
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Config {
    pub profiles: Vec<Profile>,
    pub pinned: Option<usize>,
    pub paused: bool,
    #[serde(default)]
    pub language: String,
    #[serde(default)]
    pub theme: Theme,
    #[serde(default)]
    pub software_rendering: bool,
    #[serde(default)]
    pub knob_left: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    System,
    Light,
    Dark,
}

pub const INPUTS: [&str; 6] = ["key1", "key2", "key3", "left", "press", "right"];

pub fn defaults() -> Config {
    let mut c = catalog();
    c.profiles.truncate(1);
    c
}

pub fn catalog() -> Config {
    let create = |name: &str, app: &str, title: &str, keys: [(&str, &str); 6]| Profile {
        disabled: false,
        lighting: false,
        scene: None,
        port: None,
        name: name.into(),
        app: app.into(),
        title: title.into(),
        bindings: keys.map(|(l, k)| Binding {
            label: l.into(),
            key: k.into(),
            script: String::new(),
        }),
    };
    let daily = if cfg!(target_os = "macos") {
        [
            ("截取区域", "Cmd+Shift+4"),
            ("聚焦搜索", "Cmd+Space"),
            ("播放 / 暂停", "PlayPause"),
        ]
    } else if cfg!(windows) {
        [
            ("截取区域", "Win+Shift+S"),
            ("剪贴板历史", "Win+V"),
            ("播放 / 暂停", "PlayPause"),
        ]
    } else {
        [
            ("截图", "PrintScreen"),
            ("切换窗口", "Alt+Tab"),
            ("播放 / 暂停", "PlayPause"),
        ]
    };
    Config {
        language: "system".into(),
        theme: Theme::System,
        software_rendering: false,
        knob_left: false,
        paused: false,
        pinned: None,
        profiles: vec![
            create(
                "日常",
                "",
                "",
                [
                    daily[0],
                    daily[1],
                    daily[2],
                    ("降低音量", "VolumeDown"),
                    ("静音", "Mute"),
                    ("提高音量", "VolumeUp"),
                ],
            ),
            create(
                "Codex",
                "=codex",
                "",
                [
                    ("待处理会话", "Mod+Alt+A"),
                    ("代码审查", "Ctrl+Shift+G"),
                    ("新建会话", "Mod+N"),
                    ("上一会话", "Ctrl+Shift+Tab"),
                    ("命令菜单", "Mod+Shift+P"),
                    ("下一会话", "Ctrl+Tab"),
                ],
            ),
            create(
                "Camera Raw",
                "photoshop|bridge|camera raw",
                "camera raw|camera raw 滤镜|camera raw filter|cameraraw",
                [
                    ("循环对比视图", "Q"),
                    ("撤销", "Mod+Z"),
                    ("重做", "Mod+Shift+Z"),
                    ("缩小", "Mod+Minus"),
                    ("适合窗口", "Mod+0"),
                    ("放大", "Mod+Equal"),
                ],
            ),
            create(
                "Photoshop",
                "photoshop",
                "",
                [
                    ("画笔", "B"),
                    ("撤销", "Mod+Z"),
                    ("重做", "Mod+Shift+Z"),
                    ("减小画笔", "BracketLeft"),
                    ("适合窗口", "Mod+0"),
                    ("增大画笔", "BracketRight"),
                ],
            ),
        ],
    }
}

pub fn canonical(path: &str, name: &str) -> String {
    let p = path.to_lowercase().replace('\\', "/");
    let exe = p
        .rsplit('/')
        .next()
        .unwrap_or("")
        .trim_end_matches(".exe")
        .trim_end_matches(".app");
    if exe == "codex"
        || (exe == "chatgpt" && (p.contains("/openai.codex_") || p.contains("/codex.app/")))
    {
        return "codex".into();
    }
    if exe.is_empty() {
        name.trim()
            .to_lowercase()
            .trim_end_matches(".exe")
            .trim_end_matches(".app")
            .to_owned()
    } else {
        exe.into()
    }
}

fn matches(s: &str, rule: &str) -> bool {
    rule.trim().is_empty()
        || rule.to_lowercase().split('|').map(str::trim).any(|q| {
            !q.is_empty()
                && match q.strip_prefix('=') {
                    Some(exact) => s.to_lowercase() == exact,
                    None => s.to_lowercase().contains(q),
                }
        })
}

impl Config {
    /// Profiles use positions from the viewer's left. A half turn preserves rotation sense.
    pub fn position(&self, i: usize) -> usize {
        if self.knob_left && i < 3 { 2 - i } else { i }
    }
    pub fn select(&self, app: &str, title: &str) -> usize {
        if let Some(i) = self.pinned {
            return if self.profiles[i].disabled { 0 } else { i };
        }
        self.profiles
            .iter()
            .enumerate()
            .skip(1)
            .rev()
            .filter(|(_, p)| matches(app, &p.app) && matches(title, &p.title))
            .max_by_key(|(_, p)| !p.title.trim().is_empty())
            .map_or(0, |(i, p)| if p.disabled { 0 } else { i })
    }
    pub fn validate(&self) -> Result<()> {
        ensure!(
            (1..=32).contains(&self.profiles.len())
                && self.pinned.is_none_or(|n| n < self.profiles.len()),
            "配置数量或锁定项无效"
        );
        for (i, p) in self.profiles.iter().enumerate() {
            ensure!(
                !p.name.trim().is_empty()
                    && p.name.len() <= 100
                    && p.app.len() + p.title.len() <= 512,
                "配置名称或规则过长"
            );
            ensure!(
                i == 0 || !p.app.trim().is_empty() || !p.title.trim().is_empty(),
                "需要应用名或标题规则"
            );
            ensure!(
                i != 0 || (!p.lighting && p.port.is_none() && !p.disabled),
                "Default mapping must stay local with original lighting"
            );
            if let Some(scene) = p.scene {
                ensure!(i != 0, "Everyday cannot have a lighting scene");
                scene.palette.validate()?;
            }
            ensure!(p.port.is_none_or(|n| n >= 1024), "Port must be 1024–65535");
            for b in &p.bindings {
                ensure!(
                    b.label.len() <= 120 && b.key.len() <= 100 && b.script.len() <= 8192,
                    "动作内容过长"
                );
                if b.script.is_empty() {
                    parse(&b.key)?;
                } else {
                    compile(&b.script)?;
                }
            }
        }
        Ok(())
    }
}

fn parse(value: &str) -> Result<Vec<Key>> {
    let mut parts = value
        .split('+')
        .map(|x| x.trim().to_ascii_lowercase())
        .collect::<Vec<_>>();
    let code = parts.pop().unwrap();
    let mut keys = vec![];
    for m in parts {
        let k = match m.as_str() {
            "mod" if cfg!(target_os = "macos") => Key::Meta,
            "ctrl" | "control" | "mod" => Key::Control,
            "cmd" | "win" | "super" | "meta" => Key::Meta,
            "shift" => Key::Shift,
            "alt" | "option" => Key::Alt,
            _ => bail!("未知修饰键 {m}"),
        };
        ensure!(!keys.contains(&k), "重复的修饰键");
        keys.push(k);
    }
    let key = match code.as_str() {
        "volumeup" => Key::VolumeUp,
        "volumedown" => Key::VolumeDown,
        "mute" => Key::VolumeMute,
        "playpause" => Key::MediaPlayPause,
        "nexttrack" => Key::MediaNextTrack,
        "prevtrack" => Key::MediaPrevTrack,
        "tab" => Key::Tab,
        "space" => Key::Space,
        "enter" => Key::Return,
        "escape" | "esc" => Key::Escape,
        "backspace" => Key::Backspace,
        "delete" => Key::Delete,
        "arrowleft" | "left" => Key::LeftArrow,
        "arrowright" | "right" => Key::RightArrow,
        "up" | "arrowup" => Key::UpArrow,
        "down" | "arrowdown" => Key::DownArrow,
        "pageup" => Key::PageUp,
        "pagedown" => Key::PageDown,
        "home" => Key::Home,
        "end" => Key::End,
        "f1" => Key::F1,
        "f2" => Key::F2,
        "f3" => Key::F3,
        "f4" => Key::F4,
        "f5" => Key::F5,
        "f6" => Key::F6,
        "f7" => Key::F7,
        "f8" => Key::F8,
        "f9" => Key::F9,
        "f10" => Key::F10,
        "f11" => Key::F11,
        "f12" => Key::F12,
        #[cfg(target_os = "linux")]
        "printscreen" => Key::Other(0xff61),
        s => {
            let c = match s {
                "bracketleft" => '[',
                "bracketright" => ']',
                "minus" => '-',
                "equal" => '=',
                "comma" => ',',
                "period" => '.',
                "slash" => '/',
                "backquote" => '\x60',
                "backslash" => '\\',
                "semicolon" => ';',
                "quote" => '\'',
                _ if s.len() == 1 && s.is_ascii() => s.chars().next().unwrap(),
                _ => bail!("不支持的键 {code}"),
            };
            #[cfg(windows)]
            {
                let vk = match c {
                    '[' => 219,
                    ']' => 221,
                    '-' => 189,
                    '=' => 187,
                    ',' => 188,
                    '.' => 190,
                    '/' => 191,
                    '\x60' => 192,
                    '\\' => 220,
                    ';' => 186,
                    '\'' => 222,
                    _ if c.is_ascii_alphanumeric() => c.to_ascii_uppercase() as u32,
                    _ => bail!("不支持的键 {c}"),
                };
                Key::Other(vk)
            }
            #[cfg(not(windows))]
            {
                Key::Unicode(c)
            }
        }
    };
    keys.push(key);
    Ok(keys)
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
pub enum Step {
    Key(String),
    Text(String),
    Scroll(i32),
}

pub fn execute(plan: &Plan) -> Result<()> {
    if plan.steps.is_empty() {
        return Ok(());
    }
    let mut kb = Enigo::new(&Default::default()).map_err(|e| anyhow!("{e}"))?;
    for step in &plan.steps {
        match step {
            Step::Text(s) => kb.text(s)?,
            Step::Scroll(n) => kb.scroll(*n, Axis::Vertical)?,
            Step::Key(chord) => {
                let keys = parse(chord)?;
                for k in &keys[..keys.len() - 1] {
                    kb.key(*k, Direction::Press)?;
                }
                kb.key(*keys.last().unwrap(), Direction::Click)?;
                for k in keys[..keys.len() - 1].iter().rev() {
                    kb.key(*k, Direction::Release)?;
                }
            }
        }
    }
    Ok(())
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Plan {
    pub steps: Vec<Step>,
    pub note: String,
    pub state: Value,
    pub led: Option<u8>,
    pub rgb: Option<crate::lighting::Patch>,
    pub http: Option<Value>,
}

pub fn authorize(p: &Profile, index: usize, app: &str, title: &str, plan: &Plan) -> Result<()> {
    let specific = index > 0 && !p.disabled && matches(app, &p.app) && matches(title, &p.title);
    ensure!(
        (plan.led.is_none() && plan.rgb.is_none()) || specific && p.lighting,
        "LED permission required on a matching app profile"
    );
    ensure!(
        plan.http.is_none() || specific && p.port.is_some(),
        "Set a local port on a matching app profile"
    );
    Ok(())
}

fn js(src: &str) -> Result<String> {
    let runtime = Runtime::new().map_err(|e| anyhow!("{e}"))?;
    runtime.set_memory_limit(8 * 1024 * 1024);
    runtime.set_max_stack_size(256 * 1024);
    let stop = Instant::now() + Duration::from_millis(60);
    runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() > stop)));
    let ctx = Context::full(&runtime).map_err(|e| anyhow!("{e}"))?;
    ctx.with(|c| {
        c.eval::<String, _>(src)
            .catch(&c)
            .map_err(|e| anyhow!("JS · {e}"))
    })
}

fn compile(body: &str) -> Result<()> {
    ensure!(body.len() <= 8192, "脚本过长");
    js(&format!(
        "new Function('ctx','deck','state',{}); 'ok'",
        serde_json::to_string(body)?
    ))?;
    Ok(())
}

pub fn plan(b: &Binding, app: &str, profile: &str, index: usize, state: &Value) -> Result<Plan> {
    ensure!(index < 6, "未知按键");
    if b.script.is_empty() {
        parse(&b.key)?;
        return Ok(Plan {
            steps: vec![Step::Key(b.key.clone())],
            led: None,
            rgb: None,
            http: None,
            note: String::new(),
            state: state.clone(),
        });
    }
    ensure!(b.script.len() <= 8192, "脚本过长");
    let ctx = json!({
        "app": app,
        "profile": profile,
        "input": INPUTS[index],
        "delta": match index { 3 => -1, 5 => 1, _ => 0 },
        "platform": std::env::consts::OS
    });
    let code = format!(
        "({})({ctx},{state},{},{})",
        include_str!("runtime.js").trim().trim_end_matches(';'),
        serde_json::to_string(&b.script)?,
        include_str!("commands.json")
    );
    let output = js(&code)?;
    ensure!(output.len() < 16384, "脚本结果超长");
    let result: Plan = serde_json::from_str(&output)?;
    ensure!(
        result.steps.len() <= 12
            && result.note.len() <= 300
            && result.state.is_object()
            && result.state.to_string().len() <= 4096,
        "脚本结果超出限制"
    );
    for step in &result.steps {
        match step {
            Step::Key(key) => {
                parse(key)?;
            }
            Step::Text(text) => ensure!(
                text.len() <= 1024 && !text.chars().any(char::is_control),
                "Use a single line up to 1024 bytes"
            ),
            Step::Scroll(n) => ensure!((-20..=20).contains(n), "Scroll range: -20..20"),
        }
    }
    ensure!(result.led.is_none_or(|n| n <= 5), "Invalid LED mode");
    if let Some(rgb) = result.rgb {
        ensure!(
            result.led == Some(1) && rgb.iter().any(Option::is_some),
            "Invalid RGB action"
        );
    }
    if let Some(h) = &result.http {
        ensure!(
            h.to_string().len() <= 4096
                && h["event"]
                    .as_str()
                    .is_some_and(|s| !s.is_empty() && s.len() <= 80),
            "Invalid HTTP event"
        );
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn themes_are_local_and_backwards_compatible() {
        let mut old = serde_json::to_value(defaults()).unwrap();
        old.as_object_mut().unwrap().remove("theme");
        old.as_object_mut().unwrap().remove("software_rendering");
        let legacy: Config = serde_json::from_value(old.clone()).unwrap();
        assert!(!legacy.software_rendering);
        assert!(!legacy.knob_left);
        let mut flipped = legacy.clone();
        flipped.knob_left = true;
        assert_eq!(
            [0, 1, 2, 3, 4, 5].map(|i| flipped.position(i)),
            [2, 1, 0, 3, 4, 5]
        );
        assert!(
            !crate::transfer::export(&flipped)
                .unwrap()
                .contains("knob_left")
        );
        let local = Config {
            software_rendering: true,
            ..legacy
        };
        assert!(
            !crate::transfer::export(&local)
                .unwrap()
                .contains("software_rendering")
        );
        assert_eq!(
            serde_json::from_value::<Config>(old).unwrap().theme,
            Theme::System
        );
        for t in [Theme::System, Theme::Dark, Theme::Light] {
            let mut cfg = defaults();
            cfg.theme = t;
            let c: Config = serde_json::from_str(&serde_json::to_string(&cfg).unwrap()).unwrap();
            assert_eq!(c.theme, t);
            assert!(!crate::transfer::export(&cfg).unwrap().contains("\"theme\""));
        }
    }
    #[test]
    fn selection() {
        let mut c = catalog();
        c.validate().unwrap();
        assert_eq!(
            canonical(
                r"C:\Program Files\WindowsApps\OpenAI.Codex_123\app\ChatGPT.exe",
                ""
            ),
            "codex"
        );
        assert_eq!(canonical("ChatGPT.exe", ""), "chatgpt");
        assert_eq!(canonical("", " MyEditor.EXE "), "myeditor");
        assert_eq!(canonical("", "Example.app"), "example");
        assert_eq!(canonical("/Applications/Codex.app", ""), "codex");
        assert_eq!(c.select("Photoshop", "Camera Raw 18"), 2);
        assert_eq!(c.select("Photoshop", "file.psd"), 3);
        assert_eq!(c.select("firefox", "Codex"), 0);
        assert_eq!(c.select("codex", ""), 1);
        c.pinned = Some(0);
        assert_eq!(c.select("codex", ""), 0);
    }
    #[test]
    fn reference_matches_runtime() {
        let b = Binding {
            label: String::new(),
            key: String::new(),
            script: "state.api=Object.keys(deck);state.fields=Object.keys(ctx)".into(),
        };
        let state = plan(&b, "codex", "Demo", 0, &json!({})).unwrap().state;
        let reference = include_str!("../docs/API.md");
        let hints = include_str!("../ui/editor.js");
        for (group, key) in [("deck", "api"), ("ctx", "fields")] {
            for method in state[key].as_array().unwrap() {
                let name = method.as_str().unwrap();
                assert!(
                    reference.contains(&format!("{group}.{name}")),
                    "Reference missing {name}"
                );
                assert!(
                    hints.contains(&format!("{name:?}")),
                    "Editor missing {name}"
                );
            }
        }
        let commands: Value = serde_json::from_str(include_str!("commands.json")).unwrap();
        for (app, actions) in commands["agents"].as_object().unwrap() {
            for (name, key) in actions.as_object().unwrap() {
                assert!(reference.contains(name));
                let b = Binding {
                    script: format!("deck.agent('{name}')"),
                    ..b.clone()
                };
                let test = plan(&b, app, "Demo", 0, &json!({})).unwrap();
                assert_eq!(test.steps, [Step::Key(key.as_str().unwrap().to_owned())]);
            }
        }
    }

    #[test]
    fn saved_configuration() {
        let mut c = catalog();
        c.profiles[2].app = "bridge | photoshop".into();
        c.profiles[2].title = "editor | raw".into();
        let copy: Config = serde_json::from_str(&serde_json::to_string(&c).unwrap()).unwrap();
        assert_eq!(copy.select("Bridge", "RAW"), 2);
        assert_eq!(copy.select("Photoshop", "image"), 3);
        c.pinned = Some(99);
        assert!(c.validate().is_err());
        c.pinned = None;
        c.profiles[1].bindings[0].script = "if (".into();
        assert!(c.validate().is_err());
    }
    #[test]
    fn route_foreground_across_apps_and_exclude_unrelated_chatgpt() {
        let c = catalog();
        let windows = [
            (
                r"C:\Program Files\WindowsApps\OpenAI.Codex_26.12\app\ChatGPT.exe",
                "",
                1,
            ),
            (r"C:\Apps\Chrome.exe", "Codex", 0),
            (r"C:\Apps\Photoshop.exe", "Camera Raw Filter", 2),
            (r"C:\Apps\Photoshop.exe", "test.psd", 3),
            (r"C:\Apps\ChatGPT.exe", "", 0),
            (r"C:\Apps\Codex.exe", "", 1),
        ];
        for (path, title, expected) in windows {
            assert_eq!(c.select(&canonical(path, ""), title), expected);
        }
    }

    #[test]
    fn shared_state_and_media() {
        let b = Binding {
            label: "test".into(),
            key: String::new(),
            script: "state.count = (state.count || 0) + ctx.delta;
                     deck.media(ctx.delta > 0 ? 'VolumeUp' : 'VolumeDown')"
                .into(),
        };
        let a = plan(&b, "desktop", "home", 5, &json!({})).unwrap();
        assert_eq!(a.state["count"], 1);
        assert_eq!(a.steps, [Step::Key("VolumeUp".into())]);
        let a = plan(&b, "desktop", "home", 3, &a.state).unwrap();
        assert_eq!(a.state["count"], 0);
        assert_eq!(a.steps, [Step::Key("VolumeDown".into())]);
    }
    #[test]
    fn fallback_and_permissions() {
        let mut c = catalog();
        assert_eq!(defaults().profiles.len(), 1);
        let mut p = check("deck.led(3);deck.http('focus',{n:1})").unwrap();
        c.profiles[2].disabled = true;
        assert_eq!(c.select("photoshop", "Camera Raw"), 0);
        assert!(authorize(&c.profiles[0], 0, "codex", "", &p).is_err());
        assert!(authorize(&c.profiles[1], 1, "codex", "", &p).is_err());
        c.profiles[1].lighting = true;
        c.profiles[1].port = Some(9000);
        assert!(authorize(&c.profiles[1], 1, "codex", "", &p).is_ok());
        assert!(authorize(&c.profiles[1], 1, "notepad", "", &p).is_err());
        p.http = None;
        assert!(authorize(&c.profiles[1], 0, "codex", "", &p).is_err());
        assert!(check("deck.led(6)").is_err());
        assert!(check("deck.text('a\\nb')").is_err());
        assert!(check("deck.scroll(21)").is_err());
        assert_eq!(
            check("deck.agent('review');deck.repeat(2,'A');deck.text('x');deck.scroll(2)")
                .unwrap()
                .steps
                .len(),
            5
        );
    }

    fn check(script: &str) -> Result<Plan> {
        plan(
            &Binding {
                label: String::new(),
                key: String::new(),
                script: script.into(),
            },
            "codex",
            "Codex",
            3,
            &json!({}),
        )
    }
    #[test]
    fn rgb_patch_requires_permission_and_merges_once() {
        let cmd = check("deck.rgb(1, '#ff8000'); deck.rgb(3, null)").unwrap();
        assert_eq!(cmd.rgb, Some([Some([255, 128, 0]), None, Some([0; 3])]));
        assert_eq!(cmd.led, Some(1));
        let mut c = catalog();
        assert!(authorize(&c.profiles[1], 1, "codex", "", &cmd).is_err());
        c.profiles[1].lighting = true;
        assert!(authorize(&c.profiles[1], 1, "codex", "", &cmd).is_ok());
        let all = check("deck.rgb('all', '#0180FE')").unwrap();
        assert_eq!(all.rgb, Some([Some([1, 128, 254]); 3]));
        assert!(check("deck.rgb(4, '#ffffff')").is_err());
        assert!(check("deck.rgb(1, 'red')").is_err());
        assert!(check("deck.led(0);deck.rgb(1,null)").is_err());
        assert!(check("deck.rgb(1,null);deck.led(0)").is_err());
    }
    #[test]
    fn sandbox() {
        let p = check("state.n=ctx.delta;deck.key('Ctrl+Shift+Tab');deck.show(ctx.app)").unwrap();
        assert_eq!(p.state["n"], -1);
        assert_eq!(p.note, "codex");
        assert_eq!(p.steps, [Step::Key("Ctrl+Shift+Tab".into())]);
        assert!(check("fetch('https://example.org')").is_err());
        assert!(check("deck.key('F13')").is_err());
        assert!(check("while(true){}").is_err());
        assert!(check("for(let i=0;i<13;i++)deck.key('A')").is_err());
    }
}
