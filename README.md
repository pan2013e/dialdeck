# DialDeck

[![Desktop](https://github.com/pan2013e/dialdeck/actions/workflows/build.yml/badge.svg)](https://github.com/pan2013e/dialdeck/actions/workflows/build.yml)

A lightweight Rust controller for a three-key macropad with a dial. Supports USB and, on Windows, the tested Bluetooth model. Give the same six controls different jobs in each app. Runs locally with an embedded JavaScript editor. English and Simplified Chinese follow your system language.

[中文指南](#中文指南) · [Rust 实现要点](docs/RUST.md) · [JavaScript API](docs/API.md) · [Example profile](examples/portable.json) · [Agent skill](.agents/skills/dialdeck/SKILL.md)

![The Codex profile in DialDeck with three keys and a rotary dial](docs/screenshots/en-codex.webp)

*The screenshots use example profiles in the Windows interface. The sidebar shows the profile you are editing. The Mode panel shows the active mapping.*

## Getting started

1. **Install.** On Windows x64, quit any previous copy from its tray menu. Run DialDeck Setup for your user account and open DialDeck from Start. Or extract the entire portable ZIP and keep `WebView2Loader.dll` beside the EXE. Requires WebView2 Runtime. Builds here are unsigned. Uninstall from Settings → Apps. Your mappings and restore data remain in your user profile.
2. **Explore.** First launch offers a tour. Set language from the lower left, reopen the tour through Guide. Edit offline if the pad is disconnected. Only Everyday is enabled on a fresh profile. Older local profiles are retained.
3. **Prepare the device.** Close the vendor tool and connect via USB. Select layer 1. In Mini 3 + 1, set the dial position and choose Calibrate. Already configured pads can go straight to Test keys. See the hardware notes before confirming a write.
4. **Check input.** With DialDeck focused, press each key and turn the dial one detent at a time. Check the highlighted action. Test previews shortcuts and script effects without sending them. Valid edits apply automatically. An invalid shortcut or script leaves the previous valid mapping active. To actually use an action, focus the destination app. Closing the window keeps the app in the tray where supported. Pause suspends output.
5. **Make it yours.** Select a control, choose a common action or record a chord. Select JavaScript for code. Type `deck.` for suggestions and hover a function for its signature. The API reference includes insertable examples. Expand the editor for longer scripts.

<details>
<summary>See the first-run tour</summary>

![The welcome screen with a language switch and an option to skip](docs/screenshots/en-welcome.webp)

</details>

## Appearance and tray

Open **Preferences** from the monitor, sun or moon icon beside **DialDeck**, or the globe at lower left. Choose System, Light or Dark for appearance and System, 简体中文 or English for language. System is the default. This preference stays on this computer and is not part of profile exports. The editor changes palette without resetting its text or undo history.

![Appearance selector in light mode](docs/screenshots/en-appearance.webp)

On Windows, close the settings window to release its WebView2 renderer after a successful save. The Rust process continues handling keys, scripts and profile matching. An invalid edit keeps the interface in memory until corrected. Reopening from the tray may take a moment. Minimizing does not release the renderer.

### Memory when the panel is open

On Windows the panel asks WebView2 to use less memory after eight seconds of inactivity. Interacting with the panel restores its normal target. This is a hint to the runtime, not a fixed memory limit. Shortcut-only views defer loading CodeMirror until a script or API reference is needed.

**Preferences → Reduce memory use** optionally requests software rendering for DialDeck only. Restart the app to apply. The experimental WebView2 GPU switch can reduce GPU-process memory on high-DPI displays but may cost CPU during redraws. Turn it off and restart if scrolling feels slower. No system or Edge settings change. Runtime support varies.

## Profiles

Choose **Add app** to browse presets for your OS. The catalog below lists all platforms. Existing and imported profiles are kept. These templates do not install, launch or scan applications. Bindings depend on keyboard layout, app version, focus and customized shortcuts. Adjust the process rule and key chords for your environment.

![Searchable profile gallery with the Custom app entry at the bottom](docs/screenshots/en-profiles.webp)

| Group | Presets |
|---|---|
| AI | Codex, Claude Desktop, Antigravity App |
| Creative | Photoshop, Camera Raw |
| Code | VS Code, Cursor |
| Office | Notepad, Word, Excel, PowerPoint |
| Web | Chrome, Edge, Firefox, Brave, Safari |
| Terminal | Windows Terminal, Terminal / iTerm2, GNOME Terminal |

**Custom app** lets you switch to a target window and back, then choose the process from the recent list. Up to 12 recent process names are held in memory. No installation paths required. Start from Everyday or copy a template. Add an optional window title filter for Camera Raw, a browser tab or a terminal session. Rules are case insensitive. Use `=code` for an exact process name, `chrome|firefox` for alternatives. An unprefixed term matches a substring. Both fields must match if specified. Rules with a title win, then list order. No match uses profile zero.

![Custom app rule using the recent VS Code process and its preset](docs/screenshots/en-rules.webp)

For example, select `code` under Recent apps to fill in `=code`. Choose VS Code under Start with, select **Add profile** and wait for **Auto-saved**.

**Profile menu** — Right-click the profile in the sidebar, right-click the header or select **…**. Choose **Matching rules…** to edit the process and title. **Use Everyday for this app** keeps the six actions but sends matching windows to Everyday. **Restore custom mapping** re-enables them. Pin a profile to override matching. Choose Automatic in Mode to resume switching. Disabling a different profile preserves your pin.

**Reset all six actions…** restores the matching preset or copies Everyday for a custom app. Resetting Everyday restores its built-in defaults. Rules are kept. **Delete profile…** asks for confirmation and is unavailable for Everyday.

![Profile menu](docs/screenshots/en-profileMenu.webp)

![Help next to the process rule](docs/screenshots/en-hintProcess.webp)

### Try a script

Select **Codex → Press dial → JavaScript** and type `deck.`. The menu shows methods and their parameters. Press Tab to insert a suggestion. For a complete example, see the [script guide](docs/API.md).

![Code completion and the signature of deck.agent](docs/screenshots/en-suggest.webp)

### Switching, input and menus

The Mode panel names the active profile. Hover it to check the process match. In Automatic mode the editor follows foreground apps when there are no pending edits, dialogs or shortcut recordings. Windows receives device change notifications. Windows also checks for missed changes every 12 seconds with the panel open or 30 seconds when parked. Other systems poll every 1.2 seconds. Reconnecting only reads device settings.

Layer 1 keys and dial presses trigger on the first edge and ignore bounce for 24 ms. Layer 3 waits for the full chord to be released. Turn events have a separate 5 ms filter in each direction. Right-click an action to copy, paste, reset or test it. Right-click an app to pin or manage it. Use text menus in the editor for standard editing commands. Click outside a dialog or press Escape to cancel. Dragging from inside the dialog to the backdrop leaves it open. Select text in entry fields and the editor. To copy a reference example, right-click its code.

Hover over a **?** or click it for contextual help. It closes after eight seconds, or use × or Escape. Shortcut fields and suggestions show Ctrl on Windows and Linux, Cmd on macOS. Existing portable shortcuts keep their original values.

Bottom-right notifications report connection changes, actions and errors while the panel is open. Up to three appear together. Repeating input updates one card. Close a card with × or let it expire. Save status stays below the editor.

![Notifications and Bluetooth battery](docs/screenshots/en-notifications.webp)

## Transfer and agents

**Export** writes the entire draft to a UTF-8 JSON file. It contains your labels, match rules and script source. Check them before sharing. No device serial, hardware backup, script state, active pin, local port or permission grant is exported. Import validates the format, shows scripts and replaces all profiles when you confirm **Import and apply**. Review all scripts, including shortcuts, before enabling them. Reauthorize hardware and local events separately if needed.

![Import review showing the profiles and the JavaScript that will be loaded](docs/screenshots/en-transfer.webp)

Agents can start with [the skill](.agents/skills/dialdeck/SKILL.md) and [portable.json](examples/portable.json). The CLI checks schema, key chords and JavaScript syntax without opening the GUI or accessing HID. Pass an optional new report filename on Windows. Exit code zero means valid.

```sh
cargo run --locked -- --validate examples/portable.json
```

```powershell
$p = Start-Process -FilePath .\dialdeck.exe -ArgumentList '--validate draft.json result.json' -WindowStyle Hidden -Wait -PassThru
$p.ExitCode
Get-Content result.json
```

## Hardware and privacy

Native setup targets USB `514C:8850`, usage `FF00:01`, three keys, one knob, firmware kind 11. Other devices can share these IDs. Calibration requires six distinct letters mapping uniquely to layer 1. Confirm the mapping before writing. **Hardware writes and restore are experimental.** DialDeck saves an original snapshot with device serial, writes six slots individually and checks each response. Keep USB connected. A mismatch stops the process, possibly after partial changes. Use Device settings → Restore keys on the original device. A conflicting third-party mapping may prevent recovery. Keep the original backup. Never share it as a profile.

### Dial position

Choose **Mini 3 + 1 → Dial on left / Dial on right**. Right is the default. Keys 1–3 always count from your left. DialDeck reverses the two outer physical positions for actions, calibration, diagnostics and the next light update. Turning the pad around keeps clockwise and counterclockwise gestures unchanged. The orientation is local to your computer.

### Bluetooth on Windows

1. Close the vendor software. Start with working F13–F18 controls on USB layer 1. Choose **Mini 3 + 1 → Wireless → Set up layer 3**. Skip this step if already configured. It backs up six letter assignments and replaces only those slots on layer 3. This is a hardware write. Keep USB connected until verification finishes.
2. Enable the wireless switch. In Windows Bluetooth settings add **MINI-KEYBOARD**. Disconnect USB and select layer 3 on the pad. Open **Test keys** and press a key to verify **Bluetooth · Layer 3**.
3. Try the six controls in **Test keys**. The tested Bluetooth keyboard descriptor accepts ordinary keyboard usages up to 101. F13–F18 are outside this range. The third layer sends Ctrl + Shift + Alt with F6 through F11 in physical key and dial order. These combinations also reach the focused application. Check for conflicts. DialDeck waits for release before executing your action. If a key repeats continuously, turn the wireless switch off, release all keys, then reconnect.
4. Bluetooth mode disables lighting and skips script LED calls. The tested pad turns off the backlight on unplug. Configuration and restore require USB. **Wireless → Restore layer 3** uses the local wireless-layer.json backup. The regular Restore keys button affects layer 1 only.

When connected wirelessly, the device card shows the battery percentage reported by Windows. DialDeck rechecks the cached value every minute. A dash means no valid estimate is available. A device can report battery level infrequently.

![Bluetooth setup](docs/screenshots/en-radio.webp)

### Which layer is active?

Open **Controls → Test keys** and try each key and dial movement. On Windows this diagnostic view shows the layers consistent with the last observed pad key. The main card shows connection and battery status. After connecting, press a key to identify the layer. The physical layer switch did not emit a separate signal on our unit. If layers 2 and 3 send the same code, look at the dots next to the dial to distinguish them. The label resets on reconnect. Other platforms cannot reliably isolate this pad.

Each control gains a check mark when its signal arrives. If a wired pad types letters, switch to layer 1. For a silent key, try reconnecting USB first. Restore removes the DialDeck bindings.

![Physical keys and live test](docs/screenshots/en-guide.webp)

### Backlight

Click **Mini 3 + 1** for master power or **Key lighting**. The three tiles follow left-to-right order on the tested pad. Select one to change its power, color or brightness. Use the color picker, a swatch or #RRGGBB. **Match all** copies this key's color, brightness and enabled state. **Link brightness** changes only the levels. Click **Apply** to send a single layer-1 update via USB.

![Per-key RGB and brightness](docs/screenshots/en-rgb.webp)

Brightness scales each RGB channel linearly, so the slider indicates a percentage of the selected color, not measured luminance. Master Off retains your palette. Master On reuses it, relighting all keys if none were lit. Successful manual updates save the palette in backlight.json on this computer. Reopening and reconnecting never replay it. No reliable live readback is available. Allow five seconds between commands. Restore only affects key assignments.

![First-layer backlight controls](docs/screenshots/en-light.webp)

**App lighting** is optional and experimental. Right-click an app or choose **Mini 3 + 1 → App lighting**. Edit colors, check **Apply on entry** and save. In Automatic mode DialDeck waits at least 1.2 seconds after observing the change. It drops superseded updates, skips identical colors and spaces automatic sends by at least 15 seconds. Pausing, pinning or disabling the profile suppresses this feature. Switching to Everyday keeps the last colors. Launch, reconnection, preview and exit do not replay colors. Import and export preserve palettes with automatic application turned off.

![Per-app lighting](docs/screenshots/en-scene.webp)

Script-based lighting still requires explicit per-app permission. Disabling permission prevents further script writes and does not restore the previous effect. No reliable lighting readback or factory reset is available on this model.

Protocol references for related hardware: [WonKey mode framing](https://github.com/wimpysworld/WonKey/blob/main/internal/ch57/actions.go) and [K8850 RGB reports](https://github.com/kriomant/ch57x-keyboard-tool/pull/175). On the tested three-key unit, two distinct color patterns confirmed that the first three RGB triplets map to keys 1–3. Changing the remaining 14 positions did not reveal any additional controllable lights. The green USB indicator did not follow the backlight. A separate row of three indicators responds to the physical selector and likely shows the hardware layer. No independent command for that row, the USB indicator or any lighting beneath the knob has been confirmed.

Windows uses Raw Input to filter for this pad. F13–F18 can also reach other apps. macOS and Linux X11 use global shortcuts from any keyboard. macOS may require Accessibility, Input Monitoring and window metadata permissions. Linux requires access to the device's hidraw node and a file portal for dialogs. Native Wayland is unsupported. The desktop shortcuts do not read agent conversations or approve requests.

## 中文指南

![DialDeck 的 Codex 应用配置、六个动作和快捷键编辑区](docs/screenshots/zh-codex.webp)

*截图使用 Windows 界面和示例配置。左侧高亮的是正在编辑的配置，左下角显示生效配置。*

**安装与启动**　请先从系统托盘退出旧版。Windows 用户可运行当前用户安装包，从开始菜单打开 DialDeck。便携版请整体解压，保留同目录的 DLL。需要 WebView2 Runtime。程序未签名。可在系统的「已安装的应用」中卸载，个人配置和备份会保留。界面默认跟随系统，左下角可切换语言或重新打开新手向导。

<details>
<summary>查看首次启动向导</summary>

![首次运行可切换语言、跳过向导或继续下一步](docs/screenshots/zh-welcome.webp)

</details>

**外观与托盘**　点击左上角 DialDeck 旁的显示器、太阳或月亮图标，或者左下角的地球图标，打开「偏好设置」。外观可选跟随系统、浅色或深色，语言可选跟随系统、简体中文或 English。默认跟随系统，只保存在本机。切换外观时编辑器保留文本及撤销记录。

![外观选项与深色模式](docs/screenshots/zh-appearance.webp)

Windows 下点击窗口右上角的关闭按钮，保存成功后会释放 WebView2，Rust 进程继续响应按键、运行脚本和匹配应用。存在无效修改时保留界面以免丢稿。重新打开托盘窗口会有短暂加载。最小化不会释放界面。

**窗口内存**　Windows 版在界面空闲 8 秒后请求 WebView2 降低内存占用，操作时恢复正常。仅查看快捷键时无需加载 CodeMirror。偏好设置里的「低内存模式」使用软件渲染，重启后生效。它只影响 DialDeck。此选项依赖 WebView2 的实验性参数，可能增加重绘时的 CPU 开销。若滚动不流畅，关闭后重启即可。

**设置键盘**　退出厂商工具，用 USB 连接设备并切到第 1 层。在「Mini 3 + 1」中选择旋钮位置，点击「开始校准」。已配置的设备可直接进入「按键检测」。原始六个动作须能输出不同的字母且在第 1 层唯一。依次按键和转动旋钮，核对顺序。

**硬件写入属实验功能。** 原生设置仅支持上文列出的固件。确认后会先备份，再写入第 1 层六个位置，逐个回读，出错会停止，可能部分写入。不要拔线。必要时保留原始备份，选择「恢复原始键位」。设备序列号不同或第三方修改了目标槽位时可能无法恢复。单纯编辑应用配置不会写入键位。默认不发送灯光命令。

**旋钮位置**　点「Mini 3 + 1」选择旋钮靠右（默认）或靠左。键号始终从左到右排列。翻转后，外侧两键的动作、校准顺序、信号检测和下次发送的配色一起翻转。顺逆时针动作保持不变。方向保存在本机。

![旋钮靠左时的信号检测](docs/screenshots/zh-flipped.webp)

**Windows 蓝牙连接**

1. 首次设置用 USB 接入，确认第 1 层 F13–F18 可用。打开「Mini 3 + 1 → 无线设置 → 配置第 3 层」。若已配置请跳过。程序备份第 3 层六个字母键位并改写这六个位置，回读完成前不要拔线。
2. 打开无线开关，在 Windows 蓝牙设置里添加 MINI-KEYBOARD。拔下 USB，切到第 3 层。打开「按键检测」，按一下键应显示「蓝牙 · 第 3 层」。
3. 在「按键检测」里逐一检查。蓝牙使用 Ctrl + Shift + Alt 搭配 F6–F11，松开后执行映射。前台应用也能收到这些组合键，注意快捷键冲突。若发生持续连发，关掉无线开关，松开所有按键后重连。
4. 实测设备拔线会自行熄灯。无线时禁用灯光设置，脚本跳过灯光指令。接回 USB 后可在「无线设置」中用 wireless-layer.json 恢复第 3 层，普通的「恢复原始键位」只影响第 1 层。

无线连接时，设备卡片显示 Windows 上报的电量。软件每分钟检查一次缓存，实际数值取决于设备的上报频率。「—」表示暂无有效读数。

![无线按键检测](docs/screenshots/zh-bleTest.webp)

**按键检测**　打开「控制布局 → 按键检测」，逐个测试三个键和旋钮。Windows 下，这个检测窗口显示最近一次按键信号匹配的层。主界面只显示连接状态和无线电量。切层后按一下键再看结果，重连会清空判断。若显示「2/3 层」，说明两层的这个键码相同，需看旋钮旁的指示灯。

按下按键或操作旋钮，对应项目会打勾。若有线小键盘开始输出字母，短按切层键回到第 1 层。若单键没有信号，先拔插 USB。「恢复原始键位」会移除 DialDeck 的有线映射。

![按键检测](docs/screenshots/zh-guide.webp)

**按键背光**　点击左上角「Mini 3 + 1」开灯、关灯或进入「逐键调色」。三个按键按实测的从左到右顺序排列。选中一个键，使用独立开关、色块、取色器或十六进制颜色值。调整亮度滑块时只更新预览，点击「应用」才向第 1 层写入。两次发送间隔至少 5 秒。

![设备面板](docs/screenshots/zh-light.webp)

![按键颜色、独立开关与亮度](docs/screenshots/zh-rgb.webp)

「同步到全部」复制所选键的颜色、亮度和开关；勾选「联动亮度」后，滑块只同步亮度，保留各键颜色。亮度通过线性缩放 RGB 实现，并非实测光照强度。关灯会保留配色，开灯复用配色，若三键全暗则重新点亮。手动应用的配色记录在本机 backlight.json。启动、重连均不重写灯光。「恢复原始键位」只恢复映射。

**应用灯光**　右键应用，或在设备面板打开「应用灯光」。选好颜色，勾选「切入时应用」并保存。该实验功能默认关闭。自动模式下，检测到切换并停留至少 1.2 秒后，才应用第 1 层配色。快速切换只保留最后一个目标，颜色相同会跳过，自动发送至少间隔 15 秒。暂停、固定配置或停用规则会停止跟随。回到日常时保留上次灯光。导入导出保留配色，自动应用需重新开启。

![应用配色](docs/screenshots/zh-scene.webp)

三键版已通过两次实机分色测试。其余 14 个 RGB 位置设为白色时，未发现额外可控灯，USB 接口绿灯独立于背光。旋钮和按键间另有一组三灯，按侧边切换键时其中一盏会亮，推测是硬件层指示。暂未找到独立控制这组三灯或 USB 指示灯的命令，也未观察到旋钮下方独立发光。有线使用第 1 层，蓝牙使用第 3 层。

**检查与使用**　让 DialDeck 位于前台，实按后看对应项目是否高亮。点选动作，可录制快捷键、从列表选择，或切换到 JavaScript。试运行仅预览。有效编辑会自动保存，切到目标应用即可触发。快捷键或脚本无效时，仍执行上一次有效配置。关闭窗口后可驻留托盘。若无反应，请检查当前层、按键信号、暂停状态和实际前台进程。macOS 和 Linux X11 的全局快捷键也会响应其他键盘。

**预设与自动切换**　新用户仅启用「日常」。点击「添加应用」从当前系统支持的预设中选择，或点「+」创建自定义应用。切到目标应用再切回来，从最近进程选择，并复制喜欢的初始动作。无需固定安装路径。进程与标题均填写时需同时命中。默认按子串匹配，等号前缀表示精确匹配，竖线分隔备选词。优先匹配含标题的规则，再按列表顺序。Camera Raw 如未匹配，可调整标题或固定配置。命令行 Agent 应匹配宿主终端和可区分的标题。

![在添加应用窗口中搜索预设，或从左下角添加自定义应用](docs/screenshots/zh-profiles.webp)

以 VS Code 为例，在「最近使用的应用」选择 `code`，进程名会自动填为 `=code`。在「初始动作」选择 VS Code，点击「添加配置」，等待「已自动保存」。

![自定义 VS Code 映射，按进程名精确匹配](docs/screenshots/zh-rules.webp)

**配置菜单**　右键侧栏配置、右键标题，或点击右上角「…」。选择「匹配规则…」可编辑应用规则。「改用日常映射」会保留当前动作，选择「恢复独立映射」即可切回。要让所有应用共用一套动作，选「固定使用此配置」。在运行模式中选「自动切换」即可恢复自动匹配。

![配置菜单](docs/screenshots/zh-profileMenu.webp)

![进程匹配帮助](docs/screenshots/zh-hintProcess.webp)

**重置与删除**　「重置全部动作…」保留规则，恢复对应预设。没有对应预设时复制当前日常动作。重置日常会恢复内置默认值。「删除配置…」需确认，日常不可删除。

**试写脚本**　在 Codex 配置点击「按下旋钮 → JavaScript」，输入 `deck.` 查看函数签名、参数和用法。按 Tab 插入，按 Esc 关闭菜单。可以从[脚本指南](docs/API.md)复制完整例子并试运行。

![输入 deck. 后显示补全菜单和所选方法的文档](docs/screenshots/zh-suggest.webp)

**侧栏与右键**　左下角运行模式区显示生效配置，悬停可查看进程匹配。自动模式下，主面板跟随前台应用。未完成编辑、录制快捷键或打开弹窗时保留当前页面。右键配置可固定、停用或删除，右键动作可复制、粘贴、重置或试运行。点击弹窗外空白处或按 Esc 可取消。拖动滑块后在外面松开不会关闭弹窗。输入框和编辑器可选择文字，参考代码可右键复制。

**热插拔与防抖**　断线后重新接入会自动读取设备状态。Windows 监听设备变化，另有后台补检，打开面板时每 12 秒一次，释放面板后每 30 秒一次；其他系统每 1.2 秒轮询一次。第 1 层按键与旋钮按下使用 24 毫秒防抖，首次触发不等待；第 3 层会在完整组合键松开后触发；旋转同方向使用 5 毫秒，左右方向独立。

**设置提示**　在运行模式、进程名、脚本权限等选项旁悬停或点击「?」即可查看帮助。提示会在 8 秒后自动关闭，也可以点 × 或按 Esc。快捷键和补全示例按系统显示 Ctrl 或 Cmd。

**通知**　右下角最多同时显示三条通知。同类连续按键会合并，其他消息排队显示，超时自动消失。可点 × 提前关闭。自动保存状态显示在主面板下方。

![无线电量与通知](docs/screenshots/zh-notifications.webp)

**导入与导出**　导出包含所有草稿和脚本，可交给 Agent 修改。导入会校验并列出脚本，点击「导入并生效」后立即替换全部配置。请先导出备份。导入不会携带灯光与本机端口权限。配置文件可能含自定义文字和标题，请检查后再分享。

![导入前核对配置和脚本，确认后载入草稿](docs/screenshots/zh-transfer.webp)

## Development

Rust stable. The CodeMirror bundle and its notices are checked in. Rebuild after editor or src/commands.json changes with `cd ui && npm ci && npm run build`. No Node runtime is needed on users' computers. Run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --locked`. Linux native packages are listed in the [build workflow](.github/workflows/build.yml).

Windows x64 PowerShell 7 users can run `./scripts/package.ps1` to build, verify the loader signature and smoke-test the portable directory. To build Setup use `./scripts/installer.ps1 -MakeNSIS path/to/makensis.exe` with Unicode NSIS 3. Other desktop platforms use `cargo build --release --locked`. The `--demo` option uses temporary settings and suppresses hardware writes and action output. `--smoke-test` runs an isolated hidden UI check with a read-only device probe.

Windows settings live in `%LOCALAPPDATA%\DialDeck\DialDeck\config`. Profiles are in profiles.json, previous.json is the prior editor save, original.json backs up layer 1 and wireless-layer.json backs up layer 3. These files stay local.

[Protocol notes](https://github.com/wimpysworld/WonKey/wiki/protocol) · [Firmware variants](https://github.com/kriomant/ch57x-keyboard-tool/issues/153) · [Codex shortcuts](https://developers.openai.com/codex/app/commands/) · [Antigravity](https://antigravity.google/docs/cheatsheet/) · [Camera Raw](https://helpx.adobe.com/camera-raw/desktop/get-started/overview-and-setup/default-keyboard-shortcuts.html) · [Photoshop](https://helpx.adobe.com/photoshop/using/default-keyboard-shortcuts.html)
