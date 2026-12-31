//! 3D models (`am3d:model3d` with an embedded GLB), drawn headless with `wgpu`.
//!
//! A model is prepared on a background thread when its slide comes near and released when the
//! slide is far away. Until then, and whenever it cannot be drawn, the slide's stored still picture
//! shows and the deck report says why.

mod draw;
mod pose;
mod slide;

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::mpsc::{self, Receiver};

use deckcraft_model::ShapeId;
use serde::Serialize;

use crate::inspect::UnsupportedItem;
use draw::{Gpu, PreparedModel, Target};
use slide::ModelSpec;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct GpuInfo {
    pub name: String,
    pub backend: String,
    pub device_type: String,
}

#[derive(Clone, Debug)]
pub struct Frame3d {
    pub width: u32,
    pub height: u32,
    /// Straight-alpha RGBA8 pixels with transparent background.
    pub rgba: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GpuMode {
    Auto,
    /// Draws with software graphics too.
    #[cfg(test)]
    Software,
    #[cfg(test)]
    Disabled,
}

enum State {
    Unloaded,
    Loading(Receiver<Result<PreparedModel, String>>),
    Ready(Box<PreparedModel>),
    Failed,
}

struct Slot {
    spec: ModelSpec,
    state: State,
    /// Time and size of the last frame asked for, and what was returned.
    last_frame: Option<(f64, u32, u32, Option<Arc<Frame3d>>)>,
}

#[derive(Default)]
pub struct Model3dHost {
    gpu: Option<Arc<Gpu>>,
    slots: HashMap<(usize, ShapeId), Slot>,
    target: Option<Target>,
    /// Problems not yet handed to the report.
    issues: Vec<UnsupportedItem>,
}

fn issue(slide_idx: usize, reason: &str) -> UnsupportedItem {
    UnsupportedItem {
        slide: slide_idx + 1,
        kind: "model3d".into(),
        detail: format!("showing fallback still picture ({reason})"),
        operator: Some("3D model shows as a still picture.".into()),
    }
}

/// Metal and roughness textures of the metallic-roughness workflow are not drawn.
fn ignores_metal_textures(doc: &gltf::Document) -> bool {
    doc.materials().any(|m| {
        m.pbr_specular_glossiness().is_none()
            && m.pbr_metallic_roughness().metallic_roughness_texture().is_some()
    })
}

impl Model3dHost {
    pub fn new(pptx: &[u8], mode: GpuMode) -> Self {
        let mut host = Self::default();
        let models = slide::read_models(pptx);
        if models.is_empty() {
            return host;
        }
        let gpu = match mode {
            GpuMode::Auto => Gpu::new(false),
            #[cfg(test)]
            GpuMode::Software => Gpu::new(true),
            #[cfg(test)]
            GpuMode::Disabled => Err("no usable graphics device available (test)".into()),
        };
        for model in models {
            let usable = gpu.as_ref().map_err(String::clone).and_then(|_| {
                let spec = model.spec?;
                let gltf = gltf::Gltf::from_slice(&spec.glb)
                    .map_err(|e| format!("the 3D model cannot be read: {e}"))?;
                pose::check(&gltf.document)?;
                Ok((spec, ignores_metal_textures(&gltf.document)))
            });
            match usable {
                Ok((spec, plain)) => {
                    if plain {
                        host.issues.push(UnsupportedItem {
                            slide: model.slide_idx + 1,
                            kind: "model3d".into(),
                            detail: "shown without metal and gloss".into(),
                            operator: Some(
                                "3D model shows without metallic or glossy shine.".into(),
                            ),
                        });
                    }
                    let slot = Slot { spec, state: State::Unloaded, last_frame: None };
                    host.slots.insert((model.slide_idx, model.shape_id), slot);
                }
                Err(reason) => host.issues.push(issue(model.slide_idx, &reason)),
            }
        }
        host.gpu = gpu.ok();
        host
    }

    /// Problems found since the last call.
    pub fn take_issues(&mut self) -> Vec<UnsupportedItem> {
        std::mem::take(&mut self.issues)
    }

    pub fn gpu_info(&self) -> Option<&GpuInfo> {
        self.gpu.as_ref().map(|g| &g.info)
    }

    pub fn gpu_memory_bytes(&self) -> u64 {
        let models: u64 = self
            .slots
            .values()
            .filter_map(|s| match &s.state {
                State::Ready(m) => Some(m.gpu_bytes),
                _ => None,
            })
            .sum();
        models + self.target.as_ref().map_or(0, |t| t.gpu_bytes)
    }

    pub fn has_model(&self, slide_idx: usize, shape_id: ShapeId) -> bool {
        self.slots.contains_key(&(slide_idx, shape_id))
    }

