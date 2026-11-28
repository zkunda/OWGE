/**
 * GPU Particle 公共数学、随机数、Curl Noise、SceneNode 追踪与默认 Spawn/Update 实现。
 */

export const PARTICLE_DISPATCH_STRUCTS_WGSL = /* wgsl */ `
struct ParticleCounters {
    aliveCountRead  : u32,
    aliveCountWrite : atomic<u32>,
    deadCount       : atomic<u32>,
    deadHead        : u32,
    deadTail        : atomic<u32>,
    actualSpawn     : u32,
    deadHeadStart   : u32,
    pad0            : u32,
};

struct SimIndirectArgs {
    x : u32,
    y : u32,
    z : u32,
    pad0 : u32,
};
`;

export const PARTICLE_COMMON_WGSL = /* wgsl */ `
${PARTICLE_DISPATCH_STRUCTS_WGSL}

fn engine_pcgHash(input : u32) -> u32 {
    let state = input * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

fn engine_rand(rng : ptr<function, u32>) -> f32 {
    *rng = engine_pcgHash(*rng);
    return f32(*rng) * (1.0 / 4294967295.0);
}

fn engine_getNodeWorldPos(nodeId : u32, fallback : vec3f) -> vec3f {
    if (nodeId == ENGINE_INVALID_ID) {
        return fallback;
    }
    let n = nodes[nodeId];
    if ((n.flags & NODE_FLAG_ACTIVE) == 0u) {
        return fallback;
    }
    return n.worldMatrix[3].xyz;
}

fn engine_getNodeWorldPoint(nodeId : u32, localOffset : vec3f) -> vec3f {
    if (nodeId == ENGINE_INVALID_ID) {
        return localOffset;
    }
    let n = nodes[nodeId];
    if ((n.flags & NODE_FLAG_ACTIVE) == 0u) {
        return localOffset;
    }
    return (n.worldMatrix * vec4f(localOffset, 1.0)).xyz;
}

// 轻量连续 3D 无散度湍流近似
fn engine_curlNoise(p : vec3f) -> vec3f {
    let sx = sin(p.y * 1.7 + p.z * 1.3);
    let sy = sin(p.z * 1.9 + p.x * 1.1);
    let sz = sin(p.x * 1.5 + p.y * 2.1);
    let cx = cos(p.z * 2.3 - p.y * 1.4);
    let cy = cos(p.x * 2.1 - p.z * 1.6);
    let cz = cos(p.y * 1.8 - p.x * 2.2);
    return vec3f(sy - cz, sz - cx, sx - cy);
}

fn default_particle_spawn(
    p : ptr<function, Particle>,
    emitter : EmitterData,
    rng : ptr<function, u32>
) {
    let origin = engine_getNodeWorldPoint(emitter.nodeId, emitter.localOffset);
    let theta = engine_rand(rng) * 6.2831853;
    let z = engine_rand(rng) * 2.0 - 1.0;
    let r = sqrt(max(1.0 - z * z, 0.0));
    let randDir = normalize(vec3f(r * cos(theta), abs(z) * 0.6 + 0.4, r * sin(theta)));
    let speed = mix(emitter.speedMin, emitter.speedMax, engine_rand(rng));
    let life = mix(emitter.minLife, emitter.maxLife, engine_rand(rng));

    (*p).position = origin;
    (*p).originPos = origin;
    (*p).velocity = randDir * speed;
    (*p).life = life;
    (*p).maxLife = life;
    (*p).size = emitter.startSize;
    (*p).color = emitter.startColor;
    (*p).custom = vec4f(0.0);
    (*p).rotation = engine_rand(rng) * 6.2831853;
    (*p).angularVel = (engine_rand(rng) - 0.5) * 4.0;
    (*p).seed = *rng;
    (*p).flags = 1u;
}

fn default_particle_update(
    p : ptr<function, Particle>,
    emitter : EmitterData,
    dt : f32,
    time : f32
) {
    let acc = uScene.gravity + uScene.windDirAndSpeed.xyz * uScene.windDirAndSpeed.w;
    (*p).velocity = ((*p).velocity + acc * dt) * exp(-emitter.drag * dt);
    (*p).position += (*p).velocity * dt;

    let t = clamp(1.0 - ((*p).life / max((*p).maxLife, 1e-4)), 0.0, 1.0);
    (*p).size = mix(emitter.startSize, emitter.endSize, t);
    (*p).color = mix(emitter.startColor, emitter.endColor, t);
}
`;

export const PARTICLE_PREPARE_WGSL_BODY = /* wgsl */ `
@group(0) @binding(0) var<uniform> uEmitter : EmitterData;
@group(0) @binding(1) var<storage, read_write> counters : ParticleCounters;
@group(0) @binding(2) var<storage, read_write> simArgs : SimIndirectArgs;

@compute @workgroup_size(1)
fn cs_prepare() {
    let prevAlive = atomicLoad(&counters.aliveCountWrite);
    counters.aliveCountRead = prevAlive;
    simArgs.x = (prevAlive + 63u) / 64u;
    simArgs.y = 1u;
    simArgs.z = 1u;

    let availDead = atomicLoad(&counters.deadCount);
    let actualSpawn = min(uEmitter.spawnCount, availDead);
    counters.actualSpawn = actualSpawn;
    counters.deadHeadStart = counters.deadHead;
    counters.deadHead = (counters.deadHead + actualSpawn) % uEmitter.maxParticles;

    atomicStore(&counters.deadCount, availDead - actualSpawn);
    atomicStore(&counters.aliveCountWrite, 0u);
}
`;
