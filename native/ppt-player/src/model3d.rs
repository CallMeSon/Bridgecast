//! Headless offscreen 3D model (`am3d:model3d` + glTF 2.0 / GLB) loader and `wgpu` renderer.
//!
//! Reads camera, transform, viewport, lights and embedded animation timing directly from the
//! slide's `am3d` XML, prepares GPU resources on a background thread when a slide comes near,
//! renders straight-alpha transparent RGBA frames for compositing in shape z-order, and releases
//! CPU/GPU memory when the slide moves far away or the deck closes. Falls back to the slide's
//! stored still picture whenever no graphics device is usable, the model cannot be read, or the
//! graphics device is lost mid-show.

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Wake, Waker};

use deckcraft_model::ShapeId;
use glam::{Mat4, Quat, Vec3};
use serde::Serialize;

const EMU_PER_METER: f64 = 36_000_000.0;
const MAX_JOINTS: usize = 256;
const MAX_LIGHTS: usize = 8;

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

#[derive(Clone, Debug)]
pub struct Model3dIssue {
    /// 1-based slide number.
    pub slide: usize,
    pub kind: String,
    pub detail: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GpuMode {
    Auto,
    #[cfg(test)]
    Disabled,
}

#[derive(Clone, Debug)]
struct CameraSpec {
    pos: Vec3,
    up: Vec3,
    look_at: Vec3,
    fov_y_rad: f32,
    ortho_sz: Option<f32>,
}

#[derive(Clone, Debug)]
struct TransSpec {
    meter_per_model_unit: f32,
    pre_trans: Vec3,
    scale: Vec3,
    rot_rad: Vec3,
    post_trans: Vec3,
}

impl TransSpec {
    fn matrix(&self) -> Mat4 {
        let rot = Mat4::from_euler(
            glam::EulerRot::XYZ,
            self.rot_rad.x,
            self.rot_rad.y,
            self.rot_rad.z,
        );
        Mat4::from_translation(self.post_trans)
            * rot
            * Mat4::from_scale(self.scale)
            * Mat4::from_translation(self.pre_trans)
            * Mat4::from_scale(Vec3::splat(self.meter_per_model_unit))
    }
}

#[derive(Clone, Debug)]
struct PointLightSpec {
    pos: Vec3,
    color: Vec3,
    intensity: f32,
}

#[derive(Clone, Debug)]
struct AmbientSpec {
    color: Vec3,
    illuminance: f32,
}

#[derive(Clone, Debug)]
struct EmbedAnimSpec {
    anim_index: usize,
    duration_secs: f64,
    loop_play: bool,
    autoplay: bool,
}

#[derive(Clone)]
struct Model3dSpec {
    slide_idx: usize,
    shape_id: ShapeId,
    shape_ext_m: (f32, f32),
    obj_viewport_m: Option<f32>,
    camera: CameraSpec,
    trans: TransSpec,
    ambient: AmbientSpec,
    lights: Vec<PointLightSpec>,
    anim: Option<EmbedAnimSpec>,
    glb_bytes: Arc<Vec<u8>>,
}

struct GpuContext {
    device: wgpu::Device,
    queue: wgpu::Queue,
    info: GpuInfo,
    sample_count: u32,
    pipeline_opaque: wgpu::RenderPipeline,
    pipeline_double_sided: wgpu::RenderPipeline,
    scene_bgl: wgpu::BindGroupLayout,
    material_bgl: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    white_tex_view: wgpu::TextureView,
    flat_normal_view: wgpu::TextureView,
    lost: Arc<AtomicBool>,
    lost_reason: Arc<Mutex<Option<String>>>,
}

impl GpuContext {
    fn new() -> Result<Arc<Self>, String> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor {
            backends: wgpu::Backends::PRIMARY,
            ..wgpu::InstanceDescriptor::new_without_display_handle()
        });
        let adapter = block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
            ..Default::default()
        }))
        .or_else(|_| {
            block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::LowPower,
                compatible_surface: None,
                force_fallback_adapter: true,
                ..Default::default()
            }))
        })
        .map_err(|e| format!("no usable graphics device available: {e}"))?;

        let raw_info = adapter.get_info();
        let info = GpuInfo {
            name: raw_info.name,
            backend: format!("{:?}", raw_info.backend),
            device_type: format!("{:?}", raw_info.device_type),
        };

        let limits = adapter.limits();
        let (device, queue) = block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("ppt-player-3d"),
            required_features: wgpu::Features::empty(),
            required_limits: wgpu::Limits::downlevel_defaults().using_resolution(limits),
            ..Default::default()
        }))
        .map_err(|e| format!("failed to open graphics device '{}': {e}", info.name))?;

        let lost = Arc::new(AtomicBool::new(false));
        let lost_reason = Arc::new(Mutex::new(None));
        {
            let lost_flag = Arc::clone(&lost);
            let lost_msg = Arc::clone(&lost_reason);
            device.set_device_lost_callback(move |reason, msg| {
                lost_flag.store(true, Ordering::SeqCst);
                if let Ok(mut g) = lost_msg.lock() {
                    *g = Some(format!("{reason:?}: {msg}"));
                }
            });
        }
        {
            let lost_flag = Arc::clone(&lost);
            let lost_msg = Arc::clone(&lost_reason);
            device.on_uncaptured_error(Arc::new(move |err| {
                lost_flag.store(true, Ordering::SeqCst);
                if let Ok(mut g) = lost_msg.lock() {
                    *g = Some(format!("wgpu error: {err}"));
                }
            }));
        }

        let fmt_flags = adapter
            .get_texture_format_features(wgpu::TextureFormat::Rgba8UnormSrgb)
            .flags;
        let sample_count = if fmt_flags.contains(wgpu::TextureFormatFeatureFlags::MULTISAMPLE_X4)
            && fmt_flags.contains(wgpu::TextureFormatFeatureFlags::MULTISAMPLE_RESOLVE)
        {
            4
        } else {
            1
        };

        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("ppt-player-3d-shader"),
            source: wgpu::ShaderSource::Wgsl(SHADER_WGSL.into()),
        });

        let scene_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("scene-bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX | wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::VERTEX,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });

        let tex_entry = |binding: u32| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let material_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("material-bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                tex_entry(1),
                tex_entry(2),
                tex_entry(3),
                tex_entry(4),
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });

        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("ppt-player-3d-layout"),
            bind_group_layouts: &[Some(&scene_bgl), Some(&material_bgl)],
            immediate_size: 0,
        });

        let make_pipeline = |cull_mode: Option<wgpu::Face>| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("ppt-player-3d-pipeline"),
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some("vs_main"),
                    compilation_options: wgpu::PipelineCompilationOptions::default(),
                    buffers: &[Some(wgpu::VertexBufferLayout {
                        array_stride: 80,
                        step_mode: wgpu::VertexStepMode::Vertex,
                        attributes: &[
                            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 0, shader_location: 0 },
                            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x3, offset: 12, shader_location: 1 },
                            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x4, offset: 24, shader_location: 2 },
                            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x2, offset: 40, shader_location: 3 },
                            wgpu::VertexAttribute { format: wgpu::VertexFormat::Uint32x4, offset: 48, shader_location: 4 },
                            wgpu::VertexAttribute { format: wgpu::VertexFormat::Float32x4, offset: 64, shader_location: 5 },
                        ],
                    })],
                },
                primitive: wgpu::PrimitiveState {
                    topology: wgpu::PrimitiveTopology::TriangleList,
                    strip_index_format: None,
                    front_face: wgpu::FrontFace::Ccw,
                    cull_mode,
                    unclipped_depth: false,
                    polygon_mode: wgpu::PolygonMode::Fill,
                    conservative: false,
                },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: wgpu::TextureFormat::Depth32Float,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::Less),
                    stencil: wgpu::StencilState::default(),
                    bias: wgpu::DepthBiasState::default(),
                }),
                multisample: wgpu::MultisampleState {
                    count: sample_count,
                    mask: !0,
                    alpha_to_coverage_enabled: false,
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some("fs_main"),
                    compilation_options: wgpu::PipelineCompilationOptions::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: wgpu::TextureFormat::Rgba8UnormSrgb,
                        blend: Some(wgpu::BlendState::ALPHA_BLENDING),
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                multiview_mask: None,
                cache: None,
            })
        };

        let pipeline_opaque = make_pipeline(Some(wgpu::Face::Back));
        let pipeline_double_sided = make_pipeline(None);

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("ppt-player-3d-sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            address_mode_w: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Linear,
            ..Default::default()
        });

        let white_tex = upload_rgba_texture(
            &device,
            &queue,
            1,
            1,
            &[255, 255, 255, 255],
            wgpu::TextureFormat::Rgba8Unorm,
        );
        let flat_normal_tex = upload_rgba_texture(
            &device,
            &queue,
            1,
            1,
            &[128, 128, 255, 255],
            wgpu::TextureFormat::Rgba8Unorm,
        );
        let white_tex_view = white_tex.create_view(&wgpu::TextureViewDescriptor::default());
        let flat_normal_view = flat_normal_tex.create_view(&wgpu::TextureViewDescriptor::default());

        let _ = device.poll(wgpu::PollType::Poll);
        if lost.load(Ordering::SeqCst) {
            let reason = lost_reason
                .lock()
                .ok()
                .and_then(|g| g.clone())
                .unwrap_or_else(|| "graphics pipeline initialization failed".into());
            return Err(reason);
        }

        Ok(Arc::new(Self {
            device,
            queue,
            info,
            sample_count,
            pipeline_opaque,
            pipeline_double_sided,
            scene_bgl,
            material_bgl,
            sampler,
            white_tex_view,
            flat_normal_view,
            lost,
            lost_reason,
        }))
    }

    fn is_lost(&self) -> bool {
        self.lost.load(Ordering::SeqCst)
    }
}