    /// True while a 3D model on `slide_idx` is still loading, is animated, or has not rendered its
    /// first live picture yet.
    pub fn is_moving(&self, slide_idx: usize) -> bool {
        if self.gpu.is_none() {
            return false;
        }
        self.slots.iter().any(|(&(s, _), slot)| {
            s == slide_idx
                && match &slot.state {
                    State::Loading(_) => true,
                    State::Ready(_) => {
                        slot.spec.anim.is_some()
                            || slot.last_frame.as_ref().is_none_or(|f| f.3.is_none())
                    }
                    State::Unloaded | State::Failed => false,
                }
        })
    }

    /// The device while it works. A lost one is dropped here, once, with everything on it.
    fn working_gpu(&mut self) -> Option<Arc<Gpu>> {
        if let Some(reason) = self.gpu.as_ref().and_then(|g| g.lost_reason()) {
            let reason = format!("graphics device lost: {reason}");
            self.release_all();
            self.issues.extend(self.slots.keys().map(|&(slide, _)| issue(slide, &reason)));
            self.gpu = None;
        }
        self.gpu.clone()
    }

    /// Starts preparing the models of the current, previous and next slide and releases the rest.
    pub fn prepare_near(&mut self, current_slide: usize, next_slide: Option<usize>) {
        let Some(gpu) = self.working_gpu() else { return };
        let mut any_near = false;
        for (&(slide_idx, _), slot) in &mut self.slots {
            let near =
                slide_idx.abs_diff(current_slide) <= 1 || next_slide == Some(slide_idx);
            any_near |= near;
            if !near {
                if !matches!(slot.state, State::Failed) {
                    slot.state = State::Unloaded;
                }
                slot.last_frame = None;
            } else if matches!(slot.state, State::Unloaded) {
                let (tx, rx) = mpsc::sync_channel(1);
                let (gpu, spec) = (Arc::clone(&gpu), slot.spec.clone());
                let spawned = std::thread::Builder::new()
                    .name("ppt-player-3d-load".into())
                    .spawn(move || {
                        let _ = tx.send(gpu.prepare(spec));
                    });
                // A thread that did not start drops `tx`, which `frame_at` reports.
                drop(spawned);
                slot.state = State::Loading(rx);
            }
        }
        if !any_near {
            self.target = None;
        }
    }

    /// Blocks until every started preparation has ended. For the probe, never during a show.
    pub fn finish_loading(&mut self) {
        for (&(slide_idx, _), slot) in &mut self.slots {
            if let State::Loading(rx) = &slot.state {
                let result = rx.recv().unwrap_or_else(|e| Err(e.to_string()));
                slot.state = landed(slide_idx, result, &mut self.issues);
                slot.last_frame = None;
            }
        }
    }

    pub fn release_all(&mut self) {
        for slot in self.slots.values_mut() {
            if !matches!(slot.state, State::Failed) {
                slot.state = State::Unloaded;
            }
            slot.last_frame = None;
        }
        self.target = None;
    }

    /// The model at `slide_t`, without waiting for its preparation. `None` while it is not ready or
    /// cannot be drawn: the caller keeps the stored still picture. `reuse_last` repeats the answer
    /// given for the same time and size, for the cache comparison.
    pub fn frame_at(
        &mut self,
        slide_idx: usize,
        shape_id: ShapeId,
        slide_t: f64,
        width: u32,
        height: u32,
        reuse_last: bool,
    ) -> Option<Arc<Frame3d>> {
        let gpu = self.working_gpu()?;
        let (width, height) = (width.clamp(1, 2048), height.clamp(1, 2048));
        let slot = self.slots.get_mut(&(slide_idx, shape_id))?;
        if reuse_last
            && let Some((t, w, h, frame)) = &slot.last_frame
            && (t - slide_t).abs() < 1e-9
            && (*w, *h) == (width, height)
        {
            return frame.clone();
        }

        if let State::Loading(rx) = &slot.state {
            match rx.try_recv() {
                Ok(result) => slot.state = landed(slide_idx, result, &mut self.issues),
                Err(mpsc::TryRecvError::Disconnected) => {
                    let lost = Err("the loader thread stopped".into());
                    slot.state = landed(slide_idx, lost, &mut self.issues);
                }
                Err(mpsc::TryRecvError::Empty) => {}
            }
        }

        let frame = match &slot.state {
            State::Ready(model) => {
                if self.target.as_ref().is_none_or(|t| (t.width, t.height) != (width, height)) {
                    self.target = Some(gpu.target(width, height));
                }
                gpu.draw(model, self.target.as_ref()?, slide_t).map(Arc::new)
            }
            _ => None,
        };
        slot.last_frame = Some((slide_t, width, height, frame.clone()));
        // A device that failed during this draw is reported now.
        self.working_gpu()?;
        frame
    }

    #[cfg(test)]
    pub fn simulate_device_loss(&mut self) {
        if let Some(gpu) = &self.gpu {
            gpu.mark_lost();
        }
    }
}

fn landed(
    slide_idx: usize,
    result: Result<PreparedModel, String>,
    issues: &mut Vec<UnsupportedItem>,
) -> State {
    match result {
        Ok(model) => State::Ready(Box::new(model)),
        Err(reason) => {
            issues.push(issue(slide_idx, &reason));
            State::Failed
        }
    }
}
