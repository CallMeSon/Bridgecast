# key-bridge

`key-bridge.exe` holds a `WH_KEYBOARD_LL` hook so the clicker keys reach only Bridgecast while
something is on air and Bridgecast is in the background (spec
`docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md`). C#, .NET Framework 4.8.

## Build

```bash
npm run build:key-bridge        # Windows without bash: npm run build:key-bridge:win
# output: native/key-bridge/bin/Release/net48/key-bridge.exe
```

`key-bridge.exe --selftest` (Windows) checks the decision rules without a hook; exit code =
number of failures.

## Protocol

JSON lines on stdin/stdout, as the other helpers. Argument `--parent <pid>`: no key is taken
while that process owns the foreground window. Closing stdin ends the helper.

| Request | Reply |
| --- | --- |
| `{"id":1,"cmd":"set","keys":[34,33]}` (virtual keys; `[]` = take nothing) | `{"id":1,"ok":true}` |
| `{"id":2,"cmd":"ping"}` (answered by the hook thread) | `ok:true`, or `ok:false,code:"hook"` |

Event: `{"event":"key","vk":34}`, once per physical press.

## Rules

- Never log, print or send a key that is not in the list. No I/O inside the hook callback.
- Injected keys are taken like physical ones (vendor clicker software injects). Only injections
  with `dwExtraInfo == 0x42434B31` pass: any `SendInput` Bridgecast ever adds must set it. The
  helper itself never injects, so there is no loop.
- Keys with Shift, Ctrl, Alt or Win held pass.
- The hook is reinstalled every 5 s: Windows silently removes a hook it found too slow.
- Not elevated, so it does not see keys while an app running as administrator is focused.
