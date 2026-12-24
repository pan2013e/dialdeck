"use strict";
const $ = (id) => document.getElementById(id),
  txt = (id, x) => ($(id).textContent = x);
const send = (op, fields = {}) =>
  window.ipc.postMessage(JSON.stringify({ op, ...fields }));
let zh = false,
  platform,
  config,
  base,
  library = [],
  recent = [],
  pi = 0,
  ki = 0,
  app = "",
  active = 0,
  device = {},
  bluetooth = false,
  dirty = false,
  recording = false,
  dialogMode = "",
  timer,
  smoke = false,
  started = false;
const t = (en, cn) => (zh ? cn : en),
  name = (s) => (zh ? s : Object.hasOwn(labels, s) ? labels[s] : s);
function message(s) {
  if (zh) return errorsZh[s] || s;
  if (!s) return "";
  return Object.entries(labels)
    .filter(([k]) => k.length > 3)
    .reduce((m, [k, v]) => m.replaceAll(k, v), s)
    .replace(
      /槽位 (\d+) 已由其他配置修改，停止操作/,
      "Slot $1 was modified elsewhere. Stopped.",
    )
    .replace(
      /槽位 (\d+) 回读不符，已停止。请保留备份并检查设备。/,
      "Readback mismatch in slot $1. Stopped. Keep your backup.",
    );
}
let controls = [],
  choices = [];
const profile = () => config.profiles[pi],
  binding = () => profile().bindings[ki],
  cancel = () => button(t("Cancel", "取消"), closeDialog);
// Shortcut profiles never need CodeMirror. The host serves the bundled code
// once per WebView. Resolve against the current binding, not a stale selection.
let editor = null,
  loading = null;
function loadEditor() {
  if (editor) return Promise.resolve(editor);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        loading = null;
        $("code").removeAttribute("aria-busy");
        reject(
          new Error(
            t(
              "Editor unavailable. Click JavaScript to retry.",
              "编辑器加载失败，请点击 JavaScript 重试。",
            ),
          ),
        );
      }, 5000);
      $("code").setAttribute("aria-busy", "true");
      window.editorReady = () => {
        clearTimeout(timer);
        window.editorReady = null;
        $("code").removeAttribute("aria-busy");
        editor ??= window.mountEditor(
          $("code"),
          (s) => {
            binding().script = s || " ";
            changed(600);
          },
          () => zh,
        );
        editor.set(binding().script);
        resolve(editor);
      };
      if (window.mountEditor) window.editorReady();
      else send("editor");
    });
  }
  return loading;
}
function focusEditor() {
  loadEditor()
    .then((e) => {
      if (!dialogMode && !$("scripting").hidden) e.view.focus();
    })
    .catch((e) => notice(e.message));
}

// Notify the host only when entering or leaving an idle period.
function trackIdle() {
  let idle = false,
    lastInput = performance.now(),
    timer;
  function check() {
    const remaining = 8000 - (performance.now() - lastInput);
    if (remaining > 0) {
      timer = setTimeout(check, remaining);
      return;
    }
    timer = null;
    if (!idle) {
      idle = true;
      send("memory", { idle: true });
    }
  }
  function wake() {
    lastInput = performance.now();
    if (idle) {
      idle = false;
      send("memory", { idle: false });
    }
    if (!timer) timer = setTimeout(check, 8000);
  }
  for (const event of [
    "focus",
    "pointerdown",
    "keydown",
    "wheel",
    "input",
    "compositionstart",
  ]) {
    window.addEventListener(event, wake, { passive: true, capture: true });
  }
  wake();
}
const modes = () => ({
  system: t("System", "跟随系统"),
  light: t("Light", "浅色"),
  dark: t("Dark", "深色"),
});
function applyAppearance() {
  const mode = config.theme || "system";
  const resolved = resolveTheme(mode);
  document.documentElement.dataset.theme = resolved;
  editor?.setDark(resolved === "dark");
  const control = $("appearance");
  control.replaceChildren(glyph(mode));
  control.title = t("Preferences", "偏好设置") + " · " + modes()[mode];
  control.ariaLabel = control.title;
  if (dialogMode === "appearance") {
    for (const b of $("themes").children)
      b.setAttribute("aria-pressed", b.dataset.mode === mode);
    const lang = config.language || "system";
    for (const b of $("languages").children)
      b.setAttribute("aria-pressed", b.dataset.lang === lang);
  }
}
systemDark.addEventListener("change", () => {
  if (config) applyAppearance();
});
function preferences() {
  openDialog(
    t("Preferences", "偏好设置"),
    '<div class="pref-label" id="themeLabel"></div><div id="themes" role="group" aria-labelledby="themeLabel"></div><div class="pref-label" id="langLabel"></div><div id="languages" role="group" aria-labelledby="langLabel"></div>',
    [button(t("Done", "完成"), closeDialog, "solid")],
    "appearance",
  );
  if (platform === "windows") {
    const row = document.createElement("label");
    row.className = "render-mode";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.id = "software";
    toggle.checked = !!config.software_rendering;
    toggle.onchange = () => send("renderMode", { software: toggle.checked });
    const detail = document.createElement("small");
    detail.textContent = t(
      "Software rendering · Restart required",
      "软件渲染 · 重启后生效",
    );
    row.append(toggle, t("Reduce memory use", "低内存模式"), detail);
    $("languages").after(row);
  }
  $("themeLabel").append(glyph("light"), t("Appearance", "外观"));
  $("langLabel").append(glyph("browser"), t("Language", "语言"));
  for (const [id, label] of [
    ["system", t("System", "跟随系统")],
    ["zh", "简体中文"],
    ["en", "English"],
  ]) {
    const choice = button(label, () => send("language", { language: id }));
    choice.dataset.lang = id;
    if (id !== "system") choice.lang = id === "zh" ? "zh-CN" : "en";
    choice.prepend(glyph("check"));
    $("languages").append(choice);
  }
  for (const [mode, label] of Object.entries(modes())) {
    const card = button("", () => send("theme", { theme: mode }));
    card.dataset.mode = mode;
    const sample = document.createElement("span");
    sample.className = "sample";
    sample.innerHTML = "<i></i><i></i><i></i>";
    const title = document.createElement("span");
    title.append(glyph(mode), label);
    card.append(sample, title);
    $("themes").append(card);
  }
  applyAppearance();
}
$("appearance").onclick = preferences;
$("lang").onclick = preferences;
function button(label, fn, cls = "") {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = fn;
  b.className = cls;
  return b;
}
function notice(s) {
  const el = $("notice");
  ($("dialog").open ? $("dialog") : document.body).append(el);
  el.textContent = message(s);
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), 4000);
}
function openDialog(title, html, buttons = [], mode = "") {
  stopRecording();
  if (dialogMode === "padGuide") send("inspect", { enabled: false });
  dialogMode = mode;
  txt("title", title);
  dismissMenu();
  $("dialog").className = mode;
  $("content").classList.remove("locked");
  $("content").innerHTML = html;
  const r = document.createElement("div");
  r.className = "row";
  r.append(...buttons);
  $("content").append(r);
  if (!$("dialog").open) $("dialog").showModal();
  $("dialog").scrollTop = 0;
  $("title").focus({ preventScroll: true });
}
function closeDialog() {
  dismissMenu();
  if (dialogMode === "padGuide") send("inspect", { enabled: false });
  if (dialogMode === "learn") send("cancel");
  if (dialogMode === "welcome") send("welcomed");
  dialogMode = "";
  $("dialog").close();
  $("notice").hidden = true;
}
$("close").onclick = closeDialog;
$("dialog").oncancel = (e) => {
  e.preventDefault();
  closeDialog();
};
let hidden = false;
function parkIfClean() {
  if (hidden && !dirty && !composing && !problem)
    send("park", { selection: [pi, ki] });
}
let revision = 0,
  sentRevision = -1,
  saveTimer,
  problem = "",
  quitPending = false,
  composing = false;
