/**
 * RenderPasses：将 DeferredRenderer 的各 Compute / Render Pass 编码职责拆分为独立函数，
 * 便于后续扩展 SSAO、CSM、Bloom 等新 Pass。
 */

export function encodeResetAndCullingPasses(renderer, encoder, scene, cache, viewCount, shadowViewId, track) {
  const bucketCount = scene.buckets.length;
  const dispatchTable = scene.dispatchTable;
  const activePageCount = dispatchTable.totalActivePages;
  const hasSceneDraws = bucketCount > 0 && activePageCount > 0;
  const hasTerrain = !!(scene.terrain?.ready && scene.terrain.activePatchCount > 0);
  if (!hasSceneDraws && !hasTerrain) return;

  const { device } = renderer.gpu;
  const totalArgs = viewCount * bucketCount;
  const shadowViewMask = 1 << shadowViewId;

  if (hasSceneDraws) {
    if (cache.lastResetTotalArgs !== totalArgs) {
      cache.lastResetTotalArgs = totalArgs;
      renderer.resetParamsStaging[0] = totalArgs;
      device.queue.writeBuffer(cache.resetParamsBuffer, 0, renderer.resetParamsStaging);
    }

    if (cache.lastDispatchTable !== dispatchTable) {
      cache.lastDispatchTable = dispatchTable;
      if (dispatchTable.packedPageIds.length > 0) {
        device.queue.writeBuffer(cache.activePageIdsBuffer, 0, dispatchTable.packedPageIds);
      }
    }

    if (
      cache.lastCullingTotalInstances !== cache.totalInstancesPerView ||
      cache.lastCullingActivePages !== activePageCount ||
      cache.lastCullingShadowMask !== shadowViewMask
    ) {
      cache.lastCullingTotalInstances = cache.totalInstancesPerView;
      cache.lastCullingActivePages = activePageCount;
      cache.lastCullingShadowMask = shadowViewMask;
      renderer.cullingParamsStaging[0] = cache.totalInstancesPerView;
      renderer.cullingParamsStaging[1] = activePageCount;
      renderer.cullingParamsStaging[2] = shadowViewMask;
      device.queue.writeBuffer(cache.cullingParamsBuffer, 0, renderer.cullingParamsStaging);
    }
  }

  track('ResetIndirectPass', () => {
    const resetPass = encoder.beginComputePass({ timestampWrites: renderer.profiler?.timestamp('Reset indirect'), label: 'ResetIndirectPass' });
    if (hasSceneDraws) {
      resetPass.setPipeline(renderer.resetPipeline);
      resetPass.setBindGroup(0, cache.resetBindGroup);
      resetPass.dispatchWorkgroups(Math.ceil(totalArgs / 64));
    }
    if (hasTerrain) {
      renderer.terrainRenderer?.encodeReset(resetPass, scene, viewCount);
    }
    resetPass.end();
  });

  track('MultiFrustumCullingPass', () => {
    const cullPass = encoder.beginComputePass({ timestampWrites: renderer.profiler?.timestamp('Culling'), label: 'MultiFrustumCullingPass' });
    if (hasSceneDraws) {
      cullPass.setPipeline(renderer.cullingPipeline);
      cullPass.setBindGroup(0, renderer.engineGroup0);
      cullPass.setBindGroup(1, scene.sharedReadGroup1);
      cullPass.setBindGroup(2, cache.cullingGroup2);
      cullPass.dispatchWorkgroups(activePageCount);
    }
    if (hasTerrain) {
      renderer.terrainRenderer?.encodeCull(cullPass, scene, viewCount, shadowViewMask);
    }
    cullPass.end();
  });
}