struct RenderTarget {
    width: u32,
    height: u32,
    bytes_per_row: u32,
    msaa_view: Option<wgpu::TextureView>,
    resolve_tex: wgpu::Texture,
    resolve_view: wgpu::TextureView,
    depth_view: wgpu::TextureView,
    readback: wgpu::Buffer,
    gpu_bytes: u64,
}

impl RenderTarget {
    fn new(gpu: &GpuContext, width: u32, height: u32) -> Self {
        let w = width.max(1);
        let h = height.max(1);
        let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let bytes_per_row = (w * 4).div_ceil(align) * align;

        let resolve_tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("3d-color-resolve"),
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8UnormSrgb,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let resolve_view = resolve_tex.create_view(&wgpu::TextureViewDescriptor::default());

        let mut gpu_bytes = (w as u64) * (h as u64) * 4;
        let msaa_view = if gpu.sample_count > 1 {
            let tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("3d-color-msaa"),
                size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
                mip_level_count: 1,
                sample_count: gpu.sample_count,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8UnormSrgb,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
            });
            gpu_bytes += (w as u64) * (h as u64) * 4 * (gpu.sample_count as u64);
            Some(tex.create_view(&wgpu::TextureViewDescriptor::default()))
        } else {
            None
        };

        let depth_tex = gpu.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("3d-depth"),
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: gpu.sample_count,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Depth32Float,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            view_formats: &[],
        });
        let depth_view = depth_tex.create_view(&wgpu::TextureViewDescriptor::default());
        gpu_bytes += (w as u64) * (h as u64) * 4 * (gpu.sample_count as u64);

        let readback_size = (bytes_per_row as u64) * (h as u64);
        let readback = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("3d-readback"),
            size: readback_size,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        gpu_bytes += readback_size;

        Self {
            width: w,
            height: h,
            bytes_per_row,
            msaa_view,
            resolve_tex,
            resolve_view,
            depth_view,
            readback,
            gpu_bytes,
        }
    }
}

#[derive(Clone)]
struct NodeRest {
    translation: Vec3,
    rotation: Quat,
    scale: Vec3,
    children: Vec<usize>,
    mesh: Option<usize>,
    skin: Option<usize>,
}

enum ChannelValues {
    Translation(Vec<Vec3>),
    Rotation(Vec<Quat>),
    Scale(Vec<Vec3>),
}

#[derive(Clone, Copy)]
enum InterpMode {
    Linear,
    Step,
    CubicSpline,
}

struct AnimChannel {
    node: usize,
    interp: InterpMode,
    times: Vec<f32>,
    values: ChannelValues,
}

struct ParsedAnim {
    duration: f32,
    channels: Vec<AnimChannel>,
}

struct SkinData {
    joints: Vec<usize>,
    inverse_bind: Vec<Mat4>,
}

struct GpuPrimitive {
    vertex_buf: wgpu::Buffer,
    index_buf: wgpu::Buffer,
    index_count: u32,
    material_idx: usize,
}

struct GpuMaterial {
    bind_group: wgpu::BindGroup,
    double_sided: bool,
}

struct PreparedModel {
    spec: Model3dSpec,
    nodes: Vec<NodeRest>,
    roots: Vec<usize>,
    skins: Vec<SkinData>,
    animations: Vec<ParsedAnim>,
    meshes: Vec<Vec<GpuPrimitive>>,
    materials: Vec<GpuMaterial>,
    scene_buf: wgpu::Buffer,
    joints_buf: wgpu::Buffer,
    scene_bg: wgpu::BindGroup,
    gpu_bytes: u64,
}

enum ModelSlotState {
    Unloaded,
    Loading(Receiver<Result<PreparedModel, String>>),
    Ready(PreparedModel),
    Failed(String),
}

struct ModelSlot {
    spec: Model3dSpec,
    state: ModelSlotState,
    last_frame: Option<(f64, u32, u32, Option<Arc<Frame3d>>)>,
}

/// Single owner of all 3D models, shared `wgpu` context, background preparation, and VRAM release.
pub struct Model3dHost {
    gpu: Option<Arc<GpuContext>>,
    gpu_error: Option<String>,
    slots: HashMap<(usize, ShapeId), ModelSlot>,
    target: Option<RenderTarget>,
}

impl Default for Model3dHost {
    fn default() -> Self {
        Self {
            gpu: None,
            gpu_error: None,
            slots: HashMap::new(),
            target: None,
        }
    }
}

impl Model3dHost {
    pub fn new(pptx_bytes: &[u8], mode: GpuMode) -> (Self, Vec<Model3dIssue>) {
        let specs = extract_slide_models(pptx_bytes);
        if specs.is_empty() {
            return (Self::default(), Vec::new());
        }

        let mut issues = Vec::new();
        let (gpu, gpu_error) = match mode {
            GpuMode::Auto => match GpuContext::new() {
                Ok(ctx) => (Some(ctx), None),
                Err(err) => (None, Some(err)),
            },
            #[cfg(test)]
            GpuMode::Disabled => (None, Some("no usable graphics device available (disabled for test)".into())),
        };

        let mut slots = HashMap::new();
        for spec in specs {
            let slide_num = spec.slide_idx + 1;
            if let Some(err) = &gpu_error {
                issues.push(Model3dIssue {
                    slide: slide_num,
                    kind: "model3d".into(),
                    detail: format!("showing fallback still picture ({err})"),
                });
                continue;
            }
            if let Err(err) = gltf::Glb::from_slice(&spec.glb_bytes) {
                issues.push(Model3dIssue {
                    slide: slide_num,
                    kind: "model3d".into(),
                    detail: format!("failed to parse 3D GLB model, showing fallback still picture ({err})"),
                });
                continue;
            }
            slots.insert(
                (spec.slide_idx, spec.shape_id),
                ModelSlot {
                    spec,
                    state: ModelSlotState::Unloaded,
                    last_frame: None,
                },
            );
        }

        (
            Self {
                gpu,
                gpu_error,
                slots,
                target: None,
            },
            issues,
        )
    }

    pub fn gpu_info(&self) -> Option<&GpuInfo> {
        self.gpu.as_ref().map(|g| &g.info)
    }

    pub fn gpu_memory_bytes(&self) -> u64 {
        let model_bytes: u64 = self
            .slots
            .values()
            .filter_map(|s| match &s.state {
                ModelSlotState::Ready(m) => Some(m.gpu_bytes),
                _ => None,
            })
            .sum();
        let target_bytes = self.target.as_ref().map_or(0, |t| t.gpu_bytes);
        model_bytes + target_bytes
    }

    pub fn has_model(&self, slide_idx: usize, shape_id: ShapeId) -> bool {
        self.slots.contains_key(&(slide_idx, shape_id))
    }

    /// Starts background preparation for models on `current_slide` and `next_slide`, and drops
    /// prepared models and GPU memory for any slide farther away.
    pub fn prepare_near(&mut self, current_slide: usize, next_slide: Option<usize>) {
        if self.gpu.as_ref().is_none_or(|g| g.is_lost()) {
            self.release_all();
            return;
        }
        let Some(gpu) = self.gpu.as_ref().cloned() else {
            return;
        };

        let mut any_near = false;
        for (&(slide_idx, _), slot) in &mut self.slots {
            let is_near = slide_idx == current_slide
                || next_slide == Some(slide_idx)
                || slide_idx.abs_diff(current_slide) <= 1;
            if is_near {
                any_near = true;
                if matches!(slot.state, ModelSlotState::Unloaded) {
                    let spec = slot.spec.clone();
                    let gpu_bg = Arc::clone(&gpu);
                    let (tx, rx) = mpsc::sync_channel(1);
                    let spawned = std::thread::Builder::new()
                        .name("ppt-player-3d-load".into())
                        .spawn(move || {
                            let res = prepare_model(&gpu_bg, spec);
                            let _ = tx.send(res);
                        });
                    slot.state = if spawned.is_ok() {
                        ModelSlotState::Loading(rx)
                    } else {
                        ModelSlotState::Failed("failed to spawn 3D loader thread".into())
                    };
                }
            } else if !matches!(slot.state, ModelSlotState::Unloaded | ModelSlotState::Failed(_)) {
                slot.state = ModelSlotState::Unloaded;
                slot.last_frame = None;
            }
        }
        if !any_near {
            self.target = None;
        }
    }

    pub fn release_all(&mut self) {
        for slot in self.slots.values_mut() {
            if !matches!(slot.state, ModelSlotState::Failed(_)) {
                slot.state = ModelSlotState::Unloaded;
            }
            slot.last_frame = None;
        }
        self.target = None;
    }

