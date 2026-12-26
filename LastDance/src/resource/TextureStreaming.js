import { parseKTX2Header, readTextureGroups } from './KTX2Parser.js';
import { computeNodeWorldTransform } from '../scene/PhysicsSync.js';

const dim = (n, mip) => Math.max(1, n >> mip);
const bytes = (info, mip, format) =>
  Math.ceil(dim(info.width,mip) / format.blockWidth) *
  Math.ceil(dim(info.height,mip) / format.blockHeight) * format.bytesPerBlock * Math.max(1, info.layerCount || 1);

function parseGroup(buffer, info, group, h = parseKTX2Header(buffer)) {
  const expectedLayerCount = info.layerCount ?? h.layerCount;
  const layers = Math.max(1, h.layerCount);
  if (h.width !== dim(info.width,group.firstMip) || h.height !== dim(info.height,group.firstMip) ||
      h.levelCount !== group.mipCount || h.faceCount !== 1 || h.layerCount !== expectedLayerCount || h.depth ||
      (h.levelCount > 1 && (h.width % h.formatInfo.blockWidth || h.height % h.formatInfo.blockHeight)) ||
      h.levels.some(l => l.byteLength !== l.bytesPerRow*l.rowsPerImage*layers ||
        l.byteOffset < 80+24*h.levelCount || l.byteOffset+l.byteLength > buffer.byteLength)) {
    throw Error('Invalid texture group: '+group.path);
  }
  return {buffer, h, group};
}

// One scheduler per ResourceManager. Group indices increase with quality.
export class TextureStreaming {
  constructor(rm) {
    this.rm = rm;
    this.entries = new Set();
    this.onEvent = null;
    this.debugEvents = false;
    this.maxDownloads = 6;
    this.maxUploadBytes = 4*1024*1024;
    this.maxResidentBytes = 256*1024*1024;
    this.distances = [100, 50, 25, 12, 5];
    this.active = 0;
    this.activeSmall = 0;
    this.nextScan = 0;
    this.reserved = 0;
    this.stats = { peakTextureBytes:0, bytesUploaded:0, swaps:0, failures:0 };
  }

  attach(entry) {
    entry.stream = {info:null, level:-1, target:-1, distance:Infinity, job:null, retry:0,
      revision:this.revision(entry), users:new Set()};
    this.entries.add(entry);
    this.nextScan = 0;
    return entry;
  }

  revision(entry) {
    const stat = this.rm.vfs.stat(entry.label);
    return stat ? [stat.size,stat.mtimeMs].join(':') : null;
  }

  _usesAbortSignal(entry) {
    const provider = this.rm.vfs.resolveHandle(entry.label)?.provider;
    return Boolean(provider?.batch || provider?.baseUrl);
  }

  cancel(entry) {
    const s = entry.stream;
    if (!s?.job) return;
    const job = s.job;
    s.job = null;
    job.cancelled = true;
    this.reserved -= job.reserve;
    if (job.controller) job.controller.abort('cancelled');
  }

  emit(type, entry, previous = null, error = null) {
    if (!this.onEvent || (!error && !this.debugEvents)) return;
    try {
      this.onEvent({type, path:entry.label, width:entry.width, height:entry.height,
        bytes:entry.byteSize, previous, error});
    } catch (err) {
      // Diagnostics must not turn a successful GPU swap into a failed job.
      console.warn('[TextureStreaming] Event listener failed',err);
    }
  }

  failure(entry, err) {
    this.stats.failures++;
    this.emit(entry.texture ? 'WARN' : 'ERROR',entry,null,err);
  }

  remove(entry) {
    this.cancel(entry);
    if (this.entries.delete(entry) && entry.texture) this.emit('EVICT',entry);
  }

  dispose() {
    this.onEvent = null;
    for (const e of this.entries) this.remove(e);
  }

  // Keep the logical entry and material slots alive when the editor rebuilds a file.
  refresh() {
    for (const e of this.entries) {
      const revision = this.revision(e);
      if (revision === e.stream.revision) continue;
      this.cancel(e);
      Object.assign(e.stream,{info:null,revision,level:-1,target:-1,retry:0,costs:null,base:null});
    }
    this.nextScan = 0;
  }

