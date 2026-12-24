// The firmware does not report the live values. Keep editing local until Apply.
const warm = () => ({ color: [128, 112, 88], brightness: 100, enabled: true });
let palette = [warm(), warm(), warm()],
  draftLights,
  zone = 0;
const colorText = (rgb) =>
  "#" +
  rgb
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
const colorBytes = (hex) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const swatches = [
  "#807058",
  "#FFFFFF",
  "#FF5B50",
  "#FFA034",
  "#FAD044",
  "#97E75B",
  "#31D6B1",
  "#26BDED",
  "#4979FF",
  "#9966FF",
  "#E358B1",
];
function paintLights() {
  const current = draftLights[zone];
  for (const [i, z] of draftLights.entries()) {
    const key = $("zones").children[i];
    key.setAttribute("aria-pressed", String(i === zone));
    key.style.setProperty("--rgb", colorText(z.color));
    key.style.setProperty("--level", z.enabled ? z.brightness / 100 : 0);
    key.classList.toggle(
      "unlit",
      !z.enabled || !z.brightness || !z.color.some(Boolean),
    );
    key.title = key.classList.contains("unlit")
      ? t("Off", "关闭")
      : colorText(z.color) + " · " + z.brightness + "%";
    key.querySelector("small").textContent = key.title;
  }
  $("zoneName").textContent = controls[zone];
  $("zoneEnabled").checked = current.enabled;
  $("zoneColor").value = colorText(current.color);
  $("zoneHex").value = colorText(current.color);
  $("zoneHex").setAttribute("aria-invalid", "false");
  $("zoneLevel").value = current.brightness;
  $("zoneLevel").style.setProperty("--amount", current.brightness + "%");
  $("zoneLevel").style.setProperty("--led", colorText(current.color));
  txt("percent", current.brightness + "%");
  for (const dot of $("swatches").children)
    dot.setAttribute(
      "aria-pressed",
      String(dot.title === colorText(current.color)),
    );
  updateLightControls();
}
function appLights() {
  if (wirelessOnly()) return devices();
  openDialog(
    t("App lighting", "应用灯光"),
    '<div id="sceneList"></div><p id="sceneHint"></p>',
    [button(t("Back", "返回"), devices)],
    "scenes",
  );
  const profiles = config.profiles.slice(1);
  profiles.forEach((p, i) => {
    const el = button("", () => editLights(i + 1));
    const text = document.createElement("strong");
    text.textContent = name(p.name);
    const status = document.createElement("small");
    status.textContent = p.disabled
      ? t("Using Everyday", "已改用日常")
      : p.scene?.enabled
        ? t("On entry", "切入时应用")
        : t("Off", "未启用");
    el.append(text);
    if (p.scene)
      for (const z of p.scene.palette) {
        const dot = document.createElement("i");
        const lit = z.enabled && z.brightness > 0 && z.color.some(Boolean);
        dot.classList.toggle("unlit", !lit);
        if (lit)
          dot.style.background = colorText(
            z.color.map((c) => Math.round((c * z.brightness) / 100)),
          );
        el.append(dot);
      }
    el.append(status, glyph("palette"));
    $("sceneList").append(el);
  });
  txt(
    "sceneHint",
    profiles.length
      ? t(
          "Switching to Everyday keeps the current colors.",
          "切回「日常」时保持当前灯光不变。",
        )
      : t("Add an app first.", "请先添加应用。"),
  );
}
function editLights(index = 0) {
  if (wirelessOnly()) return devices();
  const target = index ? config.profiles[index] : null;
  draftLights = structuredClone(target?.scene?.palette ?? palette);
  zone = 0;
  const apply = button(
    target ? t("Save", "保存") : t("Apply", "应用"),
    () => {
      if (!target) return requestLight(true, draftLights);
      target.scene = {
        enabled: $("onEntry").checked,
        palette: structuredClone(draftLights),
      };
      changed();
      appLights();
    },
    "solid",
  );
  apply.id = "applyRGB";
  openDialog(
    target
      ? t("Lighting · ", "灯光 · ") + name(target.name)
      : t("Key lighting", "逐键调色"),
    '<div id="zones"></div><div class="row zoneHeading"><strong id="zoneName"></strong><label class="switch"><input type="checkbox" id="zoneEnabled"><span></span></label></div>' +
      '<div id="colorRow"><input type="color" id="zoneColor"><input id="zoneHex" maxlength="7" autocomplete="off" spellcheck="false"><button id="sameColor"></button></div>' +
      '<div id="swatches"></div><div class="levelRow"><label for="zoneLevel" id="levelLabel"></label><input type="range" id="zoneLevel" min="0" max="100" step="1"><output id="percent"></output></div>' +
      '<label class="linkLevels"><input id="linkLevels" type="checkbox"><span id="linkCaption"></span></label><div id="ledNote"></div>',
    [button(t("Back", "返回"), target ? appLights : devices), apply],
    "lights",
  );
  const state = document.createElement("small");
  state.id = "lightState";
  state.role = "status";
  apply.before(state);
  if (target) {
    const label = document.createElement("label");
    label.className = "onEntry";
    label.innerHTML = '<input type="checkbox" id="onEntry">';
    label.append(t("Apply on entry", "切入时应用"));
    label.append(
      helpButton(
        t("Apply on entry", "切入时应用"),
        t(
          "Automatic mode applies these colors after you stay in the app for 1.2 seconds. Switching to Everyday keeps them. USB only.",
          "自动切换模式下，在目标应用停留 1.2 秒后应用此配色。切回「日常」时保持当前灯光不变。仅限 USB。",
        ),
      ),
    );
    state.replaceWith(label);
    $("onEntry").checked = !!target.scene?.enabled;
  }
  txt("linkCaption", t("Link brightness", "联动亮度"));
  $("linkCaption").after(
    helpButton(
      t("Link brightness", "联动亮度"),
      t(
        "Move the slider to adjust brightness on all three keys without changing their colors. Match all also copies color and power.",
        "拖动滑块可同时调整三个按键的亮度，并保留各自颜色。「同步到全部」还会复制颜色和开关状态。",
      ),
    ),
  );
  txt("levelLabel", t("Brightness", "亮度"));
  txt("sameColor", t("Match all", "同步到全部"));
  txt(
    "ledNote",
    target
      ? t(
          "Experimental · Automatic mode only · 1.2 s delay · 15 s cooldown",
          "实验功能 · 仅限自动切换模式 · 延迟 1.2 秒 · 冷却 15 秒",
        )
      : t(
          "Layer 1 only · Colors stay on the pad until changed",
          "仅限第 1 层 · 配色会保留在设备上，直到下次修改",
        ),
  );
  $("zoneEnabled").ariaLabel = t("Enable selected key", "当前按键开关");
  $("zoneColor").ariaLabel = t("Choose a color", "选择颜色");
  $("zoneHex").ariaLabel = t("Hex color", "十六进制颜色");
  for (let i = 0; i < 3; i++) {
    const card = button(
      "",
      () => {
        zone = i;
        paintLights();
      },
      "keylight",
    );
    const title = document.createElement("b");
    title.textContent =
      (zh ? ["左", "中", "右"] : ["Left", "Center", "Right"])[i] +
      " · " +
      (i + 1);
    card.append(title, document.createElement("small"));
    $("zones").append(card);
  }
  const assign = (hex) => {
    Object.assign(draftLights[zone], { color: colorBytes(hex), enabled: true });
    paintLights();
  };
  for (const hex of swatches) {
    const dot = button("", () => assign(hex));
    dot.title = hex;
    dot.ariaLabel = hex;
    dot.style.setProperty("--rgb", hex);
    $("swatches").append(dot);
  }
  $("zoneColor").oninput = (e) => assign(e.target.value);
  $("zoneHex").oninput = (e) => {
    const value = e.target.value.trim();
    if (/^#?[0-9a-f]{6}$/i.test(value)) assign("#" + value.replace(/^#/, ""));
    else {
      e.target.setAttribute("aria-invalid", "true");
      updateLightControls();
    }
  };
  $("zoneLevel").oninput = (e) => {
    for (const [i, z] of draftLights.entries()) {
      if (i === zone || $("linkLevels").checked)
        z.brightness = Number(e.target.value);
    }
    paintLights();
  };
  $("zoneEnabled").onchange = (e) => {
    draftLights[zone].enabled = e.target.checked;
    paintLights();
  };
  $("sameColor").onclick = () => {
    draftLights = draftLights.map(() => structuredClone(draftLights[zone]));
    paintLights();
  };
  paintLights();
}
// Success means USB delivery. The firmware does not reliably report live lighting.
let lastLight = null,
  lightWaitUntil = 0,
  lightTimer,
  lightPending = false,
  readOnly = true;
function updateLightControls() {
  clearTimeout(lightTimer);
  if (!["device", "lights"].includes(dialogMode)) return;
  if ($("onEntry")) {
    $("applyRGB").disabled =
      readOnly ||
      wirelessOnly() ||
      $("zoneHex").getAttribute("aria-invalid") === "true";
    return;
  }
  if (!$("lightState")) return;
  const wait = Math.ceil((lightWaitUntil - performance.now()) / 1000);
  const blocked = readOnly || !device.codes || lightPending || wait > 0;
  for (const [id, mode] of [
    ["turnOn", 1],
    ["turnOff", 0],
  ]) {
    const el = $(id);
    if (!el) continue;
    el.disabled = blocked;
    el.classList.toggle("last", lastLight === mode);
  }
  if (dialogMode === "lights") {
    $("applyRGB").disabled =
      blocked || $("zoneHex").getAttribute("aria-invalid") === "true";
  }
  let label = t("Not sent", "未发送");
  if (lastLight !== null)
    label =
      t("Last sent · ", "上次发送 · ") +
      (lastLight === 0
        ? t("Off", "关灯")
        : lastLight === 1
          ? t("On", "开灯")
          : t("Effect ", "灯效 ") + lastLight);
  if (!device.codes)
    label = bluetooth
      ? t("USB required", "需接入 USB")
      : t("Offline", "未连接");
  else if (readOnly) label = t("Preview only", "仅预览");
  else if (lightPending) label = t("Sending…", "发送中…");
  else if (wait > 0) {
    label += " · " + wait + "s";
    lightTimer = setTimeout(
      updateLightControls,
      Math.max(50, lightWaitUntil - performance.now() - (wait - 1) * 1000 + 10),
    );
  }
  txt("lightState", label);
}
function requestLight(enabled, colors) {
  if (
    readOnly ||
    !device.codes ||
    lightPending ||
    !["device", "lights"].includes(dialogMode) ||
    performance.now() < lightWaitUntil
  )
    return;
  lightPending = true;
  updateLightControls();
  send("backlight", { enabled, palette: colors });
}
function lightControls() {
  const box = document.createElement("div");
  box.id = "backlight";
  box.innerHTML =
    '<div class="row"><strong id="lightTitle"></strong><small id="lightState" role="status"></small></div><div class="lightButtons"></div><p id="lightHint"></p>';
  $("diagnostic").after(box);
  txt("lightTitle", t("Key backlight", "按键背光"));
  $("lightTitle").prepend(glyph("light"));
  for (const [id, enabled, label, icon] of [
    ["turnOn", true, t("Turn on", "开灯"), "light"],
    ["turnOff", false, t("Turn off", "关灯"), "dark"],
  ]) {
    const b = button(label, () => requestLight(enabled));
    b.id = id;
    b.prepend(glyph(icon));
    box.querySelector(".lightButtons").append(b);
  }
  const customize = button(t("Key lighting", "逐键调色"), () => editLights());
  customize.id = "customRGB";
  customize.prepend(glyph("palette"));
  const scenes = button(t("App lighting", "应用灯光"), appLights);
  scenes.id = "appLights";
  scenes.prepend(glyph("rules"));
  box.querySelector(".lightButtons").append(customize, scenes);
  customize.disabled = scenes.disabled = wirelessOnly();
  txt(
    "lightHint",
    wirelessOnly()
      ? t("USB only", "仅限 USB")
      : t(
          "Layer 1 only · Turning on restores saved colors",
          "仅限第 1 层 · 开灯将沿用上次配色",
        ),
  );
  updateLightControls();
}
