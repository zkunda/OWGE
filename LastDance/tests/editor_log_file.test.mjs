import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EditorLogFile } from '../Editor/Core/EditorLogFile.js';
import { EditorApp } from '../Editor/Core/EditorApp.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'owge-logs-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  return new EditorLogFile(path.join(root,'Saved','Logs'));
}

test('Hidden editor panel keeps eight entries, disk keeps every event in order',async t=>{
  const log = await fixture(t);
  const original = globalThis.electronAPI;
  t.after(()=>{
    if (original === undefined) delete globalThis.electronAPI;
    else globalThis.electronAPI = original;
  });
  globalThis.electronAPI = {
    appendEditorLog(time,level,message){ log.append([{time,level,message}]); }
  };
  const editor = new EditorApp({});
  for (let i=0;i<20;i++) editor.log('贴图 '+i);
  editor._logTextureEvent({type:'UPGRADE',path:'/Body.ktx2',width:256,height:256,
    previous:{width:64,height:64},bytes:87392});
  editor._logTextureEvent({type:'WARN',path:'/Body.ktx2',error:Error('content mismatch')});
  await log.flush();
  assert.equal(editor.logs.length,8);
  assert.equal(editor.logViewVisible,false);
  assert.equal(editor.textureDebugLogs,false);
  assert.ok(!editor.logs.some(e=>e.message.includes('UPGRADE')));
  assert.match(editor.logs.at(-1).message,/WARN .*content mismatch/);
  const lines = (await fs.readFile(log.file,'utf8')).trimEnd().split('\n');
  assert.equal(lines.length,22);
  for (let i=0;i<20;i++) assert.ok(lines[i].endsWith('[INFO] 贴图 '+i));
  assert.match(lines[20],/\d\d:\d\d:\d\d\.\d{3}\] \[INFO\] \[Texture\] UPGRADE 64×64 → 256×256/);
  assert.match(lines[21],/\[WARN\] \[Texture\] WARN .*content mismatch/);
});

test('Restart appends on the same date and rotates without replacing existing archives',async t=>{
  const log = await fixture(t);
  const day1 = new Date(2026,11,24,23,59);
  const day2 = new Date(2026,11,25,0,1);
  const day3 = new Date(2026,11,26,0,1);
  const records = message=>[{time:'12:00:00.000',level:'info',message}];
  await log.append(records('first'),day1);
  await fs.utimes(log.file,day1,day1);
  const restart = new EditorLogFile(log.directory);
  await restart.append(records('second'),day1);
  const archive = path.join(log.directory,'Editor-2026-12-24.log');
  await fs.writeFile(archive,'older archive');
  await restart.append(records('third'),day2);
  assert.equal(await fs.readFile(archive,'utf8'),'older archive');
  assert.match(await fs.readFile(archive.replace('.log','-1.log'),'utf8'),/first\n.*second/);
  await fs.utimes(log.file,day2,day2);
  const next = new EditorLogFile(log.directory);
  await next.append(records('fourth'),day3);
  assert.match(await fs.readFile(path.join(log.directory,'Editor-2026-12-25.log'),'utf8'),/third/);
  assert.match(await fs.readFile(next.file,'utf8'),/^\[2026-12-26 .*fourth\n$/);
});

test('A failed batch does not prevent later logging',async t=>{
  const log = await fixture(t);
  await fs.mkdir(path.dirname(log.directory));
  await fs.writeFile(log.directory,'blocked');
  await assert.rejects(log.append([{message:'failed'}]));
  await fs.unlink(log.directory);
  await log.append([{message:'recovered'}]);
  assert.match(await fs.readFile(log.file,'utf8'),/recovered/);
});
