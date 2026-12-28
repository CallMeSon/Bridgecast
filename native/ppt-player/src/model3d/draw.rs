//! `wgpu` without a window: one device, one pipeline, uploaded models and the picture read back.

use std::future::Future;
use std::pin::pin;
use std::ops::Deref;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError, mpsc};
use std::task::{Context, Poll, Waker};

use glam::Mat4;
use wgpu::util::DeviceExt;

use super::pose::{self, MAX_JOINTS, Skeleton};
use super::slide::ModelSpec;
use super::{Frame3d, GpuInfo};

const MAX_LIGHTS: usize = 8;
/// view_proj, camera position, ambient, light count, then position and colour per light.
const SCENE_BYTES: u64 = 64 + 3 * 16 + (MAX_LIGHTS as u64) * 32;
const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;
const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
const SAMPLES: u32 = 4;

/// Held while a device is opened or given back: the Vulkan loader before 1.4.345 can crash when devices are opened and closed in parallel.
fn one_at_a_time() -> MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(super) struct Gpu {
    pub info: GpuInfo,
    /// There until `drop`. Whatever else is made on the device keeps an `Arc<Gpu>`, so the device
    /// goes there and nowhere later.
    held: Option<Held>,
    /// Set once, by a lost device or a validation error; either ends live 3D.
    lost: Arc<OnceLock<String>>,
}

pub(super) struct Held {
    device: wgpu::Device,
    queue: wgpu::Queue,
    pipeline: wgpu::RenderPipeline,
    sampler: wgpu::Sampler,
    white: wgpu::TextureView,
}

impl Deref for Gpu {
    type Target = Held;
    fn deref(&self) -> &Held {
        self.held.as_ref().expect("held until drop")
    }
}

impl Drop for Gpu {
    fn drop(&mut self) {
        let _one = one_at_a_time();
        self.held = None;
    }
}

struct Primitive {
    vertices: wgpu::Buffer,
    indices: wgpu::Buffer,
    index_count: u32,
    material: usize,
}

pub(super) struct PreparedModel {
    spec: ModelSpec,
    skeleton: Skeleton,
    primitives: Vec<Primitive>,
    materials: Vec<wgpu::BindGroup>,
    scene: wgpu::Buffer,
    joints: wgpu::Buffer,
    scene_bind_group: wgpu::BindGroup,
    pub gpu_bytes: u64,
    /// Last, so the fields above are gone before the device can be.
    _gpu: Arc<Gpu>,
}

pub(super) struct Target {
    pub width: u32,
    pub height: u32,
    multisampled: wgpu::TextureView,
    resolved: wgpu::Texture,
    depth: wgpu::TextureView,
    readback: wgpu::Buffer,
    pub gpu_bytes: u64,
    /// Last, as in `PreparedModel`.
    _gpu: Arc<Gpu>,
}

/// Why the adapter Windows or another system offers is not used for drawing. Windows' software
/// graphics crashes inside d3d10warp.dll while it compiles a shader, and takes the show with it.
fn refused(windows: bool, kind: wgpu::DeviceType) -> Option<&'static str> {
    (windows && kind == wgpu::DeviceType::Cpu)
        .then_some("Windows offers only its software graphics, which can crash")
}

