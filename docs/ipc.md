# IPC and the preload API

Every renderer↔main message goes through one typed contract:
`src/shared/ipc.ts`. Nothing else talks to Electron from the renderer.

## Layers

```
renderer (React)            preload (contextBridge)              main (Node)
window.api.foo(...)   ──▶   api object in src/preload/index.ts  ──▶  ipcMain.handle(Invoke.foo)
                                                                      │
onBar(cb)             ◀──   ipcRenderer.on(Broadcast.bar)      ◀──   webContents.send(Broadcast.bar)
```

| File                        | Role                                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/ipc.ts`         | Channel names (`Invoke`, `Send`, `Broadcast`), argument/result types (`InvokeMap`), broadcast payload types (`BroadcastMap`), the `Api` interface |
| `src/main/index.ts`         | Implements handlers (`handle(...)`, `appHandle(...)`, `registerWebIpc`, …)                                                                        |
| `src/preload/index.ts`      | Builds the `Api` object and exposes it as `window.api`                                                                                            |
| `src/preload/index.d.ts`    | Types `window.api` for the renderer                                                                                                               |
| `src/shared/ipc.ts` helpers | `slideUrl`, `thumbUrl`, `kvImageUrl`, `kvThumbUrl`                                                                                                |

## Three kinds of channels

| Kind          | Direction                 | Mechanism                               | Use for                                                                                       |
| ------------- | ------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------- |
| **Invoke**    | renderer → main → reply   | `ipcRenderer.invoke` / `ipcMain.handle` | Anything with an answer: reads, mutations, commands                                           |
| **Send**      | renderer → main, no reply | `ipcRenderer.send`                      | One-way reports from a specific window: `output:ready`, `output:settled`, audio-port requests |
| **Broadcast** | main → renderer           | `webContents.send` / `ipcRenderer.on`   | State pushes: `program:state`, statuses, settings                                             |

The preload wraps subscriptions so every `onX(cb)` returns an unsubscribe function.

## Channel families

The full list, with exact argument tuples and result types, is the `InvokeMap` in
`src/shared/ipc.ts`. Channels are named `<area>:<verb>`.

| Family        | Examples                                                                                                                                                                                                                         |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events:*`    | `events:list`, `events:create`, `events:select`, `events:summaries`, `events:setArchived`, `events:setCanvas`                                                                                                                    |
| `decks:*`     | `decks:list`, `decks:import`, `decks:addRendered`, `decks:stagePage`, `decks:convertPptx`, `decks:addMedia`, `decks:reorder`, `decks:remove`, `decks:orphans`, `decks:restore`, `decks:rename`, `decks:setFit`, `decks:setAudio` |
| `slides:*`    | `slides:reorder`                                                                                                                                                                                                                 |
| `sections:*`  | `sections:add`, `sections:rename`, `sections:remove`                                                                                                                                                                             |
| `kv:*`        | `kv:set`, `kv:clear`                                                                                                                                                                                                             |
| `program:*`   | `program:dispatch`, `program:get`                                                                                                                                                                                                |
| `settings:*`  | `settings:get`, `canvas:setDefault`, `import:setFormat`                                                                                                                                                                          |
| `hdmi:*`      | `hdmi:set`, `hdmi:getStatus`                                                                                                                                                                                                     |
| `audio:*`     | `audio:set`, `audio:patch`                                                                                                                                                                                                       |
| `omt:*`       | `omt:set`, `omt:getStatus`                                                                                                                                                                                                       |
| `ndi:*`       | `ndi:set`, `ndi:getStatus`                                                                                                                                                                                                       |
| `network:*`   | `network:setFps`, `network:setContentOnly`                                                                                                                                                                                       |
| `web:*`       | `web:add`, `web:setUrl`, `web:reload`, `web:nav`, `web:stop`, `web:home`, `web:setZoom`, `web:input`, `web:setInteract`, `web:sourceId`, `web:frame`, `web:ended`, `web:held`, `web:openPrepare`, `web:signOut`, `web:chrome*`   |
| `clicker:*`   | `clicker:status`, `clicker:set`, `clicker:set-keys`                                                                                                                                                                              |
| `slideshow:*` | `slideshow:sourceId`, `slideshow:crop`, `slideshow:note`, `slideshow:audioRoute`, `slideshow:status`                                                                                                                             |
| `deck:*`      | `deck:edit`, `deck:editDone`, `deck:applyNow`, `deck:revert`, `deck:isEdited`, `deck:setPlayback`                                                                                                                                |
| `update:*`    | `update:status`, `update:check`, `update:download`, `update:install`, `update:skip`                                                                                                                                              |
| `app:*`       | `app:version`, `app:closeAnswer`, `app:closeRequested`                                                                                                                                                                           |
| `displays:*`  | `displays:list`                                                                                                                                                                                                                  |

Tauri only, with no Electron channel: `ppt_player_set` (`Api.setPptPlayer`, which program plays PowerPoint files from the next start), and website accounts on Windows (`web_account_set`, `web_account_rename`, `web_account_open_login`, `web_account_close_login`, `web_account_used`, `web_account_sign_out`, `web_account_remove`, and the event `web:loginEnded` with `true` when the awaited login finished, `false` when its window went before that).

Broadcasts cover program state, import progress, display changes, HDMI/OMT/NDI status,
audio and output settings, web status/nav/outputs/warnings, clicker and slideshow
status, deck pending/edit errors and update status.

## Window roles and sender checks

`AppWindowRole` = `hdmi | omt | operator | prepare`. Main validates who calls:

- `fromAppWindow(e)` / `appHandle(...)`: the caller must be the app's own renderer (top
  frame, `app://` origin or the dev URL). Web deck pages have no preload and are refused
  even if they could send.
- `frameSenderAllowed(...)` / `heldAckRoles`: output-only reports are accepted only from
  the window they concern.
- Broadcasts never go to a web deck page (`isWebPage`).

## MessagePort channels

A `MessagePort` cannot cross `contextBridge`. The contract is:

| Channel                | Flow                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `omt:audio-port`       | Main → OMT output window (MessageChannelMain). Preload re-posts it as `window.postMessage('omt:audio-port', '*', ports)`; the page takes `e.ports[0]`. |
| `slideshow:audio-port` | Main → HDMI/OMT output window, same pattern, carrying PowerPoint/LibreOffice PCM blocks.                                                               |

The preload registers these listeners at load time so no port is missed.

## How to add a channel

1. **Contract first** in `src/shared/ipc.ts`:
   - add the channel name to `Invoke` (or `Send`/`Broadcast`),
   - add its `{ args, result }` to `InvokeMap` (or its payload to `BroadcastMap`),
   - add the method to `Api` with a doc comment.
2. **Main**: register the handler in `src/main/index.ts` (in `registerIpc` or the
   matching `register*Ipc`), validate every argument, and return the typed result.
3. **Preload**: map the `Api` method to `invoke(...)` or `subscribe(...)` in
   `src/preload/index.ts`.
4. **Renderer**: call `window.api.yourMethod(...)`.
5. **Tests**: add a main-side unit test for the logic, and an e2e check if it is a flow.

Rules:

- Never add `ipcRenderer` or `require` to the renderer; only the preload touches Electron
  IPC.
- Validate in main, even when the UI already checked: the renderer is untrusted input.
- Keep channel names on the `Invoke`/`Send`/`Broadcast` objects; no string literals at
  call sites.
- Do not send a `MessagePort` through `contextBridge`; follow the `postMessage` pattern
  above.
- A broadcast must be safe for every window: outputs ignore operator-only events.
