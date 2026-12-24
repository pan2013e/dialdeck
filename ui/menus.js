// Native browser menus are disabled. Show only the commands for this target.
let copiedBinding = null;
function dismissMenu() {
  $("contextMenu")?.remove();
  $("profileMenu").setAttribute("aria-expanded", "false");
}
function profileCommands(index) {
  const p = config.profiles[index];
  const selectTarget = () => {
    if (index !== pi) choose(index);
  };
  const options = [];
  if (index !== pi)
    options.push([t("Open profile", "打开配置"), selectTarget, "app"]);
  if (index) {
    options.push([
      t("Matching rules…", "匹配规则…"),
      () => {
        selectTarget();
        rules(false);
      },
      "rules",
    ]);
    options.push([
      t("App lighting…", "应用灯光…"),
      wirelessOnly() ? null : () => editLights(index),
      "palette",
    ]);
    options.push(null, [
      p.disabled
        ? t("Restore custom mapping", "恢复独立映射")
        : t("Use Everyday for this app", "改用日常映射"),
      () => toggleProfile(index),
      p.disabled ? "key" : "home",
    ]);
  }
  if (!p.disabled && config.pinned !== index)
    options.push([
      t("Pin this profile", "固定使用此配置"),
      () => {
        selectTarget();
        setMode(index);
      },
      "pin",
    ]);
  if (config.pinned === index)
    options.push([
      t("Unpin and switch automatically", "取消固定，自动切换"),
      () => setMode(null),
      "reset",
    ]);
  options.push(null, [
    t("Reset all six actions…", "重置全部动作…"),
    () => resetActions(index),
    "reset",
  ]);
  if (index)
    options.push([
      t("Delete profile…", "删除配置…"),
      () => removeProfile(index),
      "trash",
      "danger",
    ]);
  return options;
}
function commandsFor(target) {
  const navItem = target.closest("#nav button");
  if (navItem) return profileCommands([...$("nav").children].indexOf(navItem));
  if (target.closest("main>header")) return profileCommands(pi);
  const control = target.closest("#list button,.board button");
  if (control) {
    const index =
      control.dataset.id === undefined
        ? [...$("list").children].indexOf(control)
        : Number(control.dataset.id);
    const options = [
      [t("Edit action", "编辑动作"), () => select(index), "key"],
      [
        t("Record shortcut", "录制快捷键"),
        () => {
          select(index);
          $("record").click();
        },
        "record",
      ],
      [
        t("Copy action", "复制动作"),
        () => {
          copiedBinding = structuredClone(profile().bindings[index]);
          notice(t("Action copied", "已复制动作"));
        },
        "copy",
      ],
      [
        t("Paste action", "粘贴动作"),
        copiedBinding
          ? () => {
              profile().bindings[index] = structuredClone(copiedBinding);
              select(index);
              changed();
            }
          : null,
        "paste",
      ],
      [
        t("Preview action", "试运行动作"),
        () => {
          select(index);
          $("test").click();
        },
        "play",
      ],
      null,
      [
        t("Reset action…", "重置此动作…"),
        () => resetActions(pi, index),
        "reset",
      ],
    ];
    if (profile().bindings[index].script) options.splice(1, 1);
    return options;
  }
  if (target.closest("#device,#setup")) {
    return [
      [t("Device settings", "设备设置"), devices, "rules"],
      [
        t("Key lighting", "逐键调色"),
        wirelessOnly() ? null : () => editLights(),
        "palette",
      ],
      [t("Test keys", "按键检测"), padGuide, "key"],
      [t("Check connection", "重新检测"), () => send("read"), "reset"],
    ];
  }
  if (
    target.closest(
      "#code, input:not([type=checkbox],[type=range],[type=color]), #docs code, #scripts",
    )
  ) {
    const text = target.closest("input");
    const code = target.closest("#code");
    const edit = (action) => () => {
      if (code) editor?.view.focus();
      else if (text) text.focus();
      send("edit", { action });
    };
    if (!code && !text)
      return [
        [
          t("Copy", "复制"),
          () => {
            const range = document.createRange();
            range.selectNodeContents(target.closest("code,#scripts"));
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            try {
              document.execCommand("copy");
            } finally {
              sel.removeAllRanges();
            }
          },
          "copy",
        ],
      ];
    return [
      [t("Undo", "撤销"), edit("undo"), "left"],
      [t("Redo", "重做"), edit("redo"), "right"],
      [t("Cut", "剪切"), edit("cut"), "cut"],
      [t("Copy", "复制"), edit("copy"), "copy"],
      [t("Paste", "粘贴"), edit("paste"), "paste"],
      [t("Select all", "全选"), edit("all"), "expand"],
    ];
  }
  return [];
}
function openMenu(target, x, y, keyboard = false) {
  hideHint();
  dismissMenu();
  if (!config) return;
  const options = commandsFor(target);
  if (!options.length) return;
  const menu = document.createElement("div");
  menu.id = "contextMenu";
  menu.role = "menu";
  menu.onmousedown = (e) => e.preventDefault();
  const profileItem = target.closest("#nav button");
  if (profileItem || target.closest("main>header")) {
    const label = document.createElement("div");
    label.className = "menuTitle";
    label.textContent = profileItem ? profileItem.title : name(profile().name);
    menu.append(label);
    menu.ariaLabel = label.textContent;
  }
  for (const option of options) {
    if (!option) {
      menu.append(document.createElement("hr"));
      continue;
    }
    const [label, action, icon, cls] = option;
    const item = button(
      label,
      () => {
        dismissMenu();
        action?.();
      },
      cls,
    );
    item.role = "menuitem";
    item.disabled = !action;
    item.tabIndex = -1;
    item.prepend(glyph(icon));
    menu.append(item);
  }
  ($("dialog").open ? $("dialog") : document.body).append(menu);
  const rect = target.getBoundingClientRect();
  const more = target.closest("#profileMenu");
  const left = x ?? (more ? rect.right - menu.offsetWidth : rect.left);
  const top = y ?? rect.bottom + 5;
  menu.style.left =
    Math.max(6, Math.min(left, innerWidth - menu.offsetWidth - 7)) + "px";
  menu.style.top =
    Math.max(6, Math.min(top, innerHeight - menu.offsetHeight - 7)) + "px";
  if (more) $("profileMenu").setAttribute("aria-expanded", "true");
  if (keyboard)
    menu.querySelector("button:enabled")?.focus({ preventScroll: true });
}
$("profileMenu").onclick = (e) => {
  if ($("contextMenu")) dismissMenu();
  else openMenu($("profileMenu"), null, null, e.detail === 0);
};
document.addEventListener(
  "contextmenu",
  (event) => {
    event.preventDefault();
    event.stopPropagation();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    openMenu(
      event.target,
      keyboard ? null : event.clientX,
      keyboard ? null : event.clientY,
      keyboard,
    );
  },
  true,
);
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!e.target.closest("#contextMenu,#profileMenu")) dismissMenu();
  },
  true,
);
window.addEventListener("resize", dismissMenu);
window.addEventListener("blur", dismissMenu);
document.addEventListener("scroll", dismissMenu, true);
document.addEventListener(
  "keydown",
  (e) => {
    const menu = $("contextMenu");
    if (!menu) return;
    const items = [...menu.querySelectorAll("button:enabled")];
    if (["ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const i = items.indexOf(document.activeElement);
      items[
        (i + (e.key === "ArrowDown" ? 1 : i < 0 ? 0 : -1) + items.length) %
          items.length
      ]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      const restore = $("profileMenu").getAttribute("aria-expanded") === "true";
      dismissMenu();
      if (restore) $("profileMenu").focus();
    } else if (e.key !== "Enter" && e.key !== " ") dismissMenu();
  },
  true,
);
document.addEventListener("dragstart", (e) => {
  if (!e.target.closest("#code,input")) e.preventDefault();
});
document.addEventListener(
  "wheel",
  (e) => {
    if (e.ctrlKey || e.metaKey) e.preventDefault();
  },
  { passive: false },
);
