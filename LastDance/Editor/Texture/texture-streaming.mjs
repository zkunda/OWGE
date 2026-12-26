// Final publishing pass over complete, pre-compressed Assets. Never edits RawAssets.
import { readGLB, extractMeshGLB } from '../Animation/glb-core.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseKTX2Header, readKTX2Metadata, readTextureGroups, STREAMING_KEY } from '../../src/resource/KTX2Parser.js';

const defaults = [64, 256, 512, 1024, 2048, 4096];
const hash = data => createHash('sha256').update(data).digest('hex');
const align = (v, n) => Math.ceil(v / n) * n;
const json = name => JSON.parse(fs.readFileSync(name, 'utf8'));

function config(file, local = false) {
  if (!fs.existsSync(file)) return {};
  try {
    const doc = json(file);
    if (doc.version !== 1 || (local && doc.type !== 'texture')) throw Error('expected version 1 texture metadata');
    const s = (local ? doc : doc.texture)?.streaming;
    if (s === undefined) return {};
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw Error('invalid streaming');
    if ('enabled' in s && typeof s.enabled !== 'boolean') throw Error('invalid enabled');
    if ('levels' in s && (!Array.isArray(s.levels) || !s.levels.length ||
      s.levels.some((v,i) => !Number.isSafeInteger(v) || v <= (s.levels[i-1] ?? 0)))) {
      throw Error('levels must be strictly increasing positive integers');
    }
    return s;
  } catch (err) { throw Error(file + ': ' + err.message); }
}

function payloads(data, h) {
  return h.levels.map(l => {
    if (l.byteLength !== l.bytesPerRow * l.rowsPerImage || l.byteOffset + l.byteLength > data.length ||
        l.byteLength !== l.uncompressedByteLength) throw Error('invalid KTX2 level length');
    return data.subarray(l.byteOffset, l.byteOffset + l.byteLength);
  });
}

function metadata(src,h,streaming) {
  const entries = readKTX2Metadata(src,h);
  entries.delete(STREAMING_KEY);
  if (streaming) entries.set(STREAMING_KEY,Buffer.from(JSON.stringify(streaming)));
  const keys = [...entries.keys()].sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)));
  return Buffer.concat(keys.map(key=>{
    const name = Buffer.from(key+'\0');
    const value = entries.get(key);
    const len = name.length+value.length;
    const record = Buffer.alloc(4+align(len,4));
    record.writeUInt32LE(len);
    name.copy(record,4);
    record.set(value,4+name.length);
    return record;
  }));
}

// Rebase DFD/KVD and rebuild level offsets. Never copy a stale group descriptor.
function encode(src, h, width, height, layers, streaming = null) {
  const meta = [];
  let end = 80 + layers.length * 24;
  if (h.dfdByteOffset+h.dfdByteLength > src.length) throw Error('truncated metadata');
  const dfd = src.subarray(h.dfdByteOffset,h.dfdByteOffset+h.dfdByteLength);
  for (const data of [dfd,metadata(src,h,streaming)]) {
    end = align(end,4);
    meta.push({pos:data.length ? end : 0,data});
    end += data.length;
  }
  const positions = [];
  for (let i = layers.length-1; i >= 0; i--) {
    positions[i] = align(end, h.formatInfo.bytesPerBlock);
    end = positions[i] + layers[i].length;
  }
  const out = Buffer.alloc(end);
  src.copy(out,0,0,80);
  out.writeUInt32LE(width,20);
  out.writeUInt32LE(height,24);
  out.writeUInt32LE(layers.length,40);
  meta.forEach(({pos,data},i) => {
    out.writeUInt32LE(pos,48+8*i);
    out.writeUInt32LE(data.length,52+8*i);
    data.copy(out,pos);
  });
  layers.forEach((data,i) => {
    [positions[i],data.length,data.length].forEach((v,j) => out.writeBigUInt64LE(BigInt(v),80+24*i+8*j));
    data.copy(out,positions[i]);
  });
  const check = payloads(out,parseKTX2Header(out));
  if (check.some((v,i) => !v.equals(layers[i]))) throw Error('lossy split');
  return out;
}

