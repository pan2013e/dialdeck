# DialDeck JavaScript API · 脚本指南

## Execution model · 执行方式

Choose a control → JavaScript → Expand. Type `deck.` or `ctx.` for completions, or press Ctrl+Space or Alt+/. Use arrow keys and Enter or Tab to select, Tab to advance snippet fields, Escape to dismiss. Hover a method for help. A signature appears under the editor while entering arguments. If an input method captures Ctrl+Space, type the dot to open suggestions. The editor supports the DialDeck API and basic JS keywords. It does not run a TypeScript server.

选择动作，打开 JavaScript，点“展开编辑器”。输入 `deck.` 或 `ctx.` 会自动提示，也可按 Ctrl+空格或 Alt+/。方向键选择，回车或 Tab 插入，Tab 跳转参数，Esc 关闭。悬停查看方法说明，输入参数时下方显示签名。补全针对本应用 API 和常用 JS 关键字。

**Script reference** is searchable by API, parameter and example. For the first argument of `deck.agent`, `deck.media`, `deck.rgb` and `deck.led`, the editor also suggests values. Agent suggestions use the edited profile’s first process rule. The active process decides which command actually runs. Inserted examples are editable.

「脚本参考」支持搜索方法、参数和示例。输入 `deck.agent(`、`deck.media(`、`deck.rgb(` 或 `deck.led(` 会提示首个参数的可选值。Agent 提示参考当前配置的第一条进程规则，实际执行以当前前台进程为准。

![Codex action suggestions](screenshots/en-agent.webp)

Each press or detent runs a synchronous function body with `ctx`, `deck` and `state` in a fresh QuickJS context. A nonempty script takes precedence over the shortcut. Calls build a plan. Nothing is sent on a script or validation error. Test shows the plan using an empty state and the first process rule as a sample. Real runs check the foreground app again and require permissions before effects. LED and local event requests are handled first, then input steps in order. There is no delay or rollback. HTTP completes asynchronously.

每次按下或转动一格都在新的 QuickJS 上下文执行同步函数体。非空脚本优先。试运行仅预览，使用空状态和第一条进程规则作为示例，不能代表真实应用一定响应。脚本和计划校验完成后才执行，灯效与本地事件在前，按键、文本和滚动按调用顺序执行。HTTP 异步完成。没有自动等待或撤销。

![Completion menu with parameter types and usage example](screenshots/en-suggest.webp)

## Inputs · 输入

| Field | Value |
|---|---|
| `ctx.app` | Lowercase normalized foreground process, e.g. `codex`. 前台进程名，通常不含 .exe 或 .app |
| `ctx.profile` | Stored profile name. 保存的配置名，可能与翻译后的名称不同 |
| `ctx.platform` | `windows`, `macos`, `linux` |
| `ctx.input` | `key1`, `key2`, `key3`, `left`, `press`, `right` |
| `ctx.delta` | −1 left, +1 right, 0 otherwise. 左负右正，其他为零 |
| `state` | JSON object shared across one profile, reset by saving mappings or restarting. 同一配置共享，保存或重启清空 |

## Actions · 动作

| Call | Behavior |
|---|---|
| `deck.key(chord)` | One shortcut. 单次组合键 |
| `deck.sequence(...chords)` | Consecutive chords, no delay. 连续组合键，无延时 |
| `deck.repeat(count, chord)` | Integer 1–12. 重复指定次数 |
| `deck.text(value)` | One line, up to 1024 UTF-8 bytes. 单行文字，禁止控制字符 |
| `deck.scroll(lines)` | Integer −20 to 20, positive down. 正数向下，接收窗口由系统决定 |
| `deck.media(name)` | VolumeUp, VolumeDown, Mute, PlayPause, NextTrack, PrevTrack |
| `deck.agent(action)` | Translate an app-specific action to its desktop chord. 调用前台 Agent 的快捷键 |
| `deck.show(message)` | Last message per trigger, up to 300 UTF-8 bytes. 面板打开时显示右下角通知，最后一次调用有效 |
| `deck.http(event, data = {})` | One local JSON event, no response access. 单次本机事件 |
| `deck.rgb(key, hex)` | 1, 2, 3 or "all". #RRGGBB or null. 逐键设色，null 关灯 |
| `deck.led(mode)` | Experimental mode 0–5. Explicit permission only. 实验灯效，必须按应用授权 |

Modifiers are Ctrl, Alt, Shift, Cmd, Win, Meta, Super, Option and Mod. Portable files may use Mod. The app displays Cmd on macOS and Ctrl elsewhere. Existing script source is preserved. Separate components with + and put one key last. Use A–Z, 0–9, F1–F12, Tab, Space, Enter, Escape, Backspace, Delete, Left, Right, Up, Down, PageUp, PageDown, Home, End, BracketLeft, BracketRight, Minus, Equal, Comma, Period, Slash, Backslash, Semicolon, Quote or Backquote. F13–F18 are reserved as inputs. Keyboard layout and application shortcuts matter.

修饰键在前，主键在后，使用加号连接。配置文件可使用 Mod，界面在 Mac 上显示 Cmd，其余平台显示 Ctrl，已有脚本原文不变。请勿把 F13–F18 作为输出。特殊符号建议使用上表的键名。

### Agent actions · Agent 操作

| Process | Available action names |
|---|---|
| codex | attention, review, new, previous, next, commands, effort |
| claude | search, new |
| antigravity | search, files, commands, focus, model, terminal |