function saveState() {
  const b = $("save");
  b.disabled = !problem;
  b.classList.toggle("failed", !!problem);
  b.title =
    problem ||
    t("Valid edits are applied automatically", "有效修改自动保存并生效");
  txt(
    "save",
    problem
      ? t("Retry", "重试保存")
      : dirty
        ? t("Saving…", "保存中…")
        : t("Auto-saved", "已自动保存"),
  );
  decorate("save", problem ? "reset" : dirty ? "save" : "check");
}
function flush() {
  clearTimeout(saveTimer);
  if (!dirty || composing || sentRevision === revision) return;
  sentRevision = revision;
  send("save", { config, revision });
}
function changed(delay = 0) {
  dirty = true;
  revision++;
  if (problem) $("notice").hidden = true;
  problem = "";
  clearTimeout(saveTimer);
  saveState();
  txt("preview", "");
  renderList();
  if (delay) saveTimer = setTimeout(flush, delay);
  else flush();
}
function quit() {
  if (!dirty) {
    send("quit");
    return;
  }
  if (problem) {
    if (!$("dialog").open)
      openDialog(
        t("Discard invalid changes?", "放弃未保存的修改？"),
        '<p id="reason"></p>',
        [
          cancel(),
          button(
            t("Discard & quit", "放弃并退出"),
            () => send("quit"),
            "danger",
          ),
        ],
      );
    if ($("reason")) txt("reason", problem);
    return;
  }
  quitPending = true;
  flush();
}
$("save").onclick = () => {
  problem = "";
  sentRevision = -1;
  saveState();
  flush();
};
document.addEventListener(
  "compositionstart",
  () => {
    composing = true;
  },
  true,
);
document.addEventListener(
  "compositionend",
  () => {
    composing = false;
    if (dirty) saveTimer = setTimeout(flush, 400);
  },
  true,
);
window.addEventListener("blur", () => {
  if (!problem) flush();
});
window.addEventListener(
  "keydown",
  (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && !recording) {
      e.preventDefault();
      if (problem) $("save").click();
      else flush();
    }
  },
  true,
);
function removeProfile(i) {
  if (!Number.isInteger(i) || i <= 0 || i >= config.profiles.length) return;
  const candidate = config.profiles[i];
  openDialog(t("Delete profile?", "删除配置？"), '<p id="deleteTarget"></p>', [
    cancel(),
    button(
      t("Delete", "删除"),
      () => {
        if (config.profiles[i] !== candidate) return closeDialog();
        config.profiles.splice(i, 1);
        const pin = config.pinned;
        if (pin === i) config.pinned = null;
        else if (pin !== null && pin > i) config.pinned--;
        if (active === i) active = 0;
        else if (active > i) active--;
        const next = pi === i ? 0 : pi > i ? pi - 1 : pi;
        choose(next);
        changed();
      },
      "danger",
    ),
  ]);
  txt(
    "deleteTarget",
    t(
      "Remove “" +
        candidate.name +
        "” and its six actions? Other profiles and hardware settings stay unchanged.",
      "将移除「" +
        candidate.name +
        "」和它的六个动作。其他配置和硬件键位保持不变。",
    ),
  );
}
$("remove").onclick = () => removeProfile(pi);
function setMode(pin) {
  config.pinned = pin;
  $("mode").value = pin ?? "auto";
  live();
  changed();
}
function toggleProfile(i) {
  if (i <= 0 || !config.profiles[i]) return;
  config.profiles[i].disabled = !config.profiles[i].disabled;
  config.pinned = null;
  render();
  changed();
}
const wirelessOnly = () => bluetooth && !device.codes;
function live() {
  txt("pause", config.paused ? t("Resume", "恢复") : t("Pause", "暂停"));
  const current = config.pinned ?? active;
  const label = name((config.profiles[current] || config.profiles[0]).name);
  const known = app || config.pinned !== null;
  txt(
    "live",
    config.paused
      ? t("Paused", "已暂停")
      : !device.codes && !bluetooth
        ? t("Offline", "未连接")
        : known
          ? t("Active · ", "生效配置 · ") + label
          : t("Waiting for focus", "等待应用切换"),
  );
  decorate("pause", config.paused ? "play" : "pause");
  $("live").classList.toggle("paused", config.paused);
  $("live").classList.toggle("offline", !device.codes && !bluetooth);
  $("live").title =
    app && !config.paused && (device.codes || bluetooth)
      ? app + " → " + label
      : $("live").textContent;
}
function language(keepEditor = false) {
  applyAppearance();
  document.documentElement.lang = zh ? "zh-CN" : "en";
  controls = zh
    ? ["按键 1", "按键 2", "按键 3", "旋钮左转", "按下旋钮", "旋钮右转"]
    : ["Key 1", "Key 2", "Key 3", "Turn left", "Press dial", "Turn right"];
  $("lang").replaceChildren(glyph("browser"), t("Language", "语言"));
  $("lang").title =
    t("Language", "语言") +
    " · " +
    (config.language === "system" || !config.language
      ? t("System", "跟随系统")
      : t("English", "简体中文"));
  $("lang").ariaLabel = $("lang").title;
  for (const [id, en, cn] of [
    ["profilesTitle", "PROFILES", "应用配置"],
    ["modeTitle", "MODE", "运行模式"],
    ["import", "Import", "导入"],
    ["export", "Export", "导出"],
    ["browse", "Add app", "添加应用"],
    ["help", "Guide", "指南"],
    ["quit", "Quit", "退出"],
    ["rules", "Rules", "匹配规则"],
    ["layout", "Controls", "控制布局"],
    ["layer", "Key guide ↗", "实体按键 ↗"],
    ["shortcut", "Shortcut", "快捷键"],
    ["labelTitle", "Action name", "动作名称"],
    ["keyTitle", "Shortcut", "快捷键"],
    ["commonTitle", "Quick picks", "常用动作"],
    ["api", "API & examples ↗", "API 与示例 ↗"],
    ["test", "Test", "试运行"],
    ["testhint", "Preview only", "仅预览"],
    [
      "tip",
      platform === "macos" ? "Mod = ⌘" : "Mod = Ctrl",
      platform === "macos" ? "Mod = ⌘" : "Mod = Ctrl",
    ],
    ["reset", "Reset profile", "重置本配置"],
  ])
    txt(id, t(en, cn));
  $("close").ariaLabel = t("Close", "关闭");
  $("mode").ariaLabel = t("Mode", "切换模式");
  $("add").title = t("Custom profile", "自定义配置");
  document.querySelector(".knob").ariaLabel = controls[4];
  choices = [
    ...new Map(
      [base[0], ...library].flatMap((p) => p.bindings.map((b) => [b.key, b])),
    ).values(),
  ];
  $("presets").replaceChildren(
    new Option(t("Choose an action…", "选择动作…"), ""),
    ...choices.map(
      (b, i) => new Option(name(b.label) + " · " + displayKey(b.key), i),
    ),
  );
  for (const [id, icon] of Object.entries({
    import: "import",
    export: "export",
    quit: "quit",
    help: "help",
    rules: "rules",
    reset: "reset",
    shortcut: "key",
    script: "code",
    test: "play",
    browse: "plus",
  }))
    decorate(id, icon);
  $("add").replaceChildren(glyph("plus"));
  $("close").replaceChildren(glyph("close"));
  document.querySelector(".hardware em").replaceChildren(glyph("chevron"));
  render(keepEditor);
  status();
}
function displayKey(k) {
  return k
    .replaceAll("Mod", platform === "macos" ? "⌘" : "Ctrl")
    .replace("BracketLeft", "[")
    .replace("BracketRight", "]")
    .replace("Equal", "=")
    .replace("Minus", "−");
}
function renderList() {
  $("list").replaceChildren();
  profile().bindings.forEach((b, i) => {
    const el = button("", () => select(i), ki === i ? "sel" : "");
    el.title = controls[i];
    const num = document.createElement("i"),
      text = document.createElement("span"),
      val = document.createElement("kbd");
    if (i < 3) num.textContent = i + 1;
    else num.append(glyph(["left", "press", "right"][i - 3]));
    text.textContent = name(b.label) || controls[i];
    val.textContent = b.script ? "JS" : displayKey(b.key);
    val.title = val.textContent;
    el.title = controls[i] + " · " + text.textContent + " · " + val.textContent;
    el.setAttribute("aria-pressed", ki === i);
    el.append(num, text, val);
    $("list").append(el);
  });
  document.querySelector(".knob").dataset.turn =
    ki === 3 ? "left" : ki === 5 ? "right" : "press";
  document
    .querySelectorAll(".board button")
    .forEach((b) =>
      b.classList.toggle(
        "sel",
        +b.dataset.id === ki || (+b.dataset.id === 4 && ki >= 3),
      ),
    );
}
function select(i, keepEditor = false) {
  stopRecording();
  ki = i;
  renderList();
  const b = binding();
  txt("control", controls[i]);
  keyCodeLabel();
  $("label").value = name(b.label);
  $("label").title = $("label").value;
  $("key").value = b.key;
  $("presets").value = "";
  txt("preview", "");
  $("normal").hidden = !!b.script;
  $("scripting").hidden = !b.script;
  $("shortcut").classList.toggle("sel", !b.script);
  $("script").classList.toggle("sel", !!b.script);
  if (!b.script) document.body.classList.remove("wide");
  txt(
    "expand",
    document.body.classList.contains("wide")
      ? t("Collapse", "收起")
      : t("Expand", "展开编辑器"),
  );
  if (!keepEditor && !b.script && editor) {
    editor.view.destroy();
    editor = null;
    loading = null;
  } else if (!keepEditor && b.script) {
    if (editor) editor.set(b.script);
    else loadEditor().catch((e) => notice(e.message));
  }
  decorate("expand", "expand");
}
function render(keepEditor = false) {
  $("nav").replaceChildren();
  $("mode").replaceChildren(new Option(t("Automatic", "自动切换"), "auto"));
  config.profiles.forEach((p, i) => {
    const icon = profileIcon(p, i === 0);
    const b = button(
      name(p.name),
      () => {
        pi = i;
        render();
      },
      pi === i ? "sel" : "",
    );
    const title = document.createElement("strong");
    title.textContent = name(p.name);
    b.replaceChildren(icon, title);
    b.setAttribute("aria-current", i === pi ? "true" : "false");
    b.title = name(p.name);
    b.classList.toggle("off", !!p.disabled);
    $("nav").append(b);
    if (!p.disabled)
      $("mode").add(new Option(t("Fixed · ", "固定 · ") + name(p.name), i));
  });
  const nav = $("nav"),
    selected = nav.children[pi];
  if (selected) {
    const box = nav.getBoundingClientRect(),
      item = selected.getBoundingClientRect();
    if (item.top < box.top) nav.scrollTop += item.top - box.top;
    else if (item.bottom > box.bottom)
      nav.scrollTop += item.bottom - box.bottom;
  }
  $("mode").value = config.pinned ?? "auto";
  txt("heading", name(profile().name));
  const matcher = profile()
    .app.split("|")
    .map((x) => x.trim().replace(/^=/, ""))
    .join(" / ");
  const scope = [
    matcher && t("App · ", "应用 · ") + matcher,
    profile().title && t("Title · ", "标题 · ") + profile().title,
  ]
    .filter(Boolean)
    .join("   ·   ");
  txt(
    "subtitle",
    !pi
      ? t("Used whenever no app rule matches", "没有匹配应用时使用此配置")
      : profile().disabled
        ? t("Using Everyday · edits retained", "使用日常映射，原配置已保留")
        : scope,
  );
  $("heading").title = $("heading").textContent;
  $("subtitle").title = $("subtitle").textContent;
  $("rules").hidden = $("toggle").hidden = $("remove").hidden = !pi;
  txt("remove", t("Delete", "删除"));
  $("remove").title = t("Delete profile", "删除配置");
  decorate("remove", "trash");
  txt(
    "toggle",
    profile().disabled
      ? t("Enable", "启用此配置")
      : t("Use default", "使用日常"),
  );
  saveState();
  live();
  select(ki, keepEditor);
}
$("toggle").onclick = () => toggleProfile(pi);
$("mode").onchange = () =>
  setMode($("mode").value === "auto" ? null : +$("mode").value);