export function encodeShadowPass(renderer, encoder, scene, cache, shadowViewId, track) {
  const shadowBundle = renderer.useRenderBundles
    ? track('ShadowBundle', () => renderer.surfacePipelines.getOrCreateRenderBundle(scene, cache, shadowViewId, 'shadow'))
    : null;
  track('ShadowPass', () => {
    const shadowPass = encoder.beginRenderPass({
      timestampWrites: renderer.profiler?.timestamp('Shadow'),
      label: 'ShadowPass_Layer0',
      colorAttachments: [],
      depthStencilAttachment: {
        view: renderer.shadowLayerView,
        depthClearValue: 0.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    if (renderer.useRenderBundles) {
      if (shadowBundle) shadowPass.executeBundles([shadowBundle]);
    } else {
      renderer.surfacePipelines.recordBucketDraws(scene, cache, shadowPass, shadowViewId, 'shadow');
    }
    renderer.terrainRenderer?.encodeDraw(shadowPass, scene, shadowViewId, 'shadow');
    shadowPass.end();
  });
}

export function encodeGBufferPass(renderer, encoder, scene, cache, gbuf, camIdx, track) {
  const v = gbuf.views;
  const gbufferBundle = renderer.useRenderBundles
    ? track(`GBufferBundle_Cam${camIdx}`, () => renderer.surfacePipelines.getOrCreateRenderBundle(scene, cache, camIdx, 'gbuffer'))
    : null;
  track(`ThinGBufferPass_Cam${camIdx}`, () => {
    const gbufferPass = encoder.beginRenderPass({
      timestampWrites: renderer.profiler?.timestamp(`GBuffer C${camIdx}`),
      label: `ThinGBufferPass_Cam${camIdx}`,
      colorAttachments: [
        { view: v.rt0, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' },
        { view: v.rt1, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' },
        { view: v.rt2, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' },
        { view: v.hdr, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' },
      ],
      depthStencilAttachment: {
        view: v.depth,
        depthClearValue: 0.0,
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
      },
    });
    if (renderer.useRenderBundles) {
      if (gbufferBundle) gbufferPass.executeBundles([gbufferBundle]);
    } else {
      renderer.surfacePipelines.recordBucketDraws(scene, cache, gbufferPass, camIdx, 'gbuffer');
    }
    renderer.terrainRenderer?.encodeDraw(gbufferPass, scene, camIdx, 'gbuffer');
    gbufferPass.end();
  });
}

export function encodeLightingPass(renderer, encoder, scene, cache, gbuf, camIdx, camDynOffset, ptCount, track) {
  const v = gbuf.views;
  track(`DeferredLightingPass_Cam${camIdx}`, () => {
    const lightPass = encoder.beginRenderPass({
      timestampWrites: renderer.profiler?.timestamp(`Lighting C${camIdx}`),
      label: `DeferredLightingPass_Cam${camIdx}`,
      colorAttachments: [{
        view: v.hdr,
        loadOp: 'load',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: v.depth,
        depthReadOnly: true,
      },
    });

    lightPass.setPipeline(renderer.dirLightPipeline);
    lightPass.setBindGroup(0, renderer.engineGroup0);
    lightPass.setBindGroup(1, cache.dirLightGroup1, [camDynOffset]);
    lightPass.setBindGroup(2, gbuf.dirLightGroup2);
    lightPass.draw(3, 1, 0, 0);

    if (ptCount > 0) {
      lightPass.setPipeline(renderer.pointLightPipeline);
      lightPass.setBindGroup(1, cache.pointLightGroup1, [camDynOffset]);
      lightPass.setBindGroup(2, gbuf.pointLightGroup2);
      lightPass.setVertexBuffer(0, renderer.sphereMesh.vertexBuffer);
      lightPass.setIndexBuffer(renderer.sphereMesh.indexBuffer, renderer.sphereMesh.indexFormat);
      lightPass.drawIndexed(renderer.sphereMesh.indexCount, ptCount, 0, 0, 0);
    }

    lightPass.end();
  });
}

export function encodeForwardTransparentPass(renderer, encoder, scene, cache, gbuf, cam, camIdx, camDynOffset, track) {
  const hasParticles = !!(scene.particles && scene.particles.emitters.length > 0);
  const hasForwardRenderables = !!(scene.forwardRenderables && scene.forwardRenderables.length > 0);
  if (!hasParticles && !hasForwardRenderables) return;

  const v = gbuf.views;
  const forwardViewGroup1 = renderer._getForwardViewGroup1(scene, cache, gbuf);
  track(`ForwardTransparentPass_Cam${camIdx}`, () => {
    const forwardPass = encoder.beginRenderPass({
      timestampWrites: renderer.profiler?.timestamp(`Forward C${camIdx}`),
      label: `ForwardTransparentPass_Cam${camIdx}`,
      colorAttachments: [{
        view: v.hdr,
        loadOp: 'load',
        storeOp: 'store',
      }],
      depthStencilAttachment: {
        view: v.depth,
        depthReadOnly: true,
      },
    });
    if (hasParticles) {
      scene.particles.encodeRender(forwardPass, renderer.engineGroup0, forwardViewGroup1, camDynOffset);
    }
    if (hasForwardRenderables) {
      const forwardCtx = {
        gpu: renderer.gpu,
        scene,
        engineGroup0: renderer.engineGroup0,
        forwardViewGroup1,
        viewDynOffset: camDynOffset,
        camera: cam,
        camIdx,
      };
      for (let i = 0; i < scene.forwardRenderables.length; i++) {
        const renderable = scene.forwardRenderables[i];
        if (renderable && renderable.visible !== false) {
          renderable.encodeRender(forwardPass, forwardCtx);
        }
      }
    }
    forwardPass.end();
  });
}

export function encodePostProcessPass(renderer, encoder, gbuf, cam, camIdx, swapView, track) {
  const targetView = cam.renderTarget ? cam.renderTarget.view : swapView;
  track(`PostProcessPass_Cam${camIdx}`, () => {
    const postPass = encoder.beginRenderPass({
      timestampWrites: renderer.profiler?.timestamp(`Post C${camIdx}`),
      label: `PostProcessPass_Cam${camIdx}`,
      colorAttachments: [{
        view: targetView,
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    postPass.setPipeline(renderer.postPipeline);
    postPass.setBindGroup(0, renderer.engineGroup0);
    postPass.setBindGroup(1, gbuf.postGroup1);
    postPass.draw(3, 1, 0, 0);
    postPass.end();
  });
}

export function encodePipOverlayPass(renderer, encoder, pipTarget, swapView, track) {
  if (!pipTarget || !pipTarget.view) return;
  const { device } = renderer.gpu;
  if (!renderer._cachedPipGroup || renderer._cachedPipView !== pipTarget.view) {
    renderer._cachedPipView = pipTarget.view;
    renderer._cachedPipGroup = device.createBindGroup({
      layout: renderer.pipPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: renderer.pipRectBuffer } },
        { binding: 1, resource: pipTarget.view },
        { binding: 2, resource: renderer.pipSampler },
      ],
    });
  }

  track('PipOverlayPass', () => {
    const pipPass = encoder.beginRenderPass({
      timestampWrites: renderer.profiler?.timestamp('PIP overlay'),
      label: 'PipOverlayPass',
      colorAttachments: [{
        view: swapView,
        loadOp: 'load',
        storeOp: 'store',
      }],
    });
    pipPass.setPipeline(renderer.pipPipeline);
    pipPass.setBindGroup(0, renderer._cachedPipGroup);
    pipPass.draw(6, 1, 0, 0);
    pipPass.end();
  });
}