    /// Non-blocking query for a rendered 3D frame at `slide_t`. Returns `None` while preparing,
    /// when unavailable, or if the GPU device was lost (caller keeps the stored still picture).
    pub fn frame_at(
        &mut self,
        slide_idx: usize,
        shape_id: ShapeId,
        slide_t: f64,
        width: u32,
        height: u32,
        reuse_last: bool,
    ) -> Option<Arc<Frame3d>> {
        if self.gpu.as_ref().is_none_or(|g| g.is_lost()) {
            self.release_all();
            return None;
        }
        let w = width.clamp(1, 2048);
        let h = height.clamp(1, 2048);

        let slot = self.slots.get_mut(&(slide_idx, shape_id))?;
        if reuse_last
            && let Some((lt, lw, lh, ref frame)) = slot.last_frame
            && (lt - slide_t).abs() < 1e-9
            && lw == w
            && lh == h
        {
            return frame.clone();
        }

        // Poll background preparation without ever blocking.
        if let ModelSlotState::Loading(rx) = &slot.state {
            match rx.try_recv() {
                Ok(Ok(prepared)) => slot.state = ModelSlotState::Ready(prepared),
                Ok(Err(e)) => {
                    slot.state = ModelSlotState::Failed(e);
                }
                Err(mpsc::TryRecvError::Disconnected) => {
                    slot.state = ModelSlotState::Failed("3D loader thread disconnected".into());
                }
                Err(mpsc::TryRecvError::Empty) => {}
            }
        }

        let gpu = Arc::clone(self.gpu.as_ref()?);
        let frame = match &slot.state {
            ModelSlotState::Ready(model) => {
                if self.target.as_ref().is_none_or(|t| t.width != w || t.height != h) {
                    self.target = Some(RenderTarget::new(&gpu, w, h));
                }
                let target = self.target.as_ref()?;
                render_model_frame(&gpu, model, target, slide_t).map(Arc::new)
            }
            _ => None,
        };

        if gpu.is_lost() {
            self.release_all();
            return None;
        }

        slot.last_frame = Some((slide_t, w, h, frame.clone()));
        frame
    }

    #[cfg(test)]
    pub fn debug_status(&self) -> String {
        let gpu_lost = self
            .gpu
            .as_ref()
            .and_then(|g| g.lost_reason.lock().ok().and_then(|r| r.clone()));
        let slots: Vec<String> = self
            .slots
            .iter()
            .map(|((sl, id), s)| {
                let st = match &s.state {
                    ModelSlotState::Unloaded => "unloaded".to_string(),
                    ModelSlotState::Loading(_) => "loading".to_string(),
                    ModelSlotState::Ready(_) => "ready".to_string(),
                    ModelSlotState::Failed(e) => format!("failed({e})"),
                };
                format!("slide={sl} id={} {st}", id.0)
            })
            .collect();
        format!("gpu_err={:?} gpu_lost={:?} slots=[{}]", self.gpu_error, gpu_lost, slots.join(", "))
    }

    #[cfg(test)]
    pub fn simulate_device_loss(&mut self) {
        if let Some(gpu) = &self.gpu {
            gpu.lost.store(true, Ordering::SeqCst);
        }
        self.release_all();
    }

    #[allow(dead_code)]
    pub fn gpu_error(&self) -> Option<&str> {
        self.gpu_error.as_deref()
    }
}

