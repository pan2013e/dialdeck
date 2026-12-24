// [label in English, label in Chinese, key chord]
function templates(os, base) {
  const mac = os === "macos";
  const library = base
    .slice(1)
    .map((p, i) => ({ ...p, group: i ? "Creative" : "AI" }));
  const make = (group, name, app, rows) => {
    library.push({
      group,
      name,
      app: app
        .split("|")
        .map((x) => "=" + x)
        .join("|"),
      title: "",
      disabled: false,
      port: null,
      lighting: false,
      bindings: rows.map(([en, label, key]) => {
        labels[label] = en;
        return { label, key, script: "" };
      }),
    });
  };
  const find = ["Find", "查找", "Mod+F"],
    save = ["Save", "保存", "Mod+S"],
    undo = ["Undo", "撤销", "Mod+Z"],
    redo = ["Redo", "重做", mac ? "Mod+Shift+Z" : "Ctrl+Y"],
    up = ["Page up", "上一页", "PageUp"],
    down = ["Page down", "下一页", "PageDown"];
  const last = ["Previous tab", "上一标签", "Ctrl+Shift+Tab"],
    next = ["Next tab", "下一标签", "Ctrl+Tab"],
    newtab = ["New tab", "新标签页", "Mod+T"];
  const search = ["Search", "搜索会话", "Mod+K"],
    commands = ["Commands", "命令菜单", "Mod+Shift+P"];
  make("AI", "Claude", "claude", [
    search,
    ["New chat", "新建会话", "Mod+N"],
    find,
    up,
    ["Copy", "复制", "Mod+C"],
    down,
  ]);
  make("AI", "Antigravity", "antigravity|antigravity app", [
    ["Search", "搜索", "Mod+K"],
    ["Focus prompt", "聚焦输入框", "Mod+L"],
    commands,
    ["Search files", "搜索文件", "Mod+P"],
    ["Models", "选择模型", "Mod+Slash"],
    ["Terminal", "终端面板", "Mod+J"],
  ]);
  const code = [
    ["Quick open", "快速打开", "Mod+P"],
    commands,
    ["Terminal", "终端面板", "Ctrl+Backquote"],
    last,
    save,
    next,
  ];
  make(
    "Code",
    "VS Code",
    "code|code-insiders|visual studio code|visual studio code - insiders",
    code,
  );
  make("Code", "Cursor", "cursor", code);
  make("Office", "Notepad", "notepad", [
    find,
    save,
    undo,
    up,
    ["Select all", "全选", "Mod+A"],
    down,
  ]);
  make("Office", "Word", "winword|microsoft word", [
    save,
    undo,
    redo,
    up,
    find,
    down,
  ]);
  make("Office", "Excel", "excel|microsoft excel", [
    save,
    undo,
    redo,
    ["Previous sheet", "上一工作表", "Ctrl+PageUp"],
    ["Edit cell", "编辑单元格", mac ? "Ctrl+U" : "F2"],
    ["Next sheet", "下一工作表", "Ctrl+PageDown"],
  ]);
  make("Office", "PowerPoint", "powerpnt|microsoft powerpoint", [
    save,
    ["Present", "开始放映", mac ? "Cmd+Shift+Enter" : "F5"],
    ["End show", "退出放映", "Esc"],
    ["Previous slide", "上一张", "Left"],
    ["Black screen", "放映黑屏", "B"],
    ["Next slide", "下一张", "Right"],
  ]);
  const browser = [
    newtab,
    ["Reopen tab", "恢复关闭标签", "Mod+Shift+T"],
    find,
    last,
    ["Address bar", "地址栏", "Mod+L"],
    next,
  ];
  for (const [n, a] of [
    ["Chrome", "chrome|google chrome"],
    ["Edge", "msedge|microsoft edge"],
    ["Firefox", "firefox"],
    ["Brave", "brave|brave browser"],
    ["Safari", "safari"],
  ])
    make("Web", n, a, browser);
  make("Terminal", "Windows Terminal", "windowsterminal", [
    ["New tab", "新标签页", "Ctrl+Shift+T"],
    ["Find", "查找", "Ctrl+Shift+F"],
    ["Commands", "命令菜单", "Ctrl+Shift+P"],
    last,
    ["Copy selection", "复制选区", "Ctrl+Shift+C"],
    next,
  ]);
  make("Terminal", "Terminal · macOS", "terminal|iterm2", [
    newtab,
    find,
    ["Copy", "复制", "Cmd+C"],
    ["Previous tab", "上一标签", "Cmd+Shift+BracketLeft"],
    ["New window", "新窗口", "Cmd+N"],
    ["Next tab", "下一标签", "Cmd+Shift+BracketRight"],
  ]);
  make("Terminal", "GNOME Terminal", "gnome-terminal-server|gnome-terminal", [
    ["New tab", "新标签页", "Ctrl+Shift+T"],
    ["Find", "查找", "Ctrl+Shift+F"],
    ["Copy selection", "复制选区", "Ctrl+Shift+C"],
    ["Previous tab", "上一标签", "Ctrl+PageUp"],
    ["New window", "新窗口", "Ctrl+Shift+N"],
    ["Next tab", "下一标签", "Ctrl+PageDown"],
  ]);
  const platforms = {
    "Windows Terminal": ["windows"],
    Notepad: ["windows"],
    "Terminal · macOS": ["macos"],
    Safari: ["macos"],
    "GNOME Terminal": ["linux"],
    "Camera Raw": ["windows", "macos"],
    Photoshop: ["windows", "macos"],
    Claude: ["windows", "macos"],
    Word: ["windows", "macos"],
    Excel: ["windows", "macos"],
    PowerPoint: ["windows", "macos"],
  };
  return library.filter(
    (p) => !Object.hasOwn(platforms, p.name) || platforms[p.name].includes(os),
  );
}
const labels = {
  日常: "Everyday",
  截取区域: "Capture area",
  聚焦搜索: "Spotlight",
  "播放 / 暂停": "Play / pause",
  剪贴板历史: "Clipboard history",
  截图: "Screenshot",
  切换窗口: "Switch window",
  降低音量: "Volume down",
  静音: "Mute",
  提高音量: "Volume up",
  待处理会话: "Needs attention",
  代码审查: "Review",
  新建会话: "New chat",
  上一会话: "Previous chat",
  命令菜单: "Commands",
  下一会话: "Next chat",
  循环对比视图: "Cycle previews",
  撤销: "Undo",
  重做: "Redo",
  缩小: "Zoom out",
  适合窗口: "Fit to window",
  放大: "Zoom in",
  画笔: "Brush",
  减小画笔: "Smaller brush",
  增大画笔: "Larger brush",
  "未检测到 514C:8850，请用 USB 连接": "Connect the 514C:8850 pad via USB.",
  请只连接一台同型号设备: "Connect one matching pad at a time.",
  "固件或布局不匹配，已禁止写入":
    "Incompatible layout or firmware. Writes blocked.",
  设备响应超时或长度异常: "Device timeout or invalid response.",
  第一层返回了意外槽位: "Unexpected slot on layer 1.",
  "HID 报告不完整": "Incomplete HID report.",
  需要确认: "Confirmation required",
  "设备忙，请稍候": "Device busy. Please wait.",
  设备忙: "Device busy",
  请完成校准: "Finish calibration first.",
  校准需要六个不同的字母: "Calibration requires six distinct letters.",
  "第一层没有对应的单键，请检查当前层":
    "No matching single key in layer 1. Check the active layer.",
  "存在重复键码，无法确定物理位置":
    "Duplicate key codes prevent identification.",
  不支持的原始记录: "Unsupported original record",
  备份不完整: "Incomplete backup",
  无效备份索引: "Invalid backup index",
  备份槽位无效: "Invalid backup slot",
  "设备没有序列号，无法安全配对备份。可用厂商工具设置 F13–F18":
    "No serial number. Assign F13–F18 using the vendor tool.",
  "已有 F13–F18 映射，请先检查第一层":
    "Existing F13–F18 bindings detected. Check layer 1.",
  "无法创建备份。若已绑定，请先恢复":
    "Cannot create backup. Restore existing bindings first.",
  设备序列号与备份不符: "Backup belongs to another device.",
  "已保存，配置即时生效": "Saved and applied",
  请等待设备操作结束: "Wait for the device operation to finish.",
  "检测到重复键值，请操作下一项": "Duplicate key. Try the next control.",
  无法识别前台窗口: "Cannot identify the foreground app.",
  "前台应用已改变，跳过本次动作": "The foreground app changed. Action skipped.",
  配置数量或锁定项无效: "Invalid profile count or pinned profile",
  配置名称或规则过长: "Invalid name or rule length",
  需要应用名或标题规则: "Enter an app or title rule",
  动作内容过长: "Action too long",
  未知修饰键: "Unknown modifier",
  重复的修饰键: "Duplicate modifier",
  不支持的键: "Unsupported key",
  脚本过长: "Script too long",
  脚本结果超长: "Output too long",
  脚本结果超出限制: "Output exceeds limits",
  "重开关闭的标签": "Reopen tab",
  "只读自检": "Read-only preview mode",
  "动作无效": "Invalid action",
  "未知按键": "Unknown control",
  "找不到本地配置目录": "Could not find the local settings folder.",
  "配置读取失败，已暂停。": "Settings could not be loaded. Paused. ",
  "F13–F18 注册失败，请关闭冲突程序后重启。":
    "F13–F18 unavailable. Close conflicting apps and restart. ",
};
const errorsZh = {
  "LED permission required on a matching app profile":
    "请在匹配的应用配置中单独授权脚本灯光，日常配置不可用。",
  "Set a local port on a matching app profile":
    "请在匹配的应用配置中设置本机端口，日常配置不可用。",
  "LED cooldown: 5 s": "灯光操作间隔至少为 5 秒",
  "HTTP cooldown: 250 ms": "本机请求间隔至少为 250 毫秒",
  "Invalid HTTP event": "无效的 HTTP 事件",
  "Scroll range: -20..20": "滚动范围为 −20 到 20",
  "Use a single line up to 1024 bytes": "请输入单行文本，最多 1024 字节",
  "Choose a JSON file outside the settings folder":
    "请在配置目录外选择 JSON 文件",
  "Lighting requires USB": "灯光控制仅支持 USB 连接",
  "Choose a local port in 1024–65535": "请选择 1024–65535 范围内的本机端口",
  "Local bridge did not return HTTP 2xx": "本机服务未返回 HTTP 2xx 响应",
  "Default mapping must stay local with original lighting":
    "日常配置不能启用脚本灯光或本机端口，也不能停用",
  "Everyday cannot have a lighting scene": "日常配置不能设置应用灯光",
  "Port must be 1024–65535": "端口范围应为 1024–65535",
  "Invalid LED mode": "无效的灯效模式",
  "Invalid RGB action": "无效的 RGB 灯光指令",
  "Unsupported LED mode": "不支持的灯效模式",
  "File exceeds 4 MiB": "文件超过 4 MiB 上限",
  "Expected format dialdeck/v1": "文件格式不符，需要 dialdeck/v1",
  "Invalid profile name": "配置名称包含无效字符",
  "First profile must be the default without a matcher":
    "第一项必须是默认配置，且不能包含匹配规则",
  "Brightness must be 0–100": "亮度范围应为 0–100",
  "Incomplete layer 3": "第 3 层数据不完整",
  "Invalid slot": "无效槽位",
  "Layer 3 must use simple letter keys": "第 3 层原始映射必须为单个字母键",
  "Windows only": "此功能仅支持 Windows",
  "Missing serial number": "设备缺少序列号，无法安全备份",
  "Device does not match backup": "设备序列号与备份不符",
  "Set up layer 1 first": "请先完成第 1 层校准",
  "Layer 3 verification failed. Keep the backup.":
    "第 3 层回读验证失败，请保留备份并检查设备。",
  "Expected on/off": "无效的开关参数",
  "Invalid rendering setting": "无效的渲染设置",
  "Unsupported language": "不支持的语言设置",
  "At most 12 actions": "最多支持 12 步动作",
  "repeat: 1–12": "重复次数需为 1–12 的整数",
  "Invalid media key": "无效的媒体键名",
  "Only one HTTP event per trigger": "每次触发仅限发送一个 HTTP 事件",
  "Use either led or rgb": "同一脚本中不能混用 led() 和 rgb()",
  "RGB key: 1, 2, 3 or all": "RGB 按键编号须为 1、2、3 或 'all'",
  "RGB: #RRGGBB or null": "RGB 颜色格式须为 #RRGGBB 或 null",
  "LED mode: 0–5": "灯效模式须为 0–5 的整数",
  "Synchronous scripts only": "仅支持同步脚本",
};
