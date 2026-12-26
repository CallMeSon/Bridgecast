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
// Both gains are fitted to Office's own picture of a model (`am3d:raster`), not derived.
const LIGHT_GAIN: f32 = 1.4;
const AMBIENT_GAIN: f32 = 4.5;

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
            let radiance = lcol * (LIGHT_GAIN * lint / dist2);
            lo = lo + (diff_brdf + spec_brdf) * radiance * ndotl;
        }
    }

    let hemi = 0.78 + 0.22 * n.y;
    let ambient_rad = AMBIENT_GAIN * scene.ambient_color_illum.rgb * scene.ambient_color_illum.w;
    let ambient = (c_diff * ambient_rad * hemi + f0 * ambient_rad * (1.0 - roughness) * 0.25) * ao;
    // No tone map: Office clips, and a filmic curve darkened the picture against it.
    // glTF: an opaque material ignores the alpha of its texture.
    let alpha = select(diffuse.a, 1.0, mat.flags0.w < -1.5);
    return vec4<f32>(lo + ambient, alpha);
}
