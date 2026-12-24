// Executed by QuickJS, never by the UI webview.
(ctx, state, source) => {
  "use strict";
  const steps = [];
  let note = "",
    led = null,
    http = null;
  const add = (kind, value) => {
    if (steps.length >= 12) throw Error("At most 12 actions");
    steps.push({ kind, value });
  };
  const key = (k) => add("key", String(k));
  const agentKeys = {
    codex: {
      attention: "Mod+Alt+A",
      review: "Ctrl+Shift+G",
      new: "Mod+N",
      previous: "Ctrl+Shift+Tab",
      next: "Ctrl+Tab",
      commands: "Mod+Shift+P",
      effort: "Ctrl+Shift+M",
    },
    claude: { search: "Mod+K", new: "Mod+N" },
    antigravity: {
      search: "Mod+K",
      files: "Mod+P",
      commands: "Mod+Shift+P",
      focus: "Mod+L",
      model: "Mod+Slash",
      terminal: "Mod+J",
    },
  };
  const deck = Object.freeze({
    key,
    sequence(...keys) {
      keys.forEach(key);
    },
    repeat(n, k) {
      if (!Number.isInteger(n) || n < 1 || n > 12) throw Error("repeat: 1–12");
      for (let i = 0; i < n; i++) key(k);
    },
    media(k) {
      if (
        ![
          "VolumeUp",
          "VolumeDown",
          "Mute",
          "PlayPause",
          "NextTrack",
          "PrevTrack",
        ].includes(k)
      )
        throw Error("Invalid media key");
      key(k);
    },
    agent(action) {
      const k = agentKeys[ctx.app]?.[action];
      if (typeof k !== "string")
        throw Error("Unsupported agent action: " + ctx.app + " / " + action);
      key(k);
    },
    text(s) {
      add("text", String(s));
    },
    scroll(n) {
      add("scroll", n);
    },
    show(s) {
      note = String(s);
    },
    http(event, data = {}) {
      if (http) throw Error("Only one HTTP event per trigger");
      http = { event, data };
    },
    led(mode) {
      if (!Number.isInteger(mode) || mode < 0 || mode > 5)
        throw Error("LED mode: 0–5");
      led = mode;
    },
  });
  const out = new Function("ctx", "deck", "state", source)(
    Object.freeze(ctx),
    deck,
    state,
  );
  if (out && typeof out.then === "function")
    throw Error("Synchronous scripts only");
  return JSON.stringify({ steps, note, state, led, http });
};