  async download(entry, target, job) {
    const signal = job?.controller?.signal;
    const isCancelled = () => Boolean(job?.cancelled || signal?.aborted);
    const {info,level} = entry.stream;
    if (level < 0) {
      const buffer = await this.rm.vfs.readAll(entry.label, signal ? {signal} : {});
      if (isCancelled()) return null;
      const h = parseKTX2Header(buffer);
      const description = readTextureGroups(buffer,entry.label,h) ?? {
        width:h.width, height:h.height,
        groups:[{path:entry.label,firstMip:0,mipCount:h.levelCount,size:buffer.byteLength}]
      };
      description.layerCount = h.layerCount;
      return [{...parseGroup(buffer,description,description.groups[0],h),description}];
    }
    const parts = [];
    for (const group of info.groups.slice(level+1,target+1)) {
      const {hash,size,path} = group;
      const buffer = await this.rm.vfs.readAll(path, signal ? {signal,hash,size} : {hash,size});
      if (isCancelled()) return null;
      if (buffer.byteLength !== size) throw Error('Invalid texture group size: '+path);
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
      if (Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('') !== hash) {
        throw Error('Texture group content mismatch: '+path);
      }
      if (isCancelled()) return null;
      if (readTextureGroups(buffer,path)) throw Error('Unexpected nested texture chain: '+path);
      parts.push(parseGroup(buffer,info,group));
    }
    return parts;
  }

  commit(entry, target, parts) {
    const rm = this.rm;
    const device = rm.gpu.device;
    const s = entry.stream;
    if (entry.disposed || !this.entries.has(entry)) throw Error('Expired texture entry');
    const {level} = s;
    const info = level < 0 ? parts[0]?.description : s.info;
    if (!info || parts.length !== Math.max(0,target-level) ||
        parts.some((part,i) => part.group !== info.groups[level+1+i])) {
      throw Error('Incomplete or stale streaming chain: '+entry.label);
    }
    const first = info.groups[target].firstMip;
    const end = info.groups[0].firstMip+info.groups[0].mipCount;
    const oldFirst = level < 0 ? end : info.groups[level].firstMip;
    const fmt = level < 0 ? parts[0].h.formatInfo : s.format;
    if (fmt.isASTC && !rm.gpu.supportsASTC) throw Error('Device does not support ASTC: '+entry.label);
    if (fmt.isBC && !rm.gpu.supportsBC) throw Error('Device does not support BC: '+entry.label);
    if (parts.some(p=>p.h.formatInfo.gpuFormat !== fmt.gpuFormat)) {
      throw Error('Unsupported or mixed texture formats: '+entry.label);
    }
    const isArray = (info.layerCount || 0) > 0;
    const layers = Math.max(1, info.layerCount || 1);
    const width = dim(info.width,first), height = dim(info.height,first);
    if (width > device.limits?.maxTextureDimension2D || height > device.limits?.maxTextureDimension2D) {
      throw Error('Texture exceeds device limit');
    }
    if (isArray && device.limits?.maxTextureArrayLayers && layers > device.limits.maxTextureArrayLayers) {
      throw Error('Texture array layers exceed device limit');
    }
    let byteSize = 0;
    for (let m=first;m<end;m++) byteSize += bytes(info,m,fmt);
    const texture = device.createTexture({label:entry.label, size:[Math.max(width,fmt.blockWidth),Math.max(height,fmt.blockHeight),layers],
      format:fmt.gpuFormat, mipLevelCount:end-first,
      usage:GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC});
    let view;
    try {
      for (const {buffer,h,group} of parts) {
        for (const l of h.levels.slice().reverse()) {
          device.queue.writeTexture({texture,mipLevel:group.firstMip+l.level-first},
            new Uint8Array(buffer,l.byteOffset,l.byteLength),
            {bytesPerRow:l.bytesPerRow,rowsPerImage:l.rowsPerImage},[l.copyWidth,l.copyHeight,layers]);
        }
      }
      if (level >= 0) {
        const encoder = device.createCommandEncoder();
        for (let m=Math.max(first,oldFirst);m<end;m++) {
          const w = Math.ceil(dim(info.width,m)/fmt.blockWidth)*fmt.blockWidth;
          const h = Math.ceil(dim(info.height,m)/fmt.blockHeight)*fmt.blockHeight;
          encoder.copyTextureToTexture({texture:entry.texture,mipLevel:m-oldFirst},
            {texture,mipLevel:m-first},[w,h,layers]);
        }
        device.queue.submit([encoder.finish()]);
      }
      view = isArray
        ? texture.createView({dimension:'2d-array', baseArrayLayer:0, arrayLayerCount:layers})
        : texture.createView();
    } catch (err) {
      texture.destroy();
      throw err;
    }
    this.stats.peakTextureBytes = Math.max(this.stats.peakTextureBytes, rm.gpuTextureBytes + byteSize);
    this.stats.swaps++;
    this.stats.bytesUploaded += parts.reduce((sum,p) => sum+p.h.levels.reduce((n,l)=>n+l.byteLength,0),0);
    if (entry.texture) rm._pendingDestroyResources.push(entry.texture);
    rm.gpuTextureBytes += byteSize-entry.byteSize;
    const previous = this.debugEvents && level >= 0 ? {width:entry.width,height:entry.height} : null;
    Object.assign(entry,{texture,view,view2d:null,width,height,layerCount:info.layerCount || 0,isArray,format:fmt.gpuFormat,byteSize,version:(entry.version||0)+1});
    if (level < 0) {
      s.info = info;
      s.costs = null;
      this.nextScan = 0;
      this.setTarget(s);
    }
    s.format = fmt;
    s.level = target;
    this._notifyUsers(entry);
    this.emit(level < 0 ? 'LOAD' : target > level ? 'UPGRADE' : 'DOWNGRADE',entry,previous);
  }

