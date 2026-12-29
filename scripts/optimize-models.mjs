#!/usr/bin/env node
/**
 * Offline static GLB optimizer for 奶娃快跑 (three.js r128 + vendor/GLTFLoader.js).
 *
 * Usage:
 *   node scripts/optimize-models.mjs [--root <dir>]   # dedup (accessors/textures) + quantize in place
 *   node scripts/optimize-models.mjs [--root <dir>] --check   # verify structure, extensions & embedded buffer
 *
 * Scope: all 5 runtime GLBs, including the two skinned characters (naiwa-runner.glb, doubao-teacher.glb).
 * Character quantization stores the original local-space POSITION bounds in scene extras.naiwaBounds;
 * game.js riggedCharacter() uses them for height/ground fitting because normalized vertices live in
 * dequantized units while GPU skinning reconstructs original-space geometry via adjusted bind matrices.
 * Uses only KHR_mesh_quantization (no Draco / Meshopt decoder, no WASM dependencies) and does not
 * merge/rename/re-parent nodes or merge meshes/materials.
 */

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, quantize } from '@gltf-transform/functions';

const PROPERTY_TYPE = PropertyType; // core@4 exports `PropertyType` (no `PROPERTY_TYPE` alias)

const CHARACTER_FILES = new Set(['naiwa-runner.glb', 'doubao-teacher.glb']);
const TARGET_FILES = ['street-kit.glb', 'obstacle-kit.glb', 'thanos-obstacle.glb', 'doubao-teacher.glb', 'naiwa-runner.glb'];
const QUANTIZATION_EXT = 'KHR_mesh_quantization';
const FORBIDDEN_EXTENSIONS = ['EXT_meshopt_compression', 'KHR_draco_mesh_compression'];

// Documented QuantizeOptions keys only (see @gltf-transform/functions/src/quantize.ts).
// Positions use 16-bit storage (Int16, same byte size as 14-bit storage) for finer dequantization
// accuracy (~0.1mm max error vs ~0.6mm); models.js bakes KHR_mesh_quantization nodes back to local
// Float32 at install time. cleanup:true lets quantize dispose its internal cloned/orphan source
// accessors via its own ACCESSOR/SKIN/MATERIAL cleanup (with keepLeaves/keepAttributes); our strict
// invariants below abort before any file write if node/mesh/material/primitive counts change.
const QUANTIZE_OPTIONS = {
  quantizePosition: 16,
  quantizeNormal: 12,
  quantizeTexcoord: 12,
  quantizeColor: 8,
  quantizeWeight: 8,
  quantizeGeneric: 12,
  cleanup: true,
};

function multiset(list) {
  const map = new Map();
  for (const item of list) map.set(item, (map.get(item) || 0) + 1);
  return map;
}

function assertSameMultiset(actual, expected, label) {
  const a = multiset(actual);
  const b = multiset(expected);
  if (a.size !== b.size) {
    throw new Error(`${label}: distinct value count changed (${b.size} -> ${a.size})`);
  }
  for (const [key, count] of b) {
    if (a.get(key) !== count) {
      throw new Error(`${label}: multiset mismatch for "${key}" (${count} -> ${a.get(key) || 0})`);
    }
  }
}

function snapshotStructure(doc) {
  const root = doc.getRoot();
  const nodes = root.listNodes();
  const meshes = root.listMeshes();
  const materials = root.listMaterials();
  const prims = meshes.flatMap(m => m.listPrimitives());

  let triangleCount = 0;
  let indexCount = 0;
  let vertexCount = 0;
  const primTriangleCounts = [];
  const primVertexCounts = [];
  const primIndexCounts = [];

  for (const prim of prims) {
    const pos = prim.getAttribute('POSITION');
    const posCount = pos ? pos.getCount() : 0;
    const idx = prim.getIndices();
    const count = idx ? idx.getCount() : posCount;
    const mode = prim.getMode();
    let tris = 0;
    if (mode === 4) tris = count / 3;
    else if (mode === 5 || mode === 6) tris = Math.max(0, count - 2);
    else throw new Error(`Unsupported primitive mode ${mode}; cannot verify triangle count safely`);
    if (!Number.isInteger(tris)) {
      throw new Error(`Non-integral triangle count ${tris} (mode=${mode}, count=${count})`);
    }
    triangleCount += tris;
    indexCount += idx ? idx.getCount() : 0;
    vertexCount += posCount;
    primTriangleCounts.push(tris);
    primVertexCounts.push(posCount);
    primIndexCounts.push(idx ? idx.getCount() : 0);
  }

  // Node -> mesh binding by node name & hierarchy topology (no node/mesh reparenting allowed).
  const nodeSet = new Set(nodes);
  const nodeHierarchy = nodes.map(n => ({
    name: n.getName(),
    parentNames: n.listParents()
      .filter(p => nodeSet.has(p))
      .map(p => p.getName())
      .sort(),
    childNames: n.listChildren().map(c => c.getName()).sort(),
    meshName: n.getMesh() ? n.getMesh().getName() : null,
    meshRefsFromNodeName: nodes
      .filter(other => n.getMesh() && other.getMesh() === n.getMesh())
      .map(other => other.getName()),
  }));

  return {
    nodeCount: nodes.length,
    nodeNames: nodes.map(n => n.getName()),
    nodeHierarchy,
    meshCount: meshes.length,
    meshNames: meshes.map(m => m.getName()),
    materialCount: materials.length,
    materialNames: materials.map(m => m.getName()),
    primCount: prims.length,
    primModes: prims.map(p => p.getMode()),
    triangleCount,
    indexCount,
    vertexCount,
    primTriangleCounts,
    primVertexCounts,
    primIndexCounts,
  };
}

