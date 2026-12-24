// Native browser menus are disabled. Show only the commands for this target.
let copiedBinding = null;
function dismissMenu() {
  $("contextMenu")?.remove();
}
function commandsFor(target) {
  const navItem = target.closest("#nav button");
  if (navItem) {
    const index = [...$("nav").children].indexOf(navItem),
      p = config.profiles[index];
    const pick = () => choose(index);
    const options = [[t("Edit controls", "编辑动作"), pick, "key"]];
    if (index)
      options.push([
        t("Matching rules", "匹配规则"),
        () => {
          pick();
          rules(false);
        },
        "rules",
      ]);
    if (index)
      options.push([
        t("App lighting", "应用灯光"),
        wirelessOnly() ? null : () => editLights(index),
        "palette",
      ]);
    if (!p.disabled)
      options.push([
        t("Pin this profile", "固定此配置"),
        () => {
          pick();
          setMode(index);
        },
        "press",
      ]);
    if (config.pinned !== null)
      options.push([
        t("Automatic switching", "恢复自动切换"),
        () => setMode(null),
        "reset",
      ]);
    if (index)
      options.push([
        p.disabled ? t("Enable", "启用此配置") : t("Use Everyday", "使用日常"),
        () => toggleProfile(index),
        "home",
      ]);
    if (index)
      options.push([
        t("Delete profile", "删除配置"),
        () => removeProfile(index),
        "trash",
        "danger",
      ]);
    return options;
  }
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
        t("Test without sending", "试运行"),
        () => {
          select(index);
          $("test").click();
        },
        "play",
      ],
      [
        t("Reset this action", "重置此动作"),
        () =>
          openDialog(t("Reset this action?", "重置此动作？"), "", [
            cancel(),
            button(
              t("Reset", "重置"),
              () => {
                profile().bindings[index] = structuredClone(
                  (library.find((p) => p.name === profile().name) || base[0])
                    .bindings[index],
                );
                closeDialog();
                select(index);
                changed();
              },
              "danger",
            ),
          ]),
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
      [t("Key guide", "实体按键指南"), padGuide, "key"],
      [t("Refresh device", "刷新设备"), () => send("read"), "reset"],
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
            document.execCommand("copy");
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
document.addEventListener(
  "contextmenu",
  (event) => {
    event.preventDefault();
    event.stopPropagation();
    dismissMenu();
    if (!config) return;
    const options = commandsFor(event.target);
    if (!options.length) return;
    const menu = document.createElement("div");
    menu.id = "contextMenu";
    menu.role = "menu";
    menu.onmousedown = (e) => e.preventDefault();
    for (const [label, action, icon, cls] of options) {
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
      item.prepend(glyph(icon));
      menu.append(item);
    }
    ($("dialog").open ? $("dialog") : document.body).append(menu);
    const bounds = event.target.getBoundingClientRect();
    const x = event.clientX || bounds.left,
      y = event.clientY || bounds.bottom;
    menu.style.left =
      Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 7)) + "px";
    menu.style.top =
      Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 7)) + "px";
  },
  true,
);
document.addEventListener(
  "pointerdown",
  (e) => {
    if (!e.target.closest("#contextMenu")) dismissMenu();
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
      dismissMenu();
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