impl Gpu {
    /// `software` takes an adapter `refused` turns down; only the tests do.
    pub fn new(software: bool) -> Result<Arc<Self>, String> {
        // First, so that it outlives the instance and the adapter below.
        let _one = one_at_a_time();
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::PRIMARY,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        let request = |power_preference, force_fallback_adapter| {
            block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
                power_preference,
                force_fallback_adapter,
                ..Default::default()
            }))
        };
        let adapter = request(wgpu::PowerPreference::HighPerformance, false)
            .or_else(|_| request(wgpu::PowerPreference::LowPower, true))
            .map_err(|e| format!("no usable graphics device available: {e}"))?;
        let raw = adapter.get_info();
        if let Some(reason) = refused(cfg!(windows), raw.device_type).filter(|_| !software) {
            return Err(reason.into());
        }
        let info = GpuInfo {
            name: raw.name,
            backend: format!("{:?}", raw.backend),
            device_type: format!("{:?}", raw.device_type),
        };
        let (device, queue) = block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("ppt-player-3d"),
            required_limits: wgpu::Limits::downlevel_defaults().using_resolution(adapter.limits()),
            ..Default::default()
        }))
        .map_err(|e| format!("failed to open graphics device '{}': {e}", info.name))?;

        let lost = Arc::new(OnceLock::new());
        let slot = Arc::clone(&lost);
        device.set_device_lost_callback(move |reason, message| {
            let _ = slot.set(format!("{reason:?}: {message}"));
        });
        let slot = Arc::clone(&lost);
        device.on_uncaptured_error(Arc::new(move |error| {
            let _ = slot.set(error.to_string());
        }));

        let shader = device.create_shader_module(wgpu::include_wgsl!("shader.wgsl"));
        let attributes = wgpu::vertex_attr_array![
            0 => Float32x3, 1 => Float32x3, 2 => Float32x4, 3 => Float32x2,
            4 => Uint32x4, 5 => Float32x4
        ];
        // One pipeline without face culling: the shader turns a back face's normal round.
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("3d-pipeline"),
            // Bind group layouts come from the shader.
            layout: None,
            vertex: wgpu::VertexState {
                module: &shader,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: &[Some(wgpu::VertexBufferLayout {
                    array_stride: 80,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &attributes,
                })],
            },
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: wgpu::MultisampleState { count: SAMPLES, ..Default::default() },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: COLOR,
                    blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let white = texture(&device, &queue, 1, 1, &[255; 4], wgpu::TextureFormat::Rgba8Unorm);

        Ok(Arc::new(Self {
            info,
            held: Some(Held { device, queue, pipeline, sampler, white }),
            lost,
        }))
    }

    /// Why the device stopped working, if it has.
    pub fn lost_reason(&self) -> Option<&str> {
        self.lost.get().map(String::as_str)
    }

    #[cfg(test)]
    pub fn mark_lost(&self) {
        let _ = self.lost.set("simulated by the test".into());
    }

    pub fn prepare(self: &Arc<Self>, spec: ModelSpec) -> Result<PreparedModel, String> {
        let (doc, buffers, images) =
            gltf::import_slice(spec.glb.as_slice()).map_err(|e| format!("gltf import: {e}"))?;
        pose::check(&doc)?;
        let skeleton = Skeleton::read(&doc, &buffers)?;
        let mut gpu_bytes = SCENE_BYTES + (MAX_JOINTS * 64) as u64;

        let mut uploaded = std::collections::HashMap::new();
        let mut texture_bytes = 0;
        let mut view = |texture_ref: Option<gltf::Texture>,
                        format: wgpu::TextureFormat|
         -> Result<wgpu::TextureView, String> {
            let Some(index) = texture_ref.map(|t| t.source().index()) else {
                return Ok(self.white.clone());
            };
            if let Some(view) = uploaded.get(&(index, format)) {
                return Ok(wgpu::TextureView::clone(view));
            }
            let image = &images[index];
            let rgba = match image.format {
                gltf::image::Format::R8G8B8A8 => image.pixels.clone(),
                gltf::image::Format::R8G8B8 => image
                    .pixels
                    .chunks_exact(3)
                    .flat_map(|p| [p[0], p[1], p[2], 255])
                    .collect(),
                other => return Err(format!("unsupported texture format {other:?}")),
            };
            texture_bytes += rgba.len() as u64;
            let view =
                texture(&self.device, &self.queue, image.width, image.height, &rgba, format);
            uploaded.insert((index, format), view.clone());
            Ok(view)
        };

        let layout = self.pipeline.get_bind_group_layout(1);
        let mut materials = Vec::new();
        // The last entry is glTF's default material, for primitives that name none.
        let defined = doc.materials().map(Some).chain([None]);
        for material in defined {
            let spec_gloss = material.as_ref().and_then(|m| m.pbr_specular_glossiness());
            let metal = material.as_ref().map(|m| m.pbr_metallic_roughness());
            let (diffuse, specular, gloss, diffuse_map, specular_map) = match &spec_gloss {
                Some(sg) => (
                    sg.diffuse_factor(),
                    sg.specular_factor(),
                    sg.glossiness_factor(),
                    sg.diffuse_texture().map(|t| t.texture()),
                    sg.specular_glossiness_texture().map(|t| t.texture()),
                ),
                None => (
                    metal.as_ref().map_or([1.0; 4], |m| m.base_color_factor()),
                    [0.04; 3],
                    1.0 - metal.as_ref().map_or(0.5, |m| m.roughness_factor()),
                    metal.as_ref().and_then(|m| m.base_color_texture()).map(|t| t.texture()),
                    None,
                ),
            };
            let normal = material.as_ref().and_then(|m| m.normal_texture());
            let occlusion = material.as_ref().and_then(|m| m.occlusion_texture());
            let alpha_cutoff = material.as_ref().map_or(-2.0, |m| match m.alpha_mode() {
                gltf::material::AlphaMode::Mask => m.alpha_cutoff().unwrap_or(0.5),
                gltf::material::AlphaMode::Blend => -1.0,
                gltf::material::AlphaMode::Opaque => -2.0,
            });
            let uniform = le_bytes(diffuse.into_iter().chain(specular).chain([
                gloss,
                normal.as_ref().map_or(1.0, |n| n.scale()),
                occlusion.as_ref().map_or(1.0, |o| o.strength()),
                alpha_cutoff,
                f32::from(u8::from(normal.is_some())),
            ]));
            gpu_bytes += uniform.len() as u64;
            let uniform = self.buffer(&uniform, wgpu::BufferUsages::UNIFORM);
            let views = [
                view(diffuse_map, COLOR)?,
                view(specular_map, wgpu::TextureFormat::Rgba8Unorm)?,
                view(normal.map(|n| n.texture()), wgpu::TextureFormat::Rgba8Unorm)?,
                view(occlusion.map(|o| o.texture()), wgpu::TextureFormat::Rgba8Unorm)?,
            ];
            let mut entries = vec![
                wgpu::BindGroupEntry { binding: 0, resource: uniform.as_entire_binding() },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
            ];
            entries.extend(views.iter().enumerate().map(|(i, view)| wgpu::BindGroupEntry {
                binding: 1 + i as u32,
                resource: wgpu::BindingResource::TextureView(view),
            }));
            materials.push(self.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("3d-material"),
                layout: &layout,
                entries: &entries,
            }));
        }
        gpu_bytes += texture_bytes;

        let mut primitives = Vec::new();
        let mesh_primitives = doc.meshes().flat_map(|m| m.primitives());
        for primitive in mesh_primitives.filter(|p| p.mode() == gltf::mesh::Mode::Triangles) {
            let reader = primitive.reader(|b| Some(&buffers[b.index()].0[..]));
            let (Some(positions), Some(normals)) = (reader.read_positions(), reader.read_normals())
            else {
                continue;
            };
            let positions: Vec<[f32; 3]> = positions.collect();
            let count = positions.len();
            let normals: Vec<[f32; 3]> = normals.collect();
            let tangents: Vec<[f32; 4]> =
                reader.read_tangents().map(Iterator::collect).unwrap_or_default();
            let uvs: Vec<[f32; 2]> =
                reader.read_tex_coords(0).map(|it| it.into_f32().collect()).unwrap_or_default();
            // Without a skin every vertex follows the single matrix of `Skeleton::pose`.
            let skinned = skeleton.is_skinned();
            let joints: Vec<[u16; 4]> = reader
                .read_joints(0)
                .filter(|_| skinned)
                .map(|it| it.into_u16().collect())
                .unwrap_or_default();
            let weights: Vec<[f32; 4]> = reader
                .read_weights(0)
                .filter(|_| skinned)
                .map(|it| it.into_f32().collect())
                .unwrap_or_default();

            let mut vertices = Vec::with_capacity(count * 80);
            for (i, position) in positions.iter().enumerate() {
                let tangent = tangents.get(i).copied().unwrap_or([1.0, 0.0, 0.0, 1.0]);
                let uv = uvs.get(i).copied().unwrap_or([0.0; 2]);
                let normal = normals.get(i).copied().unwrap_or([0.0, 0.0, 1.0]);
                vertices.extend(le_bytes(
                    position.iter().chain(&normal).chain(&tangent).chain(&uv).copied(),
                ));
                for joint in joints.get(i).copied().unwrap_or([0; 4]) {
                    let joint = u32::from(joint).min(MAX_JOINTS as u32 - 1);
                    vertices.extend(joint.to_le_bytes());
                }
                let weight = weights.get(i).copied().unwrap_or([0.0; 4]);
                let sum: f32 = weight.iter().sum();
                let weight =
                    if sum > 1e-6 { weight.map(|w| w / sum) } else { [1.0, 0.0, 0.0, 0.0] };
                vertices.extend(le_bytes(weight));
            }
            let indices: Vec<u32> = reader
                .read_indices()
                .map_or_else(|| (0..count as u32).collect(), |it| it.into_u32().collect());
            if count == 0 || indices.is_empty() {
                continue;
            }
            let index_bytes: Vec<u8> = indices.iter().flat_map(|i| i.to_le_bytes()).collect();
            gpu_bytes += (vertices.len() + index_bytes.len()) as u64;
            primitives.push(Primitive {
                vertices: self.buffer(&vertices, wgpu::BufferUsages::VERTEX),
                indices: self.buffer(&index_bytes, wgpu::BufferUsages::INDEX),
                index_count: indices.len() as u32,
                material: primitive.material().index().unwrap_or(materials.len() - 1),
            });
        }
        if primitives.is_empty() {
            return Err("the model has no triangles".into());
        }

        let empty = |size| {
            self.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("3d-frame-uniform"),
                size,
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        };
        let scene = empty(SCENE_BYTES);
        let joints = empty((MAX_JOINTS * 64) as u64);
        let scene_bind_group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("3d-scene"),
            layout: &self.pipeline.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: scene.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: joints.as_entire_binding() },
            ],
        });
        Ok(PreparedModel {
            spec,
            skeleton,
            primitives,
            materials,
            scene,
            joints,
            scene_bind_group,
            gpu_bytes,
            _gpu: Arc::clone(self),
        })
    }

    fn buffer(&self, contents: &[u8], usage: wgpu::BufferUsages) -> wgpu::Buffer {
        self.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: None,
            contents,
            usage,
        })
    }

    pub fn target(self: &Arc<Self>, width: u32, height: u32) -> Target {
        let size = wgpu::Extent3d { width, height, depth_or_array_layers: 1 };
        let attachment = |format, sample_count, usage| {
            self.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("3d-target"),
                size,
                mip_level_count: 1,
                sample_count,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | usage,
                view_formats: &[],
            })
        };
        let none = wgpu::TextureUsages::empty();
        let multisampled = attachment(COLOR, SAMPLES, none).create_view(&Default::default());
        let resolved = attachment(COLOR, 1, wgpu::TextureUsages::COPY_SRC);
        let depth = attachment(DEPTH, SAMPLES, none).create_view(&Default::default());
        let row = (width * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        let readback = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("3d-readback"),
            size: u64::from(row) * u64::from(height),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let pixels = u64::from(width) * u64::from(height) * 4;
        // Colour and depth are multisampled, plus the resolved picture and the readback buffer.
        let gpu_bytes = pixels * u64::from(2 * SAMPLES + 1) + readback.size();
        Target { width, height, multisampled, resolved, depth, readback, gpu_bytes, _gpu: Arc::clone(self) }
    }

    /// Draws the model as it is `slide_t` seconds after slide entry. `None` when the device fails.
    pub fn draw(&self, model: &PreparedModel, target: &Target, slide_t: f64) -> Option<Frame3d> {
        let spec = &model.spec;
        let pose = model.skeleton.pose(spec.anim.as_ref(), spec.placement, slide_t);
        let joints = le_bytes(pose.iter().flat_map(Mat4::to_cols_array));
        self.queue.write_buffer(&model.joints, 0, &joints);
        self.queue.write_buffer(&model.scene, 0, &scene_uniform(spec, target));

        let mut encoder = self.device.create_command_encoder(&Default::default());
        {
            let resolved = target.resolved.create_view(&Default::default());
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("3d-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &target.multisampled,
                    depth_slice: None,
                    resolve_target: Some(&resolved),
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Discard,
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &target.depth,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Discard,
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &model.scene_bind_group, &[]);
            for primitive in &model.primitives {
                pass.set_bind_group(1, &model.materials[primitive.material], &[]);
                pass.set_vertex_buffer(0, primitive.vertices.slice(..));
                pass.set_index_buffer(primitive.indices.slice(..), wgpu::IndexFormat::Uint32);
                pass.draw_indexed(0..primitive.index_count, 0, 0..1);
            }
        }
        let row = (target.width * 4).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
        encoder.copy_texture_to_buffer(
            target.resolved.as_image_copy(),
            wgpu::TexelCopyBufferInfo {
                buffer: &target.readback,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(row),
                    rows_per_image: None,
                },
            },
            target.resolved.size(),
        );
        self.queue.submit(Some(encoder.finish()));

        let slice = target.readback.slice(..);
        let (tx, rx) = mpsc::sync_channel(1);
        slice.map_async(wgpu::MapMode::Read, move |result| {
            let _ = tx.send(result);
        });
        self.device.poll(wgpu::PollType::wait_indefinitely()).ok()?;
        rx.recv().ok()?.ok()?;
        let width_bytes = target.width as usize * 4;
        let mut rgba: Vec<u8> = slice
            .get_mapped_range()
            .ok()
            .map(|mapped| {
                mapped.chunks_exact(row as usize).flat_map(|r| &r[..width_bytes]).copied().collect()
            })
            .unwrap_or_default();
        target.readback.unmap();
        if rgba.is_empty() || self.lost_reason().is_some() {
            return None;
        }
        unpremultiply(&mut rgba);
        Some(Frame3d { width: target.width, height: target.height, rgba })
    }
}