  _notifyUsers(entry) {
    const rm = this.rm;
    for (const user of entry.stream.users) {
      if (typeof user === 'function') {
        user(entry);
      } else if (typeof user.onTextureUpdated === 'function') {
        user.onTextureUpdated(entry);
      } else {
        rm._materialStore.rebuildMaterialBindGroup(user);
        rm._materialStore.markMaterialDirty(user);
      }
    }
  }

  // Direct loadTexture callers may await a usable base without a running render loop.
  async base(entry) {
    const s = entry.stream;
    s.direct = true;
    if (s.level >= 0) return entry;
    if (s.base) return s.base;
    // Reuse a pending base read if the scene scheduler already started it.
    const pending = s.job?.promise;
    if (!pending) this.cancel(entry);
    const controller = s.job?.controller ?? (this._usesAbortSignal(entry) ? new AbortController() : null);
    const job = s.job ?? {controller,reserve:0,cancelled:false};
    s.job = job;
    const base = (pending ?? this.download(entry,0,job)).then(parts=>{
      if (s.job !== job || !parts) throw Error('Expired texture request');
      this.commit(entry,0,parts);
      return entry;
    }).catch(err=>{
      if (s.job === job) this.failure(entry,err);
      throw err;
    }).finally(()=>{
      if (s.job === job) this.cancel(entry);
      if (s.base === base) s.base = null;
    });
    s.base = base;
    return base;
  }

  setTarget(s) {
    s.target = -1;
    for (let i=0; i<(s.info?.groups.length ?? 1); i++) {
      if (s.distance <= this.distances[Math.min(i,this.distances.length-1)]) s.target = i;
    }
  }

  scan(scene, eye, focus, now) {
    const distances = new Map();
    const pos = new Float32Array(3), rot = new Float32Array(4), scale = new Float32Array(3);
    for (const id of scene.renderNodes) {
      const p = computeNodeWorldTransform(scene,id,pos,rot,scale).pos;
      let d = Math.hypot(p[0]-eye[0],p[1]-eye[1],p[2]-eye[2]);
      if (scene.allocator.active[focus]) {
        for (let n=id;scene.allocator.active[n];n=scene.allocator.parentOf[n]) {
          if (n === focus) { d = 0; break; }
        }
      }
      for (let i=0;i<scene.bucketCounts[id];i++) {
        const mat = scene.buckets[scene.bucketIds[id]+i].materialId;
        distances.set(mat,Math.min(d,distances.get(mat) ?? Infinity));
      }
    }
    for (const e of this.entries) {
      const s = e.stream;
      s.distance = Infinity;
      for (const user of s.users) {
        if (typeof user === 'object' && user && 'materialId' in user) {
          s.distance = Math.min(s.distance, distances.get(user.materialId) ?? Infinity);
        } else if (typeof user === 'object' && user && typeof user.getStreamingDistance === 'function') {
          s.distance = Math.min(s.distance, user.getStreamingDistance(eye) ?? Infinity);
        }
      }
      this.setTarget(s);
      if (s.target >= s.level || s.lastUse == null) s.lastUse = now;
      if (s.job && !s.base && s.job.target > s.target) this.cancel(e);
    }
  }

