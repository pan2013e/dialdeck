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

import commands from "../src/commands.json";
import { syntaxTree } from "@codemirror/language";
const { agents, media } = commands;
const agentList = Object.entries(agents)
  .map(([app, actions]) => app + " · " + Object.keys(actions).join(", "))
  .join("\n");
const api = [
  [
    "key",
    "key(chord: string)",
    "key('${Mod+K}')",
    "Send one shortcut to the foreground application.",
    "向前台应用发送一次快捷键。",
  ],
  [
    "agent",
    "agent(action: string)",
    "agent('${review}')",
    "Uses the foreground app, even when pinned.\n" + agentList,
    "按实际前台进程选择对应快捷键，固定配置时同样生效。\n" + agentList,
  ],
  [
    "sequence",
    "sequence(...chords: string[])",
    "sequence('${Mod+K}', '${Mod+S}')",
    "Send shortcuts in order. Up to 12 steps total. No delay.",
    "按顺序连续发送快捷键，共用 12 步上限，无延时。",
  ],
  [
    "repeat",
    "repeat(count: number, chord: string)",
    "repeat(${2}, '${Down}')",
    "Repeat a shortcut 1–12 times.",
    "重复发送同一快捷键 1–12 次。",
  ],
  [
    "text",
    "text(value: string)",
    "text('${Hello}')",
    "Type one line at the caret. Up to 1024 UTF-8 bytes.",
    "在光标处输入一行文本，最多 1024 个 UTF-8 字节。",
  ],
  [
    "scroll",
    "scroll(lines: number)",
    "scroll(${ctx.delta})",
    "Integer from −20 to 20. Positive scrolls down.",
    "垂直滚动 −20 至 20 行（整数），正数向下。",
  ],
  [
    "media",
    "media(name: string)",
    "media('${PlayPause}')",
    "Volume, mute and playback controls: " + media.join(", "),
    "音量、静音、播放及切歌：" + media.join("、"),
  ],
  [
    "show",
    "show(message: string)",
    "show('${Ready}')",
    "Show a brief notification in the open panel. Last call wins, up to 300 UTF-8 bytes.",
    "在打开的面板右下角显示通知。多次调用以最后一次为准，最多 300 个 UTF-8 字节。",
  ],
  [
    "http",
    "http(event: string, data?: JSON)",
    "http('${focus}', { input: ctx.input })",
    "Send one local POST per trigger on a matching rule. Event 1–80 bytes, JSON ≤4096 bytes, 250 ms cooldown. Enable a local port in Matching rules.",
    "向匹配规则中配置的本机端口发送一次 POST 请求。事件名 1–80 字节，JSON ≤4096 字节，间隔 250 毫秒。",
  ],
  [
    "rgb",
    "rgb(key: 1 | 2 | 3 | 'all', hex: string | null)",
    "rgb(${1}, '${#0088FF}')",
    "Keys count from the left. Use #RRGGBB or null for off. Calls merge. Do not mix with led(). USB only, script lighting permission required, 5 s cooldown.",
    "按键从左到右编号（1–3 或 'all'）。#RRGGBB 设色，null 关灯。多次调用会合并，不能与 led() 混用。需授权脚本灯光，间隔 5 秒，仅限 USB。",
  ],
  [
    "led",
    "led(mode: number)",
    "led(${1})",
    "0 off, 1 static, 2–5 experimental. Requires script lighting permission on a matching app. USB only, 5 s cooldown. Do not mix with rgb().",
    "0 关灯，1 常亮，2–5 为实验灯效。需匹配应用并授权脚本灯光，间隔 5 秒，仅限 USB，不能与 rgb() 混用。",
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
  ["profile", "string", "Saved profile name.", "已保存的配置名。"],
  [
    "platform",
    "string",
    "windows, macos or linux.",
    "windows、macos 或 linux。",
  ],
  [
    "input",
    "string",
    "key1–key3 count from the left in either orientation. Dial events are left, press and right.",
    "key1、key2、key3 始终从左到右编号。旋钮左转、按下、右转对应 left、press、right。",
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
const shared = {
  name: "state",
  signature: "state: object",
  group: "",
  insert: "state",
  en: "Shared by all six controls in this profile. Up to 4096 JSON bytes. Saving mappings or restarting clears state. Test starts empty.",
  zh: "当前配置的六个动作共享此对象，JSON 上限 4096 字节。保存映射或重启后会清空，试运行从空状态开始。",
};
window.deckDocs = [...api, ...fields, shared];
function help(d, zh) {
  const dom = document.createElement("div");
  dom.className = "tip";
  const code = document.createElement("strong");
  code.textContent = (d.group ? d.group + "." : "") + d.signature;
  dom.append(code, document.createElement("br"), zh ? d.zh : d.en);
  if (d.group === "deck") {
    const sample = document.createElement("code");
    sample.textContent = "deck." + d.insert.replace(/\$\{([^}]+)\}/g, "$1");
    dom.append(document.createElement("br"), sample);
  }
  return dom;
}
// Use the edited profile for suggestions. Runtime dispatch always checks
// the actual foreground process, including when the profile is pinned.
function choicesFor(method, app) {
  if (method === "agent") {
    const list = Object.hasOwn(agents, app)
      ? [[app, agents[app]]]
      : Object.entries(agents);
    const choices = new Map();
    for (const [process, actions] of list)
      for (const [action, key] of Object.entries(actions)) {
        const detail = process + " · " + key;
        choices.set(
          action,
          choices.has(action) ? choices.get(action) + " / " + detail : detail,
        );
      }
    return [...choices].map(([label, detail]) => ({
      label,
      detail,
      type: "enum",
    }));
  }
  if (method === "media")
    return media.map((label) => ({ label, type: "enum" }));
  return null;
}
function valueOptions(context, app, zh, systemChord) {
  const match = context.matchBefore(
    /\bdeck\.(?:media|agent|rgb|led)\(\s*['"]?\w*/,
  );
  if (!match) return null;
  const [, method, quote, part] = match.text.match(
    /deck\.(\w+)\(\s*(['"]?)(\w*)$/,
  );
  const from = context.pos - part.length;
  const quoted = (label) => (quote ? label : "'" + label + "'");
  let options = choicesFor(method, app)?.map((o) => ({
    ...o,
    detail: o.detail ? systemChord(o.detail) : undefined,
    apply: quoted(o.label),
  }));
  if (method === "rgb") {
    options = quote
      ? [{ label: "all", type: "enum" }]
      : ["1", "2", "3", "all"].map((label, i) => ({
          label,
          type: "enum",
          apply: i === 3 ? quoted(label) : label,
          detail: (zh
            ? ["左", "中", "右", "全部"]
            : ["Left", "Center", "Right", "All"])[i],
        }));
  }
  if (method === "led" && !quote)
    options = Array.from({ length: 6 }, (_, i) => ({
      label: String(i),
      type: "enum",
      detail:
        (zh ? ["关灯", "常亮"] : ["Off", "Static"])[i] ??
        (zh ? "实验灯效" : "Experimental"),
    }));
  return options ? { from, validFor: /^\w*$/, options } : null;
}
window.mountEditor = (
  parent,
  onChange,
  isZh,
  processName = () => "",
  systemChord = (s) => s,
) => {
  const entry = (d) => {
    const insert =
      d.name === "agent" && ["claude", "antigravity"].includes(processName())
        ? d.insert.replace("review", "search")
        : d.insert;
    return { ...d, insert: systemChord(insert) };
  };
  function complete(context) {
    const node = syntaxTree(context.state).resolveInner(context.pos, -1);
    if (/Comment/.test(node.name)) return null;
    const argument = valueOptions(context, processName(), isZh(), systemChord);
    if (argument) return argument;
    if (/String|TemplateString/.test(node.name)) return null;
    const before = context.matchBefore(/\b(?:deck|ctx)\.\w*/);
    if (before) {
      const group = before.text.split(".")[0];
      return {
        from: before.from + group.length + 1,
        validFor: /^\w*$/,
        options: (group === "ctx" ? fields : api).map((d) => ({
          label: d.name,
          type: group === "ctx" ? "property" : "function",
          detail: d.signature.slice(d.name.length),
          info: () => help(entry(d), isZh()),
          apply: snippet(entry(d).insert),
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
      ].map((label) => ({
        label,
        type: "variable",
        info: label === "state" ? () => help(shared, isZh()) : undefined,
      })),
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
            create: () => ({ dom: help(entry(d), isZh()) }),
          };
      }
      return null;
    },
    { hoverTime: 300 },
  );
  const appearance = new Compartment();
  const idleSignature = () =>
    isZh()
      ? "Ctrl+Space 触发补全 · Tab 插入"
      : "Ctrl+Space suggestions · Tab insert";
  const updateSignature = (state) => {
    const m = state
      .sliceDoc(
        Math.max(0, state.selection.main.head - 160),
        state.selection.main.head,
      )
      .match(/deck\.(\w+)\([^)]*$/);
    const d = m && api.find((x) => x.name === m[1]);
    document.getElementById("signature").textContent = d
      ? "deck." + d.signature
      : idleSignature();
  };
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
      if (u.selectionSet || u.docChanged) updateSignature(u.state);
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
      updateSignature(view.state);
    },
    refreshHint() {
      updateSignature(view.state);
    },
    view,
    help: (d, zh) => help(entry(d), zh),
  };
};