function assertInvariants(before, after, stage) {
  assertSameMultiset(after.nodeNames, before.nodeNames, `[${stage}] node names`);
  assertSameMultiset(after.meshNames, before.meshNames, `[${stage}] mesh names`);
  assertSameMultiset(after.materialNames, before.materialNames, `[${stage}] material names`);
  if (after.nodeCount !== before.nodeCount) throw new Error(`[${stage}] node count changed: ${before.nodeCount} -> ${after.nodeCount}`);
  if (after.meshCount !== before.meshCount) throw new Error(`[${stage}] mesh count changed: ${before.meshCount} -> ${after.meshCount}`);
  if (after.materialCount !== before.materialCount) throw new Error(`[${stage}] material count changed: ${before.materialCount} -> ${after.materialCount}`);
  if (after.primCount !== before.primCount) throw new Error(`[${stage}] primitive count changed: ${before.primCount} -> ${after.primCount}`);
  if (after.triangleCount !== before.triangleCount) throw new Error(`[${stage}] triangle count changed: ${before.triangleCount} -> ${after.triangleCount}`);
  if (after.vertexCount !== before.vertexCount) throw new Error(`[${stage}] vertex count changed: ${before.vertexCount} -> ${after.vertexCount}`);
  if (after.indexCount !== before.indexCount) throw new Error(`[${stage}] index count changed: ${before.indexCount} -> ${after.indexCount}`);
  if (JSON.stringify(after.primTriangleCounts) !== JSON.stringify(before.primTriangleCounts)) {
    throw new Error(`[${stage}] per-primitive triangle counts changed`);
  }
  if (JSON.stringify(after.primVertexCounts) !== JSON.stringify(before.primVertexCounts)) {
    throw new Error(`[${stage}] per-primitive vertex counts changed`);
  }
  if (JSON.stringify(after.primIndexCounts) !== JSON.stringify(before.primIndexCounts)) {
    throw new Error(`[${stage}] per-primitive index counts changed`);
  }
  // Topology & node->mesh binding must be identical (node order is preserved by quantize/dedup here;
  // verify by name + child/multiset equivalence even if node list order were permuted).
  const keyOf = h => JSON.stringify({
    name: h.name,
    parentNames: h.parentNames,
    childNames: h.childNames,
    meshName: h.meshName,
    meshRefsFromNodeName: h.meshRefsFromNodeName.slice().sort(),
  });
  assertSameMultiset(after.nodeHierarchy.map(keyOf), before.nodeHierarchy.map(keyOf), `[${stage}] node hierarchy/node->mesh mapping`);
}

function parseGlbContainer(bytes, label) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20) throw new Error(`${label}: file smaller than GLB header`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  const declaredLength = dv.getUint32(8, true);
  if (magic !== 0x46546c67) throw new Error(`${label}: bad GLB magic 0x${magic.toString(16)}`);
  if (version !== 2) throw new Error(`${label}: unsupported GLB version ${version}`);
  if (declaredLength !== bytes.byteLength) {
    throw new Error(`${label}: GLB header length ${declaredLength} !== actual bytes ${bytes.byteLength}`);
  }
  const jsonChunkLength = dv.getUint32(12, true);
  const jsonChunkType = dv.getUint32(16, true);
  if (jsonChunkType !== 0x4e4f534a) throw new Error(`${label}: first chunk is not JSON (0x${jsonChunkType.toString(16)})`);
  const jsonStart = 20;
  const jsonEnd = jsonStart + jsonChunkLength;
  if (jsonEnd > bytes.byteLength) throw new Error(`${label}: JSON chunk exceeds GLB length`);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(jsonStart, jsonEnd)));
  let binByteLength = null;
  let offset = jsonEnd;
  while (offset + 8 <= bytes.byteLength) {
    const chunkLen = dv.getUint32(offset, true);
    const chunkType = dv.getUint32(offset + 4, true);
    if (offset + 8 + chunkLen > bytes.byteLength) throw new Error(`${label}: chunk overruns GLB length`);
    if (chunkType === 0x004e4942) { // 'BIN\0'
      if (binByteLength !== null) throw new Error(`${label}: multiple BIN chunks`);
      binByteLength = chunkLen;
    }
    offset += 8 + chunkLen;
  }
  if (binByteLength === null) throw new Error(`${label}: missing embedded BIN chunk`);
  return { json, binByteLength };
}

