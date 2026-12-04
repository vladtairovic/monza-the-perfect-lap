// Lossless geometry compression of the processed models (EXT_meshopt_compression, no quantization).
//
//   node tools/assets/compress-models.mjs [in.glb out.glb]   (default: both files in public/models, in place)
//
// Run it after `npm run assets` (process-car / process-track) and after tools/textures/upscale_ground.py
// (that script reads raw accessors from monza.glb). Vertex data is packed with the meshopt codec WITHOUT
// quantizing or filtering it, so every decoded float is bit-identical to the input. Index data keeps the
// same triangles, in the same order and with the same winding; the codec may only rotate where each
// triangle starts (ABC → BCA), which renders identically. The script checks both before writing.
// The front-end registers MeshoptDecoder on its GLTFLoader (src/core/assets.ts). Textures, nodes,
// materials and extras are untouched.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import fs from 'node:fs';

await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

const jobs = process.argv.length >= 4 ? [[process.argv[2], process.argv[3]]] : ['public/models/sf26.glb', 'public/models/monza.glb'].map((f) => [f, f]);

const prims = (doc) => doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives());
/** raw values of every non-index accessor, and the index list of every primitive, in document order */
function snapshot(doc) {
  const idx = new Set(prims(doc).map((p) => p.getIndices()).filter(Boolean));
  return {
    attrs: doc.getRoot().listAccessors().filter((a) => !idx.has(a)).map((a) => Array.from(a.getArray() ?? [])),
    indices: prims(doc).map((p) => (p.getIndices() ? Array.from(p.getIndices().getArray()) : null)),
    modes: prims(doc).map((p) => p.getMode()),
  };
}
const sameArr = (a, b) => a.length === b.length && a.every((v, j) => Object.is(v, b[j]));
/** same triangles, same order, same winding (a cyclic rotation inside a triangle is allowed) */
function sameTriangles(a, b) {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let t = 0; t < a.length; t += 3) {
    const ok = [0, 1, 2].some((r) => a[t] === b[t + r] && a[t + 1] === b[t + (r + 1) % 3] && a[t + 2] === b[t + (r + 2) % 3]);
    if (!ok) return false;
  }
  return true;
}
function equivalent(ref, back) {
  return back.attrs.length === ref.attrs.length && back.attrs.every((a, i) => sameArr(a, ref.attrs[i]))
    && back.modes.length === ref.modes.length && back.modes.every((m, i) => m === ref.modes[i] && (m === 4 ? sameTriangles(ref.indices[i], back.indices[i]) : (ref.indices[i] === null ? back.indices[i] === null : sameArr(ref.indices[i], back.indices[i] ?? []))));
}

for (const [src, dst] of jobs) {
  const before = fs.statSync(src).size;
  const doc = await io.read(src);
  if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === 'EXT_meshopt_compression')) { console.log(`${src}: already compressed, skipped`); continue; }
  const ref = snapshot(doc);
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const bin = await io.writeBinary(doc);
  // round trip: decode what we are about to write and compare every value
  if (!equivalent(ref, snapshot(await io.readBinary(bin)))) { console.error(`${src}: round trip is NOT equivalent, nothing written`); process.exitCode = 1; continue; }
  fs.writeFileSync(dst, bin);
  console.log(`${src} → ${dst}: ${(before / 1e6).toFixed(1)} MB → ${(bin.byteLength / 1e6).toFixed(1)} MB (lossless: attributes bit-identical, same triangles — verified)`);
}