Names are case sensitive. The mapping is based on the actual foreground app. An unsupported action aborts the plan. These actions use local shortcuts and cannot inspect chat content or agent status. For web and CLI agents use a browser or terminal rule and explicit shortcuts instead. Check the target application's shortcut preferences.

动作名区分大小写，按真实前台进程选择。无法匹配时会拒绝整个计划。网页或命令行 Agent 请匹配浏览器、终端和标题。此接口不会读取对话内容或任务状态。

```js
// Codex · alternating between review and the next chat needing attention
state.review = !state.review
deck.agent(state.review ? "review" : "attention")
deck.show(state.review ? "Review" : "Attention")
```

```js
// Both dial directions · 旋钮左右转共用同一段代码
if (ctx.delta) deck.scroll(3 * ctx.delta)
```

```js
// VS Code on Windows · open Keyboard Shortcuts
deck.sequence("Ctrl+K", "Ctrl+S")
```

**Try the alternating Codex example.** In the Codex profile select Press dial and paste the first example above. Test starts with empty state, so it previews the review shortcut every time. Wait for Auto-saved and focus Codex to alternate on consecutive presses. The screenshot shows a shorter version without the status message.

![Test result for the Codex review shortcut on Windows](screenshots/en-test.webp)

**验证轮流切换的例子**　在 Codex 配置选择“按下旋钮”，粘贴上面的第一个例子。“试运行”每次从空状态开始，因此总是预览“代码审查”。自动保存后切到 Codex 后，连续按下旋钮才会在两个动作之间切换。截图使用省略状态提示的简版脚本。

![Windows 下试运行示例，按钮右侧显示 Ctrl+Shift+G](screenshots/zh-test.webp)

### Local bridge · 本地桥接

Under **… → Matching rules → Script permissions** enter the port of a service you control, 1024–65535. Blank disables it. The process and title must still match even if pinned. One POST to `http://127.0.0.1:PORT/dialdeck` per trigger, JSON body `{"event":"focus","data":{"input":"press"}}`. No DNS, redirects, credentials or response body. Event name 1–80 bytes, body up to 4096 bytes. Wait at least 250 ms between events. Use only trusted listeners, validate event names and payloads in your bridge. DialDeck does not install a listener.

在「… → 匹配规则 → 脚本权限」填写自己的本地服务端口，留空禁用。只支持本机回环 POST，下例将按键动作交给你自己的服务。请由接收端校验事件和数据。不会自动发现或连接任何 Agent 服务。固定配置仍需匹配实际进程和标题。

```js
deck.http("focus", { input: ctx.input })
```

### Lighting · 灯光

Bluetooth input skips LED calls and preserves other actions. On USB, key numbers refer to the selected orientation, from left to right. The device panel has separate manual on/off commands. For scripts, only a matching non-default profile with explicit lighting permission may send a command. Mode 0 requests off, mode 1 requests the last palette. Other modes depend on firmware. Manual, automatic and scripted writes share a five-second cooldown. Enabling app colors does not authorize script lighting. Modes 2–5 are unverified firmware effects on this model. Avoid repeated writes for animation. The effect may persist and obscure battery or connectivity indicators. There is no reliable readback or automatic restoration. Static mode and individual RGB channels were checked on a 3-key kind-11 pad.

蓝牙输入跳过灯光指令，其他动作照常执行。USB 模式下，键号始终按当前方向从左到右排列。应用自动配色与脚本灯光单独授权，脚本必须命中非日常配置。模式 0 请求关灯，模式 1 使用最近配色，其余模式依赖固件。手动、自动和脚本共用 5 秒间隔，自动配色之间至少间隔 15 秒。灯效可能持续并覆盖电量、连接提示，无法可靠回读或自动恢复。实测三键版支持常亮和逐键 RGB。

Set an individual key to a color at 100% of its RGB value or turn it off with null. Multiple calls are merged into one update. Later calls on the same key win. Other keys retain their last known palette values. Do not combine deck.led and deck.rgb in one script. The same lighting permission and five-second cooldown apply. Script changes are held in memory. The UI shows the last known palette, not live firmware readback.

每个颜色使用原始 RGB 值，设置后该键的亮度为 100%。null 关闭对应键。多次调用会合为一条指令，同一键最后一次有效，没指定的按键保留软件已知配色。不能和 deck.led 混用。脚本修改只在内存中保持，仍需匹配非日常配置、授权灯光、遵守 5 秒冷却。试运行不写设备。

```js
deck.rgb(1, "#00606C")
deck.rgb(2, null)
deck.rgb(3, "#000091")
```

```js
deck.rgb("all", "#807058")
```

```js
// Optional only · 仅在接受上述影响时使用
deck.led(1)
```

## Limits and troubleshooting · 限制与排查

Scripts up to 8192 bytes, 12 total keyboard/media/text/scroll steps, 4096 bytes of JSON state, 8 MiB JS heap and an approximately 60 ms cooperative timeout. No DOM, Node, arbitrary URLs, shell commands, files or asynchronous JavaScript. This is in-process execution. **Review scripts before importing**. Even a valid shortcut can operate another app or submit a form. Preview errors usually mean invalid keys, unsupported agent actions or an exceeded limit. A lock in the preview means a per-app permission is missing. Bluetooth lighting is marked as skipped.

脚本上限 8192 字节。按键、媒体、文本和滚动共用 12 步，状态上限 4096 字节。JS 堆 8 MiB，协作式超时约 60 毫秒。不支持 DOM、Node、任意网址、系统命令、文件读取或异步脚本。进程内执行，仅保存可信脚本。预览出现锁形图标表示缺少权限，蓝牙灯光会标为跳过。