fn scene_uniform(spec: &ModelSpec, target: &Target) -> Vec<u8> {
    let camera = &spec.camera;
    let view = Mat4::look_at_rh(camera.pos, camera.look_at, camera.up);
    // The camera's angle spans the square `objViewport`; the shape box shows its share of it.
    let fov = match spec.viewport_m {
        Some(viewport) if viewport > 1e-6 && spec.shape_height_m > 1e-6 => {
            2.0 * ((camera.fov_y_rad * 0.5).tan() * (spec.shape_height_m / viewport)).atan()
        }
        _ => camera.fov_y_rad,
    };
    let aspect = (target.width as f32 / target.height as f32).max(1e-3);
    let view_proj = Mat4::perspective_rh(fov.clamp(0.05, 2.8), aspect, 0.02, 50.0) * view;

    let lights = &spec.lights[..spec.lights.len().min(MAX_LIGHTS)];
    let mut out = le_bytes(view_proj.to_cols_array().into_iter().chain([
        camera.pos.x,
        camera.pos.y,
        camera.pos.z,
        0.0,
    ]));
    out.extend(le_bytes(spec.ambient));
    out.extend(le_bytes([lights.len() as f32, 0.0, 0.0, 0.0]));
    for light in lights {
        let (p, c) = (light.pos, light.color);
        out.extend(le_bytes([p.x, p.y, p.z, light.intensity, c.x, c.y, c.z, 0.0]));
    }
    out.resize(SCENE_BYTES as usize, 0);
    out
}