fn prepare_model(gpu: &GpuContext, spec: Model3dSpec) -> Result<PreparedModel, String> {
    let (doc, buffers, images) =
        gltf::import_slice(spec.glb_bytes.as_slice()).map_err(|e| format!("gltf import: {e}"))?;

    let mut nodes: Vec<NodeRest> = doc
        .nodes()
        .map(|n| {
            let (t, r, s) = n.transform().decomposed();
            NodeRest {
                translation: Vec3::from(t),
                rotation: Quat::from_xyzw(r[0], r[1], r[2], r[3]).normalize(),
                scale: Vec3::from(s),
                children: n.children().map(|c| c.index()).collect(),
                mesh: n.mesh().map(|m| m.index()),
                skin: n.skin().map(|sk| sk.index()),
            }
        })
        .collect();
    if nodes.is_empty() {
        return Err("glTF has no nodes".into());
    }

    let roots: Vec<usize> = doc
        .default_scene()
        .or_else(|| doc.scenes().next())
        .map(|sc| sc.nodes().map(|n| n.index()).collect())
        .unwrap_or_else(|| vec![0]);

    // Guard against cyclic node graphs.
    let n_nodes = nodes.len();
    for (i, n) in nodes.iter_mut().enumerate() {
        n.children.retain(|&c| c != i && c < n_nodes);
    }

    let skins: Vec<SkinData> = doc
        .skins()
        .map(|skin| {
            let joints: Vec<usize> = skin.joints().map(|j| j.index()).collect();
            let reader = skin.reader(|b| Some(&buffers[b.index()].0[..]));
            let mut inverse_bind: Vec<Mat4> = reader
                .read_inverse_bind_matrices()
                .map(|it| it.map(|m| Mat4::from_cols_array_2d(&m)).collect())
                .unwrap_or_default();
            inverse_bind.resize(joints.len(), Mat4::IDENTITY);
            SkinData { joints, inverse_bind }
        })
        .collect();

    let animations: Vec<ParsedAnim> = doc
        .animations()
        .map(|anim| {
            let mut duration = 0.0f32;
            let mut channels = Vec::new();
            for ch in anim.channels() {
                let target_node = ch.target().node().index();
                let interp = match ch.sampler().interpolation() {
                    gltf::animation::Interpolation::Linear => InterpMode::Linear,
                    gltf::animation::Interpolation::Step => InterpMode::Step,
                    gltf::animation::Interpolation::CubicSpline => InterpMode::CubicSpline,
                };
                let reader = ch.reader(|b| Some(&buffers[b.index()].0[..]));
                let Some(inputs) = reader.read_inputs() else { continue };
                let times: Vec<f32> = inputs.collect();
                if let Some(&last) = times.last() {
                    duration = duration.max(last);
                }
                let Some(outputs) = reader.read_outputs() else { continue };
                let values = match outputs {
                    gltf::animation::util::ReadOutputs::Translations(it) => {
                        ChannelValues::Translation(it.map(Vec3::from).collect())
                    }
                    gltf::animation::util::ReadOutputs::Rotations(it) => ChannelValues::Rotation(
                        it.into_f32()
                            .map(|q| Quat::from_xyzw(q[0], q[1], q[2], q[3]).normalize())
                            .collect(),
                    ),
                    gltf::animation::util::ReadOutputs::Scales(it) => {
                        ChannelValues::Scale(it.map(Vec3::from).collect())
                    }
                    gltf::animation::util::ReadOutputs::MorphTargetWeights(_) => continue,
                };
                if !times.is_empty() {
                    channels.push(AnimChannel {
                        node: target_node,
                        interp,
                        times,
                        values,
                    });
                }
            }
            ParsedAnim { duration, channels }
        })
        .collect();

    let mut gpu_bytes = 0u64;
    let mut tex_bytes = 0u64;

    // Upload decoded glTF images once (in linear and sRGB views as needed).
    let mut srgb_views: Vec<Option<wgpu::TextureView>> = vec![None; images.len()];
    let mut linear_views: Vec<Option<wgpu::TextureView>> = vec![None; images.len()];

    let mut get_tex_view = |img_idx: usize, srgb: bool| -> wgpu::TextureView {
        let slot = if srgb {
            &mut srgb_views[img_idx]
        } else {
            &mut linear_views[img_idx]
        };
        if let Some(v) = slot {
            return v.clone();
        }
        let img = &images[img_idx];
        let rgba = gltf_image_to_rgba8(img);
        let fmt = if srgb {
            wgpu::TextureFormat::Rgba8UnormSrgb
        } else {
            wgpu::TextureFormat::Rgba8Unorm
        };
        let tex = upload_rgba_texture(&gpu.device, &gpu.queue, img.width, img.height, &rgba, fmt);
        tex_bytes += (img.width as u64) * (img.height as u64) * 4;
        let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
        *slot = Some(view.clone());
        view
    };

    let mut materials = Vec::new();
    for mat in doc.materials() {
        let (diffuse_factor, spec_factor, gloss_factor, is_spec_gloss, diff_idx, sg_idx) =
            if let Some(sg) = mat.pbr_specular_glossiness() {
                (
                    sg.diffuse_factor(),
                    sg.specular_factor(),
                    sg.glossiness_factor(),
                    1.0f32,
                    sg.diffuse_texture().map(|t| t.texture().source().index()),
                    sg.specular_glossiness_texture()
                        .map(|t| t.texture().source().index()),
                )
            } else {
                let mr = mat.pbr_metallic_roughness();
                (
                    mr.base_color_factor(),
                    [mr.metallic_factor(), mr.roughness_factor(), 0.0],
                    1.0 - mr.roughness_factor(),
                    0.0f32,
                    mr.base_color_texture().map(|t| t.texture().source().index()),
                    mr.metallic_roughness_texture()
                        .map(|t| t.texture().source().index()),
                )
            };

        let norm_idx = mat.normal_texture().map(|t| t.texture().source().index());
        let norm_scale = mat.normal_texture().map_or(1.0, |t| t.scale());
        let occ_idx = mat.occlusion_texture().map(|t| t.texture().source().index());
        let occ_strength = mat.occlusion_texture().map_or(1.0, |t| t.strength());
        let alpha_cutoff = match mat.alpha_mode() {
            gltf::material::AlphaMode::Mask => mat.alpha_cutoff().unwrap_or(0.5),
            _ => -1.0,
        };

        let diff_view = diff_idx
            .map(|i| get_tex_view(i, true))
            .unwrap_or_else(|| gpu.white_tex_view.clone());
        let sg_view = sg_idx
            .map(|i| get_tex_view(i, false))
            .unwrap_or_else(|| gpu.white_tex_view.clone());
        let norm_view = norm_idx
            .map(|i| get_tex_view(i, false))
            .unwrap_or_else(|| gpu.flat_normal_view.clone());
        let occ_view = occ_idx
            .map(|i| get_tex_view(i, false))
            .unwrap_or_else(|| gpu.white_tex_view.clone());

        let mut u_bytes = Vec::with_capacity(64);
        push_f32s(&mut u_bytes, &diffuse_factor);
        push_f32s(&mut u_bytes, &[spec_factor[0], spec_factor[1], spec_factor[2], gloss_factor]);
        push_f32s(
            &mut u_bytes,
            &[
                is_spec_gloss,
                norm_scale,
                occ_strength,
                alpha_cutoff,
                if sg_idx.is_some() { 1.0 } else { 0.0 },
                if norm_idx.is_some() { 1.0 } else { 0.0 },
                if occ_idx.is_some() { 1.0 } else { 0.0 },
                0.0,
            ],
        );

        let mat_buf = create_buffer_with_data(
            &gpu.device,
            &gpu.queue,
            "3d-material-uniform",
            &u_bytes,
            wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        );
        gpu_bytes += u_bytes.len() as u64;

        let bind_group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("3d-material-bg"),
            layout: &gpu.material_bgl,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: mat_buf.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&diff_view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&sg_view) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&norm_view) },
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&occ_view) },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::Sampler(&gpu.sampler) },
            ],
        });
        materials.push(GpuMaterial {
            bind_group,
            double_sided: mat.double_sided(),
        });
    }
    drop(get_tex_view);
    gpu_bytes += tex_bytes;

    // Default material if a primitive has `material() == None`.
    if materials.is_empty() {
        let mut u_bytes = Vec::with_capacity(64);
        push_f32s(&mut u_bytes, &[1.0, 1.0, 1.0, 1.0]);
        push_f32s(&mut u_bytes, &[0.04, 0.04, 0.04, 0.5]);
        push_f32s(&mut u_bytes, &[1.0, 1.0, 1.0, -1.0, 0.0, 0.0, 0.0, 0.0]);
        let mat_buf = create_buffer_with_data(
            &gpu.device,
            &gpu.queue,
            "3d-default-mat",
            &u_bytes,
            wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        );
        gpu_bytes += u_bytes.len() as u64;
        let bind_group = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("3d-default-mat-bg"),
            layout: &gpu.material_bgl,
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: mat_buf.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&gpu.white_tex_view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&gpu.white_tex_view) },
                wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&gpu.flat_normal_view) },
                wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&gpu.white_tex_view) },
                wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::Sampler(&gpu.sampler) },
            ],
        });
        materials.push(GpuMaterial { bind_group, double_sided: true });
    }

    let mut meshes = Vec::new();
    for mesh in doc.meshes() {
        let mut prims = Vec::new();
        for prim in mesh.primitives() {
            if prim.mode() != gltf::mesh::Mode::Triangles {
                continue;
            }
            let reader = prim.reader(|b| Some(&buffers[b.index()].0[..]));
            let Some(positions): Option<Vec<[f32; 3]>> =
                reader.read_positions().map(|it| it.collect())
            else {
                continue;
            };
            let vcount = positions.len();
            if vcount == 0 {
                continue;
            }

            let indices: Vec<u32> = reader
                .read_indices()
                .map(|it| it.into_u32().collect())
                .unwrap_or_else(|| (0..vcount as u32).collect());
            if indices.is_empty() {
                continue;
            }

            let normals: Vec<[f32; 3]> = reader
                .read_normals()
                .map(|it| it.collect())
                .unwrap_or_else(|| compute_flat_normals(&positions, &indices));
            let tangents: Vec<[f32; 4]> = reader
                .read_tangents()
                .map(|it| it.collect())
                .unwrap_or_else(|| vec![[1.0, 0.0, 0.0, 1.0]; vcount]);
            let uvs: Vec<[f32; 2]> = reader
                .read_tex_coords(0)
                .map(|it| it.into_f32().collect())
                .unwrap_or_else(|| vec![[0.0, 0.0]; vcount]);
            let joints: Vec<[u32; 4]> = reader
                .read_joints(0)
                .map(|it| {
                    it.into_u16()
                        .map(|j| [j[0] as u32, j[1] as u32, j[2] as u32, j[3] as u32])
                        .collect()
                })
                .unwrap_or_else(|| vec![[0, 0, 0, 0]; vcount]);
            let weights: Vec<[f32; 4]> = reader
                .read_weights(0)
                .map(|it| {
                    it.into_f32()
                        .map(|w| {
                            let s = w[0] + w[1] + w[2] + w[3];
                            if s > 1e-6 {
                                [w[0] / s, w[1] / s, w[2] / s, w[3] / s]
                            } else {
                                [1.0, 0.0, 0.0, 0.0]
                            }
                        })
                        .collect()
                })
                .unwrap_or_else(|| vec![[1.0, 0.0, 0.0, 0.0]; vcount]);

            let mut vbytes = Vec::with_capacity(vcount * 80);
            for i in 0..vcount {
                push_f32s(&mut vbytes, &positions[i]);
                push_f32s(&mut vbytes, normals.get(i).unwrap_or(&[0.0, 0.0, 1.0]));
                push_f32s(&mut vbytes, tangents.get(i).unwrap_or(&[1.0, 0.0, 0.0, 1.0]));
                push_f32s(&mut vbytes, uvs.get(i).unwrap_or(&[0.0, 0.0]));
                for j in joints.get(i).unwrap_or(&[0, 0, 0, 0]) {
                    vbytes.extend_from_slice(&j.min(&(MAX_JOINTS as u32 - 1)).to_le_bytes());
                }
                push_f32s(&mut vbytes, weights.get(i).unwrap_or(&[1.0, 0.0, 0.0, 0.0]));
            }
            let mut ibytes = Vec::with_capacity(indices.len() * 4);
            for idx in &indices {
                ibytes.extend_from_slice(&idx.to_le_bytes());
            }

            let vertex_buf = create_buffer_with_data(
                &gpu.device,
                &gpu.queue,
                "3d-vb",
                &vbytes,
                wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
            );
            let index_buf = create_buffer_with_data(
                &gpu.device,
                &gpu.queue,
                "3d-ib",
                &ibytes,
                wgpu::BufferUsages::INDEX | wgpu::BufferUsages::COPY_DST,
            );
            gpu_bytes += (vbytes.len() + ibytes.len()) as u64;

            let material_idx = prim
                .material()
                .index()
                .unwrap_or(0)
                .min(materials.len() - 1);
            prims.push(GpuPrimitive {
                vertex_buf,
                index_buf,
                index_count: indices.len() as u32,
                material_idx,
            });
        }
        meshes.push(prims);
    }

    // Scene uniform buffer (432 bytes) + 256 joint matrices (16,384 bytes).
    let scene_buf_size = 432u64;
    let joints_buf_size = (MAX_JOINTS * 64) as u64;
    let scene_buf = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("3d-scene-uniform"),
        size: scene_buf_size,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let joints_buf = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("3d-joints-uniform"),
        size: joints_buf_size,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    gpu_bytes += scene_buf_size + joints_buf_size;

    let scene_bg = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("3d-scene-bg"),
        layout: &gpu.scene_bgl,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: scene_buf.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: joints_buf.as_entire_binding() },
        ],
    });

    Ok(PreparedModel {
        spec,
        nodes,
        roots,
        skins,
        animations,
        meshes,
        materials,
        scene_buf,
        joints_buf,
        scene_bg,
        gpu_bytes,
    })
}