  update(scene, eye, focus, now = performance.now()) {
    if (!this.entries.size || !scene.renderNodes) return;
    const origin = scene.streamingOrigin ?? (scene.allocator.active[scene.streamingPlayerNodeId]
      ? computeNodeWorldTransform(scene,scene.streamingPlayerNodeId).pos : eye);
    if (!origin) return;
    if (now >= this.nextScan || this.scene !== scene || focus !== this.focus) {
      this.scan(scene,origin,focus,now);
      this.nextScan = now+100;
      this.scene = scene;
      this.focus = focus;
    }
    let uploaded = 0;
    const candidates = [];
    for (const e of this.entries) {
      const s = e.stream;
      const job = s.job;
      if (s.base) continue;
      if (job?.parts) {
        if (uploaded && uploaded+job.reserve > this.maxUploadBytes) continue;
        try {
          this.commit(e,job.target,job.parts);
          uploaded += job.reserve;
        } catch (err) {
          this.failure(e,err);
          s.retry = now+3000;
          console.warn(err);
        }
        this.cancel(e);
      }
      if (s.job || now < s.retry) continue;
      if (!s.direct && s.target < 0 && s.level >= 0 && now-s.lastUse > 2000 &&
          (this.rm.gpuTextureBytes > this.maxResidentBytes || !s.users.size || s.distance === Infinity)) {
        this.emit('EVICT',e);
        this.rm.gpuTextureBytes -= e.byteSize;
        this.rm._pendingDestroyResources.push(e.texture);
        Object.assign(e,{texture:null,view:null,view2d:null,width:0,height:0,byteSize:0,version:e.version+1});
        s.level = -1;
        this._notifyUsers(e);
        continue;
      }
      if (s.level > Math.max(0,s.target) && now-s.lastUse > 2000 && uploaded < this.maxUploadBytes) {
        try {
          this.commit(e,Math.max(0,s.target),[]);
          uploaded += e.byteSize;
        } catch (err) { this.failure(e,err); s.retry = now+3000; console.warn(err); }
      }
      if (s.target > s.level) candidates.push(e);
    }
    candidates.sort((a,b)=>a.stream.level-b.stream.level || a.stream.distance-b.stream.distance);
    for (const e of candidates) {
      if (this.reserved >= this.maxResidentBytes) break;
      const s = e.stream;
      if (!s.costs) {
        let total = 0;
        s.costs = s.info?.groups.map(g => (total += g.size)) ?? [this.rm.vfs.stat(e.label)?.size ?? 65536];
        const provider = this.rm.vfs.resolveHandle(e.label)?.provider;
        const batch = provider?.batch;
        s.batchSlots = batch && (batch.revision || provider.indexed) && s.costs[0] <= batch.threshold && Date.now() >= batch.disabledUntil ? batch.maxFiles*batch.parallel : 0;
      }
      const small = s.level < 0 && s.batchSlots > 0;
      // Logical base reads may share one POST. Do not cap that POST at six files.
      if (small ? this.activeSmall >= s.batchSlots : this.active >= this.maxDownloads) continue;
      let target = s.level < 0 ? 0 : s.target;
      let reserve = 0;
      for (;target > s.level;target--) {
        reserve = s.costs[target];
        if (target === 0 || reserve+this.reserved+this.rm.gpuTextureBytes <= this.maxResidentBytes) break;
      }
      if (target === s.level) continue;
      const controller = this._usesAbortSignal(e) ? new AbortController() : null;
      const job = {target,reserve,controller,cancelled:false};
      s.job = job;
      this.reserved += reserve;
      if (small) this.activeSmall++;
      else this.active++;
      const promise = this.download(e,target,job);
      Object.assign(job,{promise});
      promise.then(parts=>{
        if (s.job === job && parts) Object.assign(job,{parts});
      }).catch(err=>{
        if (s.job !== job || s.base) return;
        this.failure(e,err);
        s.retry = performance.now()+3000;
        this.cancel(e);
        console.warn(err);
      }).finally(()=>{ if (small) this.activeSmall--; else this.active--; });
    }
  }
}
