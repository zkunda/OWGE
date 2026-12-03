/**
 * Node.js GLB 读写薄封装（复用跨端 `glb-codec.js`，供 `glb-editor.mjs` CLI 与 Node 脚本使用）。
 */

import fs from 'node:fs';
import {
  parseGLBBuffer,
  encodeGLB,
  patchAnimationExtrasGLB,
  getAnimationDuration,
  extractMeshGLB,
  extractAnimationsGLB,
  compilePattern,
  parseIndexList,
  sanitizeFileName,
  getAnimPrefix,
} from './glb-codec.js';

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

export function readGLBJsonOnly(filePath) {
  const stat = fs.statSync(filePath);
  const fd = fs.openSync(filePath, 'r');
  try {
    const hdr = Buffer.alloc(20);
    fs.readSync(fd, hdr, 0, 20, 0);
    if (hdr.readUInt32LE(0) !== GLB_MAGIC) {
      throw new Error(`Not a valid GLB file: ${filePath}`);
    }
    const version = hdr.readUInt32LE(4);
    if (version !== 2) {
      throw new Error(`Unsupported glTF version ${version} in ${filePath}`);
    }
    const jsonLen = hdr.readUInt32LE(12);
    const jsonType = hdr.readUInt32LE(16);
    if (jsonType !== CHUNK_JSON) {
      throw new Error(`First chunk is not JSON in ${filePath}`);
    }
    const jsonBuf = Buffer.alloc(jsonLen);
    fs.readSync(fd, jsonBuf, 0, jsonLen, 20);
    const gltf = JSON.parse(jsonBuf.toString('utf8'));
    const binOffset = 20 + jsonLen;
    let binLen = 0;
    if (binOffset + 8 <= stat.size) {
      const binHdr = Buffer.alloc(8);
      fs.readSync(fd, binHdr, 0, 8, binOffset);
      if (binHdr.readUInt32LE(4) === CHUNK_BIN) {
        binLen = binHdr.readUInt32LE(0);
      }
    }
    return { gltf, fileSize: stat.size, jsonLen, binLen };
  } finally {
    fs.closeSync(fd);
  }
}

export function readGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  return parseGLBBuffer(buf);
}

export {
  parseGLBBuffer,
  encodeGLB,
  patchAnimationExtrasGLB,
  getAnimationDuration,
  extractMeshGLB,
  extractAnimationsGLB,
  compilePattern,
  parseIndexList,
  sanitizeFileName,
  getAnimPrefix,
};