function verifyContainerAndJson(json, binByteLength, before, label, { requireQuantization }) {
  if (!Array.isArray(json.buffers) || json.buffers.length !== 1) {
    throw new Error(`${label}: expected exactly 1 buffer, got ${json.buffers?.length}`);
  }
  if (json.buffers[0].uri !== undefined) {
    throw new Error(`${label}: buffer[0].uri is defined (${json.buffers[0].uri}); must be embedded GLB BIN`);
  }
  if (typeof json.buffers[0].byteLength !== 'number' || json.buffers[0].byteLength > binByteLength) {
    throw new Error(`${label}: buffer[0].byteLength ${json.buffers[0].byteLength} exceeds BIN chunk ${binByteLength}`);
  }
  const used = Array.isArray(json.extensionsUsed) ? json.extensionsUsed : [];
  const required = Array.isArray(json.extensionsRequired) ? json.extensionsRequired : [];
  if (requireQuantization) {
    if (!required.includes(QUANTIZATION_EXT)) {
      throw new Error(`${label}: extensionsRequired does not include ${QUANTIZATION_EXT} (got ${JSON.stringify(required)})`);
    }
  }
  if (used.includes(QUANTIZATION_EXT) !== required.includes(QUANTIZATION_EXT)) {
    // KHR_mesh_quantization may be listed in extensionsRequired only if also in extensionsUsed per glTF spec.
    throw new Error(`${label}: ${QUANTIZATION_EXT} used/required mismatch: used=${JSON.stringify(used)}, required=${JSON.stringify(required)}`);
  }
  for (const ext of FORBIDDEN_EXTENSIONS) {
    if (used.includes(ext) || required.includes(ext)) {
      throw new Error(`${label}: forbidden decoder extension present: ${ext}`);
    }
  }

  const nodes = json.nodes || [];
  const meshes = json.meshes || [];
  const accessors = json.accessors || [];
  const jsonNodeNames = nodes.map((n, i) => {
    if (typeof n.name !== 'string' || !n.name) throw new Error(`${label}: node[${i}] missing name`);
    if (n.mesh !== undefined && (n.mesh < 0 || n.mesh >= meshes.length)) throw new Error(`${label}: node[${i}] invalid mesh index`);
    if (n.children) for (const c of n.children) if (c < 0 || c >= nodes.length) throw new Error(`${label}: node[${i}] invalid child index`);
    return n.name;
  });
  const jsonMeshNames = meshes.map((m, i) => {
    if (typeof m.name !== 'string' || !m.name) throw new Error(`${label}: mesh[${i}] missing name`);
    if (!Array.isArray(m.primitives) || m.primitives.length === 0) throw new Error(`${label}: mesh[${i}] has no primitives`);
    for (const p of m.primitives) {
      if (p.attributes.POSITION === undefined || p.attributes.POSITION >= accessors.length) {
        throw new Error(`${label}: mesh[${i}] missing/invalid POSITION accessor`);
      }
      if (p.indices !== undefined && (p.indices < 0 || p.indices >= accessors.length)) {
        throw new Error(`${label}: mesh[${i}] invalid indices accessor`);
      }
    }
    return m.name;
  });

  if (before) {
    assertSameMultiset(jsonNodeNames, before.nodeNames, `${label} JSON node names vs snapshot`);
    assertSameMultiset(jsonMeshNames, before.meshNames, `${label} JSON mesh names vs snapshot`);
    let jsonTris = 0;
    for (const m of meshes) {
      for (const p of m.primitives) {
        const count = p.indices !== undefined ? accessors[p.indices].count : accessors[p.attributes.POSITION].count;
        jsonTris += count / 3;
      }
    }
    if (jsonTris !== before.triangleCount) throw new Error(`${label}: JSON triangle count ${jsonTris} !== ${before.triangleCount}`);
  }

  return { used, required, nodeCount: nodes.length, meshCount: meshes.length };
}