fn render_model_frame(
    gpu: &GpuContext,
    model: &PreparedModel,
    target: &RenderTarget,
    slide_t: f64,
) -> Option<Frame3d> {
    if gpu.is_lost() {
        return None;
    }

    // Evaluate animation at `slide_t`.
    let n_nodes = model.nodes.len();
    let mut local_t: Vec<Vec3> = model.nodes.iter().map(|n| n.translation).collect();
    let mut local_r: Vec<Quat> = model.nodes.iter().map(|n| n.rotation).collect();
    let mut local_s: Vec<Vec3> = model.nodes.iter().map(|n| n.scale).collect();

    if let Some(anim_spec) = &model.spec.anim
        && anim_spec.autoplay
        && let Some(anim) = model.animations.get(anim_spec.anim_index).or_else(|| model.animations.first())
    {
        let dur = if anim_spec.duration_secs > 1e-4 {
            anim_spec.duration_secs
        } else {
            anim.duration as f64
        };
        let t_eval = if dur > 1e-4 {
            if anim_spec.loop_play {
                slide_t.rem_euclid(dur) as f32
            } else {
                slide_t.clamp(0.0, dur) as f32
            }
        } else {
            0.0
        };
        for ch in &anim.channels {
            if ch.node >= n_nodes {
                continue;
            }
            sample_channel(ch, t_eval, &mut local_t[ch.node], &mut local_r[ch.node], &mut local_s[ch.node]);
        }
    }

    let mut globals = vec![Mat4::IDENTITY; n_nodes];
    for &root in &model.roots {
        if root < n_nodes {
            compute_globals(
                &model.nodes,
                &local_t,
                &local_r,
                &local_s,
                root,
                Mat4::IDENTITY,
                &mut globals,
                0,
            );
        }
    }

    let am3d_world = model.spec.trans.matrix();
    let cam = &model.spec.camera;
    let aspect = (target.width as f32 / target.height.max(1) as f32).max(1e-3);
    let view = Mat4::look_at_rh(cam.pos, cam.look_at, cam.up.normalize_or_zero());
    let proj = if let Some(ortho_h) = cam.ortho_sz {
        let half_h = (ortho_h * 0.5).max(1e-3);
        let half_w = half_h * aspect;
        Mat4::orthographic_rh(-half_w, half_w, -half_h, half_h, 0.01, 100.0)
    } else {
        // PowerPoint `am3d:objViewport` sets the square viewport size onto which `fov` projects;
        // the shape box `(cx, cy)` scales the visible vertical/horizontal frustum linearly.
        let eff_fov_y = if let Some(vp) = model.spec.obj_viewport_m
            && vp > 1e-6
            && model.spec.shape_ext_m.1 > 1e-6
        {
            2.0 * ((cam.fov_y_rad * 0.5).tan() * (model.spec.shape_ext_m.1 / vp)).atan()
        } else {
            cam.fov_y_rad
        };
        Mat4::perspective_rh(eff_fov_y.clamp(0.05, 2.8), aspect, 0.02, 50.0)
    };
    let view_proj = proj * view;

    // Collect draw calls (nodes with meshes).
    let mut draws: Vec<(usize, Option<usize>, Mat4)> = Vec::new();
    for (idx, n) in model.nodes.iter().enumerate() {
        if let Some(m_idx) = n.mesh {
            draws.push((m_idx, n.skin, am3d_world * globals[idx]));
        }
    }
    if draws.is_empty() {
        return None;
    }

    let mut encoder = gpu
        .device
        .create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("3d-enc") });

    // Prepare joint matrices for the primary draw (for multi-mesh scenes, upload per draw via
    // sequential passes if distinct skins exist; for single-mesh or shared skin, one pass!).
    let mut joint_bytes = vec![0u8; MAX_JOINTS * 64];
    for i in 0..MAX_JOINTS {
        let cols = Mat4::IDENTITY.to_cols_array();
        for (k, f) in cols.iter().enumerate() {
            joint_bytes[i * 64 + k * 4..i * 64 + k * 4 + 4].copy_from_slice(&f.to_le_bytes());
        }
    }

    let (_, first_skin, first_world) = draws[0];
    if let Some(skin_idx) = first_skin
        && let Some(skin) = model.skins.get(skin_idx)
    {
        for (j_i, (&joint_node, &inv_bind)) in skin
            .joints
            .iter()
            .zip(&skin.inverse_bind)
            .take(MAX_JOINTS)
            .enumerate()
        {
            let m = am3d_world * globals[joint_node] * inv_bind;
            let cols = m.to_cols_array();
            for (k, f) in cols.iter().enumerate() {
                joint_bytes[j_i * 64 + k * 4..j_i * 64 + k * 4 + 4].copy_from_slice(&f.to_le_bytes());
            }
        }
    } else {
        let cols = first_world.to_cols_array();
        for (k, f) in cols.iter().enumerate() {
            joint_bytes[k * 4..k * 4 + 4].copy_from_slice(&f.to_le_bytes());
        }
    }
    gpu.queue.write_buffer(&model.joints_buf, 0, &joint_bytes);

    // Pack scene uniform (432 bytes).
    let scene_bytes = pack_scene_uniform(
        view_proj,
        first_world,
        cam.pos,
        &model.spec.ambient,
        &model.spec.lights,
        first_skin.is_some(),
    );
    gpu.queue.write_buffer(&model.scene_buf, 0, &scene_bytes);

    {
        let (color_view, resolve_target) = match &target.msaa_view {
            Some(msaa) => (msaa, Some(&target.resolve_view)),
            None => (&target.resolve_view, None),
        };
        let mut rpass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("3d-pass"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: color_view,
                depth_slice: None,
                resolve_target,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &target.depth_view,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Clear(1.0),
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });

        rpass.set_bind_group(0, &model.scene_bg, &[]);
        for &(mesh_idx, _, _) in &draws {
            if let Some(prims) = model.meshes.get(mesh_idx) {
                for prim in prims {
                    let mat = &model.materials[prim.material_idx];
                    let pipe = if mat.double_sided {
                        &gpu.pipeline_double_sided
                    } else {
                        &gpu.pipeline_opaque
                    };
                    rpass.set_pipeline(pipe);
                    rpass.set_bind_group(1, &mat.bind_group, &[]);
                    rpass.set_vertex_buffer(0, prim.vertex_buf.slice(..));
                    rpass.set_index_buffer(prim.index_buf.slice(..), wgpu::IndexFormat::Uint32);
                    rpass.draw_indexed(0..prim.index_count, 0, 0..1);
                }
            }
        }
    }

    encoder.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture: &target.resolve_tex,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &target.readback,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(target.bytes_per_row),
                rows_per_image: Some(target.height),
            },
        },
        wgpu::Extent3d {
            width: target.width,
            height: target.height,
            depth_or_array_layers: 1,
        },
    );

    gpu.queue.submit(Some(encoder.finish()));

    let slice = target.readback.slice(..);
    let (tx, rx) = mpsc::sync_channel(1);
    slice.map_async(wgpu::MapMode::Read, move |res| {
        let _ = tx.send(res);
    });
    if gpu.device.poll(wgpu::PollType::wait_indefinitely()).is_err() {
        return None;
    }
    if rx.recv().ok()?.is_err() {
        return None;
    }

    let rgba = {
        let Ok(mapped) = slice.get_mapped_range() else {
            target.readback.unmap();
            return None;
        };
        let row_bytes = (target.width * 4) as usize;
        let stride = target.bytes_per_row as usize;
        let mut out = vec![0u8; row_bytes * target.height as usize];
        for y in 0..target.height as usize {
            out[y * row_bytes..(y + 1) * row_bytes]
                .copy_from_slice(&mapped[y * stride..y * stride + row_bytes]);
        }
        out
    };
    target.readback.unmap();

    Some(Frame3d {
        width: target.width,
        height: target.height,
        rgba,
    })
}

fn pack_scene_uniform(
    view_proj: Mat4,
    model_mat: Mat4,
    cam_pos: Vec3,
    ambient: &AmbientSpec,
    lights: &[PointLightSpec],
    skinned: bool,
) -> Vec<u8> {
    // Layout (matches WGSL SceneUniform):
    // 0..64:   view_proj (mat4x4<f32>)
    // 64..128: model_mat (mat4x4<f32>)
    // 128..144: cam_pos.xyz, is_skinned (vec4<f32>)
    // 144..160: ambient_color.rgb, ambient_illuminance (vec4<f32>)
    // 160..176: light_count (f32), pad (vec3<f32>)
    // 176..432: 8 lights * 32 bytes each: (pos.xyz, intensity), (color.rgb, 0.0)
    let mut out = Vec::with_capacity(432);
    push_f32s(&mut out, &view_proj.to_cols_array());
    push_f32s(&mut out, &model_mat.to_cols_array());
    push_f32s(&mut out, &[cam_pos.x, cam_pos.y, cam_pos.z, if skinned { 1.0 } else { 0.0 }]);
    push_f32s(
        &mut out,
        &[ambient.color.x, ambient.color.y, ambient.color.z, ambient.illuminance],
    );
    let count = lights.len().min(MAX_LIGHTS);
    push_f32s(&mut out, &[count as f32, 0.0, 0.0, 0.0]);
    for i in 0..MAX_LIGHTS {
        if let Some(l) = lights.get(i) {
            push_f32s(&mut out, &[l.pos.x, l.pos.y, l.pos.z, l.intensity]);
            push_f32s(&mut out, &[l.color.x, l.color.y, l.color.z, 0.0]);
        } else {
            push_f32s(&mut out, &[0.0; 8]);
        }
    }
    debug_assert_eq!(out.len(), 432);
    out
}

fn compute_globals(
    nodes: &[NodeRest],
    t: &[Vec3],
    r: &[Quat],
    s: &[Vec3],
    idx: usize,
    parent: Mat4,
    out: &mut [Mat4],
    depth: usize,
) {
    if depth > 64 {
        return;
    }
    let local = Mat4::from_scale_rotation_translation(s[idx], r[idx], t[idx]);
    let world = parent * local;
    out[idx] = world;
    for &child in &nodes[idx].children {
        compute_globals(nodes, t, r, s, child, world, out, depth + 1);
    }
}

