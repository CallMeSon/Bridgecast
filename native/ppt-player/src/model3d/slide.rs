//! Reads what a slide says about its `am3d:model3d` shapes: camera, placement, lights, animation
//! timing and the embedded GLB. No graphics here.

use std::sync::Arc;

use deckcraft_model::ShapeId;
use deckcraft_pptx::XmlEl;
use glam::{EulerRot, Mat4, Vec3};

use crate::inspect::visit_slides;

const EMU_PER_METER: f64 = 36_000_000.0;

#[derive(Clone)]
pub(super) struct Camera {
    pub pos: Vec3,
    pub up: Vec3,
    pub look_at: Vec3,
    pub fov_y_rad: f32,
}

#[derive(Clone)]
pub(super) struct PointLight {
    pub pos: Vec3,
    pub color: Vec3,
    pub intensity: f32,
}

#[derive(Clone)]
pub(super) struct EmbeddedAnim {
    pub index: usize,
    /// 0 when the slide gives no length; the glTF animation's own length then counts.
    pub length_secs: f64,
    pub looping: bool,
}

#[derive(Clone)]
pub(super) struct ModelSpec {
    pub shape_height_m: f32,
    /// `am3d:objViewport`: the square the camera's `fov` projects onto.
    pub viewport_m: Option<f32>,
    pub camera: Camera,
    /// glTF units to the camera's metres.
    pub placement: Mat4,
    /// Ambient colour and illuminance.
    pub ambient: [f32; 4],
    pub lights: Vec<PointLight>,
    pub anim: Option<EmbeddedAnim>,
    pub glb: Arc<Vec<u8>>,
}

pub(super) struct SlideModel {
    pub slide_idx: usize,
    pub shape_id: ShapeId,
    pub spec: Result<ModelSpec, String>,
}

pub(super) fn read_models(pptx: &[u8]) -> Vec<SlideModel> {
    let mut out = Vec::new();
    visit_slides(pptx, |slide_idx, pkg, path, root| {
        let mut frames = Vec::new();
        collect_frames(root, &mut frames, 0);
        if frames.is_empty() {
            return;
        }
        let rels = pkg.rels(path).unwrap_or_default();
        for (shape_id, frame, model) in frames {
            let glb = model
                .attr("r:embed")
                .and_then(|rid| rels.target(rid))
                .and_then(|target| pkg.read_limited(target, 128 << 20).ok().flatten());
            let spec = match glb {
                Some(glb) => read_spec(frame, model, glb),
                None => Err("the embedded model file is missing".into()),
            };
            out.push(SlideModel { slide_idx, shape_id: ShapeId(shape_id), spec });
        }
    });
    out
}

/// `(shape id, graphicFrame, am3d:model3d)` for every 3D model in the tree.
fn collect_frames<'a>(el: &'a XmlEl, out: &mut Vec<(u32, &'a XmlEl, &'a XmlEl)>, depth: usize) {
    if depth > 64 {
        return;
    }
    if el.local() == "graphicFrame"
        && let Some(model) = find(el, "model3d")
    {
        if let Some(id) = find(el, "cNvPr").and_then(|n| n.attr("id")?.parse().ok()) {
            out.push((id, el, model));
        }
        return;
    }
    for child in el.elements() {
        collect_frames(child, out, depth + 1);
    }
}

