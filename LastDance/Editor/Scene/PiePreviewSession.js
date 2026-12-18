/**
 * PiePreviewSession：同进程 Play-In-Editor (PIE) 极薄宿主。
 * - 从当前 SceneWorkspace 复制临时 pieScene + Crashcat World；
 * - 按编辑器选定的 Play Mode（Auto / Standalone / Net Client）实例化对应常驻 Framework 并 attachScene；
 * - Stop / Esc 时完整释放 Framework 与 pieScene，原编辑场景毫发无损。
 */

import { Scene } from '../../src/scene/Scene.js';
import { INVALID_ID } from '../../src/scene/LevelPageAllocator.js';
import { PhysicsSync } from '../../src/scene/PhysicsSync.js';
import { AnimSM } from '../../src/anim/AnimSM.js';
import { createBlackboard } from '../../src/scene/EntityBlackboard.js';
import { FrameworkMode, createFramework } from '../../src/framework/FrameworkFactory.js';
import { ClientType } from '../../../shared/protocol/Codec.js';
import { exportClipCatalog } from '../../src/anim/ClipCatalog.js';
import {
  renderAnimSMLeftPanel,
  renderAnimSMRightPanel,
  renderAnimSMBottomCallstack,
} from '../AnimSM/AnimSMPanels.js';

