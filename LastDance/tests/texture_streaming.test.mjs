import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { createHash } from 'node:crypto';
import { publish, splitTexture } from '../Editor/Texture/texture-streaming.mjs';
import { KTX2_MAGIC, readTextureGroups, parseKTX2Header } from '../src/resource/KTX2Parser.js';
import { ResourceManager } from '../src/resource/ResourceManager.js';
import { HttpFileSystem } from '../src/resource/HttpFileSystem.js';
import { createRequestHandler } from '../../WebServer/server.mjs';
import { packEngine } from '../../WebServer/pack.mjs';

const hash = b=>createHash('sha256').update(b).digest('hex');
function image(width=2048,height=width) {
  const n = Math.floor(Math.log2(width))+1;
  const header = Buffer.alloc(80+24*n);
  header.set(KTX2_MAGIC);
  [157,1,width,height,0,0,1,n,0].forEach((x,i)=>header.writeUInt32LE(x,12+i*4));
  const list = [header];
  let p = header.length;
  for (let m=n-1;m>=0;m--) {
    const len = Math.max(1,Math.ceil((width>>m)/4))*Math.max(1,Math.ceil((height>>m)/4))*16;
    [p,len,len].forEach((x,i)=>header.writeUInt32LE(x,80+24*m+8*i));
    list.push(Buffer.alloc(len,m));
    p+=len;
  }
  return Buffer.concat(list);
}
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'owge-stream-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for (const name of ['Assets','RawAssets']) fs.mkdirSync(path.join(dir,name));
  fs.writeFileSync(path.join(dir,'RawAssets/pipeline.json'),JSON.stringify({version:1,texture:{streaming:{enabled:true}}}));
  fs.writeFileSync(path.join(dir,'Assets/a.ktx2'),image());
  return dir;
}
test('P0: exact mip coverage, metadata inheritance, repeatable regroup and opt-out',t=>{
  const dir = fixture(t);
  const meta = path.join(dir,'RawAssets/a.meta.json');
  const build = ()=>{
    assert.ok(publish(dir).every(e=>!('streaming' in e)));
    return readTextureGroups(fs.readFileSync(path.join(dir,'Assets/a.ktx2')),'/Assets/a.ktx2')?.groups.map(g=>g.firstMip);
  };
  assert.deepEqual(build(),[5,3,2,1,0]);
  fs.unlinkSync(path.join(dir,"Assets/index.json"));
  assert.deepEqual(build(),[5,3,2,1,0]);
  const set = streaming=>fs.writeFileSync(meta,JSON.stringify({version:1,type:'texture',streaming}));
  set({levels:[128,512]});
  assert.deepEqual(build(),[4,2,0]);
  set({levels:[128,128]});
  assert.throws(build,/a.meta.json/);
  set({enabled:false});
  assert.equal(build(),undefined);
  const full = fs.readFileSync(path.join(dir,'Assets/a.ktx2'));
  assert.equal(parseKTX2Header(full).levelCount,12);
  assert.equal(fs.readdirSync(path.join(dir,'Assets')).length,2);
  fs.unlinkSync(meta);
  assert.deepEqual(build(),[5,3,2,1,0]);
  assert.deepEqual(splitTexture(image(768,384)).map(g=>g.size),[48,192,384,768]);
  assert.equal(splitTexture(image(32)).length,1);
  assert.throws(()=>splitTexture(image(260)),/unaligned/);
  for (const {data,firstMip} of splitTexture(full)) {
    const h = parseKTX2Header(data);
    for (const l of h.levels) assert.ok(data.subarray(l.byteOffset,l.byteOffset+l.byteLength).every(b=>b===firstMip+l.level));
  }
});

