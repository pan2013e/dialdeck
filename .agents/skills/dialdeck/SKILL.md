---
name: dialdeck
description: Create, validate, explain or troubleshoot DialDeck JSON profiles, six-control mappings and JavaScript actions for a three-key USB macropad. Use for DialDeck app automation, not unrelated keyboard firmware.
---

# DialDeck

Start with the user's exported JSON when available. Otherwise copy [the portable example](../../../examples/portable.json). Preserve unrelated profiles and controls. Output a separate UTF-8 file for review. Exported profiles are distinct from a device dump and local settings.

## Build the mapping

- The object has `format` equal to `dialdeck/v1` and a `profiles` array of 1–32 items. Item zero is the fallback with empty `app` and `title`. Every other item needs a process or title. Use unique names.
- Use the observed foreground name from **Add app → Custom app → Recent apps**. Prefer an exact match such as `=code`. Do not assume installation folders. Use `|` for alternatives. Both fields must match. A nonempty title takes priority, then list order. A disabled match selects Everyday. Keep any more specific title rule before broader title rules.
- Keep exactly six bindings in physical order, key 1, key 2, key 3, dial left, press, right. Each has string fields `label`, `key` and `script`. A nonempty script overrides the chord. Prefer a chord for a simple action. Use `Mod` for Command on Mac and Control elsewhere. Preserve literal Ctrl when required by the destination.
- Check the actual app's bindings before claiming compatibility. A terminal session is identified by its host process, not its shell or agent. Use a distinctive title or a pinned profile. Check [the JS API](../../../docs/API.md) for available actions, budgets and state. Avoid automatic approvals or destructive shortcuts unless requested.
- Keep lighting and HTTP off unless explicitly requested. Optional per-app scene data uses {"enabled":false,"palette":[{"enabled":true,"color":[0,96,108],"brightness":100},{"enabled":true,"color":[125,0,85],"brightness":100},{"enabled":true,"color":[0,0,145],"brightness":100}]}. The three zones are left, middle and right. Brightness is 0–100. Omit scene on Everyday. Have the user enable Apply on entry locally. Script lighting has separate permission. Permissions are removed on transfer and require a matching non-default profile plus user's local opt-in. Do not put secrets, private paths, hardware serials or window titles with document names in examples.

## Verify and hand off

Run `dialdeck --validate draft.json` or `cargo run --locked -- --validate draft.json`. Check exit status. For a Windows GUI build use PowerShell `Start-Process -FilePath $exe -ArgumentList '--validate draft.json report.json' -Wait -PassThru` from the draft directory. The optional report filename must be new. Validation checks structure, chords and JS syntax only. It does not contact a pad or execute the script.

Describe the six actions and which apps they affect. In DialDeck choose **Import**, inspect the scripts, and only then choose **Import and apply**. This replaces all profiles immediately. Valid edits auto-save. Use **Test** to preview the selected binding. Back up existing settings via Export first. When troubleshooting, distinguish a missed F13–F18 input from a rule mismatch or an app-specific shortcut conflict. Never calibrate, write HID reports, change live profiles or submit an agent response as a side effect of preparing a file.
