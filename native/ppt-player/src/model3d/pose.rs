//! The glTF scene as data: what this player can draw of it, and where its joints are at a time.

use glam::{Mat4, Quat, Vec3};

use super::slide::EmbeddedAnim;

/// Joint matrices the shader's uniform block holds.
pub(super) const MAX_JOINTS: usize = 256;

/// Why this player cannot draw the model. Checked when the deck opens, so the report can say so
/// before the show.
pub(super) fn check(doc: &gltf::Document) -> Result<(), String> {
    if doc.nodes().filter(|n| n.mesh().is_some()).count() != 1 {
        return Err("only models with exactly one mesh are supported".into());
    }
    let has_normals = doc
        .meshes()
        .flat_map(|m| m.primitives())
        .all(|p| p.get(&gltf::Semantic::Normals).is_some());
    if !has_normals {
        return Err("the mesh has no normals".into());
    }
    let cubic = doc
        .animations()
        .flat_map(|a| a.samplers())
        .any(|s| s.interpolation() == gltf::animation::Interpolation::CubicSpline);
    if cubic {
        return Err("cubic spline animation is not supported".into());
    }
    Ok(())
}

struct Node {
    translation: Vec3,
    rotation: Quat,
    scale: Vec3,
    children: Vec<usize>,
}

enum Keys {
    Translation(Vec<Vec3>),
    Rotation(Vec<Quat>),
    Scale(Vec<Vec3>),
}

struct Channel {
    node: usize,
    step: bool,
    times: Vec<f32>,
    keys: Keys,
}

pub(super) struct Skeleton {
    nodes: Vec<Node>,
    roots: Vec<usize>,
    animations: Vec<Vec<Channel>>,
    mesh_node: usize,
    /// Joint node and inverse bind matrix; empty for a mesh without a skin.
    joints: Vec<(usize, Mat4)>,
}

impl Skeleton {
    pub fn read(doc: &gltf::Document, buffers: &[gltf::buffer::Data]) -> Result<Self, String> {
        let data = |b: gltf::Buffer| Some(&buffers[b.index()].0[..]);
        let nodes: Vec<Node> = doc
            .nodes()
            .map(|n| {
                let (t, r, s) = n.transform().decomposed();
                Node {
                    translation: Vec3::from(t),
                    rotation: Quat::from_array(r).normalize(),
                    scale: Vec3::from(s),
                    children: n.children().map(|c| c.index()).collect(),
                }
            })
            .collect();
        let roots = doc
            .default_scene()
            .or_else(|| doc.scenes().next())
            .map(|scene| scene.nodes().map(|n| n.index()).collect())
            .ok_or("the model has no scene")?;
        let mesh_node = doc.nodes().find(|n| n.mesh().is_some()).ok_or("the model has no mesh")?;
        let joints = mesh_node.skin().map_or_else(Vec::new, |skin| {
            let mut inverse: Vec<Mat4> = skin
                .reader(data)
                .read_inverse_bind_matrices()
                .map(|it| it.map(|m| Mat4::from_cols_array_2d(&m)).collect())
                .unwrap_or_default();
            inverse.resize(skin.joints().count(), Mat4::IDENTITY);
            skin.joints().map(|j| j.index()).zip(inverse).take(MAX_JOINTS).collect()
        });
        let animations = doc
            .animations()
            .map(|anim| {
                anim.channels()
                    .filter_map(|channel| {
                        let reader = channel.reader(data);
                        let times: Vec<f32> = reader.read_inputs()?.collect();
                        let keys = match reader.read_outputs()? {
                            gltf::animation::util::ReadOutputs::Translations(it) => {
                                Keys::Translation(it.map(Vec3::from).collect())
                            }
                            gltf::animation::util::ReadOutputs::Rotations(it) => Keys::Rotation(
                                it.into_f32().map(|q| Quat::from_array(q).normalize()).collect(),
                            ),
                            gltf::animation::util::ReadOutputs::Scales(it) => {
                                Keys::Scale(it.map(Vec3::from).collect())
                            }
                            gltf::animation::util::ReadOutputs::MorphTargetWeights(_) => {
                                return None;
                            }
                        };
                        let step = channel.sampler().interpolation()
                            == gltf::animation::Interpolation::Step;
                        (!times.is_empty()).then_some(Channel {
                            node: channel.target().node().index(),
                            step,
                            times,
                            keys,
                        })
                    })
                    .collect()
            })
            .collect();
        Ok(Self { nodes, roots, animations, mesh_node: mesh_node.index(), joints })
    }