fn sample_channel(
    ch: &AnimChannel,
    t: f32,
    out_t: &mut Vec3,
    out_r: &mut Quat,
    out_s: &mut Vec3,
) {
    let times = &ch.times;
    if times.is_empty() {
        return;
    }
    let n = times.len();
    let (i0, i1, alpha) = if t <= times[0] || n == 1 {
        (0, 0, 0.0f32)
    } else if t >= times[n - 1] {
        (n - 1, n - 1, 0.0f32)
    } else {
        let hi = times.partition_point(|&k| k <= t).clamp(1, n - 1);
        let lo = hi - 1;
        let span = (times[hi] - times[lo]).max(1e-7);
        (lo, hi, ((t - times[lo]) / span).clamp(0.0, 1.0))
    };

    let idx_of = |i: usize| match ch.interp {
        InterpMode::CubicSpline => i * 3 + 1,
        _ => i,
    };

    match &ch.values {
        ChannelValues::Translation(vals) => {
            let Some(&a) = vals.get(idx_of(i0)) else { return };
            let Some(&b) = vals.get(idx_of(i1)) else { *out_t = a; return };
            *out_t = match ch.interp {
                InterpMode::Step => a,
                _ => a.lerp(b, alpha),
            };
        }
        ChannelValues::Rotation(vals) => {
            let Some(&a) = vals.get(idx_of(i0)) else { return };
            let Some(&b) = vals.get(idx_of(i1)) else { *out_r = a; return };
            *out_r = match ch.interp {
                InterpMode::Step => a,
                _ => a.slerp(b, alpha).normalize(),
            };
        }
        ChannelValues::Scale(vals) => {
            let Some(&a) = vals.get(idx_of(i0)) else { return };
            let Some(&b) = vals.get(idx_of(i1)) else { *out_s = a; return };
            *out_s = match ch.interp {
                InterpMode::Step => a,
                _ => a.lerp(b, alpha),
            };
        }
    }
}

fn gltf_image_to_rgba8(img: &gltf::image::Data) -> Vec<u8> {
    let px = (img.width as usize) * (img.height as usize);
    match img.format {
        gltf::image::Format::R8G8B8A8 => img.pixels.clone(),
        gltf::image::Format::R8G8B8 => {
            let mut out = Vec::with_capacity(px * 4);
            for rgb in img.pixels.chunks_exact(3) {
                out.extend_from_slice(&[rgb[0], rgb[1], rgb[2], 255]);
            }
            out
        }
        gltf::image::Format::R8G8 => {
            let mut out = Vec::with_capacity(px * 4);
            for rg in img.pixels.chunks_exact(2) {
                out.extend_from_slice(&[rg[0], rg[1], 0, 255]);
            }
            out
        }
        gltf::image::Format::R8 => {
            let mut out = Vec::with_capacity(px * 4);
            for &r in &img.pixels {
                out.extend_from_slice(&[r, r, r, 255]);
            }
            out
        }
        gltf::image::Format::R16G16B16A16 => {
            let mut out = Vec::with_capacity(px * 4);
            for c in img.pixels.chunks_exact(8) {
                out.push(c[1]);
                out.push(c[3]);
                out.push(c[5]);
                out.push(c[7]);
            }
            out
        }
        gltf::image::Format::R16G16B16 => {
            let mut out = Vec::with_capacity(px * 4);
            for c in img.pixels.chunks_exact(6) {
                out.push(c[1]);
                out.push(c[3]);
                out.push(c[5]);
                out.push(255);
            }
            out
        }
        gltf::image::Format::R16 => {
            let mut out = Vec::with_capacity(px * 4);
            for c in img.pixels.chunks_exact(2) {
                out.extend_from_slice(&[c[1], c[1], c[1], 255]);
            }
            out
        }
        gltf::image::Format::R16G16 => {
            let mut out = Vec::with_capacity(px * 4);
            for c in img.pixels.chunks_exact(4) {
                out.extend_from_slice(&[c[1], c[3], 0, 255]);
            }
            out
        }
        _ => vec![255u8; px * 4],
    }
}

fn compute_flat_normals(positions: &[[f32; 3]], indices: &[u32]) -> Vec<[f32; 3]> {
    let mut accum = vec![Vec3::ZERO; positions.len()];
    for tri in indices.chunks_exact(3) {
        let (i0, i1, i2) = (tri[0] as usize, tri[1] as usize, tri[2] as usize);
        if i0 < positions.len() && i1 < positions.len() && i2 < positions.len() {
            let p0 = Vec3::from(positions[i0]);
            let p1 = Vec3::from(positions[i1]);
            let p2 = Vec3::from(positions[i2]);
            let n = (p1 - p0).cross(p2 - p0);
            accum[i0] += n;
            accum[i1] += n;
            accum[i2] += n;
        }
    }
    accum
        .into_iter()
        .map(|n| n.normalize_or(Vec3::Z).to_array())
        .collect()
}

fn upload_rgba_texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    width: u32,
    height: u32,
    rgba: &[u8],
    format: wgpu::TextureFormat,
) -> wgpu::Texture {
    let w = width.max(1);
    let h = height.max(1);
    let tex = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("3d-tex"),
        size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &tex,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        rgba,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(w * 4),
            rows_per_image: Some(h),
        },
        wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
    );
    tex
}

fn create_buffer_with_data(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    label: &str,
    data: &[u8],
    usage: wgpu::BufferUsages,
) -> wgpu::Buffer {
    let size = (data.len() as u64).max(4).div_ceil(4) * 4;
    let buf = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size,
        usage,
        mapped_at_creation: false,
    });
    if !data.is_empty() {
        queue.write_buffer(&buf, 0, data);
    }
    buf
}

fn push_f32s(out: &mut Vec<u8>, vals: &[f32]) {
    for &v in vals {
        out.extend_from_slice(&v.to_le_bytes());
    }
}

// ---------- OOXML am3d:model3d extraction ----------

fn extract_slide_models(bytes: &[u8]) -> Vec<Model3dSpec> {
    let mut out = Vec::new();
    let limits = craft_opc::Limits::new(20_000, 128 << 20, 512 << 20);
    let Ok(mut pkg) = craft_opc::LazyPackage::open(bytes, &limits) else {
        return out;
    };
    let root_rels = pkg.rels("").unwrap_or_default();
    let pres_path = root_rels
        .first("officeDocument")
        .map(|r| r.target.clone())
        .unwrap_or_else(|| "ppt/presentation.xml".into());
    let Ok(Some(pres_bytes)) = pkg.read_limited(&pres_path, 16 << 20) else {
        return out;
    };
    let Ok(pres_doc) = deckcraft_pptx::parse_xml(&pres_bytes) else {
        return out;
    };
    let pres_rels = pkg.rels(&pres_path).unwrap_or_default();
    let Some(list) = pres_doc.root.child("sldIdLst") else {
        return out;
    };

    for (slide_idx, sld_id) in list.children_named("sldId").enumerate() {
        let Some(rid) = sld_id.attr("r:id").or_else(|| sld_id.attr("id")) else { continue };
        let Some(target) = pres_rels.target(rid).map(str::to_string) else { continue };
        let Ok(Some(slide_bytes)) = pkg.read_limited(&target, 16 << 20) else { continue };
        let Ok(slide_doc) = deckcraft_pptx::parse_xml(&slide_bytes) else { continue };
        let slide_rels = pkg.rels(&target).unwrap_or_default();

        let auto_shapes = collect_auto_embedded_anim_shapes(&slide_doc.root);
        let mut frames = Vec::new();
        collect_model3d_frames(&slide_doc.root, &mut frames, 0);

        for (shape_id, ext_emu, model_el) in frames {
            let Some(embed_rid) = model_el.attr("r:embed").or_else(|| model_el.attr("embed")) else {
                continue;
            };
            let Some(glb_path) = slide_rels.target(embed_rid).map(str::to_string) else {
                continue;
            };
            let Ok(Some(glb_bytes)) = pkg.read_limited(&glb_path, 128 << 20) else {
                continue;
            };

            let camera = parse_camera(model_el);
            let trans = parse_trans(model_el);
            let obj_viewport_m = find_descendant(model_el, "objViewport", 0)
                .and_then(|v| v.attr("viewportSz"))
                .and_then(|s| s.parse::<f64>().ok())
                .map(|emu| (emu / EMU_PER_METER) as f32);
            let ambient = parse_ambient(model_el);
            let lights = parse_point_lights(model_el);
            let anim = parse_embed_anim(model_el, auto_shapes.contains(&shape_id));

            out.push(Model3dSpec {
                slide_idx,
                shape_id: ShapeId(shape_id),
                shape_ext_m: (
                    (ext_emu.0 / EMU_PER_METER) as f32,
                    (ext_emu.1 / EMU_PER_METER) as f32,
                ),
                obj_viewport_m,
                camera,
                trans,
                ambient,
                lights,
                anim,
                glb_bytes: Arc::new(glb_bytes),
            });
        }
    }
    out
}

fn collect_model3d_frames<'a>(
    el: &'a deckcraft_pptx::XmlEl,
    out: &mut Vec<(u32, (f64, f64), &'a deckcraft_pptx::XmlEl)>,
    depth: usize,
) {
    if depth > 64 {
        return;
    }
    if el.local() == "graphicFrame"
        && let Some(model_el) = find_descendant(el, "model3d", 0)
    {
        let id = find_descendant(el, "cNvPr", 0)
            .and_then(|n| n.attr("id"))
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(0);
        let ext = find_descendant(el, "xfrm", 0)
            .and_then(|x| x.child("ext"))
            .or_else(|| find_descendant(model_el, "ext", 0))
            .map(|e| {
                let cx = e.attr("cx").and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
                let cy = e.attr("cy").and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
                (cx, cy)
            })
            .unwrap_or((0.0, 0.0));
        if id > 0 {
            out.push((id, ext, model_el));
        }
        return;
    }
    for child in el.elements() {
        collect_model3d_frames(child, out, depth + 1);
    }
}