$("pause").onclick = () => send("pause");
$("quit").onclick = quit;
$("presets").onchange = () => {
  if ($("presets").value === "") return;
  Object.assign(binding(), choices[+$("presets").value]);
  select(ki);
  changed();
};
$("script").onclick = () => {
  if (!binding().script) {
    binding().script = "deck.key(" + JSON.stringify(binding().key) + ")";
    select(ki);
    changed();
  }
  focusEditor();
};
$("shortcut").onclick = () => {
  if (binding().script)
    openDialog(t("Replace this script?", "将脚本替换为快捷键？"), "", [
      cancel(),
      button(
        t("Use shortcut", "使用快捷键"),
        () => {
          closeDialog();
          binding().script = "";
          binding().key ||= "Mod+K";
          select(ki);
          changed();
        },
        "solid",
      ),
    ]);
};
$("expand").onclick = () => {
  const wide = document.body.classList.toggle("wide");
  txt("expand", wide ? t("Collapse", "收起") : t("Expand", "展开编辑器"));
  decorate("expand", "expand");
  focusEditor();
};
$("test").onclick = () =>
  send("test", {
    binding: binding(),
    index: ki,
    profile: profile().name,
    app:
      profile().app.split("|")[0].trim().replace(/^=/, "") || app || "desktop",
  });
$("reset").onclick = () =>
  openDialog(
    t("Reset these six actions?", "重置当前六个动作？"),
    "<p>" +
      t(
        "Resets to the matching preset or Everyday. Rules are kept.",
        "使用同名预设，找不到预设时使用日常动作。匹配规则不变。",
      ) +
      "</p>",
    [
      cancel(),
      button(
        t("Reset", "重置"),
        () => {
          profile().bindings = structuredClone(
            (library.find((p) => p.name === profile().name) || base[0])
              .bindings,
          );
          closeDialog();
          changed();
          select(ki);
        },
        "danger",
      ),
    ],
  );