function manager() {
  globalThis.GPUTextureUsage ??= {COPY_SRC:1,COPY_DST:2,TEXTURE_BINDING:4};
  globalThis.GPUBufferUsage ??= {UNIFORM:64,COPY_DST:8,STORAGE:128};
  globalThis.GPUShaderStage ??= {VERTEX:1,FRAGMENT:2,COMPUTE:4};
  const copies = [];
  const rm = new ResourceManager({supportsASTC:true,device:{
    createTexture:d=>({...d,createView:()=>({d}),destroy(){this.dead=true;}}),
    createBuffer:()=>({destroy(){}}),createBindGroupLayout:d=>d,createSampler:d=>d,createBindGroup:d=>d,
    createCommandEncoder:()=>({copyTextureToTexture:(a,b,size)=>copies.push([a.mipLevel,b.mipLevel,size]),finish(){}}),
    queue:{writeBuffer(){},writeTexture(){},submit(){}}
  }});
  rm.init();
  return {rm,copies};
}
const tick = ()=>new Promise(r=>setImmediate(r));
test('P1: editor mount, fallback, shared slots, player and focus scheduling, GPU copy and release',async t=>{
  const dir = fixture(t);
  fs.writeFileSync(path.join(dir,'Assets/m.material.json'),JSON.stringify({version:1,textures:{albedo:'/Assets/a.ktx2'}}));
  publish(dir);
  const reads=[];
  const {rm,copies} = manager();
  const events = [];
  rm.streaming.onEvent = event=>events.push(event);
  rm.streaming.debugEvents = true;
  const bridge = {
    listIndex:async()=>fs.readdirSync(path.join(dir,'Assets')).map(name=>({path:'/'+name,size:fs.statSync(path.join(dir,'Assets',name)).size})),
    readRange(){throw Error('unexpected Range');},
    async readAll(file) { reads.push(file); return fs.readFileSync(path.join(dir,'Assets',file)); }
  };
  await rm.mountElectronLocalFS({bridge});
  const mat = await rm.loadMaterial('/m.material.json',{awaitTextures:false});
  const entry = mat.textures.albedo;
  const other = rm.createMaterial({textures:{albedo:entry}});
  assert.equal(entry.texture,null);
  const old = other.bindGroup;
  const scene = {renderNodes:new Set([0]),allocator:{active:[1,1],parentOf:[0xffffffff,0xffffffff]},
    localPos:[0,0,0,0,0,1],localRot:[0,0,0,1],localScale:[1,1,1],
    bucketIds:[0],bucketCounts:[1],buckets:[{materialId:mat.materialId}]};
  const update = async (now,d,focus)=>{ rm.streaming.update(scene,[0,0,d],focus,now); await entry.stream.job?.promise; await tick(); };
  await update(0,200);
  assert.equal(entry.texture,null);
  await update(200,45);
  await update(201,45);
  assert.equal(entry.width,64);
  assert.notEqual(other.bindGroup,old);
  await update(202,45);
  assert.equal(entry.width,256);
  assert.deepEqual(copies[0],[0,2,[64,64,1]]);
  await update(400,10);
  await update(401,10);
  assert.equal(entry.width,1024);
  scene.streamingPlayerNodeId = 1;
  await update(600,200);
  await update(601,200);
  assert.equal(entry.width,2048);
  assert.equal(reads.filter(p=>p.endsWith('.ktx2')).length,5);
  scene.streamingPlayerNodeId = undefined;
  await update(700,200,0);
  await update(701,200);
  await update(3000,200);
  assert.equal(entry.width,64);
  assert.equal(entry.byteSize,5488);
  assert.equal(reads.filter(p=>p.endsWith('.ktx2')).length,5);
  rm.releaseMaterial(other,true);
  assert.equal(entry.disposed,false);
  await update(3300,0);
  rm.releaseMaterial(mat,true);
  assert.deepEqual(events.map(e=>e.type),['LOAD','UPGRADE','UPGRADE','UPGRADE','DOWNGRADE','EVICT']);
  assert.equal(events[1].previous.width,64);
  assert.equal(events[1].width,256);
  assert.equal(events.at(-1).bytes,5488);
  assert.equal(rm.streaming.entries.size,0);
  assert.equal(rm.streaming.reserved,0);
  assert.equal(rm.gpuTextureBytes,0);
  rm.dispose();
});

