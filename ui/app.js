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
  battery = null,
  dirty = false,
  recording = false,
  dialogMode = "",
  smoke = false,
  started = false;
const t = (en, cn) => (zh ? cn : en),
  name = (s) => (zh ? s : Object.hasOwn(labels, s) ? labels[s] : s);
function message(s) {
  if (!s) return "";
  if (zh) {
    if (Object.hasOwn(errorsZh, s)) return errorsZh[s];
    let out = s
      .replace(/^Unexpected layer (\d+) slot$/, "第 $1 层返回了意外槽位")
      .replace(
        /^Layer 3 slot (\d+) changed$/,
        "第 3 层槽位 $1 已被其他配置修改，已停止",
      )
      .replace(/Unsupported agent action: ([^\n]+)/, "不支持的 Agent 动作：$1");
    for (const [en, cn] of Object.entries(errorsZh))
      if (out.includes(en)) out = out.replaceAll(en, cn);
    return out;
  }
  if (Object.hasOwn(labels, s)) return labels[s];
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
          sampleProcess,
          systemChord,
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
    .catch((e) => notice(e.message, "warning"));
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
    row.append(
      toggle,
      t("Reduce memory use", "低内存模式"),
      helpButton(
        t("Software rendering", "软件渲染"),
        t(
          "May reduce GPU memory on high-resolution displays. Scrolling can use more CPU. Restart DialDeck to apply.",
          "在高分辨率屏幕上可能减少显存占用，但滚动时可能增加 CPU 负担。需重启 DialDeck 生效。",
        ),
      ),
      detail,
    );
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
// Contextual help stays inside the active modal's top layer.
let hintOwner, hintOpening, hintLeave, hintExpiry;
function hideHint() {
  clearTimeout(hintOpening);
  clearTimeout(hintLeave);
  clearTimeout(hintExpiry);
  hintOwner?.removeAttribute("aria-describedby");
  hintOwner?.setAttribute("aria-expanded", "false");
  hintOwner = null;
  $("helpBubble")?.remove();
}
function helpButton(title, copy) {
  const b = button(
    "?",
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (hintOwner === b) hideHint();
      else show();
    },
    "hintButton",
  );
  b.type = "button";
  b.ariaLabel = title + t(" · Help", " · 帮助");
  b.setAttribute("aria-expanded", "false");
  const leave = () => {
    clearTimeout(hintOpening);
    if (hintOwner === b) hintLeave = setTimeout(hideHint, 300);
  };
  function show() {
    hideHint();
    if (!b.isConnected) return;
    hintOwner = b;
    const bubble = document.createElement("div");
    bubble.id = "helpBubble";
    bubble.role = "tooltip";
    const strong = document.createElement("strong"),
      detail = document.createElement("div");
    strong.textContent = title;
    detail.textContent = copy;
    const close = button(
      "",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        hideHint();
      },
      "dismiss",
    );
    close.ariaLabel = t("Close help", "关闭帮助");
    close.append(glyph("close"));
    bubble.append(strong, close, detail);
    ($("dialog").open ? $("dialog") : document.body).append(bubble);
    b.setAttribute("aria-expanded", "true");
    b.setAttribute("aria-describedby", "helpBubble");
    const rect = b.getBoundingClientRect();
    const x = Math.min(
      innerWidth - bubble.offsetWidth - 12,
      Math.max(12, rect.left + rect.width / 2 - bubble.offsetWidth / 2),
    );
    const y =
      rect.bottom + 8 + bubble.offsetHeight <= innerHeight - 12
        ? rect.bottom + 8
        : rect.top - 8 - bubble.offsetHeight;
    bubble.style.left = x + "px";
    bubble.style.top = Math.max(10, y) + "px";
    bubble.onpointerenter = () => clearTimeout(hintLeave);
    bubble.onpointerleave = leave;
    hintExpiry = setTimeout(hideHint, 8000);
  }
  b.onpointerenter = (e) => {
    if (e.pointerType === "touch") return;
    clearTimeout(hintOpening);
    clearTimeout(hintLeave);
    if (hintOwner !== b) hintOpening = setTimeout(show, 240);
  };
  b.onpointerleave = leave;
  return b;
}
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!e.target.closest(".hintButton,#helpBubble")) hideHint();
  },
  true,
);
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape" && hintOwner) {
      e.preventDefault();
      e.stopImmediatePropagation();
      hideHint();
    }
  },
  true,
);
window.addEventListener("resize", hideHint);
window.addEventListener("blur", hideHint);
document.addEventListener("scroll", hideHint, true);
// One stack follows the active modal. Coalesce repeated input without
// extending unrelated messages or stealing focus from the editor.
const pendingNotices = [];
const visibleNotices = new Map();
function placeNotices() {
  const parent = $("dialog").open ? $("dialog") : document.body;
  if ($("notifications").parentElement !== parent)
    parent.append($("notifications"));
}
function dismissNotice(key) {
  const entry = visibleNotices.get(key);
  if (!entry) return;
  clearTimeout(entry.timer);
  entry.el.remove();
  visibleNotices.delete(key);
  drainNotices();
}
function drainNotices() {
  while (pendingNotices.length && visibleNotices.size < 3) {
    const { key, text, icon, ms } = pendingNotices.shift();
    const el = document.createElement("div");
    el.className = "toast";
    el.classList.toggle("warn", icon === "warning");
    const label = document.createElement("span");
    label.textContent = text;
    label.title = text;
    const close = button("", () => dismissNotice(key), "dismiss");
    close.ariaLabel = t("Dismiss", "关闭通知");
    close.append(glyph("close"));
    el.append(glyph(icon), label, close);
    $("notifications").append(el);
    visibleNotices.set(key, {
      el,
      label,
      timer: setTimeout(() => dismissNotice(key), ms),
    });
  }
}
function notice(s, icon = "check", key = "", ms = 3500) {
  if (hidden || !s) return;
  placeNotices();
  const text = message(s);
  key ||= icon + " " + text;
  const current = visibleNotices.get(key);
  if (current) {
    clearTimeout(current.timer);
    current.label.textContent = text;
    current.label.title = text;
    current.timer = setTimeout(() => dismissNotice(key), ms);
    return;
  }
  const item = { text, icon, key, ms };
  const index = pendingNotices.findIndex((n) => n.key === key);
  if (index >= 0) pendingNotices[index] = item;
  else {
    if (pendingNotices.length >= 9) pendingNotices.shift();
    pendingNotices.push(item);
  }
  drainNotices();
}
function clearNotices() {
  pendingNotices.length = 0;
  for (const key of visibleNotices.keys()) dismissNotice(key);
}
// Modal backdrops are retargeted to <dialog>. Require both ends outside
// the frame, so dragging a slider or selecting text can never dismiss it.
let backdropPress = null;
function outsideFrame(event) {
  const dialog = $("dialog");
  if (!dialog.open || event.target !== dialog) return false;
  const box = dialog.getBoundingClientRect();
  return (
    event.clientX < box.left ||
    event.clientX >= box.right ||
    event.clientY < box.top ||
    event.clientY >= box.bottom
  );
}
$("dialog").addEventListener("pointerdown", (event) => {
  backdropPress =
    event.isPrimary && event.button === 0 && outsideFrame(event)
      ? event.pointerId
      : null;
});
$("dialog").addEventListener("pointercancel", () => {
  backdropPress = null;
});
$("dialog").addEventListener("click", (event) => {
  const id = backdropPress;
  backdropPress = null;
  if (id === null || event.button !== 0 || !outsideFrame(event)) return;
  if (event.pointerId !== undefined && event.pointerId !== id) return;
  event.preventDefault();
  event.stopPropagation();
  closeDialog();
});
document.addEventListener("selectstart", (e) => {
  if (
    !e.target.closest?.(
      "input:not([type=checkbox],[type=range],[type=color]),textarea,.cm-content",
    )
  )
    e.preventDefault();
});
function openDialog(title, html, buttons = [], mode = "") {
  hideHint();
  backdropPress = null;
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
  placeNotices();
  $("dialog").scrollTop = 0;
  $("title").focus({ preventScroll: true });
}
function closeDialog() {
  hideHint();
  backdropPress = null;
  dismissMenu();
  if (dialogMode === "padGuide") send("inspect", { enabled: false });
  if (dialogMode === "learn") send("cancel");
  if (dialogMode === "welcome") send("welcomed");
  dialogMode = "";
  $("dialog").close();
  placeNotices();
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
  if (problem) dismissNotice("saveError");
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
function setMode(pin) {
  config.pinned = pin;
  $("mode").value = pin ?? "auto";
  live();
  changed();
}
function toggleProfile(i) {
  if (i <= 0 || !config.profiles[i]) return;
  config.profiles[i].disabled = !config.profiles[i].disabled;
  if (config.pinned === i) config.pinned = null;
  render();
  changed();
}
const wirelessOnly = () => bluetooth && !device.codes;
function live() {
  txt("pause", config.paused ? t("Resume", "恢复") : t("Pause", "暂停"));
  const current = config.pinned ?? active;
  const label = name(
    (config.profiles[current]?.disabled
      ? config.profiles[0]
      : (config.profiles[current] ?? config.profiles[0])
    ).name,
  );
  const known = app || config.pinned !== null;
  txt(
    "live",
    config.paused
      ? t("Paused", "已暂停")
      : !device.codes && !bluetooth
        ? t("Offline", "未连接")
        : known
          ? t("Active · ", "生效 · ") + label
          : t("Waiting for an app", "等待切换应用"),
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
  hideHint();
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
    ["layout", "Controls", "控制布局"],
    ["layer", "Test keys", "按键检测"],
    ["shortcut", "Shortcut", "快捷键"],
    ["labelTitle", "Action name", "动作名称"],
    ["keyTitle", "Shortcut", "快捷键"],
    ["commonTitle", "Quick picks", "常用动作"],
    ["api", "API & examples ↗", "API 与示例 ↗"],
    ["test", "Test", "试运行"],
    ["testhint", "Preview only", "仅预览"],
  ])
    txt(id, t(en, cn));
  $("close").ariaLabel = t("Close", "关闭");
  $("mode").ariaLabel = t("Mode", "运行模式");
  $("add").title = $("add").ariaLabel = t("Custom app", "自定义应用");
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
    layer: "key",
    shortcut: "key",
    script: "code",
    test: "play",
    browse: "plus",
  }))
    decorate(id, icon);
  $("modeTitle").append(
    helpButton(
      t("Mode", "运行模式"),
      t(
        "Automatic selects a profile for the foreground window. Pinning keeps one profile active across apps. Selecting a profile in the sidebar only opens it for editing.",
        "自动切换模式会按前台窗口自动匹配配置。固定后，所有应用都会使用选定配置。点击侧栏配置仅用于编辑，不会固定配置。",
      ),
    ),
  );
  $("add").replaceChildren(glyph("plus"));
  $("close").replaceChildren(glyph("close"));
  document.querySelector(".hardware em").replaceChildren(glyph("chevron"));
  render(keepEditor);
  editor?.refreshHint?.();
  status();
}
function systemChord(value) {
  return value
    .replace(/\bMod(?=\s*\+)/gi, platform === "macos" ? "Cmd" : "Ctrl")
    .replace(
      /\bMeta(?=\s*\+)/gi,
      platform === "macos" ? "Cmd" : platform === "windows" ? "Win" : "Super",
    );
}
function displayKey(k) {
  return systemChord(k)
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
  $("label").value = name(b.label);
  $("label").title = $("label").value;
  $("key").value = systemChord(b.key);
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
      ? t("Collapse", "收起编辑器")
      : t("Expand", "展开编辑器"),
  );
  if (!keepEditor && !b.script && editor) {
    editor.view.destroy();
    editor = null;
    loading = null;
  } else if (!keepEditor && b.script) {
    if (editor) editor.set(b.script);
    else loadEditor().catch((e) => notice(e.message, "warning"));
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
      $("mode").add(new Option(t("Pinned · ", "固定 · ") + name(p.name), i));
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
    matcher && t("Process · ", "进程 · ") + matcher,
    profile().title && t("Window · ", "窗口 · ") + profile().title,
  ]
    .filter(Boolean)
    .join(" · ");
  txt(
    "subtitle",
    !pi
      ? t("Default mapping", "默认映射")
      : profile().disabled
        ? t("Using Everyday", "已改用日常") + " · " + scope
        : scope,
  );
  $("heading").title = $("heading").textContent;
  $("subtitle").title = $("subtitle").textContent;
  $("profileMenu").title = t("Profile menu", "配置菜单");
  $("profileMenu").ariaLabel =
    name(profile().name) + " · " + $("profileMenu").title;
  $("profileMenu").replaceChildren(glyph("more"));
  saveState();
  live();
  select(ki, keepEditor);
}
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
    binding().script =
      "deck.key(" + JSON.stringify(systemChord(binding().key)) + ")";
    select(ki);
    changed();
  }
  focusEditor();
};
$("shortcut").onclick = () => {
  if (binding().script)
    openDialog(
      t("Replace this script?", "将脚本替换为快捷键？"),
      "<p>" +
        t(
          "Switching to a shortcut clears the JavaScript code for this control.",
          "切换为快捷键会清空当前动作的 JavaScript 代码。",
        ) +
        "</p>",
      [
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
      ],
    );
};
$("expand").onclick = () => {
  const wide = document.body.classList.toggle("wide");
  txt("expand", wide ? t("Collapse", "收起编辑器") : t("Expand", "展开编辑器"));
  decorate("expand", "expand");
  focusEditor();
};
function sampleProcess() {
  return (
    profile().app.split("|")[0].trim().replace(/^=/, "") ||
    app ||
    "desktop"
  ).toLowerCase();
}
$("test").onclick = () =>
  send("test", {
    binding: binding(),
    index: ki,
    profile: profile().name,
    app: sampleProcess(),
  });