async function verifyRoundTrip(io, outBytes, before, label, { requireQuantization }) {
  const { json, binByteLength } = parseGlbContainer(outBytes, label);
  const containerInfo = verifyContainerAndJson(json, binByteLength, before, label, { requireQuantization });
  const verifyDoc = await io.readBinary(outBytes);
  const after = snapshotStructure(verifyDoc);
  if (before) assertInvariants(before, after, `${label} round-trip`);
  // JSON names vs NodeIO parsed names on disk/in-memory must agree.
  assertSameMultiset(verifyDoc.getRoot().listNodes().map(n => n.getName()), json.nodes.map(n => n.name), `${label} NodeIO vs JSON node names`);
  assertSameMultiset(verifyDoc.getRoot().listMeshes().map(m => m.getName()), json.meshes.map(m => m.name), `${label} NodeIO vs JSON mesh names`);
  return { after, ...containerInfo };
}

function formatBytes(n) {
  return `${n.toLocaleString('en-US')} B (${(n / 1024 / 1024).toFixed(3)} MiB)`;
}

function computePositionBounds(doc) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const acc = prim.getAttribute('POSITION');
      const arr = acc && acc.getArray();
      if (!arr) continue;
      for (let i = 0; i < arr.length; i += 3) {
        for (let c = 0; c < 3; c++) {
          const v = arr[i + c];
          if (v < min[c]) min[c] = v;
          if (v > max[c]) max[c] = v;
        }
      }
    }
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) throw new Error('Cannot compute POSITION bounds');
  return { min: min.map(v => Number(v.toFixed(6))), max: max.map(v => Number(v.toFixed(6))) };
}

function snapshotCharacterStructure(doc) {
  const root = doc.getRoot();
  const skins = root.listSkins().map(s => ({
    joints: s.listJoints().map(j => j.getName()).join('|'),
    ibm: s.getInverseBindMatrices() ? s.getInverseBindMatrices().getCount() : 0,
  })).sort((a, b) => a.joints.localeCompare(b.joints));
  const animations = root.listAnimations().map(a => ({
    name: a.getName(),
    channels: a.listChannels().map(c => (c.getTargetNode()?.getName() || '?') + ':' + c.getTargetPath()).sort(),
    samplers: a.listSamplers().length,
    keys: a.listSamplers().reduce((sum, s) => sum + (s.getInput()?.getCount() || 0), 0),
  })).sort((a, b) => a.name.localeCompare(b.name));
  return { skins, animations };
}

function assertCharacterInvariants(before, after, stage) {
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    throw new Error(`[${stage}] skinned character skin/animation structure changed`);
  }
}

async function compressFile(io, filePath, label) {
  const beforeBytes = fs.readFileSync(filePath);
  const beforeSize = beforeBytes.byteLength;
  const doc = await io.readBinary(beforeBytes);
  const isCharacter = CHARACTER_FILES.has(path.basename(filePath));
  if (isCharacter) {
    const scene0 = doc.getRoot().listScenes()[0];
    const existing = scene0 && scene0.getExtras();
    if (existing && existing.naiwaBounds && Array.isArray(existing.naiwaBounds.min) && Array.isArray(existing.naiwaBounds.max)) {
      console.log(`${label}: already quantized with scene extras.naiwaBounds — skipped`);
      return;
    }
  }
  const before = snapshotStructure(doc);
  const charBefore = isCharacter ? snapshotCharacterStructure(doc) : null;
  const bounds = isCharacter ? computePositionBounds(doc) : null;

  await doc.transform(
    dedup({ propertyTypes: [PROPERTY_TYPE.ACCESSOR, PROPERTY_TYPE.TEXTURE] }),
    quantize({ ...QUANTIZE_OPTIONS }),
  );
  if (isCharacter) {
    const scene = doc.getRoot().listScenes()[0];
    scene.setExtras({ ...(scene.getExtras() || {}), naiwaBounds: bounds });
  }

  // Transform-time snapshot assertion before encoding.
  const transformed = snapshotStructure(doc);
  assertInvariants(before, transformed, `${label} post-transform`);
  if (isCharacter) assertCharacterInvariants(charBefore, snapshotCharacterStructure(doc), `${label} post-transform`);

  const outBytes = await io.writeBinary(doc);
  const result = await verifyRoundTrip(io, outBytes, before, label, { requireQuantization: true });
  if (isCharacter) {
    const verifyDoc = await io.readBinary(outBytes);
    assertCharacterInvariants(charBefore, snapshotCharacterStructure(verifyDoc), `${label} round-trip`);
    const scene = verifyDoc.getRoot().listScenes()[0];
    const savedBounds = scene && scene.getExtras() && scene.getExtras().naiwaBounds;
    if (!savedBounds || JSON.stringify(savedBounds) !== JSON.stringify(bounds)) {
      throw new Error(`${label}: scene extras.naiwaBounds not preserved through GLB round-trip`);
    }
  }

  // All invariants verified — safe to overwrite target file in place.
  fs.writeFileSync(filePath, outBytes);

  const afterSize = outBytes.byteLength;
  const saved = beforeSize - afterSize;
  const pct = (saved / beforeSize) * 100;
  console.log(
    `${label}: ${beforeSize} -> ${afterSize} bytes ` +
    `(saved ${saved} bytes, ${pct.toFixed(2)}% smaller) | nodes=${result.after.nodeCount} ` +
    `meshes=${result.after.meshCount} prims=${result.after.primCount} tris=${result.after.triangleCount} ` +
    `| extUsed=${JSON.stringify(result.used)} extRequired=${JSON.stringify(result.required)} ` +
    `| buffers=1 embedded (uri=undefined)`,
  );
  return { file: label, before: beforeSize, after: afterSize, saved, pct };
}

