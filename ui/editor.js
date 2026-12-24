import {
  EditorView,
  keymap,
  lineNumbers,
  hoverTooltip,
  highlightActiveLine,
  drawSelection,
} from "@codemirror/view";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import {
  history,
  historyKeymap,
  defaultKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import {
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
  defaultHighlightStyle,
} from "@codemirror/language";
import {
  autocompletion,
  startCompletion,
  completionKeymap,
  acceptCompletion,
  snippet,
  closeBrackets,
  closeBracketsKeymap,
} from "@codemirror/autocomplete";
import { oneDark } from "@codemirror/theme-one-dark";

const api = [
  [
    "key",
    "key(chord: string)",
    "key('${Mod+K}')",
    "Send a shortcut. Mod means Cmd on Mac and Ctrl elsewhere.",
    "发送组合键，Mod 在 Mac 为 Cmd，在其他系统为 Ctrl。",
  ],
  [
    "agent",
    "agent(action: string)",
    "agent('${review}')",
    "Use a shortcut in the active agent. Codex: attention, review, new, next, previous, commands, effort. Claude: search, new. Antigravity: search, files, commands, focus, model, terminal.",
    "调用当前 Agent 的快捷键。Codex 支持 attention、review、new、next、previous、commands、effort。Claude 支持 search、new。Antigravity 支持 search、files、commands、focus、model、terminal。",
  ],
  [
    "sequence",
    "sequence(...chords: string[])",
    "sequence('${Mod+K}', '${Mod+S}')",
    "Send shortcuts in order. Up to 12 steps total. No delay.",
    "依次发送快捷键，共用 12 步上限，无延时。",
  ],
  [
    "repeat",
    "repeat(count: number, chord: string)",
    "repeat(${2}, '${Down}')",
    "Repeat a shortcut 1–12 times.",
    "重复组合键 1–12 次。",
  ],
  [
    "text",
    "text(value: string)",
    "text('${Hello}')",
    "Type one line at the caret. Up to 1024 UTF-8 bytes.",
    "在光标处输入一行文字，最多 1024 个 UTF-8 字节。",
  ],
  [
    "scroll",
    "scroll(lines: number)",
    "scroll(${ctx.delta})",
    "Vertical scroll from −20 to 20. Positive scrolls down.",
    "垂直滚动 −20 至 20，正数向下。",
  ],
  [
    "media",
    "media(name: string)",
    "media('${PlayPause}')",
    "VolumeUp, VolumeDown, Mute, PlayPause, NextTrack, PrevTrack.",
    "音量、静音、播放及切歌。VolumeUp、VolumeDown、Mute、PlayPause、NextTrack、PrevTrack。",
  ],
  [
    "show",
    "show(message: string)",
    "show('${Ready}')",
    "Update the activity line. Last call wins, maximum 300 bytes.",
    "更新底部状态，最后一次有效，最多 300 字节。",
  ],
  [
    "http",
    "http(event: string, data?: JSON)",
    "http('${focus}', { input: ctx.input })",
    "Send one JSON event to the configured local bridge. Opt-in per matching app. No response access.",
    "向已授权的本地端口发送一个 JSON 事件，仅限匹配的应用。无返回值。",
  ],
  [
    "rgb",
    "rgb(key: 1 | 2 | 3 | 'all', hex: string | null)",
    "rgb(${1}, '${#0088FF}')",
    "Set one key or all to #RRGGBB. null turns a key off. Requires per-app lighting permission.",
    "按键 1–3 或 all。颜色为 #RRGGBB，null 关灯。需要应用灯光权限。",
  ],
  [
    "led",
    "led(mode: number)",
    "led(${1})",
    "Experimental hardware effect 0–5. Requires per-app permission. May persist. Never available in Everyday.",
    "实验性硬件灯效 0–5。必须按应用授权，可能持久化。日常配置禁用。",
  ],
].map(([name, signature, insert, en, zh]) => ({
  name,
  signature,
  insert,
  en,
  zh,
  group: "deck",
}));
const fields = [
  [
    "app",
    "string",
    "Normalized process name, e.g. codex.",
    "规范化的前台进程名，例如 codex。",
  ],
  ["profile", "string", "Saved profile name.", "保存的配置名。"],
  [
    "platform",
    "string",
    "windows, macos or linux.",
    "windows、macos 或 linux。",
  ],
  [
    "input",
    "string",
    "key1, key2, key3, left, press, right.",
    "key1、key2、key3、left、press、right。",
  ],
  [
    "delta",
    "number",
    "Left −1, right 1, otherwise 0.",
    "左转 −1，右转 1，其余为 0。",
  ],
].map(([name, type, en, zh]) => ({
  name,
  signature: name + ": " + type,
  insert: name,
  en,
  zh,
  group: "ctx",
}));
window.deckDocs = [...api, ...fields];
function help(d, zh) {
  const dom = document.createElement("div");
  dom.className = "tip";
  const code = document.createElement("strong");
  code.textContent = d.group + "." + d.signature;
  dom.append(code, document.createElement("br"), zh ? d.zh : d.en);
  if (d.group === "deck") {
    const sample = document.createElement("code");
    sample.textContent = "deck." + d.insert.replace(/\$\{([^}]+)\}/g, "$1");
    dom.append(document.createElement("br"), sample);
  }
  return dom;
}
window.mountEditor = (parent, onChange, isZh) => {
  function complete(context) {
    const before = context.matchBefore(/(?:deck|ctx)\.\w*/);
    if (before) {
      const group = before.text.split(".")[0];
      return {
        from: before.from + group.length + 1,
        validFor: /^\w*$/,
        options: (group === "ctx" ? fields : api).map((d) => ({
          label: d.name,
          type: group === "ctx" ? "property" : "function",
          detail: d.signature.slice(d.name.length),
          info: () => help(d, isZh()),
          apply: snippet(d.insert),
        })),
      };
    }
    const token = context.matchBefore(/\w*/);
    if (!token || (!token.text && !context.explicit)) return null;
    return {
      from: token.from,
      options: [
        "deck",
        "ctx",
        "state",
        "if",
        "else",
        "return",
        "const",
        "let",
        "Math",
        "JSON",
        "String",
        "Number",
      ].map((label) => ({ label, type: "variable" })),
    };
  }
  const hover = hoverTooltip(
    (view, pos) => {
      const line = view.state.doc.lineAt(pos);
      for (const m of line.text.matchAll(/\b(deck|ctx)\.(\w+)/g)) {
        const start = line.from + m.index,
          end = start + m[0].length;
        const d = window.deckDocs.find(
          (x) => x.group === m[1] && x.name === m[2],
        );
        if (d && pos >= start && pos <= end)
          return {
            pos: start,
            end,
            above: true,
            create: () => ({ dom: help(d, isZh()) }),
          };
      }
      return null;
    },
    { hoverTime: 300 },
  );
  const appearance = new Compartment();
  const light = syntaxHighlighting(defaultHighlightStyle);
  let dark = document.documentElement.dataset.theme === "dark";
  const extensions = () => [
    lineNumbers(),
    history(),
    drawSelection(),
    highlightActiveLine(),
    javascript(),
    appearance.of(dark ? oneDark : light),
    EditorView.lineWrapping,
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    hover,
    autocompletion({
      override: [complete],
      activateOnTypingDelay: 60,
      defaultKeymap: false,
      tooltipClass: () => "dd-completion",
    }),
    Prec.highest(
      keymap.of([
        ...completionKeymap,
        { key: "Alt-/", run: startCompletion },
        { key: "Tab", run: acceptCompletion },
      ]),
    ),
    keymap.of([
      ...closeBracketsKeymap,
      ...historyKeymap,
      ...defaultKeymap,
      indentWithTab,
    ]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) onChange(u.state.doc.toString());
      if (u.selectionSet || u.docChanged) {
        const m = u.state
          .sliceDoc(
            Math.max(0, u.state.selection.main.head - 160),
            u.state.selection.main.head,
          )
          .match(/deck\.(\w+)\([^)]*$/);
        const d = m && api.find((x) => x.name === m[1]);
        document.getElementById("signature").textContent = d
          ? "deck." + d.signature
          : "Ctrl + Space  ·  Tab ↹";
      }
    }),
  ];
  const view = new EditorView({ parent, extensions: extensions() });
  return {
    setDark(next) {
      if (next === dark) return;
      dark = next;
      view.dispatch({
        effects: appearance.reconfigure(dark ? oneDark : light),
      });
    },
    set(value) {
      view.setState(
        EditorState.create({ doc: value, extensions: extensions() }),
      );
      document.getElementById("signature").textContent =
        "Ctrl + Space  ·  Tab ↹";
    },
    view,
    help,
  };
};