function stopRecording() {
  recording = false;
  txt("record", t("Record", "录制"));
}
$("record").onclick = () => {
  if (recording) return stopRecording();
  recording = true;
  txt("record", t("Press keys…", "按下组合键…"));
};
window.addEventListener("blur", stopRecording);
document.addEventListener(
  "pointerdown",
  (e) => {
    if (recording && !e.target.closest("#record")) stopRecording();
  },
  true,
);
window.addEventListener("keydown", (e) => {
  if (
    dialogMode === "padGuide" &&
    /^Key[ABCPQR]$/.test(e.code) &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey
  ) {
    e.preventDefault();
    if (platform !== "windows" && !e.repeat)
      showSignal(e.code.charCodeAt(3) - 61, true);
    return;
  }
  if (dialogMode === "learn" && /^Key[A-Z]$/.test(e.code)) {
    e.preventDefault();
    if (!e.repeat && platform !== "windows")
      send("letter", { code: e.code.charCodeAt(3) - 61 });
    return;
  }
  if (!recording) return;
  e.preventDefault();
  if (e.repeat || /^(Shift|Control|Alt|Meta)/.test(e.code)) return;
  if (e.code === "Escape") return stopRecording();
  const code = e.code.replace(/^(Key|Digit)/, "");
  if (
    !/^([A-Z0-9]|F[1-9]|F1[0-2]|Tab|Space|Enter|Arrow(Left|Right|Down|Up)|PageUp|PageDown|Delete|Backspace|Home|End|Minus|Equal|BracketLeft|BracketRight|Backquote|Comma|Period|Slash|Backslash|Semicolon|Quote)$/.test(
      code,
    )
  ) {
    notice(t("Unsupported key", "暂不支持此键"));
    return;
  }
  $("key").value = [
    e.ctrlKey && "Ctrl",
    e.metaKey && "Meta",
    e.altKey && "Alt",
    e.shiftKey && "Shift",
    code,
  ]
    .filter(Boolean)
    .join("+");
  binding().key = $("key").value;
  stopRecording();
  changed();
});
document
  .querySelectorAll(".board button")
  .forEach((b) => (b.onclick = () => select(+b.dataset.id)));
$("label").oninput = () => {
  binding().label = $("label").value;
  $("label").title = $("label").value;
  changed(350);
};
$("key").oninput = () => {
  binding().key = $("key").value;
  changed(350);
};

function choose(i) {
  pi = i;
  ki = 0;
  closeDialog();
  render();
}
function add(p) {
  if (config.profiles.length >= 32)
    return notice(t("Maximum 32 profiles", "配置不能超过 32 个"));
  pi = config.profiles.push(structuredClone(p)) - 1;
  config.pinned = null;
  choose(pi);
  changed();
}
function browse() {
  openDialog(
    t("Add an app", "添加应用"),
    '<input id="filter"><div id="gallery"></div>',
    [
      button(t("＋ Custom app", "＋ 自定义应用"), () => rules(true), "solid"),
      button(t("Done", "完成"), closeDialog),
    ],
    "gallery",
  );
  const searchBox = document.createElement("div");
  searchBox.className = "search-wrap";
  $("filter").before(searchBox);
  searchBox.append(glyph("search"), $("filter"));
  $("filter").placeholder = t(
    "Search " + library.length + " presets…",
    "搜索 " + library.length + " 个预设…",
  );
  const draw = () => {
    const box = $("gallery");
    box.replaceChildren();
    const categories = {
      AI: "AI",
      Creative: t("Creative", "创意"),
      Office: t("Office", "办公"),
      Code: t("Code", "开发"),
      Web: t("Browsers", "浏览器"),
      Terminal: t("Terminals", "终端"),
    };
    for (const [g, label] of Object.entries(categories)) {
      const matches = library.filter(
        (p) =>
          p.group === g &&
          [p.name, p.app, label]
            .join(" ")
            .toLowerCase()
            .includes($("filter").value.trim().toLowerCase()),
      );
      if (!matches.length) continue;
      const h = document.createElement("h3");
      h.textContent = label;
      box.append(h);
      for (const p of matches) {
        const i = config.profiles.findIndex((x) => x.name === p.name);
        const el = button(p.name, () => (i < 0 ? add(p) : choose(i)));
        const b = document.createElement("b");
        b.append(glyph(i < 0 ? "plus" : "check"));
        el.prepend(profileIcon(p));
        el.classList.toggle("added", i >= 0);
        el.append(b);
        el.title = p.bindings.map((x) => name(x.label)).join(" · ");
        box.append(el);
      }
    }
    if (!box.children.length)
      box.textContent = t(
        "No matches. Try a custom app.",
        "未找到匹配的预设，请添加自定义应用。",
      );
  };
  $("filter").oninput = draw;
  draw();
  $("filter").focus();
}
function recentOptions() {
  if (!$("recent")) return;
  const selected = $("recent").value;
  $("recent").replaceChildren(
    new Option(
      t("Switch to your app, then return here", "切到目标应用再回来选择"),
      "",
    ),
    ...recent.map((s) => new Option(s, s)),
  );
  if (recent.includes(selected)) $("recent").value = selected;
}
function rules(newApp) {
  const p = newApp
    ? {
        ...structuredClone(config.profiles[0]),
        name: "",
        app: "",
        title: "",
        lighting: false,
        port: null,
        disabled: false,
      }
    : profile();
  const actions = newApp ? [cancel()] : [];
  if (!newApp)
    actions.push(
      button(
        t("Delete profile", "删除配置"),
        () => removeProfile(pi),
        "danger",
      ),
    );
  actions.push(
    button(
      newApp ? t("Add profile", "添加配置") : t("Apply", "应用"),
      () => {
        const app = $("papp").value.trim(),
          title = $("ptitle").value.trim(),
          n = $("pname").value.trim(),
          port = $("port").value ? Number($("port").value) : null;
        if (!n || !app || app === "=")
          return notice(
            t("Enter a profile name and a process.", "请填写配置名和进程名。"),
          );
        if (
          config.profiles.some(
            (x, i) =>
              (newApp || i !== pi) &&
              (x.name.toLowerCase() === n.toLowerCase() ||
                (x.app === app && x.title === title)),
          )
        )
          return notice(
            t("This name or rule already exists.", "该名称或规则已存在。"),
          );
        if (
          port !== null &&
          (!Number.isInteger(port) || port < 1024 || port > 65535)
        )
          return notice(t("Port range 1024–65535", "端口范围 1024–65535"));
        Object.assign(p, {
          name: n,
          app,
          title,
          port,
          lighting: $("lighting").checked,
        });
        if (newApp) {
          p.bindings = structuredClone(
            [config.profiles[0], ...library][+$("start").value].bindings,
          );
          add(p);
        } else {
          closeDialog();
          changed();
          render();
        }
      },
      "solid",
    ),
  );
  openDialog(
    newApp ? t("Custom app", "自定义应用") : t("App rules", "匹配规则"),
    "<label>" +
      t("Recent apps", "最近使用的应用") +
      '<select id="recent"></select></label><label>' +
      t("Name", "名称") +
      '<input id="pname" maxlength="30"></label><label>' +
      t("Process name", "进程名") +
      '<input id="papp" placeholder="=notepad"></label><label>' +
      t("Window title contains · optional", "窗口标题包含 · 可选") +
      '<input id="ptitle" placeholder="Camera Raw"></label><p>' +
      t(
        "Use = for exact names, | for alternatives. Title rules take priority.",
        "等号表示完全匹配，用 | 分隔备选词。标题规则优先。",
      ) +
      "</p>" +
      (newApp
        ? "<label>" +
          t("Start with", "复制动作自") +
          '<select id="start"></select></label>'
        : "") +
      "<details><summary>" +
      t("Script permissions", "脚本权限") +
      "</summary><label>" +
      t("Local HTTP port · blank disables", "本机 HTTP 端口 · 留空禁用") +
      '<input id="port" type="number" min="1024" max="65535" placeholder="127.0.0.1"></label><label><input id="lighting" type="checkbox"> ' +
      t("Allow deck.led() and deck.rgb()", "允许 deck.led() 和 deck.rgb()") +
      "</label><p>" +
      t(
        "Effects may persist after switching apps.",
        "切换应用后灯效可能保留。",
      ) +
      "</p></details>",
    actions,
    "rules",
  );
  recentOptions();
  const pair = document.createElement("div");
  pair.className = "pair";
  const a = $("pname").parentNode,
    b = $("papp").parentNode;
  a.before(pair);
  pair.append(a, b);
  $("pname").value = p.name;
  $("papp").value = p.app;
  $("ptitle").value = p.title;
  $("lighting").checked = p.lighting;
  $("lighting").disabled = wirelessOnly();
  $("port").value = p.port ?? "";
  $("recent").onchange = () => {
    const s = $("recent").value;
    if (s) {
      $("papp").value = "=" + s;
      if (newApp) $("pname").value = s;
    }
  };
  if (newApp)
    [config.profiles[0], ...library].forEach((x, i) =>
      $("start").add(new Option(name(x.name), i)),
    );
}
$("add").onclick = () => rules(true);
$("rules").onclick = () => rules(false);
$("browse").onclick = browse;
function welcome(step = 0) {
  const items = [
    [
      t("Your controls", "三个按键，一个旋钮"),
      t(
        "Start with Everyday. Add profiles for the apps you use.",
        "从“日常”开始，为常用应用添加独立配置。",
      ),
    ],
    [
      t("Connect your pad", "连接你的小键盘"),
      t(
        "Close the vendor utility. Connect via USB, switch to layer 1 and choose Device setup. Calibrate in order, or assign F13–F18 with the vendor tool. You can explore offline.",
        "关闭官方工具，用 USB 连接键盘并切到第一层。在设备设置里按顺序校准，或用官方工具设为 F13–F18。也可以先离线体验。",
      ),
    ],
    [
      t("Set up your workspace", "按应用切换动作"),
      t(
        "Pick a preset or a recent app. Record a shortcut or write a script. Changes save automatically.",
        "选择预设或最近使用的应用，再录制快捷键或编写脚本。修改自动保存。",
      ),
    ],
  ];
  const [title, desc] = items[step];
  openDialog(
    title,
    '<div class="hero"><span>DialDeck  /  0' +
      (step + 1) +
      ' · 03</span><div class="mini"><i>1</i><i>2</i><i>3</i><i></i></div></div><p>' +
      desc +
      "</p>",
    [
      button(step ? t("Back", "上一步") : t("Skip tour", "跳过向导"), () =>
        step ? welcome(step - 1) : closeDialog(),
      ),
      ...(step === 2
        ? [
            button(t("Add an app", "添加应用"), () => {
              closeDialog();
              browse();
            }),
          ]
        : [
            button(zh ? "English" : "简体中文", () => {
              send("language", { language: zh ? "en" : "zh" });
            }),
          ]),
      button(
        step === 2 ? t("Device setup", "设置设备") : t("Next →", "下一步 →"),
        () => {
          if (step < 2) welcome(step + 1);
          else {
            closeDialog();
            devices();
          }
        },
        "solid",
      ),
    ],
    "welcome",
  );
  $("dialog").dataset.step = step;
}
$("help").onclick = () =>
  openDialog(
    t("DialDeck guide", "使用指南"),
    "<p>" +
      t(
        "Select a control to edit. When this window is focused, F13–F18 only highlight the control. Switch to your target app to use auto-saved actions. Closing the window keeps DialDeck in the tray.",
        "点选动作进行编辑。当前窗口在前台时，F13–F18 仅高亮对应动作。修改自动保存，切到目标应用后执行。关闭窗口后驻留托盘。",
      ) +
      "</p><p>" +
      t(
        "Export a JSON draft for your agent. Review scripts before confirming import. Hardware and permissions stay local.",
        "导出 JSON 草稿给你的 Agent。确认导入前请先检查脚本。硬件备份和权限留在本机。",
      ) +
      "</p>",
    [
      button(t("Tour", "新手向导"), () => welcome()),
      button(t("Script API", "脚本 API"), () => apiHelp(false)),
      button(t("Device", "设备"), devices),
    ],
    "guide",
  );
