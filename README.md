# DialDeck

A Rust controller for a three-key USB macropad with a rotary dial. Switch profiles by foreground app and bind every action to a shortcut or a small JavaScript program. The UI is in Simplified Chinese.

## 快速开始

1. Windows x64 用户请解压整个程序目录，保留旁边的 `WebView2Loader.dll`，双击 `dialdeck.exe`。系统需有 WebView2 Runtime。
2. USB 接入键盘，退出厂家工具，切到第一层。原生设置限于 `514C:8850`、配置页 `FF00:01`、3 键 1 旋钮、固件标识 11。
3. 「设置设备 → 开始校准」，按三个键、左转一格、按下旋钮、右转一格。初始六个动作应发出互不相同、能在第一层唯一定位的字母键。核对后自行决定是否写入。也可用厂商工具按相同顺序设为 F13、F14、F15、F16、F17、F18。
4. 让 DialDeck 在前台，逐一操作，检查列表中的高亮。若无响应，检查当前层和固件对扩展功能键的支持。
5. 左侧选配置，点动作录制快捷键或编写脚本。「试运行」仅显示计划。保存后切到目标应用使用。关闭窗口后驻留托盘，可从菜单或左下角退出。

**硬件写入仍属实验功能。** Windows 实机已验证布局和第一层读取。写入、物理触发及恢复尚待实机验证。软件先备份，再逐个修改第一层六个目标槽位并回读。失败时可能部分位置已改变。保持 USB 连接，保留备份，通过「设置设备 → 恢复原始键位」恢复。其他程序写过这些位置时恢复可能被拒绝。无序列号设备请手工配置。

## 配置

| 配置 | 1 / 2 / 3 | 左转 / 按下 / 右转 |
|---|---|---|
| 日常（Windows） | 截图、剪贴板历史、播放暂停 | 音量减、静音、音量加 |
| Codex | 下一个待处理会话、代码审查、新会话 | 上一会话、命令菜单、下一会话 |
| Camera Raw | 循环对比视图、撤销、重做 | 缩小、适合窗口、放大 |
| Photoshop | 画笔、撤销、重做 | 减小画笔、适合窗口、增大画笔 |

自动模式按前台进程名和窗口标题进行不区分大小写的子串匹配。同一字段用竖线分隔备选项。标题规则优先，其余按列表顺序，最后回退到日常配置。编辑页和实际配置独立。Camera Raw 通常由 Photoshop 或 Bridge 承载，窗口标题如不含 Camera Raw，可编辑规则或固定配置。Codex 通过桌面快捷键控制，结果取决于焦点和应用的快捷键设置。没有读取会话或自动审批操作。

## JavaScript

每个动作都支持同步 JS 函数体。同一段脚本放到旋钮左右转即可根据方向选择快捷键。

```js
if (ctx.app === "codex") {
  deck.key(ctx.delta < 0 ? "Ctrl+Shift+Tab" : "Ctrl+Tab")
} else {
  deck.media(ctx.delta < 0 ? "VolumeDown" : "VolumeUp")
}
```

将下面的脚本放在 Codex 旋钮按下动作，交替打开代码审查和下一个需要处理的会话。

```js
state.review = !state.review
deck.key(state.review ? "Ctrl+Shift+G" : "Mod+Alt+A")
deck.show(state.review ? "审查" : "待处理")
```

| API | 用途 |
|---|---|
| `ctx.app`, `ctx.profile`, `ctx.platform` | 进程、配置名、系统（windows / macos / linux） |
| `ctx.input` | key1、key2、key3、left、press、right |
| `ctx.delta` | 左 −1、右 1、其他 0 |
| `deck.key(chord)` | 追加快捷键。Mod 在 macOS 对应 Cmd，其他系统对应 Ctrl。支持字母、数字、方向、F1–F12、常用标点与导航键 |
| `deck.media(name)` | VolumeDown、VolumeUp、Mute、PlayPause、NextTrack、PrevTrack |
| `deck.show(text)` | 更新界面底部状态 |
| `state` | 每个配置独立的 JSON 对象。动作间共享，保存配置或重启清空。试运行使用空状态 |

每次启动独立的 QuickJS 上下文，无文件、网络、进程和 DOM API。单次最多 12 个快捷键，状态上限 4 KiB，JS 堆配置为 8 MiB，执行采用约 60 ms 的协作式超时。**只使用可信脚本**。引擎在应用进程中运行，快捷键可以操作前台程序。脚本错误时不发送计划，已发送的系统按键无法回滚。

## 构建与平台

Rust stable，前端直接内嵌，无需 Node 或服务器。

- Windows x64 通过 Raw Input 按 VID、PID 和输入接口筛选来源。仅在校准期间处理字母。不会屏蔽系统原有 F13–F18，避免将其他程序热键设在同一范围。PowerShell 执行 `./scripts/package.ps1` 构建并自检，结果位于 `dist/DialDeck`。MSVC 静态链接加载器，GNU 构建需要同目录的微软签名 WebView2Loader.dll。
- macOS 与 Linux X11 为实验性支持。使用全局 F13–F18，会响应其他键盘发出的相同按键。macOS 可能需要辅助功能、输入监控和窗口标题权限。Linux 依赖 GTK、WebKitGTK 4.1、AppIndicator、udev 和 X11 等，安装列表见 CI。设备访问需要对应 hidraw 权限。Wayland 未支持。构建用 `cargo build --release --locked`。
- `cargo test --locked` 测试规则、脚本和报文。参数 `--smoke-test` 在当前目录的 target/selftest 下运行独立测试，仅读设备并试运行 JS，不发送快捷键。
- Windows 配置位于 `%LOCALAPPDATA%\DialDeck\DialDeck\config`。profiles.json 保存配置，original.json 保存设备初始第一层与序列号，仅留在本机。不要公开这些文件。

## References

[WonKey](https://github.com/wimpysworld/WonKey/wiki/protocol) · [CH57x variants](https://github.com/kriomant/ch57x-keyboard-tool/issues/153) · [Codex](https://developers.openai.com/codex/app/commands/) · [Camera Raw](https://helpx.adobe.com/camera-raw/desktop/get-started/overview-and-setup/default-keyboard-shortcuts.html) · [Photoshop](https://helpx.adobe.com/photoshop/using/default-keyboard-shortcuts.html)