function defaultsFor(index) {
  if (!index) return base[0];
  const target = config.profiles[index];
  return (
    library.find((p) => p.name === target.name && p.app === target.app) ??
    config.profiles[0]
  );
}
function resetActions(index, control = null) {
  const target = config.profiles[index],
    source = defaultsFor(index);
  const all = control === null;
  const label = all
    ? t("Reset all six actions?", "重置全部动作？")
    : t("Reset this action?", "重置此动作？");
  const from =
    source === base[0] ? t("Everyday defaults", "日常预设") : name(source.name);
  openDialog(label, '<p id="resetTarget"></p>', [
    cancel(),
    button(
      t("Reset", "确认重置"),
      () => {
        if (target !== config.profiles[index]) return closeDialog();
        if (all) target.bindings = structuredClone(source.bindings);
        else
          target.bindings[control] = structuredClone(source.bindings[control]);
        closeDialog();
        if (index === pi) select(all ? ki : control);
        changed();
      },
      "danger",
    ),
  ]);
  const which = name(target.name) + (all ? "" : " · " + controls[control]);
  txt(
    "resetTarget",
    t(
      "Replace actions in “" +
        which +
        "” with those from “" +
        from +
        "”? Matching rules stay unchanged.",
      "将「" +
        which +
        "」的动作恢复为「" +
        from +
        "」的对应动作，匹配规则不变。",
    ),
  );
}
function stopRecording() {
  recording = false;
  $("record").classList.remove("recording");
  txt("record", t("Record", "录制"));
}
$("record").onclick = () => {
  if (recording) return stopRecording();
  recording = true;
  $("record").classList.add("recording");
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
    notice(t("Unsupported key", "暂不支持此键"), "warning");
    return;
  }
  $("key").value = [
    e.ctrlKey && "Ctrl",
    e.metaKey &&
      (platform === "macos" ? "Cmd" : platform === "windows" ? "Win" : "Super"),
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

$("key").onblur = () => {
  $("key").value = systemChord(binding().key);
};
function choose(i) {
  pi = i;
  ki = 0;
  closeDialog();
  render();
}
function add(p) {
  if (config.profiles.length >= 32)
    return notice(t("Maximum 32 profiles", "配置不能超过 32 个"), "warning");
  pi = config.profiles.push(structuredClone(p)) - 1;
  config.pinned = null;
  choose(pi);
  changed();
}
function browse() {
  const custom = button(t("Custom app", "自定义应用"), () => rules(true), "solid");
  custom.prepend(glyph("plus"));
  openDialog(
    t("Add app", "添加应用"),
    '<input id="filter"><div id="gallery"></div>',
    [custom, button(t("Done", "完成"), closeDialog)],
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
      t("Switch to your app, then return here", "切换到目标应用后再回来选择"),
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
            t("Enter a name and a process name.", "请填写名称和进程名。"),
            "warning",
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
            "warning",
          );
        if (
          port !== null &&
          (!Number.isInteger(port) || port < 1024 || port > 65535)
        )
          return notice(
            t("Port range 1024–65535", "端口范围 1024–65535"),
            "warning",
          );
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
    newApp ? t("Custom app", "自定义应用") : t("Matching rules", "匹配规则"),
    "<label>" +
      t("Recent apps", "最近使用的应用") +
      '<select id="recent"></select></label><label>' +
      t("Name", "名称") +
      '<input id="pname" maxlength="30"></label><label>' +
      t("Process name", "进程名") +
      '<input id="papp" placeholder="=notepad"></label><label>' +
      t("Window title contains · optional", "窗口标题包含 · 可选") +
      '<input id="ptitle" placeholder="Camera Raw"></label>' +
      (newApp
        ? "<label>" +
          t("Start with", "初始动作") +
          '<select id="start"></select></label>'
        : "") +
      "<details><summary>" +
      t("Script permissions", "脚本权限") +
      "</summary><label>" +
      t("Local HTTP port · blank disables", "本机 HTTP 端口 · 留空禁用") +
      '<input id="port" type="number" min="1024" max="65535" placeholder="1024–65535"></label><label class="checkRow"><input id="lighting" type="checkbox"><span>' +
      t("Allow deck.led() and deck.rgb()", "允许 deck.led() 和 deck.rgb()") +
      "</span></label><p>" +
      t(
        "Lighting effects may persist after you switch apps.",
        "切换应用后，脚本设置的灯效可能会保留。",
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
  $("papp").before(
    helpButton(
      t("Process matching", "进程匹配"),
      t(
        "Pick a recent app or type a process name (no file paths). Use =code for an exact match and chrome|firefox for multiple names.",
        "可从最近应用中选择，或直接输入进程名（无需路径）。=code 表示精确匹配，chrome|firefox 表示匹配任一进程。",
      ),
    ),
  );
  $("ptitle").before(
    helpButton(
      t("Window title", "窗口标题"),
      t(
        "Use this for a browser tab, terminal or plugin. Both fields must match. A title rule wins over process-only rules.",
        "可用于区分浏览器标签页、终端会话或插件。需同时匹配进程与标题，带标题的规则优先。",
      ),
    ),
  );
  $("content")
    .querySelector("summary")
    .append(
      helpButton(
        t("Script permissions", "脚本权限"),
        t(
          "HTTP sends only to a local port. Script lighting requires USB and is separate from App lighting. Both require a matching app, even when pinned.",
          "HTTP 仅向本机端口发送。脚本灯光仅限 USB，与应用灯光分开授权。即使固定配置，也必须匹配实际前台应用。",
        ),
      ),
    );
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
$("browse").onclick = browse;
function welcome(step = 0) {
  const items = [
    [
      t("Your controls", "三个按键，一个旋钮"),
      t(
        "Start with Everyday. Add profiles for the apps you use.",
        "从「日常」开始，为常用应用添加独立配置。",
      ),
    ],
    [
      t("Connect your pad", "连接你的小键盘"),
      t(
        "Close the vendor utility. Connect via USB, select layer 1 and choose your dial position before calibrating.",
        "关闭厂商工具，接入 USB 并切到第 1 层。先在设备设置中选好旋钮位置，再开始校准。",
      ),
    ],
    [
      t("Set up your workspace", "按应用切换动作"),
      t(
        "Pick a preset or a recent app, then record a shortcut or write a script. Valid changes auto-save.",
        "选择预设或最近使用的应用，录制快捷键或编写脚本，有效修改会自动保存。",
      ),
    ],
  ];
  const [title, body] = items[step];
  const desc =
    body +
    (step === 1 && platform === "windows"
      ? t(
          " For Bluetooth, set up layer 3 under Wireless.",
          "如需蓝牙连接，请在「无线设置」中配置第 3 层。",
        )
      : "");
  openDialog(
    title,
    '<div class="hero"><span>DialDeck / 0' +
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
            button(t("Add app", "添加应用"), () => {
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
function userGuide() {
  openDialog(
    t("DialDeck guide", "使用指南"),
    '<div id="guideTopics"></div>',
    [
      button(t("Tour", "新手向导"), () => welcome()),
      button(t("Script reference", "脚本参考"), () => apiHelp(false)),
      button(t("Device settings", "设备设置"), devices, "solid"),
    ],
    "handbook",
  );
  const topics = [
    [
      "key",
      t("Test keys", "按键检测"),
      t(
        "Use USB layer 1 and set the dial position under Mini 3 + 1. While DialDeck is focused, keys only check signals.",
        "有线请用第 1 层，并在「Mini 3 + 1」选好旋钮位置。窗口在前台时，按键仅用于检测信号。",
      ),
      padGuide,
    ],
    ...(platform === "windows"
      ? [
          [
            "bluetooth",
            t("Bluetooth", "蓝牙连接"),
            t(
              "Set up layer 3 over USB, pair MINI-KEYBOARD, unplug, switch to layer 3 and press a key.",
              "先用 USB 配置第 3 层，配对 MINI-KEYBOARD 后拔线，切到第 3 层按键确认。",
            ),
            radioSetup,
          ],
        ]
      : []),
    [
      "app",
      t("Profiles", "应用配置"),
      t(
        "Right-click a profile or click … for matching rules, pinning, or falling back to Everyday.",
        "右键配置或点「…」可编辑匹配规则、固定配置，或改用日常映射。",
      ),
      browse,
    ],
    [
      "light",
      t("Lighting", "按键灯光"),
      t(
        "USB only. App lighting and script lighting are enabled separately. Everyday keeps current colors.",
        "仅限 USB。应用灯光与脚本灯光需分别启用，切回「日常」时保持当前灯光不变。",
      ),
      devices,
    ],
    [
      "save",
      t("Save & share", "保存与分享"),
      t(
        "Valid edits auto-save. Import replaces all profiles—export a backup first, review scripts, and re-enable permissions.",
        "有效修改自动保存。导入将替换全部配置，请先导出备份、检查脚本，再按需授权。",
      ),
    ],
  ];
  for (const [icon, title, copy, action] of topics) {
    const row = action ? button("", action) : document.createElement("div");
    const text = document.createElement("div");
    const label = document.createElement("strong"),
      description = document.createElement("span");
    label.textContent = title;
    description.textContent = copy;
    text.append(label, description);
    row.append(glyph(icon), text);
    if (action) row.append(glyph("chevron"));
    $("guideTopics").append(row);
  }
}
$("help").onclick = userGuide;
async function apiHelp(insert) {
  const origin = dialogMode;
  try {
    await loadEditor();
  } catch (e) {
    notice(e.message, "warning");
    return;
  }
  if (origin !== dialogMode) return;
  openDialog(
    t("Script reference", "脚本参考"),
    "<p>" +
      t(
        "Type deck. or ctx. for suggestions. Press Tab to jump between arguments, or hover for help.",
        "输入 deck. 或 ctx. 查看补全，按 Tab 跳转参数，悬停查看说明。",
      ) +
      "</p><p>" +
      t(
        "Test starts with empty state and only previews results. Run trusted scripts only.",
        "试运行会从空状态开始，仅预览效果而不实际执行。请仅运行可信脚本。",
      ) +
      '</p><input id="findAPI" type="search" autocomplete="off" spellcheck="false"><div id="docs"></div><p id="noAPI" hidden></p>',
    [button(t("Done", "完成"), closeDialog)],
    "reference",
  );
  const searchWrap = document.createElement("div");
  searchWrap.className = "search-wrap";
  $("findAPI").before(searchWrap);
  searchWrap.append(glyph("search"), $("findAPI"));
  $("findAPI").placeholder = t(
    "Search methods, arguments or examples…",
    "搜索方法、参数或示例…",
  );
  $("findAPI").ariaLabel = $("findAPI").placeholder;
  txt("noAPI", t("No matching entries", "没有匹配的条目"));
  $("findAPI").oninput = () => {
    const q = $("findAPI").value.toLowerCase().trim();
    let count = 0;
    for (const node of $("docs").children) {
      node.hidden = !node.textContent.toLowerCase().includes(q);
      if (!node.hidden) count++;
    }
    $("docs").scrollTop = 0;
    $("noAPI").hidden = count > 0;
  };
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
          "insertBtn",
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
      b.script ? [name(p.name) + " / " + controls[i] + "\n" + b.script] : [],
    ),
  );
  openDialog(
    t("Review import", "检查导入内容"),
    '<p id="summary"></p><div id="profiles"></div><p>' +
      t(
        "Import replaces all profiles immediately. Review scripts before confirming. HTTP and lighting permissions are reset.",
        "确认后会立即替换全部配置并自动保存。请先检查脚本，HTTP 和灯光权限会重置为关闭。",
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
function layerLabel() {
  const layers = [1, 2, 3]
    .filter((n) => recentLayers & (1 << (n - 1)))
    .join("/");
  if (wirelessOnly())
    return recentLayers === 4
      ? t("Bluetooth · Layer 3", "蓝牙 · 第 3 层")
      : t("Bluetooth connected", "蓝牙已连接");
  if (!device.codes) return t("Offline", "未连接");
  if (!layers || recentLayers === 7) return t("USB connected", "USB 已连接");
  return t("USB · Layer " + layers, "USB · 第 " + layers + " 层");
}
function resetGuide() {
  for (const chip of $("testKeys").children) chip.className = "";
  txt(
    "padSignal",
    device.codes || bluetooth
      ? t("Try a key or turn the dial", "请按键或转动旋钮")
      : platform === "windows"
        ? t("Connect via USB or Bluetooth", "请连接 USB 或蓝牙")
        : t("Connect via USB", "请连接 USB"),
  );
  txt("padLayer", layerLabel());
}
function showSignal(code, down) {
  if (code < 104 || code > 109) {
    txt("padSignal", t("Check the layer switch", "请检查切层键"));
    return;
  }
  const i = positionOf(code - 104);
  const turn = i === 3 || i === 5;
  const chip = $("testKeys").children[i];
  chip.className = down && !turn ? "pressing" : "received";
  const state = turn
    ? t("Detected", "已检测")
    : down
      ? t("Pressed", "已按下")
      : t("Released", "已松开");
  txt("padSignal", controls[i] + " · " + state);
  txt("padLayer", layerLabel());
}
function padGuide() {
  openDialog(
    t("Test keys", "按键检测"),
    '<div id="padDrawing" aria-hidden="true"><b>1</b><b>2</b><b>3</b><div class="indicators"><i></i><i></i><i></i></div><i class="dialFace"></i></div>' +
      '<div id="signalPanel"><div class="row"><strong id="padSignal" role="status"></strong><span id="padLayer"></span></div><div id="testKeys"></div></div>' +
      '<div class="guideNotes"></div>',
    [
      button(t("Clear", "清空记录"), resetGuide),
      button(t("Device settings", "设备设置"), devices),
    ],
    "padGuide",
  );
  controls.forEach((label) => {
    const chip = document.createElement("span");
    chip.textContent = label;
    chip.append(glyph("check"));
    $("testKeys").append(chip);
  });
  for (const [label, detail] of [
    [
      t("Layer switch", "切层键"),
      t(
        "Press the layer switch, then test a key. If multiple layers match, check the indicator lights.",
        "短按切层键后再试。若显示多个层号，请看旋钮旁的指示灯。",
      ),
    ],
    [
      t("Missing keys", "按键无响应"),
      platform === "windows"
        ? t(
            "USB uses layer 1; Bluetooth uses layer 3. Reconnect if a key stays silent.",
            "有线用第 1 层，蓝牙用第 3 层。若某个按键无响应，请重新连接。",
          )
        : t(
            "USB uses layer 1. Reconnect if a key stays silent.",
            "有线用第 1 层。若某个按键无响应，请重新连接。",
          ),
    ],
    [
      t("USB light", "接口灯"),
      t(
        "Red to green may mean fully charged. Separate from the backlight.",
        "红转绿可能表示已充满电，与按键背光相互独立。",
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
  $("padLayer").title = t(
    "Based on the most recent key signal. Switching layers alone sends no signal.",
    "根据最近一次按键信号判断，切层本身不发送信号。",
  );
  resetGuide();
  send("inspect", { enabled: true });
}
$("layer").onclick = padGuide;
function batteryStatus() {
  const el = $("charge");
  el.hidden = !wirelessOnly();
  if (el.hidden) return;
  const known = Number.isInteger(battery) && battery >= 0 && battery <= 100;
  const level = known ? battery + "%" : "—";
  el.classList.toggle("low", known && battery <= 20);
  $("chargeFill").setAttribute(
    "width",
    known && battery > 0 ? Math.max(1.6, battery * 0.17) : 0,
  );
  txt("chargeText", level);
  el.title = known
    ? t("Windows battery estimate", "Windows 上报的电量")
    : t("Battery unavailable", "设备未上报电量");
  el.ariaLabel = el.title + " " + level;
}
function status() {
  batteryStatus();
  const connected = !!device.codes || bluetooth,
    ready =
      !!device.codes &&
      [104, 105, 106, 107, 108, 109].every((k) => device.codes.includes(k));

  txt(
    "connection",
    wirelessOnly()
      ? t("BLE", "蓝牙")
      : ready
        ? t("USB connected", "USB 已连接")
        : connected
          ? t("Setup needed", "待设置")
          : t("Offline", "未连接"),
  );
  $("device").title = wirelessOnly()
    ? t("Bluetooth connected", "蓝牙已连接")
    : "";
  $("dot").style.background = connected ? "#c5f378" : "#edb057";
  $("setupbar").hidden = ready || wirelessOnly();
  if (dialogMode === "padGuide") txt("padLayer", layerLabel());
  if ($("lighting")) $("lighting").disabled = wirelessOnly();
  if (dialogMode === "lights" || dialogMode === "scenes") {
    $("content").classList.toggle("locked", wirelessOnly());
    for (const el of $("content").children)
      if (el !== $("content").lastElementChild) el.inert = wirelessOnly();
    updateLightControls();
  }
  txt(
    "hint",
    connected
      ? t("Calibrate the six controls.", "请校准六个动作。")
      : t("Connect the pad via USB.", "请用 USB 连接小键盘。"),
  );
  txt("setup", t("Device setup ↗", "设置设备 ↗"));
}
function radioSetup() {
  const restore = !!device.radioBackup;
  const action = button(
    restore
      ? t("Restore layer 3", "恢复第 3 层")
      : t("Set up layer 3", "配置第 3 层"),
    () => {
      openDialog(
        restore
          ? t("Restore the six keys on layer 3?", "恢复第 3 层的六个键位？")
          : t("Replace six keys on layer 3?", "替换第 3 层的六个键位？"),
        "<p>" +
          t(
            "Keep USB connected for about 7 seconds. A failed check can leave a partial update. Layers 1 and 2 are untouched.",
            "请保持 USB 连接约 7 秒。若回读失败，可能只更新了部分按键。第 1、2 层不受影响。",
          ) +
          "</p>",
        [
          button(t("Back", "返回"), radioSetup),
          button(
            restore ? t("Restore", "确认恢复") : t("Back up & write", "备份并写入"),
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
        "1. Connect USB to set up layer 3. Bluetooth sends Ctrl + Shift + Alt + F6–F11, which also reach other apps.",
        "1. 接入 USB 配置第 3 层。蓝牙会发送 Ctrl + Shift + Alt + F6–F11，这些组合键也会传给前台应用。",
      ) +
      "</p><p>" +
      t(
        "2. Turn on the wireless switch. In Windows Bluetooth settings, pair MINI-KEYBOARD.",
        "2. 打开设备无线开关，在 Windows 蓝牙设置中配对 MINI-KEYBOARD。",
      ) +
      "</p><p>" +
      t(
        "3. Unplug USB, select layer 3 and press a key to verify. Lighting is unavailable over Bluetooth.",
        "3. 拔下 USB 并切到第 3 层，按任意键验证。蓝牙模式下不支持灯光控制。",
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
    restore.title = t("Restore the original USB controls", "恢复原始有线键位");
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
  const guide = button(t("Test keys", "按键检测"), padGuide);
  guide.id = "padLink";
  guide.prepend(glyph("key"));
  guide.append(glyph("chevron"));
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
        "Bluetooth connected · Lighting unavailable",
        "蓝牙已连接 · 灯光不可用",
      ),
    );
    return;
  }
  txt(
    "diagnostic",
    message(device.error) ||
      (!device.codes
        ? platform === "windows"
          ? t("Connect via USB or Bluetooth", "请连接 USB 或蓝牙")
          : t("Connect via USB", "请连接 USB")
        : ["USB", device.backup ? t("Keys backed up", "键位已备份") : null]
            .filter(Boolean)
            .join(" · ")),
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
        "Keep this window focused and use only the pad, one press or dial step at a time. Nothing is written yet.",
        "请保持窗口在前台，仅操作小键盘，每次按一下或转一格。此步骤不会写入设备。",
      ) +
      '</p><div id="mapping"></div>',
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
  controls.forEach((label, i) => {
    const row = document.createElement("div");
    const recorded = codes[i];
    const current = !done && i === codes.length;
    row.className = recorded ? "done" : current ? "current" : "";
    const nameEl = document.createElement("span");
    nameEl.textContent = label;
    const val = document.createElement("code");
    val.textContent = recorded
      ? String.fromCharCode(recorded + 61) + " → F" + (13 + positionOf(i))
      : current
        ? t("Press or turn…", "请操作…")
        : "—";
    row.append(nameEl, val);
    $("mapping").append(row);
  });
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
        "Experimental. Only six slots on layer 1 are changed. Close other utilities and keep USB connected for about 7 seconds. Stops at the first mismatch; partial writes are possible.",
        "实验功能。仅操作第 1 层六个槽位。请关闭厂商工具，保持 USB 连接约 7 秒。若回读不符会立即停止，可能只写入部分按键。",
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
  if (m.battery !== undefined) {
    battery = m.battery;
    batteryStatus();
  }
  if (m.bluetooth !== undefined) {
    if (started && !m.config && bluetooth !== m.bluetooth)
      notice(
        m.bluetooth
          ? t("Bluetooth connected", "蓝牙已连接")
          : t("Bluetooth disconnected", "蓝牙已断开"),
        "bluetooth",
        "bluetooth",
      );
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
    if (m.lightError) notice(m.lightError, "warning");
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
    if (!device.codes && !bluetooth) recentLayers = 0;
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
        notice(
          device.codes
            ? t("USB connected", "USB 已连接")
            : t("USB disconnected", "USB 已断开"),
          "usb",
          "usb",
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
      await apiHelp(true);
      if (
        deckDocs.length !== 17 ||
        $("docs").children.length !== 17 ||
        deckDocs.some((d) => !d.en || !d.zh)
      )
        throw Error("Incomplete API reference");
      $("findAPI").value = "rgb";
      $("findAPI").oninput();
      if (
        !$("docs").querySelector(".tip:not([hidden]) code") ||
        getComputedStyle($("docs").querySelector("code")).userSelect !== "none"
      )
        throw Error("API reference selection");
      closeDialog();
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
    if (!document.activeElement?.closest("#code,#key"))
      notice(detail, "warning", "saveError", 5500);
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
    clearNotices();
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
    if (!m.activity && dialogMode !== "padGuide")
      notice(
        [controls[m.hit], name(profile().bindings[m.hit].label)]
          .filter(Boolean)
          .join(" · "),
        "key",
        "input",
        1800,
      );
  }
  if (m.notice) notice(m.notice, "help");
  if (m.activity)
    notice(
      m.activity
        .split(" · ")
        .map((x) => name(x.trim()))
        .join(" · "),
      "key",
      "input",
      2200,
    );
  if (m.error) {
    if ($("software")) $("software").checked = !!config.software_rendering;
    notice(m.error, "warning", "", 5500);
    $("preview").classList.add("error");
    txt("preview", message(m.error));
    $("setup").disabled = $("device").disabled = false;
    status();
  }
  if (m.preview) {
    $("preview").classList.remove("error");
    const p = m.preview;
    const ledStatus = wirelessOnly()
      ? t(" (skipped on Bluetooth)", "（蓝牙已跳过）")
      : profile().lighting
        ? ""
        : " 🔒";
    txt(
      "preview",
      [
        p.rgb
          ? p.rgb
              .map((rgb, i) => (rgb ? i + 1 + " · " + colorText(rgb) : ""))
              .filter(Boolean)
              .join("  ") + ledStatus
          : p.led != null
            ? "LED " + p.led + ledStatus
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
