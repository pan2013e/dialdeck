const paths = {
  more:"M5 12h.01M12 12h.01M19 12h.01",
  pin:"M15 3l6 6-3 1-4 4-1 5-8-8 5-1 4-4zM9 15l-6 6",
  warning: "M12 3 2 21h20L12 3Zm0 6v5m0 3h.01",
  usb: "M12 21V4m-3 3 3-3 3 3M12 17l-6-6V8m6 7 6-5V7M4 6h4v3H4zM18 7a1.5 1.5 0 1 1 0-3 1.5 1.5 0 1 1 0 3M10 20a2 2 0 1 1 4 0 2 2 0 1 1-4 0",
  bluetooth: "M5 6l14 12-7 4V2l7 4L5 18",
  palette:
    "M12 3a9 9 0 1 0 0 18c2 0 2-2 1-3.5s0-3.5 2-3.5h2a4 4 0 0 0 4-4C21 6 16 3 12 3ZM7 10h.01M11 7h.01M16 8h.01M7 15h.01",
  system: "M3 4h18v13H3zM12 17v3m-4 0h8",
  light:
    "M12 7a5 5 0 1 0 .001 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5",
  dark: "M20.5 14a9 9 0 1 1-10.4-10.5A8 8 0 0 0 20.5 14Z",

  trash: "M4 7h16M10 4h4M6 7l1 13h10l1-13M10 10v7m4-7v7",
  copy: "M9 9h11v12H9zM15 6V3H4v12h2",
  paste: "M9 5H5v16h14V5h-4 M9 3h6v4H9z M9 12h6m-6 4h5",
  cut: "M8 8l12 11M8 16 20 5M8 6a3 3 0 1 1-6 0a3 3 0 1 1 6 0M8 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0",
  record: "M12 21a9 9 0 1 1 .01 0M12 15a3 3 0 1 1 .01 0",

  home: "M3 10 12 3l9 7v10H3z M9 20v-7h6v7",
  plus: "M12 5v14M5 12h14",
  check: "M4 12l5 5L20 6",
  play: "M6 4l13 8-13 8Z",
  pause: "M7 5v14m10 0V5",
  quit: "M6.4 5a9 9 0 1 0 11.2 0M12 2v9",
  help: "M12 21a9 9 0 1 1 .01 0M9 9a3 3 0 1 1 4 2.8q-1 .4-1 2M12 17h.01",
  import: "M12 3v12M7 10l5 5 5-5M4 15v5h16v-5",
  export: "M12 15V3M7 8l5-5 5 5M4 15v5h16v-5",
  save: "M4 4h12l4 4v12H4z M8 20v-7h8v7 M9 4v5h6V4",
  rules: "M3 7h5m4 0h9M3 17h10m4 0h4 M8 5h4v4H8zM13 15h4v4h-4z",
  reset: "M4 4v6h6M4 10a8 8 0 1 1 2 8",
  code: "m7 6-6 6 6 6m10-12 6 6-6 6M14 4l-4 16",
  key: "M3 5h18v14H3zM7 9h.01M11 9h.01M15 9h.01M7 14h10",
  left: "M3 4v6h6 M3 10a9 9 0 1 1 2 8",
  right: "M21 4v6h-6M21 10a9 9 0 1 0-2 8",
  press: "M12 21a9 9 0 1 1 .01 0M12 16a4 4 0 1 1 .01 0",
  search: "M10 17a7 7 0 1 1 .01 0M15 15l6 6",
  app: "M3 4h18v16H3z M3 9h18 M7 6.5h.01",
  ai: "M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z",
  terminal: "m4 6 6 6-6 6m8 0h8",
  browser: "M12 21a9 9 0 1 1 .01 0M3 12h18M12 3q8 9 0 18-8-9 0-18",
  file: "M6 3h8l5 5v13H6zM14 3v6h5M9 13h7M9 17h5",
  camera: "M3 7h5l2-3h4l2 3h5v13H3zM12 17a4 4 0 1 1 .01 0",
  chevron: "m9 6 6 6-6 6",
  expand: "M4 10V4h6m10 10v6h-6M4 4l6 6m4 4 6 6",
  close: "M6 6l12 12M18 6 6 18",
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
};
function glyph(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("glyph");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[id] || paths.app);
  svg.append(path);
  return svg;
}
function profileIcon(p, isDefault = false) {
  const g = library.find((x) => x.name === p.name)?.group;
  const badge = document.createElement("span");
  badge.className = "badge";
  badge.dataset.category = g || "Custom";
  badge.append(
    glyph(
      isDefault
        ? "home"
        : p.disabled
          ? "pause"
          : {
              AI: "ai",
              Web: "browser",
              Office: "file",
              Code: "code",
              Creative: "camera",
              Terminal: "terminal",
            }[g] || "app",
    ),
  );
  return badge;
}
function decorate(id, icon) {
  $(id).querySelector(".glyph")?.remove();
  $(id).prepend(glyph(icon));
}
