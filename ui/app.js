"use strict";
const $ = (id) => document.getElementById(id);
const send = (op, params = {}) =>
  window.ipc.postMessage(JSON.stringify({ op, ...params }));
const names = [
  "按键 1",
  "按键 2",
  "按键 3",
  "旋钮左转",
  "按下旋钮",
  "旋钮右转",
];
const icons = ["1", "2", "3", "↶", "●", "↷"];
const presets = [
  ["不执行", ""],
  ["截图", "Win+Shift+S"],
  ["剪贴板历史", "Win+V"],
  ["播放 / 暂停", "PlayPause"],
  ["提高音量", "VolumeUp"],
  ["降低音量", "VolumeDown"],
  ["静音", "Mute"],
  ["上一首", "PrevTrack"],
  ["下一首", "NextTrack"],
  ["待处理会话", "Mod+Alt+A"],
  ["代码审查", "Ctrl+Shift+G"],
  ["新建会话", "Mod+N"],
  ["命令菜单", "Mod+Shift+P"],
  ["打开终端", "Mod+Backquote"],
  ["上一会话", "Ctrl+Shift+Tab"],
  ["下一会话", "Ctrl+Tab"],
  ["选择推理强度", "Ctrl+Shift+M"],
  ["撤销", "Mod+Z"],
  ["重做", "Mod+Shift+Z"],
  ["适合窗口", "Mod+0"],
  ["循环对比视图", "Q"],
  ["增大画笔", "BracketRight"],
  ["减小画笔", "BracketLeft"],
];
let config,
  platform,
  pi = 0,
  ki = 0,
  device = {},
  dirty = false,
  active,
  app = "",
  recording = false,
  dialogMode = "",
  smoke = false,
  timer;
const profile = () => config.profiles[pi],
  binding = () => profile().bindings[ki];
