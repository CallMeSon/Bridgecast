/**
 * Tauri 2 / WebView2 replacement for Electron's `WebPrecapture`.
 *
 * Electron's off-screen `getUserMedia({ chromeMediaSource: 'tab' })` does not exist in WebView2
 * and logs `AbortError: Error starting tab capture` on every web deck. On Tauri the Rust core
 * captures the helper window directly (`web/output.rs` -> `FrameHub`) and opens the ready gate
 * from the first captured frame (or test hook under `PPT_ENGINE_FAKE=1`), so the renderer has no
 * pre-capture work to do.
 */
export function WebPrecapture(): React.JSX.Element | null {
  return null
}
