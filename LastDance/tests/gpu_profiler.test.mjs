import test from 'node:test';
import assert from 'node:assert/strict';
import { GPUProfiler } from '../src/rhi/GPUProfiler.js';

globalThis.GPUBufferUsage = { QUERY_RESOLVE: 1, COPY_SRC: 2, MAP_READ: 4, COPY_DST: 8 };
globalThis.GPUMapMode = { READ: 1 };
const scene = {};
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture(supported = true) {
  const resources = [], pending = [];
  function allocate(size) {
    const buffer = {
      bytes: new ArrayBuffer(size),
      destroy() { this.destroyed = true; },
      mapAsync() { return new Promise((resolve, reject) => pending.push({ resolve, reject })); },
      getMappedRange(offset, length) { return this.bytes.slice(offset, offset + length); },
      unmap() { this.unmapped = true; },
    };
    resources.push(buffer);
    return buffer;
  }
  const profiler = new GPUProfiler({
    features: new Set(supported ? ['timestamp-query'] : []),
    createQuerySet: ({ count }) => allocate(count * 8),
    createBuffer: ({ size }) => allocate(size),
  });
  const encoder = {
    resolveQuerySet(query, start, count, dest, offset) {
      assert.equal(start, 0);
      assert.equal(offset, 0);
      new Uint8Array(dest.bytes).set(new Uint8Array(query.bytes, 0, count * 8));
    },
    copyBufferToBuffer(src, from, dest, to, bytes) {
      new Uint8Array(dest.bytes).set(new Uint8Array(src.bytes, from, bytes), to);
    },
  };
  function submit(id, times = [0n, 1000000n], args = [], shadow = false) {
    profiler.beginFrame(id, scene, 1);
    for (let i = 0; i < times.length; i += 2) {
      const t = profiler.timestamp('Transform');
      if (!t) continue;
      assert.equal(t.beginningOfPassWriteIndex, i);
      assert.equal(t.endOfPassWriteIndex, i + 1);
      new BigUint64Array(t.querySet.bytes).set(times.slice(i, i + 2), i);
    }
    profiler.resolve(encoder, { bytes: new Uint32Array(args).buffer }, args.length / (shadow ? 10 : 5), shadow);
    profiler.afterSubmit();
  }
  return { profiler, resources, pending, submit };
}

test('disabled and CPU fallback issue no GPU operations', () => {
  const { profiler, resources, submit } = fixture(false);
  submit(0);
  assert.equal(profiler.snapshot().history.length, 0);
  profiler.setEnabled(true);
  for (let i = 1; i <= 125; i++) submit(i);
  const s = profiler.snapshot();
  assert.equal(resources.length, 0);
  assert.equal(s.history[0].id, 6);
  assert.equal(s.stats['CPU encode'].count, 120);
  assert.equal(s.supported, false);
  assert.equal(s.stats['GPU span'], undefined);
});

test('64-bit deltas, overlapping repeated passes, independent span and per-view counters', async () => {
  const { profiler, submit, pending } = fixture();
  profiler.setEnabled(true);
  const base = 2n ** 60n;
  submit(1, [0n, 2000000n, 1000000n, 4000000n].map(t => base + t),
    [6, 3, 0, 0, 0, 12, 0, 0, 0, 0], true);
  pending[0].resolve();
  await tick();
  const s = profiler.snapshot();
  assert.equal(s.stats.Transform.current, 5);
  assert.equal(s.stats['GPU span'].avg, 4);
  assert.equal(s.latest.passes.length, 2);
  assert.equal(s.latest.views[0].triangles, 6);
  assert.equal(s.latest.views[1].empty, 1);
  assert.equal(s.latest.overlap, true);
});

test('busy ring skips samples and preserves submission order across asynchronous callbacks', async () => {
  const { profiler, submit, pending } = fixture();
  profiler.setEnabled(true);
  for (let i = 1; i <= 4; i++) submit(i, [0n, BigInt(i) * 1000000n]);
  assert.equal(pending.length, 3);
  assert.equal(profiler.skipped, 1);
  for (const i of [2, 0, 1]) pending[i].resolve();
  await tick();
  const s = profiler.snapshot();
  assert.deepEqual(s.history.map(f => f.id), [1, 2, 3]);
  assert.equal(s.stats.Transform.avg, 2);
  assert.equal(s.stats.Transform.p95, 3);
  submit(5);
  assert.equal(pending.length, 4);
});

test('overflow skips whole frame, reset and disposal ignore stale callbacks', async () => {
  const { profiler, submit, resources, pending } = fixture();
  profiler.setEnabled(true);
  submit(1, Array(1026).fill(0n));
  assert.equal(profiler.skipped, 1);
  submit(2);
  profiler.beginFrame(3, {}, 2);
  pending[0].resolve();
  await tick();
  assert.equal(profiler.snapshot().latest, undefined);
  submit(4);
  profiler.dispose();
  pending[1].reject(new Error('destroyed'));
  await tick();
  assert.ok(resources.every(r => r.destroyed));
  assert.equal(profiler.invalid, 0);
});

test('invalid timestamps and failed mapping free their slots', async () => {
  const { profiler, submit, pending } = fixture();
  profiler.setEnabled(true);
  submit(1, [5n, 1n]);
  submit(2);
  pending[0].resolve();
  pending[1].reject(new Error('map failed'));
  await tick();
  assert.equal(profiler.invalid, 2);
  assert.equal(profiler.history.length, 0);
  for (let i = 3; i <= 5; i++) submit(i);
  assert.equal(profiler.skipped, 0);
});

test('Profiler off/on while all slots are mapping never destroys or reuses a pending buffer', async () => {
  const { profiler, submit, resources, pending } = fixture();
  profiler.setEnabled(true);
  for (let i = 1; i <= 3; i++) submit(i);
  const pool = resources.slice();
  profiler.setEnabled(false);
  submit(4);
  assert.equal(pending.length, 3);
  assert.ok(pool.every(r => !r.destroyed));
  profiler.setEnabled(true);
  submit(5);
  assert.equal(profiler.skipped, 1);
  pending[0].resolve();
  await tick();
  assert.equal(profiler.snapshot().latest, undefined);
  assert.ok(pool[2].unmapped);
  submit(6);
  pending[3].resolve();
  await tick();
  assert.equal(profiler.snapshot().latest.id, 6);
  assert.equal(resources.length, pool.length);
  profiler.setEnabled(false);
  profiler.dispose();
  pending[1].resolve();
  await tick();
  assert.ok(pool.every(r => !r.destroyed));
  pending[2].resolve();
  await tick();
  assert.ok(pool.every(r => r.destroyed));
});