fn read_spec(frame: &XmlEl, model: &XmlEl, glb: Vec<u8>) -> Result<ModelSpec, String> {
    let camera = find(model, "camera").ok_or("no camera")?;
    let perspective = camera.child("perspective").ok_or("only a perspective camera is supported")?;
    let trans = find(model, "trans").ok_or("no model placement")?;
    let height_emu = find(frame, "xfrm")
        .and_then(|x| x.child("ext"))
        .map_or(0.0, |e| number(e, "cy"));

    let pre = vector(trans.child("preTrans"), ["dx", "dy", "dz"]);
    let post = vector(trans.child("postTrans"), ["dx", "dy", "dz"]);
    let scale = trans.child("scale");
    let axis = |name: &str| scale.and_then(|s| s.child(name)).map_or(1.0, |e| ratio(e, 1.0));
    let turn = |name: &str| trans.child("rot").map_or(0.0, |r| angle_rad(r, name));
    let meters_per_unit = trans.child("meterPerModelUnit").map_or(1.0, |e| ratio(e, 1.0));
    let placement = Mat4::from_translation(post)
        * Mat4::from_euler(EulerRot::XYZ, turn("ax"), turn("ay"), turn("az"))
        * Mat4::from_scale(Vec3::new(axis("sx"), axis("sy"), axis("sz")))
        * Mat4::from_translation(pre)
        * Mat4::from_scale(Vec3::splat(meters_per_unit));

    let ambient = find(model, "ambientLight").map_or([0.0; 4], |a| {
        let c = color(a);
        [c.x, c.y, c.z, a.child("illuminance").map_or(0.5, |e| ratio(e, 0.5))]
    });
    let lights = model
        .elements()
        .filter(|e| e.local() == "ptLight")
        .map(|light| PointLight {
            pos: vector(light.child("pos"), ["x", "y", "z"]),
            color: color(light),
            intensity: light.child("intensity").map_or(1.0, |e| ratio(e, 1.0)),
        })
        .collect();
    let anim = find(model, "embedAnim").map(|anim| {
        let timing = anim.child("animPr");
        EmbeddedAnim {
            index: anim.attr("animId").and_then(|s| s.parse().ok()).unwrap_or(0),
            length_secs: timing.map_or(0.0, |p| number(p, "length") / 1000.0),
            looping: timing.and_then(|p| p.attr("count")).is_none_or(|c| c == "indefinite"),
        }
    });

    Ok(ModelSpec {
        shape_height_m: (height_emu / EMU_PER_METER) as f32,
        viewport_m: find(model, "objViewport")
            .map(|v| (number(v, "viewportSz") / EMU_PER_METER) as f32),
        camera: Camera {
            pos: vector(camera.child("pos"), ["x", "y", "z"]),
            up: vector(camera.child("up"), ["dx", "dy", "dz"]).normalize_or(Vec3::Y),
            look_at: vector(camera.child("lookAt"), ["x", "y", "z"]),
            fov_y_rad: angle_rad(perspective, "fov"),
        },
        placement,
        ambient,
        lights,
        anim,
        glb: Arc::new(glb),
    })
}

fn find<'a>(el: &'a XmlEl, local: &str) -> Option<&'a XmlEl> {
    fn walk<'a>(el: &'a XmlEl, local: &str, depth: usize) -> Option<&'a XmlEl> {
        if depth > 64 {
            return None;
        }
        el.elements()
            .find_map(|c| if c.local() == local { Some(c) } else { walk(c, local, depth + 1) })
    }
    walk(el, local, 0)
}

fn number(el: &XmlEl, name: &str) -> f64 {
    el.attr(name).and_then(|s| s.parse().ok()).unwrap_or(0.0)
}

/// Angles are stored in 60000ths of a degree.
fn angle_rad(el: &XmlEl, name: &str) -> f32 {
    (number(el, name) / 60_000.0).to_radians() as f32
}

/// Three EMU attributes as metres.
fn vector(el: Option<&XmlEl>, names: [&str; 3]) -> Vec3 {
    el.map_or(Vec3::ZERO, |el| {
        Vec3::from(names.map(|n| (number(el, n) / EMU_PER_METER) as f32))
    })
}

/// `n / d`, as am3d writes its fractions.
fn ratio(el: &XmlEl, default: f32) -> f32 {
    let (n, d) = (number(el, "n"), number(el, "d"));
    if d.abs() > 1e-9 { (n / d) as f32 } else { default }
}

/// `a:scrgbClr` inside a light: linear percentages.
fn color(light: &XmlEl) -> Vec3 {
    find(light, "scrgbClr").map_or(Vec3::ONE, |c| {
        Vec3::from(["r", "g", "b"].map(|n| (number(c, n) / 100_000.0) as f32))
    })
}