async function apiHelp(insert) {
  const origin = dialogMode;
  try {
    await loadEditor();
  } catch (e) {
    notice(e.message);
    return;
  }
  if (origin !== dialogMode) return;
  openDialog(
    t("Script reference", "脚本参考"),
    "<p>" +
      t(
        "Ctrl+Space or Alt+/ opens completion. Enter or Tab inserts a suggestion. Tab moves between arguments. Hover a method for help.",
        "Ctrl+空格或 Alt+/ 呼出补全，回车或 Tab 插入，Tab 切换参数。悬停方法名查看帮助。",
      ) +
      "</p><p>" +
      t(
        "state is shared by the six actions until save or restart. Preview starts empty and does not send anything. Only use trusted scripts.",
        "state 在六个动作间共享，保存或重启清空。试运行从空状态开始，不发送任何动作。只运行可信脚本。",
      ) +
      '</p><div id="docs"></div>',
    [button(t("Done", "完成"), closeDialog)],
    "guide",
  );
  for (const d of deckDocs) {
    const node = editor.help(d, zh);
    if (insert && d.group === "deck")
      node.append(
        button(
          t("Insert", "插入"),
          () => {
            closeDialog();
            editor.view.dispatch(
              editor.view.state.replaceSelection(
                node.querySelector("code").textContent,
              ),
            );
            editor.view.focus();
          },
          "link",
        ),
      );
    $("docs").append(node);
  }
}
$("api").onclick = () => apiHelp(true);
$("export").onclick = () => send("export", { config });
$("import").onclick = () => send("import");
function review(rows) {
  const scripts = rows.flatMap((p) =>
    p.bindings.flatMap((b, i) =>
      b.script ? [p.name + " / " + controls[i] + "\n" + b.script] : [],
    ),
  );
  openDialog(
    t("Review import", "检查导入内容"),
    '<p id="summary"></p><p id="profiles"></p><p>' +
      t(
        "Import replaces all profiles immediately. Review scripts before confirming. HTTP and lighting permissions are reset.",
        "确认后会立即替换全部配置并自动保存。请先检查脚本。HTTP 和灯光权限会清空。",
      ) +
      '</p><pre id="scripts"></pre>',
    [
      cancel(),
      button(
        t("Import and apply", "导入并生效"),
        () => {
          config.profiles = rows;
          config.pinned = null;
          choose(0);
          changed();
        },
        "solid",
      ),
    ],
    "guide",
  );
  txt(
    "summary",
    t(
      rows.length +
        (rows.length === 1 ? " profile · " : " profiles · ") +
        scripts.length +
        (scripts.length === 1 ? " script" : " scripts"),
      rows.length + " 份配置 · " + scripts.length + " 个脚本",
    ),
  );
  txt("profiles", rows.map((p) => name(p.name)).join(" · "));
  txt("scripts", scripts.join("\n\n"));
  $("scripts").hidden = !scripts.length;
}

