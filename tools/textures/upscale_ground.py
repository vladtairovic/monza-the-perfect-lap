"""
High-quality ground textures for the Monza world (inner + outer terrain; the paved track is NOT touched).

Sources, in order of preference:
  1. the ORIGINAL full-resolution files of the supplied model (Downloads/.../textures):
       top2.png 2048^2 (outer terrain, the GLB only carries 512^2), top_B_(1).png 1536x4096 (192x512 in the GLB),
       grass-detail19.png 2048^2 (the photographic grass detail the original grass shader multiplies with the
       white strip mask - lost in the GLB conversion), trap_detail.png, brd2.png, grass-brd3-F.png
  2. the textures embedded in public/models/monza.glb (grass.png mask, which has no original file)
Each original is oriented automatically (identity or vertical flip) by correlation with its GLB copy.

Pipeline per texture (OpenCV + NumPy, no AI model, nothing downloaded):
  - work in linear light; upscale in x2 stages with Lanczos-4;
  - after each stage, unsharp-mask the luminance and clamp it to the local 3x3 min/max of the stage input
    (edge sharpening without halos / ringing);
  - satellite imagery: class-aware detail synthesis at the real ground scale of a texel: tree-crown relief in
    canopy, fine grain in fields and meadows, gravel grain on grey surfaces; luminance-only, so hue is kept;
  - the outer terrain is cropped to the part that survives the geographic cut-out (circuit region + 260 m),
    so all the resolution lands where the camera can see it.
Outputs: public/media/textures/ground/*.jpg|png + manifest.json (UV transforms for the runtime, read by
src/core/assets.ts and applied in src/worlds/MonzaWorld.tsx).

Run:  python tools/textures/upscale_ground.py [path/to/original/textures]
"""
import json, os, struct, sys
import cv2
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GLB = os.path.join(ROOT, 'public', 'models', 'monza.glb')
OUT = os.path.join(ROOT, 'public', 'media', 'textures', 'ground')
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.expanduser('~'), 'Downloads', 'autodromo-nazionale-monza-circuit-2020-layout', 'textures')

# world bounding box of the circuit region (detailed inner terrain + paved surface) plus the 200 m kept ring
# and the 40 m holographic band, with a safety margin (metres, world X/Z)
REGION = (-237.0 - 260.0, -1298.0 - 260.0, 1075.0 + 260.0, 949.0 + 260.0)


# ---------------------------------------------------------------- GLB access
def load_glb():
    f = open(GLB, 'rb').read()
    jl = struct.unpack_from('<I', f, 12)[0]
    j = json.loads(f[20:20 + jl])
    if 'EXT_meshopt_compression' in j.get('extensionsUsed', []):
        sys.exit('monza.glb is meshopt-compressed (tools/assets/compress-models.mjs): run this script on the '
                 'uncompressed output of `npm run assets:track`, then compress again.')
    return f, j, 20 + jl + 8


def glb_material_image(f, j, binoff, name):
    m = next(m for m in j['materials'] if m.get('name') == name)
    t = j['textures'][m['pbrMetallicRoughness']['baseColorTexture']['index']]
    s = t.get('source', t.get('extensions', {}).get('EXT_texture_webp', {}).get('source'))
    bv = j['bufferViews'][j['images'][s]['bufferView']]
    o = binoff + bv.get('byteOffset', 0)
    return cv2.imdecode(np.frombuffer(f[o:o + bv['byteLength']], np.uint8), cv2.IMREAD_UNCHANGED)


