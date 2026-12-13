// Each recorded pass uses two 64-bit timestamps. Keep copies bounded even in large scenes.
const MAX_PASSES = 512;
const MAX_ARGS = 4096;
const QUERY_BYTES = MAX_PASSES * 16;
const HISTORY = 120;

function summarize(values, current) {
  values.sort((a, b) => a - b);
  const count = values.length;
  const percentile = p => values[Math.ceil(count * p) - 1];
  return {
    current, count, min: values[0], max: values[count - 1],
    avg: values.reduce((a, b) => a + b, 0) / count,
    p95: percentile(.95), p99: percentile(.99),
  };
}

function decode(frame, data) {
  const times = new BigUint64Array(data, 0, frame.labels.length * 2);
  const ms = (a, b) => {
    if (b < a) throw new Error('GPU timestamp reversed');
    return Number(b - a) / 1e6;
  };
  const metrics = { 'GPU span': ms(times[0], times[times.length - 1]), 'CPU encode': frame.cpu };
  let overlap = false;
  const passes = frame.labels.map((name, i) => {
    if (i && times[i * 2] < times[i * 2 - 1]) overlap = true;
    const duration = ms(times[i * 2], times[i * 2 + 1]);
    metrics[name] = (metrics[name] ?? 0) + duration;
    return { name, ms: duration };
  });
  const views = [];
  if (frame.buckets) {
    const args = new Uint32Array(data, times.byteLength);
    for (let v = 0; v < frame.views; v++) {
      let instances = 0, triangles = 0, empty = 0;
      for (let b = 0; b < frame.buckets; b++) {
        const offset = (v * frame.buckets + b) * 5;
        const count = args[offset + 1];
        instances += count;
        triangles += Math.floor(args[offset] / 3) * count;
        if (!count) empty++;
      }
      views.push({ name: v === frame.cameras ? 'Shadow' : 'Cam ' + v,
        buckets: frame.buckets, instances, triangles, empty });
    }
  }
  return { id: frame.id, metrics, passes, views, overlap };
}

export class GPUProfiler {
  /** @param {GPUDevice} device */
  constructor(device) {
    this.device = device;
    this.supported = !!device.features?.has('timestamp-query');
    this.enabled = false;
    this.slots = [];
    this.history = [];
    this.generation = 0;
    this.skipped = this.invalid = 0;
    device.lost?.then(() => this.dispose());
  }

  setEnabled(enabled) {
    if (this.disposed || this.enabled === enabled) return;
    this.enabled = enabled;
    this.reset();
    // Disabling only stops recording. In-flight maps still own their slots until
    // collect() unmaps them. Reuse this bounded pool on the next activation.
  }

  reset() {
    this.generation++;
    this.history = [];
    this.skipped = this.invalid = 0;
    this.frame = this.scene = null;
  }

  beginFrame(id, scene, cameras) {
    if (!this.enabled) return;
    if (this.scene !== scene || this.cameras !== cameras) {
      this.reset();
      this.scene = scene;
      this.cameras = cameras;
    }
    if (this.supported && !this.querySet) {
      this.querySet = this.device.createQuerySet({ type: 'timestamp', count: MAX_PASSES * 2 });
      this.resolveBuffer = this.device.createBuffer({
        label: 'ProfilerResolve', size: QUERY_BYTES,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      });
      for (let i = 0; i < 3; i++) {
        this.slots.push({ busy: false, buffer: this.device.createBuffer({
          label: 'ProfilerReadback' + i, size: QUERY_BYTES + MAX_ARGS * 20,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        }) });
      }
    }
    const slot = this.slots.find(s => !s.busy);
    if (this.supported && !slot) {
      this.frame = null;
      this.skipped++;
      return;
    }
    this.frame = { id, cameras, slot, labels: [], start: performance.now(), generation: this.generation };
  }

  timestamp(name) {
    const frame = this.frame;
    if (!frame?.slot) return undefined;
    const index = frame.labels.length * 2;
    if (index >= MAX_PASSES * 2) {
      this.skipped++;
      this.frame = null;
      return undefined;
    }
    frame.labels.push(name);
    return { querySet: this.querySet, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1 };
  }

  resolve(encoder, indirect, buckets, shadow) {
    const f = this.frame;
    if (!f?.slot || !f.labels.length) return;
    const count = f.labels.length * 2;
    f.bytes = count * 8;
    encoder.resolveQuerySet(this.querySet, 0, count, this.resolveBuffer, 0);
    encoder.copyBufferToBuffer(this.resolveBuffer, 0, f.slot.buffer, 0, f.bytes);
    f.views = f.cameras + Number(shadow);
    const args = buckets * f.views;
    if (indirect && args > 0 && args <= MAX_ARGS) {
      f.buckets = buckets;
      encoder.copyBufferToBuffer(indirect, 0, f.slot.buffer, f.bytes, args * 20);
      f.bytes += args * 20;
    }
  }

  afterSubmit() {
    const f = this.frame;
    this.frame = null;
    if (!f) return;
    f.cpu = performance.now() - f.start;
    if (!this.supported) {
      this.record({ id: f.id, metrics: { 'CPU encode': f.cpu }, passes: [], views: [] });
    } else if (f.bytes) {
      f.slot.busy = true;
      void this.collect(f);
    }
  }

  async collect(f) {
    const buffer = f.slot.buffer;
    try {
      await buffer.mapAsync(GPUMapMode.READ, 0, f.bytes);
      try {
        if (f.generation === this.generation) this.record(decode(f, buffer.getMappedRange(0, f.bytes)));
      } finally {
        buffer.unmap();
      }
    } catch (error) {
      if (f.generation === this.generation && ++this.invalid === 1) {
        console.warn('[GPUProfiler] Invalid sample', error);
      }
    } finally {
      f.slot.busy = false;
      if (this.disposed) this.releaseResources();
    }
  }

  record(sample) {
    // mapAsync callbacks can arrive out of order.
    const list = this.history;
    let i = list.length;
    while (i && list[i - 1].id > sample.id) i--;
    list.splice(i, 0, sample);
    if (list.length > HISTORY) list.shift();
  }

  snapshot() {
    const history = this.history.slice();
    const latest = history.at(-1);
    const series = new Map();
    for (const frame of history) {
      for (const [key, value] of Object.entries(frame.metrics)) {
        if (!series.has(key)) series.set(key, []);
        series.get(key).push(value);
      }
    }
    const stats = Object.fromEntries(Array.from(series, ([key, values]) =>
      [key, summarize(values, latest.metrics[key])]));
    return { latest, history, stats, skipped: this.skipped, invalid: this.invalid, supported: this.supported };
  }

  releaseResources() {
    if (this.slots.some(slot => slot.busy)) return;
    this.querySet?.destroy();
    this.resolveBuffer?.destroy();
    for (const slot of this.slots) slot.buffer.destroy();
    this.slots = [];
    this.querySet = this.resolveBuffer = null;
  }

  dispose() {
    if (this.disposed) return;
    this.setEnabled(false);
    this.disposed = true;
    this.releaseResources();
  }
}