test('P2: WebServer batch, partial cache hits, immutable GET, static fallback and pack isolation',async t=>{
  const dir = fixture(t);
  for (const id of ['A','B','C','D']) fs.writeFileSync(path.join(dir,'Assets',id),id);
  const files = publish(dir);
  const requests = [];
  const handler = createRequestHandler(dir,{batch:true,production:true});
  const baseUrl = 'http://localhost';
  // Exercise the actual server handler without requiring a listening socket.
  const fetch = (url,opts={}) => new Promise((resolve,reject)=>{
    const u = new URL(url);
    const req = Object.assign(Readable.from(opts.body ? [Buffer.from(opts.body)] : []),
      {method:opts.method ?? 'GET',url:u.pathname+u.search,headers:new Headers(opts.headers)});
    req.headers = Object.fromEntries(req.headers.entries());
    const parts = [];
    const res = new Writable({write(chunk,encoding,next){parts.push(chunk);next();}});
    res.writeHead = (status,headers)=>{res.status=status;res.headers=headers;res.headersSent=true;};
    res.on('finish',()=>resolve(new Response(Buffer.concat(parts),{status:res.status,headers:res.headers})));
    res.on('error',reject);
    handler(req,res);
  });
  const cache = new Map();
  const cacheDB = {async get(k){return cache.get(k);},async put(k,v){cache.set(k,v);}};
  const provider = new HttpFileSystem({baseUrl,batch:{enabled:true,cacheDB,url:baseUrl+'/api/assets/batch'},
    fetchImpl:(url,opts)=>{ requests.push(opts.body ? JSON.parse(opts.body).files.map(e=>e.path) : url);return fetch(url,opts); }});
  provider.setIndex(files);
  const fetchMany = names=>Promise.all([...names].map(async n=>new TextDecoder().decode(await provider.readAll('/Assets/'+n))));
  assert.deepEqual(await fetchMany('ABCA'),['A','B','C','A']);
  assert.deepEqual(await fetchMany('BCD'),['B','C','D']);
  assert.deepEqual(requests,[['/Assets/A','/Assets/B','/Assets/C'],['/Assets/D']]);
  const revision = hash(fs.readFileSync(path.join(dir,'Assets/index.json')));
  const unindexed = new HttpFileSystem({baseUrl,fetchImpl:provider.fetchImpl,
    batch:{enabled:true,cacheDB,url:baseUrl+'/api/assets/batch',revision}});
  const bytes = await unindexed.readAll('/Assets/a.ktx2');
  assert.ok(readTextureGroups(bytes,'/Assets/a.ktx2'));
  assert.deepEqual(requests.at(-1),['/Assets/a.ktx2']);
  await unindexed.readAll('/Assets/a.ktx2');
  assert.equal(unindexed.batch.stats.hits,1);
  unindexed.batch.revision = hash('mismatched release');
  await unindexed.readAll('/Assets/a.ktx2');
  assert.equal(requests.at(-1),baseUrl+'/Assets/a.ktx2');
  const get = await fetch(baseUrl+'/Assets/A?v='+hash('A'));
  assert.match(get.headers.get('cache-control'),/immutable/);
  const bad = await fetch(baseUrl+'/api/assets/batch',{method:'POST',headers:{'content-type':'application/json'},body:'{"files":[]}'});
  assert.equal(bad.status,400);
  cache.clear();
  provider.batch.url = baseUrl+'/offline';
  assert.deepEqual(await fetchMany('A'),['A']);
  assert.match(requests.at(-1),/Assets\/A\?v=/);
  fs.renameSync(path.join(dir,'Assets'),path.join(dir,'assets'));
  fs.mkdirSync(path.join(dir,'src'));
  fs.writeFileSync(path.join(dir,'index.html'),'<html></html>');
  const outDir = path.join(dir,'dist');
  packEngine({sourceDir:dir,outDir,batch:true});
  const manifest = JSON.parse(fs.readFileSync(path.join(outDir,'manifest.json')));
  assert.deepEqual(manifest.paks,[]);
  assert.equal(manifest.httpAssets.batch.enabled,true);
  assert.equal(manifest.httpAssets.batch.revision,revision);
});

