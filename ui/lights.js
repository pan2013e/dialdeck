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
  txt("percent", current.brightness + "%");
  for (const dot of $("swatches").children)
    dot.setAttribute(
      "aria-pressed",
      String(dot.title === colorText(current.color)),
    );
  updateLightControls();
}
function editLights() {
  draftLights = structuredClone(palette);
  zone = 0;
  const apply = button(
    t("Apply", "应用"),
    () => requestLight(true, draftLights),
    "solid",
  );
  apply.id = "applyRGB";
  openDialog(
    t("Key lighting", "按键灯光"),
    '<div id="zones"></div><div class="row zoneHeading"><strong id="zoneName"></strong><label class="switch"><input type="checkbox" id="zoneEnabled"><span></span></label></div>' +
      '<div id="colorRow"><input type="color" id="zoneColor"><input id="zoneHex" maxlength="7" autocomplete="off" spellcheck="false"><button id="sameColor"></button></div>' +
      '<div id="swatches"></div><div class="levelRow"><label for="zoneLevel" id="levelLabel"></label><input type="range" id="zoneLevel" min="0" max="100" step="1"><output id="percent"></output></div>' +
      '<label class="linkLevels"><input id="linkLevels" type="checkbox"><span id="linkCaption"></span></label><div id="ledNote"></div>',
    [button(t("Back", "返回"), devices), apply],
    "lights",
  );
  const state = document.createElement("small");
  state.id = "lightState";
  state.role = "status";
  apply.before(state);
  txt(
    "linkCaption",
    t("Adjust all brightness levels together", "同时调节全部亮度"),
  );
  txt("levelLabel", t("Brightness", "亮度"));
  txt("sameColor", t("Match all", "同步到全部"));
  txt(
    "ledNote",
    t(
      "Layer 1 · USB indicator is separate. Changes can persist.",
      "第一层 · 配色可能持久保存，不控制 USB 状态灯。",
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
  if (!["device", "lights"].includes(dialogMode) || !$("lightState")) return;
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
  let label = t("No command sent", "尚未发送指令");
  if (lastLight !== null)
    label =
      t("Last sent · ", "上次发送 · ") +
      (lastLight === 0
        ? t("Off", "关灯")
        : lastLight === 1
          ? t("On", "开灯")
          : t("Effect ", "灯效 ") + lastLight);
  if (!device.codes) label = t("Offline", "未连接");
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
  const customize = button(t("Colors", "逐键调色"), editLights);
  customize.id = "customRGB";
  customize.prepend(glyph("palette"));
  box.querySelector(".lightButtons").append(customize);
  txt(
    "lightHint",
    t(
      "Layer 1 · On reuses the last palette. The USB indicator is separate.",
      "第一层 · 开灯沿用上次配色。USB 指示灯独立。",
    ),
  );
  updateLightControls();
}