export function splitTexture(src, levels = defaults) {
  const h = parseKTX2Header(src);
  if (h.layerCount || h.faceCount !== 1 || h.pixelDepth || !h.height) throw Error('expected 2D texture');
  const max = Math.max(h.width,h.height);
  if (h.levelCount !== Math.floor(Math.log2(max))+1) throw Error('expected a complete mip chain');
  const layers = payloads(src,h);
  // A one-level constant texture has no additional group. Keep its original bytes.
  if (h.levelCount === 1) return [{firstMip:0,mipCount:1,size:max,data:src}];
  const groups = [];
  let end = layers.length;
  for (const limit of [...levels,max]) {
    const start = h.levels.findIndex(l => Math.max(l.width,l.height) <= limit);
    if (start < 0 || start >= end) continue;
    const {width,height} = h.levels[start];
    if (width % h.formatInfo.blockWidth || height % h.formatInfo.blockHeight) {
      throw Error('unaligned GPU base level ' + width + 'x' + height + ', adjust levels');
    }
    groups.push({ firstMip:start, mipCount:end-start, size:Math.max(width,height),
      data:encode(src,h,width,height,layers.slice(start,end)) });
    end = start;
  }
  return groups;
}

function scan(root, dir = root) {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e => {
    const name = path.join(dir,e.name);
    if (e.isDirectory()) return scan(root,name);
    if (!e.isFile() || e.name === '.DS_Store' || e.name.endsWith('.meta.json') || name === path.join(root,'index.json')) return [];
    return ['/Assets/'+path.relative(root,name).split(path.sep).join('/')];
  }).sort();
}