fn parse_camera(model_el: &deckcraft_pptx::XmlEl) -> CameraSpec {
    let mut cam = CameraSpec {
        pos: Vec3::new(0.0, 0.0, 1.5),
        up: Vec3::Y,
        look_at: Vec3::ZERO,
        fov_y_rad: 45.0f32.to_radians(),
        ortho_sz: None,
    };
    let Some(cel) = find_descendant(model_el, "camera", 0) else {
        return cam;
    };
    if let Some(p) = cel.child("pos") {
        cam.pos = Vec3::new(
            attr_emu_m(p, "x"),
            attr_emu_m(p, "y"),
            attr_emu_m(p, "z"),
        );
    }
    if let Some(u) = cel.child("up") {
        let v = Vec3::new(
            attr_emu_m(u, "dx"),
            attr_emu_m(u, "dy"),
            attr_emu_m(u, "dz"),
        );
        if v.length_squared() > 1e-8 {
            cam.up = v.normalize();
        }
    }
    if let Some(la) = cel.child("lookAt") {
        cam.look_at = Vec3::new(
            attr_emu_m(la, "x"),
            attr_emu_m(la, "y"),
            attr_emu_m(la, "z"),
        );
    }
    if let Some(persp) = cel.child("perspective")
        && let Some(fov) = persp.attr("fov").and_then(|s| s.parse::<f64>().ok())
    {
        cam.fov_y_rad = ((fov / 60_000.0).to_radians()) as f32;
    }
    if let Some(ortho) = cel.child("orthographic")
        && let Some(sz) = ortho.attr("sz").and_then(|s| s.parse::<f64>().ok())
    {
        cam.ortho_sz = Some((sz / EMU_PER_METER) as f32);
    }
    cam
}

fn parse_trans(model_el: &deckcraft_pptx::XmlEl) -> TransSpec {
    let mut tr = TransSpec {
        meter_per_model_unit: 1.0,
        pre_trans: Vec3::ZERO,
        scale: Vec3::ONE,
        rot_rad: Vec3::ZERO,
        post_trans: Vec3::ZERO,
    };
    let Some(tel) = find_descendant(model_el, "trans", 0) else {
        return tr;
    };
    if let Some(m) = tel.child("meterPerModelUnit") {
        tr.meter_per_model_unit = attr_ratio(m, 1.0);
    }
    if let Some(pt) = tel.child("preTrans") {
        tr.pre_trans = Vec3::new(
            attr_emu_m(pt, "dx"),
            attr_emu_m(pt, "dy"),
            attr_emu_m(pt, "dz"),
        );
    }
    if let Some(sc) = tel.child("scale") {
        tr.scale = Vec3::new(
            sc.child("sx").map_or(1.0, |e| attr_ratio(e, 1.0)),
            sc.child("sy").map_or(1.0, |e| attr_ratio(e, 1.0)),
            sc.child("sz").map_or(1.0, |e| attr_ratio(e, 1.0)),
        );
    }
    if let Some(rot) = tel.child("rot") {
        let deg60k = |k: &str| {
            rot.attr(k)
                .and_then(|s| s.parse::<f64>().ok())
                .map_or(0.0, |v| (v / 60_000.0).to_radians() as f32)
        };
        tr.rot_rad = Vec3::new(deg60k("ax"), deg60k("ay"), deg60k("az"));
    }
    if let Some(pt) = tel.child("postTrans") {
        tr.post_trans = Vec3::new(
            attr_emu_m(pt, "dx"),
            attr_emu_m(pt, "dy"),
            attr_emu_m(pt, "dz"),
        );
    }
    tr
}

fn parse_ambient(model_el: &deckcraft_pptx::XmlEl) -> AmbientSpec {
    let mut amb = AmbientSpec {
        color: Vec3::splat(0.5),
        illuminance: 0.5,
    };
    if let Some(ael) = find_descendant(model_el, "ambientLight", 0) {
        if let Some(c) = parse_am3d_color(ael) {
            amb.color = c;
        }
        if let Some(il) = ael.child("illuminance") {
            amb.illuminance = attr_ratio(il, 0.5);
        }
    }
    amb
}

fn parse_point_lights(model_el: &deckcraft_pptx::XmlEl) -> Vec<PointLightSpec> {
    let mut lights = Vec::new();
    for child in model_el.elements() {
        if child.local() == "ptLight" {
            let color = parse_am3d_color(child).unwrap_or(Vec3::ONE);
            let intensity = child
                .child("intensity")
                .map_or(1.0, |e| attr_ratio(e, 1.0));
            let pos = child.child("pos").map_or(Vec3::new(1.0, 2.0, 2.0), |p| {
                Vec3::new(attr_emu_m(p, "x"), attr_emu_m(p, "y"), attr_emu_m(p, "z"))
            });
            lights.push(PointLightSpec { pos, color, intensity });
        }
    }
    lights
}

fn parse_am3d_color(parent: &deckcraft_pptx::XmlEl) -> Option<Vec3> {
    if let Some(sc) = find_descendant(parent, "scrgbClr", 0) {
        let r = sc.attr("r").and_then(|s| s.parse::<f32>().ok()).unwrap_or(100_000.0) / 100_000.0;
        let g = sc.attr("g").and_then(|s| s.parse::<f32>().ok()).unwrap_or(100_000.0) / 100_000.0;
        let b = sc.attr("b").and_then(|s| s.parse::<f32>().ok()).unwrap_or(100_000.0) / 100_000.0;
        return Some(Vec3::new(r, g, b));
    }
    if let Some(sr) = find_descendant(parent, "srgbClr", 0)
        && let Some(hex) = sr.attr("val")
        && hex.len() == 6
        && let Ok(v) = u32::from_str_radix(hex, 16)
    {
        let srgb_to_lin = |c: u32| ((c as f32) / 255.0).powf(2.2);
        return Some(Vec3::new(
            srgb_to_lin((v >> 16) & 0xff),
            srgb_to_lin((v >> 8) & 0xff),
            srgb_to_lin(v & 0xff),
        ));
    }
    None
}

fn parse_embed_anim(model_el: &deckcraft_pptx::XmlEl, timing_auto: bool) -> Option<EmbedAnimSpec> {
    let anim = find_descendant(model_el, "embedAnim", 0)?;
    let anim_index = anim
        .attr("animId")
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);
    let pr = anim.child("animPr");
    let duration_secs = pr
        .and_then(|p| p.attr("length"))
        .and_then(|s| s.parse::<f64>().ok())
        .map(|ms| ms / 1000.0)
        .unwrap_or(0.0);
    let loop_play = pr
        .and_then(|p| p.attr("count"))
        .is_none_or(|c| c == "indefinite");
    Some(EmbedAnimSpec {
        anim_index,
        duration_secs,
        loop_play,
        // PowerPoint auto-plays `a3danim:embedAnim` on slide entry when `withEffect`/`onBegin`
        // is present, or when no explicit click trigger gates it.
        autoplay: timing_auto || pr.is_some(),
    })
}

fn collect_auto_embedded_anim_shapes(root: &deckcraft_pptx::XmlEl) -> std::collections::HashSet<u32> {
    let mut out = std::collections::HashSet::new();
    fn walk(el: &deckcraft_pptx::XmlEl, out: &mut std::collections::HashSet<u32>, depth: usize) {
        if depth > 64 {
            return;
        }
        if el.local() == "cTn"
            && el.attr("nodeType").is_some_and(|nt| nt == "withEffect" || nt == "afterEffect")
            && el.to_xml().contains("embedded")
            && let Some(tgt) = find_descendant(el, "spTgt", 0)
            && let Some(id) = tgt.attr("spid").and_then(|s| s.parse::<u32>().ok())
        {
            out.insert(id);
        }
        for c in el.elements() {
            walk(c, out, depth + 1);
        }
    }
    walk(root, &mut out, 0);
    out
}

fn find_descendant<'a>(
    el: &'a deckcraft_pptx::XmlEl,
    local_name: &str,
    depth: usize,
) -> Option<&'a deckcraft_pptx::XmlEl> {
    if depth > 64 {
        return None;
    }
    for c in el.elements() {
        if c.local() == local_name {
            return Some(c);
        }
        if let Some(found) = find_descendant(c, local_name, depth + 1) {
            return Some(found);
        }
    }
    None
}

fn attr_emu_m(el: &deckcraft_pptx::XmlEl, name: &str) -> f32 {
    el.attr(name)
        .and_then(|s| s.parse::<f64>().ok())
        .map_or(0.0, |emu| (emu / EMU_PER_METER) as f32)
}

fn attr_ratio(el: &deckcraft_pptx::XmlEl, default: f32) -> f32 {
    let n = el.attr("n").and_then(|s| s.parse::<f64>().ok());
    let d = el.attr("d").and_then(|s| s.parse::<f64>().ok());
    match (n, d) {
        (Some(n), Some(d)) if d.abs() > 1e-9 => (n / d) as f32,
        _ => default,
    }
}

// ---------- minimal stdlib future executor (no extra crate) ----------

struct ThreadWaker(std::thread::Thread);

impl Wake for ThreadWaker {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
    fn wake_by_ref(self: &Arc<Self>) {
        self.0.unpark();
    }
}