let recentLayers = 0;
const positionOf = (i) => (config.knob_left && i < 3 ? 2 - i : i);
function orientation() {
  document.documentElement.classList.toggle("knobLeft", !!config.knob_left);
  if (!$("orientation")) return;
  [...$("orientation").children].forEach((b, i) =>
    b.setAttribute("aria-pressed", String(!!config.knob_left === (i === 0))),
  );
}
function orientationPicker() {
  const area = document.createElement("div");
  area.id = "orientation";
  area.role = "group";
  area.ariaLabel = t("Dial position", "旋钮位置");
  for (const left of [true, false]) {
    const b = button(
      left ? t("Dial on left", "旋钮靠左") : t("Dial on right", "旋钮靠右"),
      () => {
        if (!!config.knob_left === left) return;
        config.knob_left = left;
        orientation();
        changed();
        keyCodeLabel();
      },
    );
    const icon = document.createElement("i");
    icon.className = left ? "miniLeft" : "miniRight";
    icon.innerHTML = "<i></i><i></i><i></i><i></i>";
    b.prepend(icon);
    area.append(b);
  }
  $("diagnostic").after(area);
  orientation();
}
function keyCodeLabel() {
  const wireless = recentLayers === 4 || wirelessOnly();
  txt(
    "fkey",
    wireless ? "L3 · F" + (6 + positionOf(ki)) : "F" + (13 + positionOf(ki)),
  );
  $("fkey").title = wireless
    ? "Ctrl + Shift + Alt + F" + (6 + positionOf(ki))
    : "";
}
function layerLabel() {
  const layers = [1, 2, 3]
    .filter((n) => recentLayers & (1 << (n - 1)))
    .join("/");
  if (wirelessOnly())
    return recentLayers === 4
      ? t("Bluetooth · L3", "蓝牙 · 第 3 层")
      : t("Bluetooth", "蓝牙已连接");
  if (!device.codes) return t("Offline", "未连接");
  if (!layers || recentLayers === 7) return t("Layer unknown", "层号待检测");
  return t("Last L" + layers, "上次检测 " + layers + " 层");
}
function signalLabel(i) {
  return (
    "F" + ((recentLayers === 4 || wirelessOnly() ? 6 : 13) + positionOf(i))
  );
}
function syncSignals() {
  if (dialogMode !== "padGuide") return;
  [...$("testKeys").children].forEach(
    (chip, i) => (chip.querySelector("b").textContent = signalLabel(i)),
  );
  txt("padLayer", layerLabel());
}
function resetGuide() {
  for (const chip of $("testKeys").children) chip.className = "";
  txt(
    "padSignal",
    device.codes || bluetooth
      ? t("Try a key or turn the dial", "请按键或转动旋钮")
      : t("Connect via USB", "请连接 USB"),
  );
  txt("padLayer", layerLabel());
}
function showSignal(code, down) {
  const fn = code >= 104 && code <= 115;
  if (!fn && (code < 4 || code > 29)) return;
  const note = fn
    ? "F" + (code - (recentLayers === 4 ? 98 : 91))
    : String.fromCharCode(code + 61);
  const i = positionOf(code - 104);
  if (i >= 0 && i < 6)
    $("testKeys").children[i].className = down ? "pressing" : "received";
  const state = down ? t("down", "按下") : t("up", "松开");
  txt(
    "padSignal",
    note + " · " + state + (fn ? "" : t(" · Check the layer", " · 请核对层号")),
  );
  txt("padLayer", layerLabel());
}
function padGuide() {
  openDialog(
    t("Physical keys", "实体按键指南"),
    '<div id="padDrawing" aria-hidden="true"><b>1</b><b>2</b><b>3</b><div class="indicators"><i></i><i></i><i></i></div><i class="dialFace"></i></div>' +
      '<div id="signalPanel"><div class="row"><strong id="padSignal" role="status"></strong><span id="padLayer"></span></div><div id="testKeys"></div></div>' +
      '<div class="guideNotes"></div>',
    [
      button(t("Clear test", "清空检测"), resetGuide),
      button(t("Device settings", "设备设置"), devices),
    ],
    "padGuide",
  );
  controls.forEach((label, i) => {
    const chip = document.createElement("span");
    chip.textContent = label;
    const key = document.createElement("b");
    key.textContent = signalLabel(i);
    chip.append(key);
    $("testKeys").append(chip);
  });
  for (const [label, detail] of [
    [
      t("Layer switch", "切层键"),
      t(
        "Tap to switch, then press a key. Check the three dots if two layers match.",
        "短按切层，再按键检测。同码层看旋钮旁的三颗指示灯。",
      ),
    ],
    [
      t("Missing keys", "按键失灵"),
      t(
        "USB uses layer 1. Bluetooth uses layer 3. Reconnect if a key stays silent.",
        "有线用第一层，蓝牙用第三层。无信号时重新连接。",
      ),
    ],
    [
      t("USB light", "接口灯"),
      t(
        "Red to green may mean fully charged.",
        "红转绿可能表示充满电，与背光独立。",
      ),
    ],
  ]) {
    const row = document.createElement("div"),
      heading = document.createElement("strong"),
      copy = document.createElement("span");
    heading.textContent = label;
    copy.textContent = detail;
    row.append(heading, copy);
    document.querySelector(".guideNotes").append(row);
  }
  resetGuide();
  send("inspect", { enabled: true });
}
$("layer").onclick = padGuide;
function status() {
  const connected = !!device.codes || bluetooth,
    ready =
      !!device.codes &&
      [104, 105, 106, 107, 108, 109].every((k) => device.codes.includes(k));

  txt(
    "connection",
    !device.codes && bluetooth
      ? layerLabel()
      : ready
        ? platform === "windows"
          ? layerLabel()
          : t("Configured", "已连接 · 已配置")
        : connected
          ? t("Setup needed", "已连接 · 待设置")
          : t("Offline", "未连接 · 离线编辑"),
  );
  $("connection").title = ready
    ? t(
        "Layer 1 configured. Press a key to check the last signal.",
        "第一层已配置。按下小键盘后显示最近检测到的层。",
      )
    : "";
  $("dot").style.background =
    connected && (!recentLayers || recentLayers & 5) ? "#c5f378" : "#edb057";
  keyCodeLabel();
  $("setupbar").hidden = ready || (wirelessOnly() && recentLayers === 4);
  syncSignals();
  if ($("lighting")) $("lighting").disabled = wirelessOnly();
  if (dialogMode === "lights" || dialogMode === "scenes") {
    $("content").classList.toggle("locked", wirelessOnly());
    for (const el of $("content").children)
      if (el !== $("content").lastElementChild) el.inert = wirelessOnly();
    updateLightControls();
  }
  txt(
    "hint",
    !device.codes && bluetooth
      ? t(
          "Bluetooth · Switch to layer 3, then press a key.",
          "蓝牙模式 · 切到第三层后按一下键",
        )
      : connected
        ? t("Six controls need calibration.", "请校准六个动作。")
        : t("Connect the pad via USB.", "请用 USB 连接小键盘。"),
  );
  txt("setup", t("Device setup ↗", "设置设备 ↗"));
}
function radioSetup() {
  const restore = !!device.radioBackup;
  const action = button(
    restore
      ? t("Restore layer 3", "恢复第三层")
      : t("Set up layer 3", "设置第三层"),
    () => {
      openDialog(
        restore
          ? t("Restore the six keys on layer 3?", "恢复第三层六个键位？")
          : t("Replace six keys on layer 3?", "替换第三层六个键位？"),
        "<p>" +
          t(
            "Keep USB connected for 7 seconds. A failed check can leave a partial update. Layers 1 and 2 are untouched.",
            "请保持 USB 连接约 7 秒。回读失败时可能只更新部分按键。第一、二层不变。",
          ) +
          "</p>",
        [
          button(t("Back", "返回"), radioSetup),
          button(
            restore ? t("Restore", "恢复") : t("Back up & write", "备份并写入"),
            () => {
              closeDialog();
              $("setupbar").hidden = false;
              send(restore ? "restoreRadio" : "bindRadio", { confirmed: true });
              $("setup").disabled = $("device").disabled = true;
              txt("hint", t("Keep USB connected…", "正在写入，请勿拔线…"));
            },
            "solid",
          ),
        ],
        "restore",
      );
    },
    restore ? "danger" : "solid",
  );
  action.disabled =
    readOnly ||
    !device.codes ||
    (!restore &&
      ![104, 105, 106, 107, 108, 109].every((k) => device.codes.includes(k)));
  openDialog(
    t("Wireless setup", "无线设置"),
    "<p>" +
      t(
        "1. Connect USB to set up layer 3. This uses Ctrl + Shift + Alt + F6–F11. These shortcuts also reach other apps.",
        "1. 接入 USB 设置第三层。组合键 Ctrl + Shift + Alt + F6–F11 也会传给前台应用。",
      ) +
      "</p><p>" +
      t(
        "2. Turn on the wireless switch. In Windows Bluetooth settings, pair MINI-KEYBOARD.",
        "2. 打开无线开关，在 Windows 蓝牙设置中配对 MINI-KEYBOARD。",
      ) +
      "</p><p>" +
      t(
        "3. Unplug USB. Select layer 3 and press a key to verify. Lighting controls are disabled on Bluetooth.",
        "3. 拔线后切到第三层，按键验证。蓝牙模式禁用灯光设置。",
      ) +
      "</p>",
    [button(t("Back", "返回"), devices), action],
    "radio",
  );
}
function devices() {
  const btns = [
    button(t("Refresh", "重新检测"), () => {
      closeDialog();
      send("read");
    }),
  ];
  if (platform === "windows") {
    btns.push(button(t("Wireless", "无线设置"), radioSetup));
  }
  if (device.codes && device.backup) {
    const restore = button(
      t("Restore keys", "恢复原始键位"),
      () => confirmWrite(true),
      "danger",
    );
    restore.title = t("Removes F13–F18", "移除 F13–F18 映射");
    btns.push(restore);
  }
  if (
    device.codes &&
    !device.backup &&
    ![104, 105, 106, 107, 108, 109].every((k) => device.codes.includes(k))
  )
    btns.push(
      button(t("Calibrate", "开始校准"), () => send("calibrate"), "solid"),
    );
  openDialog("Mini 3 + 1", '<p id="diagnostic"></p>', btns, "device");
  lightControls();
  const guide = button(t("Key guide & test", "按键指南与检测"), padGuide);
  guide.id = "padLink";
  guide.prepend(glyph("key"));
  $("diagnostic").after(guide);
  orientationPicker();
  deviceSummary();
}
function deviceSummary() {
  $("diagnostic").title = bluetooth
    ? "MINI-KEYBOARD"
    : "USB · 514C:8850 · Kind 11";
  if (!device.codes && bluetooth) {
    txt(
      "diagnostic",
      t(
        "Bluetooth · Layer 3 · Lighting disabled",
        "蓝牙已连接 · 使用第三层 · 灯光已禁用",
      ),
    );
    return;
  }
  txt(
    "diagnostic",
    message(device.error) ||
      (!device.codes
        ? t("Connect via USB", "请连接 USB")
        : [
            "USB",
            layerLabel(),
            device.backup ? t("Keys backed up", "键位已备份") : null,
          ]
            .filter(Boolean)
            .join("  ·  ")),
  );
}
$("device").onclick = devices;
$("setup").onclick = devices;
function learn(codes) {
  const done = codes.length === 6;
  openDialog(
    done
      ? t("Verify mappings", "核对动作")
      : codes.length + 1 + " / 6 · " + controls[codes.length],
    "<p>" +
      t(
        "Keep this window focused. Use only the pad, one press or one dial step at a time. No changes yet.",
        "请保持窗口在前台，仅操作小键盘。每次按一下或转一格。此步骤不改设备。",
      ) +
      '</p><pre id="mapping"></pre>',
    [
      button(t("Restart", "重新开始"), () => send("calibrate")),
      done
        ? button(
            t("Review write", "查看写入计划"),
            () => confirmWrite(false),
            "solid",
          )
        : cancel(),
    ],
    "learn",
  );
  txt(
    "mapping",
    controls
      .map(
        (n, i) =>
          n +
          "    " +
          (codes[i]
            ? String.fromCharCode(codes[i] + 61) + " → F" + (13 + positionOf(i))
            : "·"),
      )
      .join("\n"),
  );
}
function confirmWrite(restore) {
  openDialog(
    restore
      ? t(
          "Remove F13–F18 and restore original keys?",
          "移除 F13–F18 并恢复原始键位？",
        )
      : t("Back up and write F13–F18?", "备份并写入 F13–F18？"),
    "<p>" +
      t(
        "Experimental. Only six slots on layer 1 are changed. Close other utilities and keep USB connected for about 7 seconds. Stops at the first mismatch. Partial writes are possible.",
        "实验功能。仅操作第一层六个槽位。请关闭官方工具，保持 USB 连接约 7 秒。回读不符会立即停止，可能部分写入。",
      ) +
      "</p>",
    [
      cancel(),
      button(
        restore ? t("Restore", "确认恢复") : t("Back up & write", "备份并写入"),
        () => {
          dialogMode = "";
          closeDialog();
          $("setupbar").hidden = false;
          send(restore ? "restore" : "bind", { confirmed: true });
          $("setup").disabled = $("device").disabled = true;
          txt(
            "hint",
            t("Working… Keep USB connected.", "请勿断开 USB，正在操作设备…"),
          );
        },
        "solid",
      ),
    ],
    restore ? "restore" : "learn",
  );
}
window.receive = async (m) => {
  if (m.bluetooth !== undefined) {
    bluetooth = m.bluetooth;
    if (config && !m.config) {
      status();
      live();
      if (dialogMode === "device") devices();
      if (dialogMode === "padGuide") resetGuide();
      if (dialogMode === "lights") updateLightControls();
    }
  }
  if (m.config) {
    config = m.config;
    orientation();
    if (!started && m.selection) {
      pi = m.selection[0];
      ki = Math.min(5, m.selection[1]);
    }
    zh = m.zh;
    platform = m.platform;
    smoke = m.smoke;
    readOnly = !!(m.demo || smoke);
    if (!started && !smoke && platform === "windows") trackIdle();
    base = m.catalog;
    library = templates(platform, base);
    recent = m.recent;
    if (m.lastMatch) {
      app = m.lastMatch[0];
      active = m.lastMatch[1];
    }
    dirty = false;
    pi = Math.min(pi, config.profiles.length - 1);
    language();
    if (!started && m.first && !smoke) welcome();
    started = true;
  }
  if (m.software !== undefined) {
    config.software_rendering = m.software;
    if ($("software")) $("software").checked = m.software;
  }
  if (m.theme) {
    config.theme = m.theme;
    applyAppearance();
  }
  if (m.shown) hidden = false;
  if (m.language) {
    zh = m.zh;
    config.language = m.language;
    language(true);
    if (dialogMode === "appearance") {
      preferences();
      $("languages").querySelector('[aria-pressed="true"]').focus();
    }
    if (dialogMode === "welcome") welcome(+$("dialog").dataset.step);
  }
  if (m.lighting) {
    if (m.lighting.palette) palette = structuredClone(m.lighting.palette);
    lastLight = m.lighting.mode;
    lightWaitUntil = performance.now() + m.lighting.wait;
    lightPending = false;
    updateLightControls();
    if (m.lightError) notice(m.lightError);
    else if (m.manualLight && dialogMode === "lights") {
      notice(t("Palette sent", "配色已发送"));
    } else if (m.manualLight && dialogMode !== "device")
      notice(
        lastLight
          ? t("Backlight on command sent", "已发送开灯指令")
          : t("Backlight off command sent", "已发送关灯指令"),
      );
  }
  if (m.layers !== undefined && config) {
    if (m.layers !== recentLayers && dialogMode === "padGuide") resetGuide();
    recentLayers = m.layers;
    status();
    if (dialogMode === "padGuide") txt("padLayer", layerLabel());
    if (dialogMode === "device") deviceSummary();
  }
  if (m.device) {
    const wasConnected = !!device.codes;
    device = m.device;
    if (!device.codes) recentLayers = 0;
    if (dialogMode === "padGuide") resetGuide();
    status();
    live();
    if (device.reconnected) {
      if (dialogMode === "learn" || dialogMode === "restore") {
        closeDialog();
        notice(
          t(
            "Device changed. Start calibration again.",
            "设备发生变化，请重新校准。",
          ),
        );
      }
      if (wasConnected !== !!device.codes)
        txt(
          "activity",
          device.codes
            ? t("USB connected", "USB 已连接")
            : t("USB disconnected", "USB 已断开"),
        );
    }
    if (dialogMode === "device") devices();
    if (dialogMode === "radio") radioSetup();
    if (dialogMode === "lights") updateLightControls();
    $("setup").disabled = $("device").disabled = false;
    if (device.changed) {
      if (device.error) devices();
      else notice(t("All target slots verified", "所有目标槽位回读验证通过"));
    }
    if (smoke) {
      const preference = config.theme;
      for (const mode of ["dark", "light", "system"]) {
        config.theme = mode;
        applyAppearance();
        if (document.documentElement.dataset.theme !== resolveTheme(mode))
          throw Error("theme");
      }
      config.theme = preference;
      applyAppearance();
      const original = zh;
      zh = false;
      language();
      welcome();
      closeDialog();
      browse();
      closeDialog();
      zh = true;
      language();
      rules(true);
      closeDialog();
      devices();
      if (!$("turnOn").disabled || !$("turnOff").disabled)
        throw Error("Lighting enabled in self-test");
      padGuide();
      showSignal(105, true);
      showSignal(105, false);
      if (!$("testKeys").children[1].classList.contains("received"))
        throw Error("Pad diagnostics");
      closeDialog();
      editLights();
      if (!$("applyRGB").disabled || $("zones").children.length !== 3)
        throw Error("Invalid RGB controls");
      closeDialog();
      zh = original;
      language();
      add(library[0]);
      select(4);
      const deferred = !editor && !window.mountEditor;
      $("script").click();
      await loadEditor();
      if (!deferred) throw Error("Editor was not deferred");
      const first = editor.view;
      select(1);
      if (editor || document.querySelector(".cm-editor"))
        throw Error("Editor was not released");
      select(4);
      await loadEditor();
      if (
        editor.view === first ||
        editor.view.state.doc.toString() !== binding().script
      )
        throw Error("Editor did not resume");
      editor.view.dispatch({
        changes: {
          from: 0,
          to: editor.view.state.doc.length,
          insert: "deck.agent('review'); deck.show('OK')",
        },
      });
      flush();
      $("test").click();
    }
  }
  if (m.learn) learn(m.learn);
  if (m.saved === revision) {
    dirty = false;
    problem = "";
    saveState();
    if ($("preview").classList.contains("error")) {
      txt("preview", "");
      $("preview").classList.remove("error");
    }
    parkIfClean();
    if (quitPending) {
      quitPending = false;
      quit();
    }
  }
  if (m.saveError && m.revision === revision) {
    problem = message(m.saveError);
    saveState();
    const detail =
      t(
        "Not saved. Previous settings still active. ",
        "未保存，仍使用上次有效配置。",
      ) + problem;
    txt("preview", detail);
    $("preview").classList.add("error");
    if (!document.activeElement?.closest("#code,#key")) notice(detail);
    if (quitPending) {
      quitPending = false;
      send("show");
      quit();
    }
  }
  if (m.exitRequested) {
    if (problem) send("show");
    quit();
  }
  if (m.hidden) {
    hidden = true;
    dismissMenu();
    if (!problem) flush();
    closeDialog();
    parkIfClean();
  }

  if (m.paused !== undefined) {
    config.paused = m.paused;
    live();
  }
  if (m.imported) review(m.imported);
  if (m.active !== undefined && config) {
    app = m.app;
    active = m.active;
    if (m.recent) recent = m.recent;
    // The native foreground lookup excludes our own window. WebView focus can
    // remain true during an OS switch and must not veto that result.
    if (
      !config.paused &&
      config.pinned === null &&
      !dirty &&
      !dialogMode &&
      !recording &&
      !$("contextMenu") &&
      config.profiles[active] &&
      pi !== active
    ) {
      pi = active;
      render();
    } else live();
    if (dialogMode === "rules") recentOptions();
  }
  if (m.signal !== undefined && dialogMode === "padGuide")
    showSignal(m.signal, m.down);
  if (m.hit !== undefined) {
    const el = $("list").children[m.hit];
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 300);
    txt(
      "activity",
      controls[m.hit] +
        " · F" +
        ((recentLayers === 4 ? 6 : 13) + positionOf(m.hit)),
    );
  }
  if (m.notice) notice(m.notice);
  if (m.activity)
    txt(
      "activity",
      m.activity
        .split(" · ")
        .map((x) => name(x.trim()))
        .join(" · "),
    );
  if (m.error) {
    if ($("software")) $("software").checked = !!config.software_rendering;
    notice(m.error);
    $("preview").classList.add("error");
    txt("preview", message(m.error));
    $("setup").disabled = $("device").disabled = false;
    status();
  }
  if (m.preview) {
    $("preview").classList.remove("error");
    const p = m.preview;
    txt(
      "preview",
      [
        p.rgb
          ? p.rgb
              .map((rgb, i) => (rgb ? i + 1 + " · " + colorText(rgb) : ""))
              .filter(Boolean)
              .join("  ") + (profile().lighting ? "" : " 🔒")
          : p.led != null
            ? "LED " + p.led + (profile().lighting ? "" : " 🔒")
            : "",
        p.http
          ? "HTTP " + JSON.stringify(p.http) + (profile().port ? "" : " 🔒")
          : "",
        ...p.steps.map((s) =>
          s.kind === "key" ? displayKey(s.value) : s.kind + " " + s.value,
        ),
        p.note,
      ]
        .filter(Boolean)
        .join(" → ") || t("No actions", "无动作"),
    );

    if (smoke) {
      const oversize = () =>
        document.documentElement.scrollWidth > innerWidth ||
        document.documentElement.scrollHeight > innerHeight;
      const rect = (selector) =>
        document.querySelector(selector).getBoundingClientRect();
      const middle = (selector) => {
        const { top, bottom } = rect(selector);
        return (top + bottom) / 2;
      };
      const centerGap = Math.abs(middle("#device") - middle("#device em svg"));
      const edgeGap = Math.max(
        ...["left", "right"].map((side) =>
          Math.abs(rect("#nav .sel")[side] - rect("#browse")[side]),
        ),
      );
      const toolGap = Math.max(
        ...[
          ["import", "help"],
          ["export", "lang"],
        ].map(([a, b]) =>
          Math.abs(rect("#" + a + " svg").left - rect("#" + b + " svg").left),
        ),
      );
      const normalOverflow = oversize();
      $("expand").click();
      const expandedOverflow = oversize();
      $("expand").click();
      send("smoke", {
        result: JSON.stringify({
          slots: device.codes?.length,
          error: device.error,
          actions: $("list").children.length,
          profiles: $("nav").children.length,
          templates: library.length,
          docs: deckDocs.length,
          preview: p,
          autosaved: !dirty,
          theme: document.documentElement.dataset.theme,
          width: innerWidth,
          alignmentError: Math.max(centerGap, edgeGap, toolGap),
          overflow: normalOverflow || expandedOverflow,
          editorHeight: document.querySelector(".cm-scroller").offsetHeight,
          selectable: getComputedStyle($("save")).userSelect,
          tipContrast: getComputedStyle(document.querySelector(".cm-content"))
            .color,
        }),
      });
    }
  }
};
send("ready");