test('P2: truncation retries only missing frames, cancelling one subscriber preserves shared read',async()=>{
  const fallback = [];
  const provider = new HttpFileSystem({batch:{enabled:true},fetchImpl:async(url,opts)=>{
    if (!opts.body) {fallback.push(url);return new Response('B');}
    const header = Buffer.alloc(12);
    header.writeUInt32LE(200,4);header.writeUInt32LE(1,8);
    return new Response(Buffer.concat([header,Buffer.from('A'),Buffer.alloc(5)]));
  }});
  provider.setIndex(['A','B'].map(id=>({path:'/'+id,size:1,hash:hash(id)})));
  const c = new AbortController();
  const a = provider.readAll('/A',{signal:c.signal});
  const others = Promise.all([provider.readAll('/A'),provider.readAll('/B')]);
  c.abort();
  await assert.rejects(a,/abort/i);
  assert.deepEqual((await others).map(b=>new TextDecoder().decode(b)),['A','B']);
  assert.equal(fallback.length,1);
  assert.match(fallback[0],/\/B\?v=/);
});

test('P1: released late load cannot overwrite a reused texture ID or old editor revision',async t=>{
  const dir = fixture(t);
  publish(dir);
  const {rm} = manager();
  let finish;
  const bridge = {
    listIndex:async()=>fs.readdirSync(path.join(dir,'Assets')).map(name=>({path:'/'+name,size:fs.statSync(path.join(dir,'Assets',name)).size})),
    readRange(){throw Error('unexpected Range');},
    async readAll(key){
      const data = fs.readFileSync(path.join(dir,'Assets',key));
      if (key==='/a.ktx2' && !finish) await new Promise(r=>{finish=r;});
      return data;
    }
  };
  const local = await rm.mountElectronLocalFS({bridge});
  const events = [];
  rm.streaming.onEvent = event=>events.push(event);
  const pending = rm.loadTexture('/a.ktx2');
  const first = [...rm.streaming.entries][0];
  rm.releaseTexture(first,true);
  const replacement = await rm.loadTexture('/Assets/a.ktx2');
  assert.equal(first.textureId,replacement.textureId);
  const stable = replacement.texture;
  finish();
  await assert.rejects(pending);
  assert.deepEqual(events,[]);
  assert.equal(replacement.texture,stable);
  await local.refreshIndex();
  assert.equal(replacement.stream.level,0);
  fs.writeFileSync(path.join(dir,'RawAssets/a.meta.json'),JSON.stringify({version:1,type:'texture',streaming:{levels:[128,512]}}));
  publish(dir);
  await local.refreshIndex();
  assert.equal(replacement.stream.level,-1);
  const newBase = await rm.loadTexture('/a.ktx2');
  assert.equal(newBase,replacement);
  assert.equal(newBase.width,128);
  rm.dispose();
});

test('P1: unindexed web assets and boot base share one logical texture across URL aliases',async t=>{
  const dir = fixture(t);
  publish(dir);
  fs.unlinkSync(path.join(dir,"Assets/index.json"));
  const web = path.join(dir,'site');
  fs.mkdirSync(path.join(dir,'src'));
  fs.writeFileSync(path.join(dir,'index.html'),'<html></html>');
  packEngine({sourceDir:dir,assetsDir:path.join(dir,'Assets'),outDir:web,bootFiles:['/Assets/a.ktx2']});
  const requests = [];
  const {rm} = manager();
  await rm.mountWebAssets({cacheDB:{get:async()=>null,put:async()=>{},pruneOrphans:async()=>{}},
    fetchImpl:async url=>{
      const key = new URL(url,'http://localhost/').pathname;
      requests.push(key);
      return new Response(fs.readFileSync(path.join(web,key)));
    }});
  const base = await rm.loadTexture('/Assets/a.ktx2');
  assert(!requests.some(key=>key.endsWith('index.json')));
  assert.equal(await rm.loadTexture('/a.ktx2'),base);
  assert.equal(base.width,64);
  assert(!requests.includes('/assets/a.ktx2'));
  assert(requests.includes('/paks/boot.pak'));
  const parts = await rm.streaming.download(base,3,new AbortController().signal);
  rm.streaming.commit(base,3,parts);
  assert.equal(base.width,1024);
  assert.deepEqual(requests.slice(-3),['/assets/a.256.ktx2','/assets/a.512.ktx2','/assets/a.1024.ktx2']);
  rm.dispose();
});