fn block_on<F: Future>(fut: F) -> F::Output {
    let mut fut = std::pin::pin!(fut);
    let waker = Waker::from(Arc::new(ThreadWaker(std::thread::current())));
    let mut cx = Context::from_waker(&waker);
    loop {
        match Pin::as_mut(&mut fut).poll(&mut cx) {
            Poll::Ready(val) => return val,
            Poll::Pending => std::thread::park(),
        }
    }
}

const SHADER_WGSL: &str = r#"
struct PointLight {
    pos_intensity: vec4<f32>,
    color_pad: vec4<f32>,
};

struct SceneUniform {
    view_proj: mat4x4<f32>,
    model_mat: mat4x4<f32>,
    cam_pos_skinned: vec4<f32>,
    ambient_color_illum: vec4<f32>,
    light_count_pad: vec4<f32>,
    lights: array<PointLight, 8>,
};

struct JointsUniform {
    mats: array<mat4x4<f32>, 256>,
};

struct MaterialUniform {
    diffuse_factor: vec4<f32>,
    spec_gloss_factor: vec4<f32>,
    // x: is_spec_gloss, y: normal_scale, z: ao_strength, w: alpha_cutoff
    flags0: vec4<f32>,
    // x: has_sg_tex, y: has_norm_tex, z: has_occ_tex, w: pad
    flags1: vec4<f32>,
};

@group(0) @binding(0) var<uniform> scene: SceneUniform;
@group(0) @binding(1) var<uniform> joints: JointsUniform;

@group(1) @binding(0) var<uniform> mat: MaterialUniform;
@group(1) @binding(1) var t_diffuse: texture_2d<f32>;
@group(1) @binding(2) var t_spec_gloss: texture_2d<f32>;
@group(1) @binding(3) var t_normal: texture_2d<f32>;
@group(1) @binding(4) var t_occlusion: texture_2d<f32>;
@group(1) @binding(5) var s_linear: sampler;

struct VsIn {
    @location(0) pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) tangent: vec4<f32>,
    @location(3) uv: vec2<f32>,
    @location(4) joints: vec4<u32>,
    @location(5) weights: vec4<f32>,
};

struct VsOut {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) tangent: vec4<f32>,
    @location(3) uv: vec2<f32>,
};

@vertex
fn vs_main(in: VsIn) -> VsOut {
    var skin_mat: mat4x4<f32>;
    if (scene.cam_pos_skinned.w > 0.5) {
        skin_mat = joints.mats[in.joints.x] * in.weights.x
                 + joints.mats[in.joints.y] * in.weights.y
                 + joints.mats[in.joints.z] * in.weights.z
                 + joints.mats[in.joints.w] * in.weights.w;
    } else {
        skin_mat = scene.model_mat;
    }

    let world_p = (skin_mat * vec4<f32>(in.pos, 1.0)).xyz;
    let rot_m = mat3x3<f32>(skin_mat[0].xyz, skin_mat[1].xyz, skin_mat[2].xyz);
    let n_raw = rot_m * in.normal;
    let n = select(vec3<f32>(0.0, 0.0, 1.0), normalize(n_raw), length(n_raw) > 1e-6);
    let t_raw = rot_m * in.tangent.xyz;
    let t = select(vec3<f32>(1.0, 0.0, 0.0), normalize(t_raw), length(t_raw) > 1e-6);

    var out: VsOut;
    out.clip_pos = scene.view_proj * vec4<f32>(world_p, 1.0);
    out.world_pos = world_p;
    out.normal = n;
    out.tangent = vec4<f32>(t, in.tangent.w);
    out.uv = in.uv;
    return out;
}

const PI: f32 = 3.14159265359;

fn d_ggx(ndoth: f32, a2: f32) -> f32 {
    let denom = ndoth * ndoth * (a2 - 1.0) + 1.0;
    return a2 / max(PI * denom * denom, 1e-5);
}

fn g_schlick(ndotx: f32, k: f32) -> f32 {
    return ndotx / max(ndotx * (1.0 - k) + k, 1e-5);
}

fn fresnel_schlick(cos_theta: f32, f0: vec3<f32>) -> vec3<f32> {
    let p = pow(clamp(1.0 - cos_theta, 0.0, 1.0), 5.0);
    return f0 + (vec3<f32>(1.0) - f0) * p;
}

@fragment
fn fs_main(in: VsOut, @builtin(front_facing) front_facing: bool) -> @location(0) vec4<f32> {
    // Sample all textures unconditionally in uniform control flow (before any discard/branch)
    // to satisfy WGSL uniformity analysis across all backends.
    let diff_sample = textureSample(t_diffuse, s_linear, in.uv);
    let sg_sample = textureSample(t_spec_gloss, s_linear, in.uv);
    let norm_sample = textureSample(t_normal, s_linear, in.uv);
    let occ_sample = textureSample(t_occlusion, s_linear, in.uv);

    let diffuse = diff_sample * mat.diffuse_factor;
    if (mat.flags0.w >= 0.0 && diffuse.a < mat.flags0.w) {
        discard;
    }

    var n = normalize(in.normal);
    if (!front_facing) {
        n = -n;
    }
    if (mat.flags1.y > 0.5) {
        let t_raw = in.tangent.xyz - n * dot(n, in.tangent.xyz);
        let t_len = length(t_raw);
        if (t_len > 1e-4) {
            let t = t_raw / t_len;
            let b = cross(n, t) * in.tangent.w;
            let nm = norm_sample.xyz * 2.0 - vec3<f32>(1.0);
            let n_ts = normalize(vec3<f32>(nm.x * mat.flags0.y, nm.y * mat.flags0.y, nm.z));
            n = normalize(t * n_ts.x + b * n_ts.y + n * n_ts.z);
        }
    }

    var c_diff: vec3<f32>;
    var f0: vec3<f32>;
    var roughness: f32;

    if (mat.flags0.x > 0.5) {
        // KHR_materials_pbrSpecularGlossiness: RGB specular is sRGB, A glossiness is linear.
        var spec = mat.spec_gloss_factor.rgb;
        var gloss = mat.spec_gloss_factor.a;
        if (mat.flags1.x > 0.5) {
            spec = spec * pow(max(sg_sample.rgb, vec3<f32>(0.0)), vec3<f32>(2.2));
            gloss = gloss * sg_sample.a;
        }
        let max_spec = max(spec.r, max(spec.g, spec.b));
        c_diff = diffuse.rgb * max(1.0 - max_spec, 0.0);
        f0 = spec;
        roughness = clamp(1.0 - gloss, 0.04, 1.0);
    } else {
        var metallic = mat.spec_gloss_factor.x;
        roughness = mat.spec_gloss_factor.y;
        if (mat.flags1.x > 0.5) {
            roughness = roughness * sg_sample.g;
            metallic = metallic * sg_sample.b;
        }
        roughness = clamp(roughness, 0.04, 1.0);
        c_diff = diffuse.rgb * (1.0 - metallic);
        f0 = mix(vec3<f32>(0.04), diffuse.rgb, metallic);
    }

    var ao = 1.0;
    if (mat.flags1.z > 0.5) {
        ao = mix(1.0, occ_sample.r, mat.flags0.z);
    }

    let v = normalize(scene.cam_pos_skinned.xyz - in.world_pos);
    let ndotv = max(dot(n, v), 1e-4);
    let a = roughness * roughness;
    let a2 = a * a;
    let k = ((roughness + 1.0) * (roughness + 1.0)) / 8.0;

    var lo = vec3<f32>(0.0);
    let n_lights = i32(scene.light_count_pad.x + 0.5);
    for (var i: i32 = 0; i < n_lights; i = i + 1) {
        let lp = scene.lights[i].pos_intensity.xyz;
        let lint = scene.lights[i].pos_intensity.w;
        let lcol = scene.lights[i].color_pad.rgb;
        let to_l = lp - in.world_pos;
        let dist2 = max(dot(to_l, to_l), 1e-4);
        let l = normalize(to_l);
        let ndotl = max(dot(n, l), 0.0);
        if (ndotl > 0.0) {
            let h = normalize(v + l);
            let ndoth = max(dot(n, h), 0.0);
            let vdoth = max(dot(v, h), 0.0);
            let d = d_ggx(ndoth, a2);
            let g = g_schlick(ndotv, k) * g_schlick(ndotl, k);
            let f = fresnel_schlick(vdoth, f0);
            let spec_brdf = (d * g * f) / max(4.0 * ndotv * ndotl, 1e-4);
            let diff_brdf = c_diff / PI;
            let radiance = lcol * (lint / dist2);
            lo = lo + (diff_brdf + spec_brdf) * radiance * ndotl;
        }
    }

    let hemi = 0.78 + 0.22 * n.y;
    let ambient_rad = scene.ambient_color_illum.rgb * scene.ambient_color_illum.w;
    let ambient = (c_diff * ambient_rad * hemi + f0 * ambient_rad * (1.0 - roughness) * 0.25) * ao;
    let color = lo + ambient;

    // Gentle ACES filmic tone map before hardware linear->sRGB output.
    let a_tm = 2.51;
    let b_tm = 0.03;
    let c_tm = 2.43;
    let d_tm = 0.59;
    let e_tm = 0.14;
    let mapped = clamp((color * (a_tm * color + b_tm)) / (color * (c_tm * color + d_tm) + e_tm), vec3<f32>(0.0), vec3<f32>(1.0));
    return vec4<f32>(mapped, diffuse.a);
}
"#;