const txt = (id, s) => ($(id).textContent = s);
function notice(s) {
  const el = $("notice");
  ($("dialog").open ? $("dialog") : document.body).append(el);
  el.textContent = s;
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), 3600);
}
function button(text, fn, cls = "") {
  const el = document.createElement("button");
  el.textContent = text;
  el.onclick = fn;
  el.className = cls;
  return el;
}
function openDialog(title, html, buttons = [], mode = "") {
  stopRecording();
  dialogMode = mode;
  txt("title", title);
  $("content").innerHTML = html;
  const r = document.createElement("div");
  r.className = "row";
  r.append(...buttons);
  $("content").append(r);
  if (!$("dialog").open) $("dialog").showModal();
}
function closeDialog() {
  if (dialogMode === "learn") send("cancel");
  dialogMode = "";
  $("dialog").close();
  $("notice").hidden = true;
}
$("close").onclick = closeDialog;
$("dialog").oncancel = (e) => {
  e.preventDefault();
  closeDialog();
};
function changed() {
  dirty = true;
  $("save").disabled = false;
  txt("save", "保存更改");
  txt("preview", "");
  renderList();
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
    el.title = names[i];
    const n = document.createElement("i"),
      t = document.createElement("span"),
      v = document.createElement("kbd");
    n.textContent = icons[i];
    t.textContent = b.label || names[i];
    v.textContent = b.script ? "JS" : displayKey(b.key);
    v.title = v.textContent;
    el.append(n, t, v);
    $("list").append(el);
  });
  document
    .querySelectorAll(".board button")
    .forEach((b) =>
      b.classList.toggle(
        "sel",
        +b.dataset.id === ki || (+b.dataset.id === 4 && ki >= 3),
      ),
    );
}
function select(i) {
  stopRecording();
  ki = i;
  renderList();
  const b = binding();
  txt("control", names[i]);
  txt("fkey", "F" + (13 + i));
  $("label").value = b.label;
  $("key").value = b.key;
  $("code").value = b.script;
  $("presets").selectedIndex = 0;
  txt("preview", "");
  tab(!!b.script);
}
function tab(script) {
  $("shortcut").classList.toggle("sel", !script);
  $("script").classList.toggle("sel", script);
  $("normal").hidden = script;
  $("scripting").hidden = !script;
}
function render() {
  $("nav").replaceChildren();
  $("mode").replaceChildren(new Option("自动切换", "auto"));
  config.profiles.forEach((p, i) => {
    const b = button(
      p.name,
      () => {
        pi = i;
        render();
      },
      i === pi ? "sel" : "",
    );
    const ic = document.createElement("span");
    ic.textContent = ["⌂", ">_", "Cr", "Ps"][i] || p.name.slice(0, 2);
    b.prepend(ic);
    b.title = p.name;
    $("nav").append(b);
    $("mode").add(new Option("固定 · " + p.name, String(i)));
  });
  $("mode").value = config.pinned ?? "auto";
  txt("pause", config.paused ? "恢复运行" : "暂停");
  txt("heading", profile().name);
  txt(
    "subtitle",
    pi
      ? [profile().app, profile().title].filter(Boolean).join("  /  ")
      : "没有匹配应用时使用此配置",
  );
  $("rules").hidden = pi === 0;
  $("save").disabled = !dirty;
  txt("save", dirty ? "保存更改" : "已保存");
  select(ki);
  live();
}
function live() {
  txt(
    "live",
    config.paused
      ? "已暂停发送按键"
      : config.pinned !== null
        ? "固定 · " + config.profiles[config.pinned].name
        : app && config.profiles[active]
          ? app + " → " + config.profiles[active].name
          : "等待切换到其他应用",
  );
}
function stopRecording() {
  recording = false;
  txt("record", "录制");
}
$("record").onclick = () => {
  if (recording) return stopRecording();
  recording = true;
  txt("record", "按下组合键…");
};
window.addEventListener("blur", stopRecording);
window.addEventListener("keydown", (e) => {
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
    notice("暂不支持此键");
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
  changed();
};
$("key").oninput = () => {
  binding().key = $("key").value;
  changed();
};
$("code").oninput = () => {
  binding().script = $("code").value || " ";
  changed();
};
$("shortcut").onclick = () => {
  const choose = () => {
    binding().script = "";
    if (!binding().key) binding().key = "Mod+K";
    $("key").value = binding().key;
    changed();
    tab(false);
  };
  if (binding().script)
    openDialog(
      "改用快捷键？",
      "<p>这会替换当前脚本，保存前仍可以在此处切回脚本模式。</p>",
      [
        button("取消", closeDialog),
        button(
          "改用快捷键",
          () => {
            closeDialog();
            choose();
          },
          "solid",
        ),
      ],
    );
};
$("script").onclick = () => {
  stopRecording();
  if (!binding().script) {
    binding().script =
      $("code").value || "deck.key(" + JSON.stringify(binding().key) + ")";
    $("code").value = binding().script;
    changed();
  }
  tab(true);
};
$("presets").add(new Option("选择动作…", ""));
presets.forEach(([l, k], i) => $("presets").add(new Option(l, String(i))));
$("presets").onchange = () => {
  if (!$("presets").value) return;
  const [label, key] = presets[+$("presets").value];
  Object.assign(binding(), { label, key, script: key ? "" : "// 留空" });
  select(ki);
  changed();
};
$("test").onclick = () =>
  send("test", {
    binding: binding(),
    index: ki,
    profile: profile().name,
    app: profile().app.split("|")[0] || app || "desktop",
  });
$("save").onclick = () => send("save", { config });
$("mode").onchange = () => {
  if (dirty) {
    notice("请先保存当前更改");
    $("mode").value = config.pinned ?? "auto";
    return;
  }
  config.pinned = $("mode").value === "auto" ? null : +$("mode").value;
  changed();
  $("save").click();
};
$("pause").onclick = () => send("pause");
$("quit").onclick = () =>
  dirty
    ? openDialog("放弃未保存的修改？", "", [
        button("继续编辑", closeDialog),
        button("放弃并退出", () => send("quit"), "danger"),
      ])
    : send("quit");
$("reset").onclick = () =>
  openDialog(
    "还原全部预设",
    "<p>这会替换应用配置和自定义脚本。点击保存更改后生效，不修改键盘。</p>",
    [
      button("取消", closeDialog),
      button(
        "还原预设",
        () => {
          closeDialog();
          send("reset");
        },
        "danger",
      ),
    ],
  );
function rules(add) {
  const p = add
    ? { ...structuredClone(config.profiles[0]), name: "", app: "", title: "" }
    : profile();
  const buttons = [];
  if (!add && pi >= 4)
    buttons.push(
      button(
        "删除配置",
        () => {
          config.profiles.splice(pi, 1);
          config.pinned = null;
          pi = 0;
          closeDialog();
          changed();
          render();
        },
        "danger",
      ),
    );
  buttons.push(
    button(
      "应用规则",
      () => {
        const name = $("pname").value.trim(),
          app = $("papp").value.trim(),
          title = $("ptitle").value.trim();
        if (add && config.profiles.length >= 32)
          return notice("最多添加 32 个配置");
        if (!name || (!app && !title))
          return notice("请填写名称和至少一条规则");
        Object.assign(p, { name, app, title });
        if (add) pi = config.profiles.push(p) - 1;
        closeDialog();
        changed();
        render();
      },
      "solid",
    ),
  );
  openDialog(
    add ? "新建应用配置" : "匹配规则",
    '<label>配置名称<input id="pname" maxlength="30"></label><label>应用进程名包含<input id="papp" placeholder="photoshop | bridge"></label><label>窗口标题包含<input id="ptitle" placeholder="camera raw"></label><p>同一行用 | 分隔备选词。两行都填写时需同时匹配。带标题的规则优先，其余按列表顺序匹配。</p><p id="lastapp"></p>',
    buttons,
  );
  $("pname").value = p.name;
  $("papp").value = p.app;
  $("ptitle").value = p.title;
  txt("lastapp", app ? "上一个前台进程 · " + app : "");
}
$("add").onclick = () => rules(true);
$("rules").onclick = () => rules(false);
const example =
  "state.review = !state.review\nif (state.review) {\n  deck.key('Ctrl+Shift+G')\n} else {\n  deck.key('Mod+Alt+A')\n}\ndeck.show(state.review ? '审查' : '待处理')";
$("api").onclick = () => {
  openDialog(
    "JavaScript API",
    '<p><code>ctx.app</code> 前台进程 · <code>ctx.profile</code> 配置名<br><code>ctx.input</code> key1 / key2 / key3 / left / press / right<br><code>ctx.delta</code> 左转 −1，右转 1，其他 0<br><code>ctx.platform</code> windows / macos / linux</p><p><code>deck.key("Mod+K")</code> 发送快捷键<br><code>deck.media("Mute")</code> 媒体按键<br><code>deck.show("已切换")</code> 在底栏显示状态<br><code>state</code> 同配置共享，保存或重启清空</p><pre id="example"></pre><p>例子交替打开代码审查与待处理会话。试运行使用空状态。仅使用可信脚本，快捷键会操作前台应用。</p>',
    [
      button(
        "替换为示例",
        () => {
          binding().script = example;
          closeDialog();
          select(ki);
          changed();
        },
        "solid",
      ),
    ],
  );
  txt("example", example);
};
function status() {
  const online = !!device.codes,
    ready =
      online &&
      [104, 105, 106, 107, 108, 109].every((c) => device.codes.includes(c));
  $("dot").style.background = online ? "#c5f378" : "#e7ad5a";
  txt(
    "connection",
    ready
      ? "已连接 · 已映射"
      : online
        ? "已连接 · 待设置"
        : "未连接 · 离线编辑",
  );
  txt(
    "hint",
    ready
      ? "检测到 F13 – F18，在这里操作键盘可检查对应动作。"
      : online
        ? "先校准六个动作，再启用应用切换。"
        : "离线也可以编辑配置。用 USB 连接小键盘后重新检测。",
  );
  txt("setup", ready ? "管理设备 ↗" : "设置设备 ↗");
}
function devices() {
  const btns = [
    button("重新检测", () => {
      closeDialog();
      send("read");
    }),
  ];
  if (device.backup && device.codes)
    btns.push(button("恢复原始键位", () => confirmWrite(true), "danger"));
  if (device.codes && !device.backup)
    btns.push(button("开始校准", () => send("calibrate"), "solid"));
  openDialog(
    "Mini 3 + 1",
    '<p>USB · 514C:8850 · Kind 11 · 第一层</p><p id="diagnostic"></p><p>配置只需一次。校准会识别六个动作，再由你确认是否将它们设为 F13–F18。以后编辑应用配置不写入硬件。</p><p>也可以用官方工具按顺序设置 F13、F14、F15、F16（左转）、F17（按下）、F18（右转）。</p>',
    btns,
  );
  txt(
    "diagnostic",
    device.error ||
      (!device.codes
        ? "请用 USB 连接设备"
        : device.backup
          ? "本机已有第一层备份。"
          : "第一层已读取，共 " + device.codes.length + " 个槽位。"),
  );
}
$("setup").onclick = devices;
$("device").onclick = devices;
function learn(codes) {
  const done = codes.length === 6;
  openDialog(
    done
      ? "核对六个动作"
      : "第 " + (codes.length + 1) + " 步 · " + names[codes.length],
    '<p>请保持此窗口在前台，只操作小键盘。每次按一下或转一格。若顺序有误，请重新开始。</p><pre id="mapping"></pre><p>此步骤仅读取按键，尚未修改设备。</p>',
    [
      button("重新开始", () => send("calibrate")),
      done
        ? button("查看写入计划", () => confirmWrite(false), "solid")
        : button("取消", closeDialog),
    ],
    "learn",
  );
  txt(
    "mapping",
    names
      .map(
        (n, i) =>
          n +
          "   " +
          (codes[i]
            ? String.fromCharCode(codes[i] + 61) + "  →  F" + (13 + i)
            : "·"),
      )
      .join("\n"),
  );
}
function confirmWrite(restore) {
  openDialog(
    restore ? "恢复第一层的六个键位？" : "将六个动作写入第一层？",
    "<p>" +
      (restore
        ? "从本机原始备份恢复。"
        : "先在本机创建原始备份，再按校准顺序写入 F13–F18。") +
      "写入过程约 7 秒，请保持 USB 连接并关闭厂商工具。</p><p>此固件的写入功能仍属实验性。软件会逐项回读，异常时立即停止，可能出现部分键位已改变的情况。其他层保持原样。</p>",
    [
      button("取消", closeDialog),
      button(
        restore ? "确认恢复" : "备份并写入",
        () => {
          dialogMode = "";
          closeDialog();
          send(restore ? "restore" : "bind", { confirmed: true });
          txt("hint", "正在操作设备，请勿拔出…");
          $("setup").disabled = true;
          $("device").disabled = true;
        },
        "solid",
      ),
    ],
    restore ? "restore" : "learn",
  );
}
window.receive = (m) => {
  if (m.config) {
    if (!config && m.platform !== "windows") {
      presets[1] = [
        m.config.profiles[0].bindings[0].label,
        m.config.profiles[0].bindings[0].key,
      ];
      presets[2] = [
        m.config.profiles[0].bindings[1].label,
        m.config.profiles[0].bindings[1].key,
      ];
      for (const i of [1, 2]) $("presets").options[i + 1].text = presets[i][0];
    }
    config = m.config;
    platform = m.platform;
    smoke = m.smoke;
    pi = Math.min(pi, config.profiles.length - 1);
    dirty = false;
    render();
  }
  if (m.paused !== undefined) {
    config.paused = m.paused;
    txt("pause", m.paused ? "恢复运行" : "暂停");
    live();
  }
  if (m.defaults) {
    config = m.defaults;
    pi = 0;
    dirty = true;
    render();
  }
  if (m.device) {
    device = m.device;
    status();
    $("setup").disabled = false;
    $("device").disabled = false;
    if (device.changed) {
      if (device.error) devices();
      else notice("已完成，所有目标键均已回读验证");
    }
    if (smoke) {
      pi = 1;
      render();
      select(3);
      $("script").click();
      $("code").value = example;
      $("code").oninput();
      $("test").click();
    }
  }
  if (m.learn) learn(m.learn);
  if (m.hidden) closeDialog();
  if (m.active !== undefined) {
    active = m.active;
    app = m.app;
    live();
  }
  if (m.hit !== undefined) {
    const el = $("list").children[m.hit];
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 330);
    txt("activity", "收到 " + names[m.hit] + " · F" + (13 + m.hit));
  }
  if (m.activity) txt("activity", m.activity);
  if (m.notice) notice(m.notice);
  if (m.error) {
    notice(m.error);
    txt("preview", m.error);
    $("setup").disabled = false;
    $("device").disabled = false;
    status();
  }
  if (m.preview) {
    txt("preview", m.preview.keys.join(" → ") + "  " + m.preview.note);
    if (smoke)
      send("smoke", {
        result: JSON.stringify({
          slots: device.codes?.length,
          error: device.error,
          actions: $("list").children.length,
          profiles: $("nav").children.length,
          preview: m.preview,
          overflow: document.documentElement.scrollWidth > innerWidth,
        }),
      });
  }
};
send("ready");
