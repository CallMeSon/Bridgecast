//! A still of what was on air, in a plain Windows window over the dead output window, until the
//! restarted app shows the real thing. The window goes when this process ends.

use std::path::{Path, PathBuf};
use std::sync::mpsc::channel;
use std::time::Duration;

use image::{DynamicImage, RgbaImage, imageops};
use serde_json::Value;
use tauri::AppHandle;
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::Graphics::Gdi::{
    BITMAPINFO, BITMAPINFOHEADER, CreateDIBSection, DIB_RGB_COLORS, HBITMAP, UpdateWindow,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, SendMessageW, WINDOW_STYLE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    WS_POPUP, WS_VISIBLE,
};
use windows::core::w;

use crate::screen::WindowRect;
use crate::state::AppState;

// Values of the "STATIC" window class, from winuser.h.
const SS_BITMAP: u32 = 0x000e;
const SS_REALSIZECONTROL: u32 = 0x0040;
const STM_SETIMAGE: u32 = 0x0172;
const IMAGE_BITMAP: usize = 0;

pub struct Output {
    at: WindowRect,
    canvas: (u32, u32),
    picture: Option<(PathBuf, String)>,
}

/// What the second display shows now, or `None` when the app has no window on it.
pub fn of(state: &AppState) -> Option<Output> {
    if !state.hdmi.visible {
        return None;
    }
    let at = crate::screen::window(state.hdmi.active_label.as_deref()?)?;
    let side = |name: &str, or: u32| {
        state.program["canvas"][name]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .unwrap_or(or)
    };
    Some(Output {
        at,
        canvas: (side("width", 1920), side("height", 1080)),
        picture: picture(&state.data_root, &state.program),
    })
}

/// The image file that stands for what the program shows, and its fit; `None` is black. A video is
/// its poster, a web page its snapshot, a slide show its slide: the output's own fallbacks.
fn picture(root: &Path, program: &Value) -> Option<(PathBuf, String)> {
    if program["black"] == true {
        return None;
    }
    let kv = || {
        let (_, path) = program["kvUrl"].as_str()?.split_once("localhost/")?;
        Some((
            crate::protocol::resolve_target(root, path)?,
            "fit".to_string(),
        ))
    };
    let shown = &program["shown"];
    if shown.is_null() || (program["kv"] == true && program["kvUrl"].is_string()) {
        return kv();
    }
    let path = format!("{}/{}", shown["deckId"].as_str()?, shown["file"].as_str()?);
    let fit = shown["fit"].as_str().unwrap_or("fit").to_string();
    Some((crate::protocol::resolve_target(root, &path)?, fit))
}

/// The window's picture, drawn as the output page draws it: the canvas inside the window, the
/// slide inside the canvas by its fit, black around both.
fn compose(
    window: (u32, u32),
    canvas: (u32, u32),
    slide: Option<(&DynamicImage, &str)>,
) -> RgbaImage {
    let mut out = RgbaImage::from_pixel(window.0, window.1, image::Rgba([0, 0, 0, 255]));
    let Some((slide, fit)) = slide else {
        return out;
    };
    let scale = (f64::from(window.0) / f64::from(canvas.0.max(1)))
        .min(f64::from(window.1) / f64::from(canvas.1.max(1)));
    let width = ((f64::from(canvas.0) * scale).round() as u32).clamp(1, window.0);
    let height = ((f64::from(canvas.1) * scale).round() as u32).clamp(1, window.1);
    let filter = imageops::FilterType::Triangle;
    let drawn = match fit {
        "fill" => slide.resize_to_fill(width, height, filter),
        "stretch" => slide.resize_exact(width, height, filter),
        _ => slide.resize(width, height, filter),
    };
    imageops::overlay(
        &mut out,
        &drawn.to_rgba8(),
        i64::from((window.0 - drawn.width()) / 2),
        i64::from((window.1 - drawn.height()) / 2),
    );
    out
}