    /// The matrices that carry the mesh into camera space at `slide_t`: one per joint, or the mesh
    /// node's own when it has no skin.
    pub fn pose(&self, anim: Option<&EmbeddedAnim>, placement: Mat4, slide_t: f64) -> Vec<Mat4> {
        let mut local: Vec<(Vec3, Quat, Vec3)> =
            self.nodes.iter().map(|n| (n.translation, n.rotation, n.scale)).collect();
        if let Some(anim) = anim
            && let Some(channels) = self.animations.get(anim.index).or(self.animations.first())
        {
            let length = if anim.length_secs > 1e-4 {
                anim.length_secs
            } else {
                let ends = channels.iter().filter_map(|c| c.times.last());
                f64::from(ends.fold(0.0f32, |a, &b| a.max(b)))
            };
            let t = if length <= 1e-4 {
                0.0
            } else if anim.looping {
                slide_t.rem_euclid(length) as f32
            } else {
                slide_t.clamp(0.0, length) as f32
            };
            for channel in channels {
                if let Some(target) = local.get_mut(channel.node) {
                    channel.apply(t, target);
                }
            }
        }

        // Each node once, so a file with a cycle in its graph cannot loop here.
        let mut global = vec![Mat4::IDENTITY; self.nodes.len()];
        let mut seen = vec![false; self.nodes.len()];
        let mut todo: Vec<(usize, Mat4)> =
            self.roots.iter().map(|&r| (r, Mat4::IDENTITY)).collect();
        while let Some((index, parent)) = todo.pop() {
            if std::mem::replace(&mut seen[index], true) {
                continue;
            }
            let (t, r, s) = local[index];
            global[index] = parent * Mat4::from_scale_rotation_translation(s, r, t);
            todo.extend(self.nodes[index].children.iter().map(|&c| (c, global[index])));
        }

        if self.joints.is_empty() {
            vec![placement * global[self.mesh_node]]
        } else {
            self.joints.iter().map(|&(node, inverse)| placement * global[node] * inverse).collect()
        }
    }

    pub fn is_skinned(&self) -> bool {
        !self.joints.is_empty()
    }
}

impl Channel {
    fn apply(&self, t: f32, (translation, rotation, scale): &mut (Vec3, Quat, Vec3)) {
        let last = self.times.len() - 1;
        let next = self.times.partition_point(|&k| k <= t).min(last);
        let prev = if t >= self.times[last] { last } else { next.saturating_sub(1) };
        let alpha = if self.step || prev == next {
            0.0
        } else {
            let span = (self.times[next] - self.times[prev]).max(1e-7);
            ((t - self.times[prev]) / span).clamp(0.0, 1.0)
        };
        match &self.keys {
            Keys::Translation(v) => {
                if let (Some(&a), Some(&b)) = (v.get(prev), v.get(next)) {
                    *translation = a.lerp(b, alpha);
                }
            }
            Keys::Rotation(v) => {
                if let (Some(&a), Some(&b)) = (v.get(prev), v.get(next)) {
                    *rotation = a.slerp(b, alpha).normalize();
                }
            }
            Keys::Scale(v) => {
                if let (Some(&a), Some(&b)) = (v.get(prev), v.get(next)) {
                    *scale = a.lerp(b, alpha);
                }
            }
        }
    }
}
