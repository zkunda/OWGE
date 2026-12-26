import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Only expose paths from the published index, never a client-supplied filesystem path.
export function assetIndex(root) {
  const files = new Map();
  const directory = ['Assets','assets'].map(d=>path.join(root,d)).find(d=>fs.existsSync(path.join(d,'index.json')));
  if (!directory) return files;
  const base = fs.realpathSync(directory);
  const contents = fs.readFileSync(path.join(directory,'index.json'),'utf8');
  files.revision = createHash('sha256').update(contents).digest('hex');
  for (const entry of JSON.parse(contents).files ?? []) {
    if (!entry.path?.startsWith('/Assets/') || !/^[a-f0-9]{64}$/.test(entry.hash)) continue;
    const file = path.resolve(base,entry.path.slice(8));
    if (file.startsWith(base+path.sep)) files.set(entry.path,{...entry,file,base});
  }
  return files;
}

export async function batchResponse(req,res,index) {
  try {
    if (!req.headers['content-type']?.startsWith('application/json')) throw Error('invalid content type');
    let length = 0;
    const chunks = [];
    for await (const chunk of req) {
      length += chunk.length;
      if (length > 65536) throw Error('oversized request');
      chunks.push(chunk);
    }
    const {files} = JSON.parse(Buffer.concat(chunks).toString());
    if (!Array.isArray(files) || !files.length || files.length>64) throw Error('invalid batch');
    let bytes = 0;
    const entries = files.map(f=>{
      const e = index.get(f.path);
      if (!e || (f.hash ? e.hash !== f.hash : !index.revision || f.revision !== index.revision)) return null;
      if (!Number.isSafeInteger(e.size) || e.size<0 || e.size>65536 || bytes+e.size>524288) return null;
      bytes += e.size;
      return e;
    });
    res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store'});
    // Bound disk concurrency and response memory by the validated request limits.
    let next = 0;
    const worker = async () => {
      while (next < entries.length && !res.destroyed) {
        const i = next++, entry = entries[i];
        let data = Buffer.alloc(0), status = 404;
        if (entry) {
          let fd;
          try {
            const file = await fs.promises.realpath(entry.file);
            if (!file.startsWith(entry.base+path.sep)) throw Error('outside assets');
            fd = await fs.promises.open(file,'r');
            const st = await fd.stat();
            if (!st.isFile() || st.size !== entry.size) throw Error('stale index');
            const buf = Buffer.alloc(entry.size);
            const {bytesRead} = await fd.read(buf);
            if (bytesRead !== entry.size || createHash('sha256').update(buf).digest('hex') !== entry.hash) throw Error('stale index');
            data = buf;
            status = 200;
          } catch { status = 409; }
          finally { await fd?.close(); }
        }
        const header = Buffer.alloc(12);
        header.writeUInt32LE(i);
        header.writeUInt32LE(status,4);
        header.writeUInt32LE(data.length,8);
        res.write(Buffer.concat([header,data]));
      }
    };
    await Promise.all(Array.from({length:4},worker));
    res.end();
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
}