export async function createEditorPieSession(host) {
  const { gpu, resources, renderer, sceneWorkspace, activeResourceEditor } = host;
  const crashcat = await import('../../../shared/thirdparty/crashcat.js');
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
  worldSettings.gravity = [0, -22, 0];

  const world = crashcat.createWorld(worldSettings);
  const sync = new PhysicsSync(pieScene, world);
  const staticBodies = [];

  const addBox = (pos, size, mat) => {
    pieScene.createMeshNode({
      mesh: sceneWorkspace.boxMesh,
      material: mat,
      pos,
      scale: size,
      castShadow: size[1] < 20,
    });
    const body = crashcat.rigidBody.create(world, {
      shape: crashcat.box.create({ halfExtents: [size[0] * 0.5, size[1] * 0.5, size[2] * 0.5] }),
      objectLayer: objStatic,
      motionType: crashcat.MotionType.STATIC,
      position: pos,
    });
    staticBodies.push(body);
  };

  // 复制地面与场景中的静态参照 Box
  addBox([0, -0.25, 0], [40, 0.5, 40], sceneWorkspace.floorMat);
  for (const obj of sceneWorkspace.objects) {
    if (obj.type === 'box' && obj.nodeId !== INVALID_ID) {
      const p0 = obj.nodeId * 3;
      const pos = [
        sceneWorkspace.scene.localPos[p0],
        sceneWorkspace.scene.localPos[p0 + 1],
        sceneWorkspace.scene.localPos[p0 + 2],
      ];
      const size = [
        sceneWorkspace.scene.localScale[p0],
        sceneWorkspace.scene.localScale[p0 + 1],
        sceneWorkspace.scene.localScale[p0 + 2],
      ];
      addBox(pos, size, sceneWorkspace.defaultMat);
    }
  }

  // 查找要试跑的带骨架角色（支持 Prefab 显式装配 .glb + AnimSM，也兼容纯 skinned_glb）
  const charObj =
    activeResourceEditor?.targetObject ||
    sceneWorkspace.objects.find((o) => o.glbAsset?.skeletons?.length > 0) ||
    null;

  const spawnPos = [0, 0.05, 6];
  let playerNodeId = INVALID_ID;
  let playerAnim = null;
  let playerAnimSM = null;
  let playerBlackboard = null;
  let idleClip = null;
  let runClip = null;

  if (charObj?.glbAsset) {
    const names = charObj.glbAsset.allAnimationNames || [];
    idleClip = names.find((n) => n === 'Wait_Normal' || n === 'Wait') || names[0] || null;
    runClip =
      activeResourceEditor?.selectedClipName ||
      names.find((n) => n === 'Move_Run') ||
      names.find((n) => n.startsWith('Move_')) ||
      idleClip;

    playerAnim = pieScene.animations.instantiateGLB(charObj.glbAsset, {
      pos: spawnPos,
      scale: [1.35, 1.35, 1.35],
      animIndex: 0,
      loop: true,
      castShadow: true,
      fallbackMaterial: sceneWorkspace.defaultMat,
    });
    playerNodeId = playerAnim.rootNodeId;

    if (charObj.animSMPath) {
      const BlueprintClass = await resources.loadAnimSM(charObj.animSMPath);
      const probe = new AnimSM(BlueprintClass, null, { validate: false });
      const clipNames = new Set();
      for (const sDef of Object.values(probe.script?.states || {})) {
        if (sDef?.clip) clipNames.add(sDef.clip);
        for (const s of sDef?.samples || []) {
          const c = Array.isArray(s) ? s[1] : s?.clip;
          if (c) clipNames.add(c);
        }
      }
      for (const ly of probe.script?.layers || []) {
        if (ly?.clip) clipNames.add(ly.clip);
      }
      await Promise.all(
        Array.from(clipNames).map((cn) =>
          resources.ensureGLBAnimationClipAsync(charObj.glbAsset, cn, { sampleRate: playerAnim.sampleRate }).catch(() => null)
        )
      );

      playerBlackboard = createBlackboard({ entityId: charObj.id || 'pie_player' });
      playerAnimSM = new AnimSM(BlueprintClass, playerAnim, {
        validate: true,
        debugEnabled: false,
        onEvent: (ev, payload) => playerBlackboard.events.emit(ev, payload),
      });
      playerAnimSM.bindSource(playerBlackboard);
    } else if (idleClip) {
      playerAnim.setClipAsync(idleClip, { loop: true });
    }
  }

  await renderer.warmUpScene(pieScene);

  const app = host.app || host;
  const mode = app.playMode === FrameworkMode.NET_CLIENT
    ? FrameworkMode.NET_CLIENT
    : FrameworkMode.STANDALONE;

  let startedLocalServer = false;
  let serverUrl;
  if (mode === FrameworkMode.NET_CLIENT && typeof window !== 'undefined' && window.electronAPI?.startBattleServer) {
    app.setStatus?.('Starting local Battle Server...');
    const res = await window.electronAPI.startBattleServer();
    startedLocalServer = Boolean(res?.started);
    serverUrl = res?.url;
  }

  let framework;
  try {
    framework = await createFramework(mode, {
      canvas: host.canvas || app.dom?.canvas,
      clientType: ClientType.PIE,
      spawnPos,
      ...(serverUrl ? { serverUrl } : {}),
      onStatusChange: (text) => app.setStatus?.(`PIE | ${text}`),
    });

    await framework.init();
    await framework.attachScene({
      scene: pieScene,
      gpu,
      physics: { crashcat, world, sync, objMoving, objStatic },
      staticBodies,
      playerNodeId,
      playerAnim,
      playerAnimSM,
      playerBlackboard,
      kccConfig: charObj?.kccConfig || null,
      idleClip,
      runClip,
      spawnPos,
      netSyncNodes: [],
    });
  } catch (err) {
    framework?.dispose?.();
    playerBlackboard?.dispose?.();
    playerAnim?.dispose();
    sync.clear();
    pieScene.dispose();
    if (startedLocalServer) {
      await window.electronAPI?.stopBattleServer?.();
    }
    throw err;
  }

  let animDebugActive = false;
  let debugLeftCtrl = null;
  let debugRightCtrl = null;
  let debugBottomCtrl = null;
  let debugUiAccum = 0;

  const debugHost = {
    app,
    animSM: playerAnimSM,
    animSMPath: charObj?.animSMPath || null,
    lastBreakpointEntry: null,
    refreshDynamicPanels() {
      if (!playerAnimSM || !animDebugActive) return;
      const snap = playerAnimSM.getDebugSnapshot();
      debugLeftCtrl?.updateDynamic?.(snap);
      debugRightCtrl?.updateDynamic?.(snap);
      debugBottomCtrl?.updateDynamic?.(snap);
    },
    stepOnce() {
      if (!playerAnimSM) return;
      playerAnimSM.update(1 / 60, { forceStep: true });
      this.refreshDynamicPanels();
    },
    async reloadScript() {
      if (!playerAnimSM || !this.animSMPath) return;
      try {
        const NewClass = await resources.reloadAnimSM(this.animSMPath);
        playerAnimSM.hotReload(NewClass);
        mountAnimSMDebugPanels();
        app.setStatus?.(`PIE | Reloaded AnimSM: ${this.animSMPath}`);
      } catch (err) {
        app.setStatus?.(`PIE | Reload failed: ${err.message}`);
        console.error(err);
      }
    },
    async copyClipCatalog() {
      if (!charObj?.glbAsset) return;
      const json = JSON.stringify(exportClipCatalog(charObj.glbAsset), null, 2);
      try {
        await navigator.clipboard?.writeText(json);
        app.setStatus?.('PIE | Copied ClipCatalog to clipboard');
      } catch {
        console.log('[ClipCatalog]', json);
      }
    },
    closeDebug() {
      setAnimSMDebugEnabled(false);
    },
  };

  if (playerAnimSM) {
    playerAnimSM.onBreakpointHit = (entry) => {
      debugHost.lastBreakpointEntry = entry;
      debugHost.refreshDynamicPanels();
    };
  }

  function mountAnimSMDebugPanels() {
    if (!playerAnimSM || !app.dom) return;
    debugBottomCtrl?.dispose?.();
    debugLeftCtrl = renderAnimSMLeftPanel(app.dom.leftPanelEl, debugHost);
    debugRightCtrl = renderAnimSMRightPanel(app.dom.rightPanelEl, debugHost);
    debugBottomCtrl = renderAnimSMBottomCallstack(app.dom.bottomPanelEl, debugHost);
    app.dom.bottomPanelEl?.classList.remove('ed-hidden');
    debugHost.refreshDynamicPanels();
  }

  function setAnimSMDebugEnabled(enabled) {
    if (!playerAnimSM) return false;
    const next = Boolean(enabled);
    if (next === animDebugActive) return animDebugActive;
    animDebugActive = next;
    playerAnimSM.debugEnabled = next;
    if (next) {
      debugUiAccum = 0;
      mountAnimSMDebugPanels();
      app.setStatus?.(`PIE | Live AnimSM Debug: ${debugHost.animSMPath || 'Active'}`);
    } else {
      playerAnimSM.setPaused(false);
      debugBottomCtrl?.dispose?.();
      debugBottomCtrl = null;
      debugLeftCtrl = null;
      debugRightCtrl = null;
      app.dom?.bottomPanelEl?.classList.add('ed-hidden');
      sceneWorkspace?.refreshPanels?.();
    }
    app._updateHeaderUI?.();
    return animDebugActive;
  }

  return {
    framework,
    playerAnimSM,
    hasAnimSM: Boolean(playerAnimSM),
    isAnimSMDebugActive() {
      return animDebugActive;
    },
    setAnimSMDebugEnabled,
    toggleAnimSMDebug() {
      return setAnimSMDebugEnabled(!animDebugActive);
    },
    update(_timeSec, deltaSec, aspect) {
      framework.update(deltaSec, aspect);
      if (animDebugActive) {
        debugUiAccum += deltaSec;
        if (debugUiAccum >= 0.05) {
          debugUiAccum = 0;
          debugHost.refreshDynamicPanels();
        }
      }
    },
    getFrameView() {
      return { scene: pieScene, cameras: [framework.camera] };
    },
    async dispose() {
      if (animDebugActive) {
        setAnimSMDebugEnabled(false);
      }
      framework.dispose();
      playerBlackboard?.dispose?.();
      playerAnim?.dispose();
      sync.clear();
      pieScene.dispose();
      if (startedLocalServer) {
        await window.electronAPI?.stopBattleServer?.();
      }
    },
  };
}
