/**
 * PiePreviewSession：同进程 Play-In-Editor (PIE) 默认试跑会话。
 * - 直接复用 `EditorApp` 的共享 `gpu / resources / renderer`（Mesh/Texture/Skeleton/Pipeline 零重载）；
 * - 创建独立 `pieScene` + 独立 Crashcat World & KCC，支持直接使用刚在 Animation Editor 中修改的 Root Motion 配置进行 WASD/Space 试跑；
 * - Stop / Esc 时完整销毁 `pieScene` 与物理世界，原编辑场景毫发无损。
 */

import { Scene } from '../../src/scene/Scene.js';
import { Camera } from '../../src/scene/Camera.js';
import { INVALID_ID } from '../../src/scene/LevelPageAllocator.js';
import { PhysicsSync } from '../../src/scene/PhysicsSync.js';
import { Lines3D } from '../../src/scene/Lines3D.js';
import { Quat } from '../../src/math/Math.js';

export async function createEditorPieSession(host) {
  const { gpu, resources, renderer, sceneWorkspace, activeResourceEditor } = host;
  const crashcat = await import('../../src/thirdparty/crashcat.js');
  crashcat.registerAll();

  const pieScene = new Scene(gpu, { name: 'Editor_PIE_Scene', maxPages: 128, resources });
  await pieScene.init();
  pieScene.dirLight = { ...sceneWorkspace.scene.dirLight };
  pieScene.ambient = { ...sceneWorkspace.scene.ambient };

  const worldSettings = crashcat.createWorldSettings();
  const bpMoving = crashcat.addBroadphaseLayer(worldSettings);
  const bpStatic = crashcat.addBroadphaseLayer(worldSettings);
  const objMoving = crashcat.addObjectLayer(worldSettings, bpMoving);
  const objStatic = crashcat.addObjectLayer(worldSettings, bpStatic);
  crashcat.enableCollision(worldSettings, objMoving, objStatic);
  crashcat.enableCollision(worldSettings, objMoving, objMoving);
  worldSettings.gravity = [0, -9.81, 0];

  const world = crashcat.createWorld(worldSettings);
  const sync = new PhysicsSync(pieScene, world);

  const addBox = (pos, size, mat) => {
    const nodeId = pieScene.createMeshNode({
      mesh: sceneWorkspace.boxMesh,
      material: mat,
      pos,
      scale: size,
      castShadow: size[1] < 20,
    });
    const body = crashcat.rigidBody.create(world, {
      motionType: crashcat.MotionType.STATIC,
      shape: crashcat.box.create({ halfExtents: [size[0] * 0.5, size[1] * 0.5, size[2] * 0.5] }),
      objectLayer: objStatic,
      position: pos,
    });
    sync.bindBody(nodeId, body);
  };

  // 复制地面与场景中的静态参照 Box
  addBox([0, -0.25, 0], [40, 0.5, 40], sceneWorkspace.floorMat);
  for (const obj of sceneWorkspace.objects) {
    if (obj.type === 'box' && obj.nodeId !== INVALID_ID) {
      const p0 = obj.nodeId * 3;
      const pos = [sceneWorkspace.scene.localPos[p0], sceneWorkspace.scene.localPos[p0 + 1], sceneWorkspace.scene.localPos[p0 + 2]];
      const size = [sceneWorkspace.scene.localScale[p0], sceneWorkspace.scene.localScale[p0 + 1], sceneWorkspace.scene.localScale[p0 + 2]];
      addBox(pos, size, sceneWorkspace.defaultMat);
    }
  }

  // 查找要试跑的带骨架角色（优先取正在编辑的或选中的）
  const charObj = activeResourceEditor?.targetObject
    || sceneWorkspace.objects.find((o) => o.type === 'skinned_glb')
    || null;

  const spawnPos = [0, 0.05, 0];
  let playerNodeId = INVALID_ID;
  let playerAnim = null;
  let idleClip = null;
  let runClip = null;

  if (charObj?.glbAsset) {
    const names = charObj.glbAsset.allAnimationNames || [];
    idleClip = names.find((n) => n === 'Wait_Normal' || n === 'Wait') || names[0] || null;
    runClip = activeResourceEditor?.selectedClipName
      || names.find((n) => n === 'Move_Run')
      || names.find((n) => n.startsWith('Move_'))
      || idleClip;

    playerAnim = pieScene.animations.instantiateGLB(charObj.glbAsset, {
      pos: spawnPos,
      scale: [1.35, 1.35, 1.35],
      animIndex: 0,
      loop: true,
      castShadow: true,
      fallbackMaterial: sceneWorkspace.defaultMat,
    });
    if (idleClip) playerAnim.setClipAsync(idleClip, { loop: true });
    playerNodeId = playerAnim.rootNodeId;
  } else {
    playerNodeId = pieScene.createMeshNode({
      mesh: sceneWorkspace.boxMesh,
      material: sceneWorkspace.defaultMat,
      pos: [0, 0.8, 0],
      scale: [0.6, 1.6, 0.6],
    });
  }

  const kccShape = crashcat.capsule.create({ halfHeightOfCylinder: 0.45, radius: 0.35 });
  const character = crashcat.kcc.create(
    {
      shape: kccShape,
      shapeOffset: [0, 0.8, 0],
      maxSlopeAngle: Math.PI / 4,
      enhancedInternalEdgeRemoval: true,
      innerRigidBody: { shape: kccShape, objectLayer: objMoving },
    },
    spawnPos,
    [0, 0, 0, 1]
  );
  crashcat.kcc.add(world, character);
  sync.bindKCC(playerNodeId, character, { syncRotation: false });

  const kccSettings = crashcat.kcc.createDefaultUpdateSettings();
  const kccFilter = crashcat.filter.create(world.settings.layers);
  const kccLines = await new Lines3D(gpu, { label: 'PIE_KCC_Capsule', depthTest: false }).init();
  pieScene.addForwardRenderable(kccLines);

  const camera = new Camera({ name: 'PIE_FollowCamera', fovY: Math.PI / 3, near: 0.1, far: 200 });
  const canvas = host.canvas;
  let camYaw = 0.0;
  let camPitch = 0.36;
  let camDistance = 7.5;
  let dragging = false;
  let lastMouseX = 0;
  let lastMouseY = 0;

  const onPointerDown = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    dragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
  };
  const onPointerMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastMouseX;
    const dy = e.clientY - lastMouseY;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    camYaw -= dx * 0.006;
    camPitch = Math.max(-1.4, Math.min(1.4, camPitch + dy * 0.006));
  };
  const onPointerUp = () => {
    dragging = false;
  };
  const onWheel = (e) => {
    e.preventDefault();
    camDistance = Math.max(2.0, Math.min(35.0, camDistance * (1 + e.deltaY * 0.001)));
  };
  const onContextMenu = (e) => e.preventDefault();

  canvas?.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  canvas?.addEventListener('wheel', onWheel, { passive: false });
  canvas?.addEventListener('contextmenu', onContextMenu);

  const keys = new Set();
  let jumpRequested = false;
  let velY = 0;
  let facingYaw = 0;
  let currentState = 'idle';
  const qTmp = new Float32Array(4);
  const tmpRmVel = new Float32Array(3);
  const tmpComPos = [0, 0, 0];
  const tmpComQuat = [0, 0, 0, 1];

  const onKeyDown = (e) => {
    keys.add(e.code);
    if (e.code === 'Space') {
      e.preventDefault();
      jumpRequested = true;
    }
  };
  const onKeyUp = (e) => keys.delete(e.code);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  await renderer.warmUpScene(pieScene);

  return {
    update(_timeSec, deltaSec, aspect) {
      const dt = Math.min(deltaSec, 1 / 20);
      if (dt <= 0) return;

      let fwd = 0, right = 0;
      if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
      const len = Math.hypot(fwd, right);
      if (len > 0) { fwd /= len; right /= len; }

      if (playerAnim && idleClip && runClip && idleClip !== runClip) {
        const nextState = len > 0.01 ? 'run' : 'idle';
        if (nextState !== currentState) {
          currentState = nextState;
          playerAnim.setClipAsync(nextState === 'run' ? runClip : idleClip, { blendDuration: 0.15, loop: true });
        }
      }

      // 相机相对方向（与 Engine.js 一致）
      const fwdX = -Math.sin(camYaw);
      const fwdZ = -Math.cos(camYaw);
      const rightX = Math.cos(camYaw);
      const rightZ = -Math.sin(camYaw);
      const dirX = fwdX * fwd + rightX * right;
      const dirZ = fwdZ * fwd + rightZ * right;

      if (len > 0.01) {
        const targetYaw = Math.atan2(dirX, dirZ);
        let diff = targetYaw - facingYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        facingYaw += diff * Math.min(1, dt * 12);
        pieScene.setLocalTransform(playerNodeId, { rot: Quat.fromEulerXYZ(qTmp, 0, facingYaw, 0) });
      }

      let useRm = false;
      let rmGravity = true;
      let rmMode = 'NONE';
      if (playerAnim) {
        playerAnim.advance(dt);
        const rm = playerAnim.getRootMotionDelta();
        if (rm.active && playerAnim.computeRootMotionVelocity(tmpRmVel)) {
          useRm = true;
          rmGravity = rm.useGravity;
          rmMode = rm.mode;
          if (Math.abs(rm.yaw) > 1e-6) {
            facingYaw += rm.yaw;
            pieScene.setLocalTransform(playerNodeId, { rot: Quat.fromEulerXYZ(qTmp, 0, facingYaw, 0) });
          }
        }
      }

      const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? 8.5 : 5.2;
      const moveX = useRm ? tmpRmVel[0] : dirX * speed;
      const moveZ = useRm ? tmpRmVel[2] : dirZ * speed;

      const onGround = character.ground.state === crashcat.kcc.GroundState.ON_GROUND;
      if (useRm && rmMode === 'FULL_3D' && !rmGravity) {
        velY = tmpRmVel[1];
      } else if (onGround) {
        velY = jumpRequested ? 8.0 : 0;
      } else {
        velY = Math.max(-25, velY - 22 * dt);
      }
      jumpRequested = false;

      const grav = (useRm && rmMode === 'FULL_3D' && !rmGravity) ? [0, 0, 0] : [0, -22, 0];
      character.linearVelocity = [moveX, velY, moveZ];
      crashcat.kcc.update(world, character, dt, grav, kccSettings, undefined, kccFilter);
      sync.syncToScene();

      crashcat.kcc.getCenterOfMassTransform(character, tmpComPos, tmpComQuat);
      const dbg = crashcat.debug.shape(character.shape, tmpComPos, tmpComQuat, { color: onGround ? [0.2, 1, 0.45] : [1, 0.75, 0.2] });
      kccLines.setLines(dbg.vertices, dbg.colors, dbg.numLines);

      const p = character.position;
      const cosP = Math.cos(camPitch);
      const ty = p[1] + 1.15;
      camera.setLookAt(
        [
          p[0] + camDistance * cosP * Math.sin(camYaw),
          ty + camDistance * Math.sin(camPitch),
          p[2] + camDistance * cosP * Math.cos(camYaw),
        ],
        [p[0], ty, p[2]]
      );
      camera.updateMatrices(aspect);
    },
    getFrameView() {
      return { scene: pieScene, cameras: [camera] };
    },
    dispose() {
      canvas?.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas?.removeEventListener('wheel', onWheel);
      canvas?.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      playerAnim?.dispose();
      kccLines.dispose();
      sync.clear();
      pieScene.dispose();
    },
  };
}