// Only for pipeline-produced mesh GLBs whose materials are fully externalized.
function externalMesh(file) {
  const {gltf,bin} = readGLB(file);
  if (!gltf.images?.some(i=>i.bufferView !== undefined)) return null;
  if (gltf.animations?.length || !gltf.materials?.length || gltf.asset?.generator !== 'LastDance AnimationEditor') {
    throw Error('Expected split mesh from glb-editor: '+file);
  }
  for (const m of gltf.materials) {
    const name = m.name?.replace(/[^a-zA-Z0-9._-]/g,'_');
    const sidecar = path.join(path.dirname(file),'materials',name+'.material.json');
    if (!name || !fs.existsSync(sidecar)) throw Error('Missing material '+sidecar);
    const material = json(sidecar);
    for (const slot of Object.values(material.textures ?? {})) {
      if (!slot) continue;
      const logical = typeof slot === 'string' ? slot : slot.path;
      if (!logical || !fs.existsSync(path.join(path.dirname(file),'..',logical.replace(/^\/Assets\//,'')))) {
        throw Error('Missing external texture '+logical);
      }
    }
    if (m.pbrMetallicRoughness) {
      delete m.pbrMetallicRoughness.baseColorTexture;
      delete m.pbrMetallicRoughness.metallicRoughnessTexture;
    }
    delete m.emissiveTexture;
    delete m.normalTexture;
    delete m.occlusionTexture;
  }
  return extractMeshGLB(gltf,bin).glb;
}

export function publish(project,{externalMaterials=false}={}) {
  const root = path.resolve(project,'Assets');
  const raw = path.resolve(project,'RawAssets');
  const settings = config(path.join(raw,'pipeline.json'));
  const index = path.join(root,'index.json');
  const previous = new Map((fs.existsSync(index) ? json(index).files ?? [] : []).map(e=>[e.path,e]));
  const disk = key => {
    if (!key.startsWith('/Assets/') || key.includes('..') || key.includes('\\')) throw Error('invalid asset path '+key);
    return path.join(root,key.slice(8));
  };
  const files = scan(root);
  const generated = new Set();
  const roots = new Map();
  const bases = new Set();
  // Only the offline migration path accepts the former index-based layout.
  for (const key of files) {
    if (!key.endsWith('.ktx2')) continue;
    const src = fs.readFileSync(disk(key));
    const legacy = previous.get(key);
    let info = readTextureGroups(src,key);
    if (!info && legacy?.streaming && hash(src) === legacy.hash) info = legacy.streaming;
    if (!info) continue;
    roots.set(key,info);
    for (const g of info.groups.slice(1)) {
      if (!/^.+\.\d+\.ktx2$/.test(g.path) || g.path.replace(/\.\d+\.ktx2$/,'.ktx2') !== key || generated.has(g.path)) {
        throw Error('Invalid generated file '+g.path);
      }
      const content = fs.readFileSync(disk(g.path));
      if (hash(content) !== (g.hash ?? previous.get(g.path)?.hash)) throw Error('modified output '+g.path);
      generated.add(g.path);
    }
  }
  const staged = fs.mkdtempSync(path.join(project,'.texture-build-'));
  const plans = new Map();
  try {
    for (const key of files) {
      if (externalMaterials && /^\/Assets\/[^/]+\/[^/]+\.glb$/.test(key)) {
        const bytes = externalMesh(disk(key));
        if (bytes) {
          const tmp = path.join(staged,String(plans.size));
          fs.writeFileSync(tmp,bytes);
          plans.set(key,tmp);
        }
      }
      if (!key.endsWith('.ktx2') || generated.has(key)) continue;
      const meta = path.join(raw,key.slice(8,-5)+'.meta.json');
      if (fs.existsSync(meta)) {
        const stem = path.basename(meta,'.meta.json');
        if (fs.readdirSync(path.dirname(meta)).filter(f=>path.parse(f).name===stem).length>1) throw Error('ambiguous '+meta);
      }
      const opts = {...settings,...config(meta,true)};
      let src = fs.readFileSync(disk(key));
      const old = roots.get(key);
      // Repeated builds can regroup or disable streaming without recompressing the source.
      if (old) {
        const {width,height,groups} = old;
        const layers = groups.slice().reverse().flatMap(g=>{
          const buf = fs.readFileSync(disk(g.path));
          return payloads(buf,parseKTX2Header(buf));
        });
        src = encode(src,parseKTX2Header(src),width,height,layers);
      } else if (!opts.enabled) continue;
      const {width,height} = parseKTX2Header(src);
      let parts;
      try { parts = opts.enabled ? splitTexture(src,opts.levels) : [{data:src}]; }
      catch (err) { throw Error(key+': '+err.message); }
      if (parts.length > 1) {
        bases.add(key);
        const [base,...increments] = parts;
        const descriptor = {version:1,width,height,baseMip:base.firstMip,
          groups:increments.map(({firstMip,mipCount,size,data})=>({
            file:path.basename(key,'.ktx2')+'.'+size+'.ktx2',firstMip,mipCount,size:data.length,hash:hash(data)
          }))};
        const h = parseKTX2Header(base.data);
        base.data = encode(base.data,h,h.width,h.height,payloads(base.data,h),descriptor);
        readTextureGroups(base.data,key);
      }
      parts.forEach(({size,data},i)=>{
        const target = i ? key.slice(0,-5)+'.'+size+'.ktx2' : key;
        if (plans.has(target) || (i && files.includes(target) && !generated.has(target))) throw Error('output collision '+target);
        const tmp = path.join(staged,String(plans.size));
        fs.writeFileSync(tmp,data);
        plans.set(target,tmp);
      });
    }
    // Publish the referenced bytes before exposing a new descriptor.
    for (const [key,tmp] of plans) if (!bases.has(key)) fs.renameSync(tmp,disk(key));
    for (const [key,tmp] of plans) if (bases.has(key)) fs.renameSync(tmp,disk(key));
    for (const key of generated) if (!plans.has(key)) fs.rmSync(disk(key),{force:true});
    const result = scan(root).map(key=>{
      const data = fs.readFileSync(disk(key));
      const entry = {path:key,size:data.length,hash:hash(data)};
      return entry;
    });
    const tmp = path.join(staged,'index.json');
    fs.writeFileSync(tmp,JSON.stringify({files:result},null,2)+'\n');
    fs.renameSync(tmp,index);
    return result;
  } finally { fs.rmSync(staged,{recursive:true,force:true}); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw Error('Usage: node LastDance/Editor/Texture/texture-streaming.mjs projects/<ProjectName>');
  const list = publish(process.argv[2],{externalMaterials:process.argv.includes('--external-materials')});
  console.log(list.length,'published files');
}