async function checkFile(io, filePath, label) {
  const bytes = fs.readFileSync(filePath);
  const size = bytes.byteLength;
  const { after, used, required } = await verifyRoundTrip(io, new Uint8Array(bytes), null, label, { requireQuantization: true });
  // Self-consistency: compare against itself re-read to assert on-disk invariants (same names/counts re-load).
  const reload = await io.readBinary(fs.readFileSync(filePath));
  const reSnap = snapshotStructure(reload);
  assertInvariants(after, reSnap, `${label} --check disk reload`);
  if (CHARACTER_FILES.has(path.basename(filePath))) {
    const scene = reload.getRoot().listScenes()[0];
    const b = scene && scene.getExtras() && scene.getExtras().naiwaBounds;
    if (!b || !Array.isArray(b.min) || b.min.length !== 3 || !Array.isArray(b.max) || b.max.length !== 3) {
      throw new Error(`${label}: missing scene extras.naiwaBounds (needed by riggedCharacter)`);
    }
    const cs = snapshotCharacterStructure(reload);
    if (!cs.skins.length || !cs.animations.length) throw new Error(`${label}: character skin/animation structure missing`);
  }
  console.log(
    `[--check OK] ${label}: ${size} bytes (${formatBytes(size)}) | nodes=${after.nodeCount} (names OK) ` +
    `meshes=${after.meshCount} (names OK) prims=${after.primCount} tris=${after.triangleCount} ` +
    `| extUsed=${JSON.stringify(used)} extRequired=${JSON.stringify(required)} | single embedded BIN buffer (no external .bin)`,
  );
  return { file: label, size };
}

function parseArgs(argv) {
  const args = { root: process.cwd(), check: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') args.check = true;
    else if (a === '--root') {
      if (!argv[i + 1]) throw new Error('--root requires a directory argument');
      args.root = argv[++i];
    } else if (a.startsWith('--root=')) {
      args.root = a.slice('--root='.length);
    } else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/optimize-models.mjs [--root <dir>] [--check]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  args.root = path.resolve(args.root);
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  console.log(`${args.check ? '[--check]' : '[optimize]'} root=${args.root}`);
  const results = [];
  for (const name of TARGET_FILES) {
    const filePath = path.join(args.root, 'assets', name);
    if (!fs.existsSync(filePath)) throw new Error(`Missing target GLB: ${filePath}`);
    results.push(args.check ? await checkFile(io, filePath, name) : await compressFile(io, filePath, name));
  }
  if (!args.check) {
    const totalBefore = results.reduce((s, r) => s + r.before, 0);
    const totalAfter = results.reduce((s, r) => s + r.after, 0);
    const totalSaved = totalBefore - totalAfter;
    console.log(
      `TOTAL: ${totalBefore} -> ${totalAfter} bytes (saved ${totalSaved} bytes, ${((totalSaved / totalBefore) * 100).toFixed(2)}% smaller)`,
    );
  } else {
    const totalSize = results.reduce((s, r) => s + r.size, 0);
    console.log(`[--check PASS] All ${results.length} GLBs verified. Total bytes on disk: ${totalSize}.`);
  }
}

main().catch(err => {
  console.error('ERROR:', err && err.stack ? err.stack : err);
  process.exit(1);
});