def glb_mesh_uv_pos(f, j, binoff, material):
    CT = {5126: np.float32, 5123: np.uint16, 5125: np.uint32}
    NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}

    def acc(i):
        a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]
        off = binoff + bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        dt = CT[a['componentType']]; nc = NC[a['type']]
        st = bv.get('byteStride')
        if st and st != np.dtype(dt).itemsize * nc:
            raw = np.frombuffer(f, np.uint8, a['count'] * st, off).reshape(a['count'], st)
            return raw[:, :np.dtype(dt).itemsize * nc].copy().view(dt).reshape(a['count'], nc)
        return np.frombuffer(f, dt, a['count'] * nc, off).reshape(a['count'], nc)

    mi = next(i for i, m in enumerate(j['materials']) if m.get('name') == material)
    uvs, ps = [], []
    for mesh in j['meshes']:
        for p in mesh['primitives']:
            if p.get('material') == mi:
                uvs.append(acc(p['attributes']['TEXCOORD_0'])); ps.append(acc(p['attributes']['POSITION']))
    return np.concatenate(uvs), np.concatenate(ps)


# ---------------------------------------------------------------- colour helpers
def to_lin(u8):
    x = u8.astype(np.float32) / 255.0
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4).astype(np.float32)


def to_srgb(lin):
    x = np.clip(lin, 0, 1)
    return (np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055) * 255.0 + 0.5).astype(np.uint8)


def luma(lin):  # BGR
    return (0.0722 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.2126 * lin[..., 2]).astype(np.float32)


def scale_luma(lin, k):
    return lin * k[..., None]


def orient_like(orig_bgr, glb_img):
    """return the original flipped (or not) so it matches the orientation of its GLB copy"""
    g = cv2.cvtColor(glb_img[..., :3], cv2.COLOR_BGR2GRAY).astype(np.float32)
    best, flip = -2.0, False
    for fl in (False, True):
        o = cv2.flip(orig_bgr, 0) if fl else orig_bgr
        r = cv2.cvtColor(cv2.resize(o[..., :3], (g.shape[1], g.shape[0]), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY).astype(np.float32)
        a, b = g - g.mean(), r - r.mean()
        c = float((a * b).sum() / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-6))
        if c > best: best, flip = c, fl
    return (cv2.flip(orig_bgr, 0) if flip else orig_bgr), flip, best


# ---------------------------------------------------------------- upscale
def sharpen_noring(img, src, amount=0.65, sigma=1.0):
    """unsharp-mask luminance, clamped to the local min/max of the pre-sharpen image (no halos)"""
    L = luma(img)
    blur = cv2.GaussianBlur(L, (0, 0), sigma)
    S = L + amount * (L - blur)
    k3 = np.ones((3, 3), np.uint8)
    Ls = luma(src)
    lo, hi = cv2.erode(Ls, k3), cv2.dilate(Ls, k3)
    S = np.clip(S, lo, hi)
    # regularised ratio: near-black pixels must not get their chroma amplified (coloured speckles)
    return scale_luma(img, (S + 0.02) / (L + 0.02))


def upscale(lin, target_w, target_h):
    img = lin
    while img.shape[1] * 2 <= target_w * 1.01 and img.shape[0] * 2 <= target_h * 1.01:
        up = cv2.resize(img, (img.shape[1] * 2, img.shape[0] * 2), interpolation=cv2.INTER_LANCZOS4)
        img = np.clip(sharpen_noring(up, up), 0, 1)
    if img.shape[1] != target_w or img.shape[0] != target_h:
        img = cv2.resize(img, (target_w, target_h), interpolation=cv2.INTER_LANCZOS4)
        img = np.clip(sharpen_noring(img, img, amount=0.4), 0, 1)
    return img


# ---------------------------------------------------------------- detail synthesis
def band_noise(h, w, wavelength_px, seed, bw=0.7):
    """zero-mean, unit-std noise with energy around the given wavelength (pixels); periodic (seamless)"""
    rng = np.random.default_rng(seed)
    n = rng.standard_normal((h, w)).astype(np.float32)
    F = np.fft.rfft2(n)
    fy = np.fft.fftfreq(h)[:, None]; fx = np.fft.rfftfreq(w)[None, :]
    fr = np.sqrt(fx * fx + fy * fy)
    f0 = 1.0 / max(wavelength_px, 2.0)
    G = np.exp(-0.5 * (np.log(np.maximum(fr, 1e-6) / f0) / bw) ** 2)
    G[0, 0] = 0
    out = np.fft.irfft2(F * G, s=(h, w)).astype(np.float32)
    return out / (out.std() + 1e-6)