test('P2: 1000 small files, warm hits, version change, quota error and one failed frame',async()=>{
  let posts = 0, gets = 0;
  const cache = new Map();
  const data = Buffer.alloc(5800,1);
  const updated = Buffer.alloc(5800,2);
  const digest=hash(data), next=hash(updated);
  const files = Array.from({length:1000},(_,i)=>({path:'/t'+i,hash:digest,size:data.length}));
  const cacheDB = {async get(k){return cache.get(k);},async put(k,v){
    if (k.includes(next)) throw Error('quota');
    cache.set(k,v);
  }};
  const provider = new HttpFileSystem({batch:{enabled:true,cacheDB},fetchImpl:async(url,options)=>{
    if (!options.body) {gets++;return new Response(data);}
    posts++;
    const records = JSON.parse(options.body).files;
    assert(records.length<=64);
    const frames=records.flatMap(({path,hash},i)=>{
      const h=Buffer.alloc(12);
      const bytes=path==='/t1' ? Buffer.alloc(0) : hash===next ? updated : data;
      h.writeUInt32LE(i);h.writeUInt32LE(bytes.length ? 200 : 404,4);h.writeUInt32LE(bytes.length,8);
      return [h,bytes];
    });
    return new Response(Buffer.concat(frames));
  }});
  provider.setIndex(files);
  const all = ()=>Promise.all(files.map(f=>provider.readAll(f.path)));
  await all();
  assert.equal(posts,16);
  assert.equal(gets,1);
  await all();
  assert.equal(posts,17);
  assert.equal(gets,2);
  files[0].hash=next;
  provider.setIndex(files);
  assert.equal(new Uint8Array(await provider.readAll('/t0'))[0],2);
  assert.equal(posts,18);
});

test('P1: malformed upgrade or missing group never replaces the resident base',async t=>{
  const dir = fixture(t);
  publish(dir);
  const {rm} = manager();
  let missing = true;
  const provider = new HttpFileSystem({fetchImpl:async url=>{
    const file = new URL(url,'http://localhost').pathname.split('/').at(-1);
    const data = fs.readFileSync(path.join(dir,'Assets',file));
    if (file === 'a.256.ktx2') {
      if (missing) return new Response('missing',{status:404});
      data[data.length-1] ^= 1;
    }
    return new Response(data);
  }});

  rm.vfs.mount('/Assets/',provider);
  const entry = await rm.loadTexture('/Assets/a.ktx2');
  const stable = entry.texture;
  const controller = new AbortController();
  await assert.rejects(rm.streaming.download(entry,2,controller.signal),{code:"ENOENT"});
  missing = false;
  await assert.rejects(rm.streaming.download(entry,2,controller.signal),/content mismatch/);
  assert.throws(()=>rm.streaming.commit(entry,2,[]),/Incomplete/);
  assert.equal(entry.texture,stable);
  assert.equal(entry.width,64);
  assert.equal(rm.gpuTextureBytes,5488);
  rm.dispose();
});

test('KVD is authoritative, rejects invalid bounds and path traversal, preserves binary metadata',t=>{
  const dir = fixture(t);
  const key = '/Assets/a.ktx2';
  const file = path.join(dir,key);
  const src = image(256);
  const start = 80+24*parseKTX2Header(src).levelCount;
  const record = Buffer.from([7,0,0,0,84,101,115,116,0,255,254,0]);
  src.writeUInt32LE(start,56);
  src.writeUInt32LE(record.length,60);
  for (let i=0;i<9;i++) src.writeUInt32LE(src.readUInt32LE(80+24*i)+record.length,80+24*i);
  fs.writeFileSync(file,Buffer.concat([src.subarray(0,start),record,src.subarray(start)]));
  publish(dir);
  const base = fs.readFileSync(file);
  const {groups} = readTextureGroups(base,key);
  assert.equal(groups.length,2);
  assert.ok(base.includes(record));
  assert.equal(readTextureGroups(fs.readFileSync(path.join(dir,groups[1].path)),groups[1].path),null);
  const corrupt = Buffer.from(base);
  corrupt.writeUInt32LE(0xffffffff,60);
  assert.throws(()=>readTextureGroups(corrupt,key),/KVD bounds/);
  const escape = Buffer.from(base);
  escape.write('../xx.ktx2',escape.indexOf('a.256.ktx2'));
  assert.throws(()=>readTextureGroups(escape,key),/streaming group/);
  const index = path.join(dir,'Assets/index.json');
  fs.writeFileSync(index,JSON.stringify({files:[{path:key,hash:hash(base),streaming:{groups:[]}}]}));
  publish(dir);
  assert.deepEqual(fs.readFileSync(file),base);
});

