import test from 'node:test';
import assert from 'node:assert/strict';

import { ParticleSchema, EmitterUniformSchema } from '../src/rhi/StructSchema.js';
import { ShaderAssembler } from '../src/render/ShaderAssembler.js';

test('Phase 3 Particle & Emitter StructSchemas are 16-byte aligned with 0 padding', () => {
  assert.equal(ParticleSchema.byteSize, 96);
  assert.equal(ParticleSchema.paddingBytes, 0);
  assert.equal(EmitterUniformSchema.byteSize, 144);
  assert.equal(EmitterUniformSchema.paddingBytes, 0);
});

test('ShaderAssembler builds valid Particle Prepare, Simulate, and Render shaders with Hooks', () => {
  const prep = ShaderAssembler.buildParticlePrepareShader();
  assert.ok(prep.code.includes('fn cs_prepare()'));
  assert.ok(!prep.code.includes('@group(1)'));

  const customEffect = {
    id: 'bezier_chase_test',
    spawn: `
      fn user_particle_spawn(p : ptr<function, Particle>, emitter : EmitterData, rng : ptr<function, u32>) {
          default_particle_spawn(p, emitter, rng);
          (*p).custom = vec4f(1.0, 2.0, 3.0, 0.0);
      }
    `,
    update: `
      fn user_particle_update(p : ptr<function, Particle>, emitter : EmitterData, dt : f32, time : f32) {
          let dst = engine_getNodeWorldPoint(emitter.targetNodeId, emitter.targetOffset);
          (*p).position = mix((*p).originPos, dst, 0.5);
      }
    `,
    fragment: `
      fn user_particle_fragment(in : ParticleVSOut, emitter : EmitterData) -> vec4f {
          return default_particle_fragment(in, emitter);
      }
    `,
  };

  const sim = ShaderAssembler.buildParticleSimulateShader(customEffect);
  assert.ok(sim.code.includes('fn cs_emit('));
  assert.ok(sim.code.includes('fn cs_simulate('));
  assert.ok(sim.code.includes('fn user_particle_spawn('));
  assert.ok(sim.code.includes('fn user_particle_update('));
  assert.ok(sim.code.includes('@group(0) @binding(0) var<uniform> uEngine : EngineUniforms;'));
  assert.ok(sim.code.includes('@group(1) @binding(0) var<uniform> uScene : SceneUniforms;'));

  const ren = ShaderAssembler.buildParticleRenderShader(customEffect);
  assert.ok(ren.code.includes('fn vs_particle('));
  assert.ok(ren.code.includes('fn fs_particle('));
  assert.ok(ren.code.includes('uCamera.invProj')); // Reversed-Z 软粒子线性深度还原

  // 禁止越界 @group/@compute 声明
  assert.throws(
    () => ShaderAssembler.buildParticleSimulateShader({
      id: 'bad_particle',
      update: '@compute @workgroup_size(64) fn hack() {}',
    }),
    /must not declare @compute/
  );
});