fn bitmap(picture: &RgbaImage) -> Option<HBITMAP> {
    let (width, height) = picture.dimensions();
    let info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: i32::try_from(width).ok()?,
            // Negative: the first row is the top one.
            biHeight: -i32::try_from(height).ok()?,
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits = std::ptr::null_mut();
    // SAFETY: `bits` receives a buffer of width * height * 4 bytes, filled right here.
    unsafe {
        let bitmap = CreateDIBSection(None, &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        let target = std::slice::from_raw_parts_mut(bits.cast::<u8>(), picture.as_raw().len());
        for (to, from) in target.chunks_exact_mut(4).zip(picture.pixels()) {
            to.copy_from_slice(&[from[2], from[1], from[0], 255]);
        }
        Some(bitmap)
    }
}

/// Puts the still over the output window. Returns once it is painted. A failure only means the
/// display stays black for the restart.
pub fn show(app: &AppHandle, output: Output) {
    let at = output.at;
    let slide = output
        .picture
        .and_then(|(path, fit)| Some((image::open(path).ok()?, fit)));
    let picture = compose(
        (at.inner.0.max(1), at.inner.1.max(1)),
        output.canvas,
        slide.as_ref().map(|(image, fit)| (image, fit.as_str())),
    );
    let (done, painted) = channel();
    // A window belongs to the thread that made it, and only that one paints it: the UI thread.
    let asked = app.run_on_main_thread(move || {
        let Some(bitmap) = bitmap(&picture) else {
            return;
        };
        // SAFETY: plain calls; the bitmap and the window live until the process ends.
        unsafe {
            let window = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                w!("STATIC"),
                w!("Bridgecast recovery"),
                WS_POPUP | WS_VISIBLE | WINDOW_STYLE(SS_BITMAP | SS_REALSIZECONTROL),
                at.x,
                at.y,
                at.inner.0 as i32,
                at.inner.1 as i32,
                None,
                None,
                None,
                None,
            );
            if let Ok(window) = window {
                SendMessageW(
                    window,
                    STM_SETIMAGE,
                    Some(WPARAM(IMAGE_BITMAP)),
                    Some(LPARAM(bitmap.0 as isize)),
                );
                let _ = UpdateWindow(window);
                let _ = done.send(());
            }
        }
    });
    if asked.is_ok() {
        let _ = painted.recv_timeout(Duration::from_secs(2));
    }
}

#[cfg(test)]
mod tests {
    use super::{compose, picture};
    use image::{DynamicImage, Rgba, RgbaImage};
    use serde_json::json;

    #[test]
    fn a_slide_is_drawn_by_its_fit_with_black_around_it() {
        let red = Rgba([200, 0, 0, 255]);
        let black = Rgba([0, 0, 0, 255]);
        let wide = DynamicImage::ImageRgba8(RgbaImage::from_pixel(40, 20, red));
        let fit = compose((80, 80), (80, 80), Some((&wide, "fit")));
        assert_eq!(
            (*fit.get_pixel(40, 40), *fit.get_pixel(40, 5)),
            (red, black)
        );
        let fill = compose((80, 80), (80, 80), Some((&wide, "fill")));
        assert_eq!(*fill.get_pixel(40, 5), red);
        // The canvas is letterboxed into the window before the slide is fitted into it.
        let boxed = compose((80, 80), (80, 40), Some((&wide, "stretch")));
        assert_eq!(
            (*boxed.get_pixel(40, 40), *boxed.get_pixel(40, 5)),
            (red, black)
        );
        assert_eq!(*compose((80, 80), (80, 80), None).get_pixel(40, 40), black);
    }

    #[test]
    fn the_picture_follows_what_the_program_shows() {
        let root = std::path::Path::new("C:/data");
        let deck = "11111111-1111-4111-8111-111111111111";
        let shown = json!({ "deckId": deck, "file": "002.png", "fit": "fill" });
        let on_air = json!({ "shown": shown, "black": false, "kv": false, "kvUrl": null });
        let (path, fit) = picture(root, &on_air).expect("the slide");
        assert!(path.ends_with(format!("decks/{deck}/002.png")), "{path:?}");
        assert_eq!(fit, "fill");

        let mut black = on_air.clone();
        black["black"] = json!(true);
        assert_eq!(picture(root, &black), None);

        let mut kv = on_air.clone();
        kv["kv"] = json!(true);
        kv["kvUrl"] = json!(format!("http://slide.localhost/kv/{deck}/kv-1.png"));
        let found = picture(root, &kv);
        assert!(
            found.is_none_or(|(path, _)| path.to_string_lossy().contains("kv")),
            "never the slide under the KV"
        );
    }
}