def synth_satellite(lin, m_per_px, seed):
    """class-aware detail at the true ground scale of a texel (luminance only)"""
    h, w = lin.shape[:2]
    b, g, r = lin[..., 0], lin[..., 1], lin[..., 2]
    L = luma(lin)
    mx = np.maximum(np.maximum(r, g), b); mn = np.minimum(np.minimum(r, g), b)
    sat = (mx - mn) / np.maximum(mx, 1e-4)
    greenish = np.clip((g - np.maximum(r, b)) / np.maximum(g, 1e-4) * 6.0, 0, 1)
    canopy = greenish * np.clip((0.10 - L) / 0.06, 0, 1)            # dark green = trees
    field = greenish * (1 - canopy)                                  # light green / yellow = meadows, fields
    grey = np.clip(1 - sat * 3.0, 0, 1) * (1 - greenish)             # roads, roofs, gravel
    px = lambda metres: metres / m_per_px
    crowns = band_noise(h, w, px(7.0), seed, 0.55)
    crown_relief = np.tanh(crowns * 1.2)                             # bright crown tops, dark gaps
    leaf = band_noise(h, w, px(2.0), seed + 1, 0.8)
    grain = band_noise(h, w, px(1.4), seed + 2, 0.9)
    tufts = band_noise(h, w, px(4.0), seed + 3, 0.7)
    k = 1.0 + canopy * (0.30 * crown_relief + 0.10 * leaf) + field * (0.07 * grain + 0.09 * tufts) + grey * 0.05 * grain
    return np.clip(scale_luma(lin, np.clip(k, 0.4, 1.8)), 0, 1)


# ---------------------------------------------------------------- outputs
def save_jpg(name, lin, q=93):
    p = os.path.join(OUT, name)
    cv2.imwrite(p, to_srgb(lin), [cv2.IMWRITE_JPEG_QUALITY, q, cv2.IMWRITE_JPEG_OPTIMIZE, 1])
    return p


def save_png_rgba(name, lin, alpha):
    p = os.path.join(OUT, name)
    rgba = np.dstack([to_srgb(lin), (np.clip(alpha, 0, 1) * 255 + 0.5).astype(np.uint8)])
    cv2.imwrite(p, rgba, [cv2.IMWRITE_PNG_COMPRESSION, 9])
    return p


def read_src(name):
    p = os.path.join(SRC, name)
    im = cv2.imread(p, cv2.IMREAD_UNCHANGED)
    if im is None:
        raise SystemExit(f'missing original texture: {p}')
    return im