test('P2: 1000 unindexed base textures use 16 POSTs and warm cache by release',async()=>{
  const revision = hash('release');
  const cache = new Map();
  const cacheDB = {async get(k){return cache.get(k);},async put(k,v){cache.set(k,v);}};
  const data = image(64);
  let posts = 0, gets = 0;
  const provider = new HttpFileSystem({stripAssets:true,batch:{enabled:true,revision,cacheDB},
    fetchImpl:async(url,opts)=>{
      if (!opts.body) {gets++;return new Response(data);}
      posts++;
      const {files} = JSON.parse(opts.body);
      assert.ok(files.length<=64);
      return new Response(Buffer.concat(files.flatMap((item,i)=>{
        assert.equal(item.revision,revision);
        assert.match(item.path,/^\/Assets\/t\d+\.ktx2$/);
        const header = Buffer.alloc(12);
        header.writeUInt32LE(i);
        header.writeUInt32LE(200,4);
        header.writeUInt32LE(data.length,8);
        return [header,data];
      })));
    }});
  const load = ()=>Promise.all(Array.from({length:1000},(_,i)=>provider.readAll('/t'+i+'.ktx2')));
  await load();
  assert.equal(posts,16);
  await load();
  assert.equal(provider.batch.stats.hits,1000);
  assert.equal(posts,16);
  assert.equal(gets,0);
});

test('Editor Log checkbox enables texture detail and keeps errors visible by default',async t=>{
  const {EditorApp} = await import('../Editor/Core/EditorApp.js');
  const app = new EditorApp({});
  const original = globalThis.document;
  t.after(()=>{ if (original) globalThis.document = original; else delete globalThis.document; });
  const element = ()=>({
    children:[], classList:{add(){},remove(){}},
    append(...nodes){this.children.push(...nodes);},
    appendChild(node){this.children.push(node);},
    addEventListener(name,fn){this[name]=fn;}
  });
  globalThis.document = {createElement:element};
  app.dom.canvas = {parentElement:element()};
  app.setStatus('Initializing WebGPU...');
  const {rm} = manager();
  app.resources = rm;
  rm.streaming.onEvent = event=>app._logTextureEvent(event);
  app.toggleLogView();
  const toggle = app._logPanelEl.children[0].children[0];
  assert.equal(toggle.checked,false);
  await assert.rejects(rm.loadTexture('/missing.ktx2'),{code:'ENOENT'});
  assert.equal(app.logs.at(-1).level,'error');
  assert.match(app.logs.at(-1).message,/ERROR .*missing.ktx2/);
  const provider = new HttpFileSystem({fetchImpl:async()=>new Response(image(64))});
  rm.vfs.mount('/',provider);
  const texture = await rm.loadTexture('/ok.ktx2');
  assert.equal(app.logs.length,2);
  rm.streaming.failure(texture,Error('content mismatch'));
  assert.equal(app.logs.at(-1).level,'warn');
  toggle.checked = true;
  toggle.change();
  const second = await rm.loadTexture('/second.ktx2');
  assert.match(app.logs.at(-1).message,/LOAD 64×64 .*5.4 KiB .*second.ktx2/);
  assert.equal(app._logDirty,true);
  app._renderLogPanel();
  assert.equal(app._logPanelEl.children[0].children[0],toggle);
  rm.releaseTexture(second,true);
  assert.match(app.logs.at(-1).message,/EVICT/);
  toggle.checked = false;
  toggle.change();
  rm.releaseTexture(texture,true);
  assert.match(app.logs.at(-1).message,/second.ktx2/);
  rm.dispose();
});