fn texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    width: u32,
    height: u32,
    rgba: &[u8],
    format: wgpu::TextureFormat,
) -> wgpu::TextureView {
    device
        .create_texture_with_data(
            queue,
            &wgpu::TextureDescriptor {
                label: Some("3d-texture"),
                size: wgpu::Extent3d { width, height, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            },
            wgpu::util::TextureDataOrder::LayerMajor,
            rgba,
        )
        .create_view(&Default::default())
}

fn le_bytes(values: impl IntoIterator<Item = f32>) -> Vec<u8> {
    values.into_iter().flat_map(f32::to_le_bytes).collect()
}

/// Smoothed edges over the transparent background come back with their colour already multiplied
/// by alpha (in linear light); the compositor expects straight alpha.
fn unpremultiply(rgba: &mut [u8]) {
    for px in rgba.chunks_exact_mut(4) {
        let a = px[3];
        if a == 0 || a == 255 {
            continue;
        }
        let coverage = f32::from(a) / 255.0;
        for c in &mut px[..3] {
            let v = f32::from(*c) / 255.0;
            let linear = if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
            let straight = (linear / coverage).min(1.0);
            let srgb = if straight <= 0.003_130_8 {
                straight * 12.92
            } else {
                1.055 * straight.powf(1.0 / 2.4) - 0.055
            };
            *c = (srgb * 255.0).round() as u8;
        }
    }
}

/// `wgpu`'s native adapter and device futures are ready at once, so no executor crate is needed.
fn block_on<F: Future>(future: F) -> F::Output {
    let mut future = pin!(future);
    let mut context = Context::from_waker(Waker::noop());
    loop {
        if let Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::yield_now();
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn unpremultiply_restores_the_colour_of_a_half_covered_edge_pixel() {
        // Full red covered half: linear 0.5 encodes as sRGB 188.
        let mut px = [188, 0, 0, 128, 10, 20, 30, 255];
        super::unpremultiply(&mut px);
        assert_eq!(px, [255, 0, 0, 128, 10, 20, 30, 255]);
    }
}

#[cfg(test)]
mod adapter_tests {
    use super::refused;
    use wgpu::DeviceType;

    #[test]
    fn only_windows_software_graphics_is_refused() {
        assert!(refused(true, DeviceType::Cpu).is_some());
        for (windows, kind) in [
            (true, DeviceType::DiscreteGpu),
            (true, DeviceType::IntegratedGpu),
            (true, DeviceType::VirtualGpu),
            (false, DeviceType::Cpu),
        ] {
            assert_eq!(refused(windows, kind), None, "{windows} {kind:?}");
        }
    }
}