def main():
    os.makedirs(OUT, exist_ok=True)
    f, j, binoff = load_glb()
    manifest = {'status': 'model', 'source': 'original full-resolution textures of the supplied Monza model, classical upscale (Lanczos x2 stages + halo-free sharpening + class-aware detail synthesis)', 'materials': {}}

    # ---- outer terrain: top2.png cropped to the visible ring around the circuit
    uv, pos = glb_mesh_uv_pos(f, j, binoff, 'top_new.005')
    x0, z0, x1, z1 = REGION
    # robust planar fit world (x, z) -> uv (a few seam / wrapped vertices are rejected), then the uv box of the
    # region's corners. v is stored in [-1, 0]: image rows use frac(v) = v + 1.
    A = np.c_[pos[:, 0], pos[:, 2], np.ones(len(pos))]
    vv = uv[:, 1] - np.floor(uv[:, 1])
    keep = np.ones(len(pos), bool)
    for _ in range(4):
        cu = np.linalg.lstsq(A[keep], uv[keep, 0], rcond=None)[0]
        cv = np.linalg.lstsq(A[keep], vv[keep], rcond=None)[0]
        res = np.hypot(A @ cu - uv[:, 0], A @ cv - vv)
        keep = res < max(0.004, np.percentile(res[keep], 90))
    corners = np.array([[x0, z0, 1], [x1, z0, 1], [x0, z1, 1], [x1, z1, 1]], np.float64)
    u = corners @ cu; v = corners @ cv
    print(f'top_new uv fit: {keep.sum()}/{len(keep)} vertices, rms {np.sqrt((res[keep] ** 2).mean()):.5f}')
    pad = 0.006
    u0, u1 = max(0.0, float(u.min()) - pad), min(1.0, float(u.max()) + pad)
    v0, v1 = max(0.0, float(v.min()) - pad), min(1.0, float(v.max()) + pad)
    top, flip, c = orient_like(read_src('top2.png')[..., :3], glb_material_image(f, j, binoff, 'top_new.005'))
    H, W = top.shape[:2]
    r0, r1, c0, c1 = int(v0 * H), int(np.ceil(v1 * H)), int(u0 * W), int(np.ceil(u1 * W))
    crop = top[r0:r1, c0:c1]
    v0, v1, u0, u1 = r0 / H, r1 / H, c0 / W, c1 / W
    sc = 4096 / max(crop.shape[:2])
    tw, th = int(round(crop.shape[1] * sc)), int(round(crop.shape[0] * sc))
    m_per_uv_u = 1.0 / np.hypot(*np.linalg.lstsq(np.c_[pos[:, 0], pos[:, 2], np.ones(len(pos))], uv[:, 0], rcond=None)[0][:2])
    m_per_px = m_per_uv_u * (u1 - u0) / tw
    lin = upscale(to_lin(crop), tw, th)
    lin = synth_satellite(lin, m_per_px, 11)
    save_jpg('top_new_hd.jpg', lin)
    # runtime: uv' = uv * repeat + offset; v' uses frac(v) = v + 1 for v in [-1, 0]
    manifest['materials']['top_new.005'] = {'file': 'top_new_hd.jpg', 'size': [tw, th], 'metersPerTexel': round(float(m_per_px), 3),
                                            'repeat': [1 / (u1 - u0), 1 / (v1 - v0)], 'offset': [-u0 / (u1 - u0), (1 - v0) / (v1 - v0)], 'wrap': 'clamp',
                                            'from': f'top2.png {W}x{H}, crop {crop.shape[1]}x{crop.shape[0]} (flipV={flip}, corr={c:.3f})'}
    print(f'top_new: crop {crop.shape[1]}x{crop.shape[0]} -> {tw}x{th}, {m_per_px:.2f} m/texel, uv u[{u0:.3f},{u1:.3f}] v[{v0:.3f},{v1:.3f}] flip={flip} corr={c:.3f}')

    # ---- north terrain: top_B_(1).png 1536x4096 is already 8x the GLB copy; light sharpening + detail synthesis
    tb, flip, c = orient_like(read_src('top_B_(1).png')[..., :3], glb_material_image(f, j, binoff, 'top_B.005'))
    uvb, posb = glb_mesh_uv_pos(f, j, binoff, 'top_B.005')
    cu = np.linalg.lstsq(np.c_[posb[:, 0], posb[:, 2], np.ones(len(posb))], uvb[:, 0], rcond=None)[0]
    mpp_b = (1.0 / np.hypot(cu[0], cu[1])) / tb.shape[1]
    lin = to_lin(tb)
    lin = np.clip(sharpen_noring(lin, lin, amount=0.45), 0, 1)
    lin = synth_satellite(lin, mpp_b, 23)
    save_jpg('top_B_hd.jpg', lin)
    manifest['materials']['top_B.005'] = {'file': 'top_B_hd.jpg', 'size': [tb.shape[1], tb.shape[0]], 'metersPerTexel': round(float(mpp_b), 3), 'repeat': [1, 1], 'offset': [0, 0], 'wrap': 'repeat',
                                          'from': f'top_B_(1).png 1536x4096 (flipV={flip}, corr={c:.3f})'}
    print(f'top_B: {tb.shape[1]}x{tb.shape[0]}, {mpp_b:.2f} m/texel, flip={flip} corr={c:.3f}')

    # ---- infield grass: strip mask from the GLB (no original file) x4, plus the photographic detail it multiplies
    mask = glb_material_image(f, j, binoff, 'grass-shader.005')[..., :3]
    lin = upscale(to_lin(mask), mask.shape[1] * 4, mask.shape[0] * 4)
    save_jpg('grass_mask_hd.jpg', lin)
    manifest['materials']['grass-shader.005'] = {'file': 'grass_mask_hd.jpg', 'size': [lin.shape[1], lin.shape[0]], 'repeat': [1, 1], 'offset': [0, 0], 'wrap': 'repeat',
                                                 'from': 'grass.png (GLB) 512x512', 'detail': 'grass'}
    det = read_src('grass-detail19.png')[..., :3]
    save_jpg('grass_detail.jpg', to_lin(det), q=92)
    manifest['detail'] = {'grass': {'file': 'grass_detail.jpg', 'size': [det.shape[1], det.shape[0]], 'from': 'grass-detail19.png (original detail texture of the grass shader)'}}
    print(f'grass mask 512 -> {lin.shape[1]}, detail {det.shape[1]}x{det.shape[0]}')

    # ---- sand trap detail x4
    sand, flip, c = orient_like(read_src('trap_detail.png_4.png')[..., :3], glb_material_image(f, j, binoff, 'sand.005'))
    lin = upscale(to_lin(sand), sand.shape[1] * 4, sand.shape[0] * 4)
    save_jpg('sand_hd.jpg', lin)
    manifest['materials']['sand.005'] = {'file': 'sand_hd.jpg', 'size': [lin.shape[1], lin.shape[0]], 'repeat': [1, 1], 'offset': [0, 0], 'wrap': 'repeat', 'from': f'trap_detail.png 512x512 (flipV={flip}, corr={c:.3f})'}
    print(f'sand 512 -> {lin.shape[1]}, flip={flip} corr={c:.3f}')

    # ---- border strips (decals with alpha) x4
    for mat, fn, out in [('brd2.005', 'brd2.png_59.png', 'brd2_hd.png'), ('grs_brd.005', 'grass-brd3-F.png_60.png', 'grs_brd_hd.png')]:
        src = read_src(fn)
        im, flip, c = orient_like(src, glb_material_image(f, j, binoff, mat))
        a = im[..., 3].astype(np.float32) / 255.0 if im.shape[2] == 4 else np.ones(im.shape[:2], np.float32)
        lin = to_lin(im[..., :3])
        tw, th = im.shape[1] * 4, im.shape[0] * 4
        prem = upscale(lin * a[..., None], tw, th)
        aa = np.clip(cv2.resize(a, (tw, th), interpolation=cv2.INTER_LANCZOS4), 0, 1)
        save_png_rgba(out, prem / np.maximum(aa[..., None], 1e-3), aa)
        manifest['materials'][mat] = {'file': out, 'size': [tw, th], 'repeat': [1, 1], 'offset': [0, 0], 'wrap': 'repeat', 'from': f'{fn} (flipV={flip}, corr={c:.3f})'}
        print(f'{mat}: {im.shape[1]}x{im.shape[0]} -> {tw}x{th}, flip={flip} corr={c:.3f}')

    json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=2)
    for n in sorted(os.listdir(OUT)):
        print(f'  {n:22s} {os.path.getsize(os.path.join(OUT, n)) / 1048576:6.2f} MB')


if __name__ == '__main__':
    main()
