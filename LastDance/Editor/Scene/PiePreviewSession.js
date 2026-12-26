/**
 * PiePreviewSession：同进程 Play-In-Editor (PIE) 极薄宿主。
 * - 从当前 SceneWorkspace 复制临时 pieScene + Crashcat World；
 * - 按编辑器选定的 Play Mode（Auto / Standalone / Net Client）实例化对应常驻 Framework 并 attachScene；
 * - Stop / Esc 时完整释放 Framework 与 pieScene，原编辑场景毫发无损。
 */

import { Scene } from '../../src/scene/Scene.js';
import { NodeDebugDraw } from '../../src/scene/NodeDebugDraw.js';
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
import { AnimRecorder, ReplayController } from '../Core/ReplaySession.js';
import { renderReplayPanel } from '../Core/ReplayPanel.js';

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

  const addBox = (pos, size, mat, rot = [0, 0, 0, 1]) => {
    pieScene.createMeshNode({
      mesh: sceneWorkspace.boxMesh,
      material: mat,
      pos,
      rot,
      scale: size,
      castShadow: size[1] < 20,
    });
    const body = crashcat.rigidBody.create(world, {
      shape: crashcat.box.create({ halfExtents: [size[0] * 0.5, size[1] * 0.5, size[2] * 0.5] }),
      objectLayer: objStatic,
      motionType: crashcat.MotionType.STATIC,
      position: pos,
      quaternion: rot,
    });
    staticBodies.push(body);
  };

  // 复制地面与场景中的静态参照 Box（含斜坡旋转）
  addBox([0, -0.25, 0], [40, 0.5, 40], sceneWorkspace.floorMat);
  for (const obj of sceneWorkspace.objects) {
    if (obj.type === 'box' && obj.nodeId !== INVALID_ID) {
      const p0 = obj.nodeId * 3;
      const q0 = obj.nodeId * 4;
      const pos = [
        sceneWorkspace.scene.localPos[p0],
        sceneWorkspace.scene.localPos[p0 + 1],
        sceneWorkspace.scene.localPos[p0 + 2],
      ];
      const rot = [
        sceneWorkspace.scene.localRot[q0],
        sceneWorkspace.scene.localRot[q0 + 1],
        sceneWorkspace.scene.localRot[q0 + 2],
        sceneWorkspace.scene.localRot[q0 + 3],
      ];
      const size = [
        sceneWorkspace.scene.localScale[p0],
        sceneWorkspace.scene.localScale[p0 + 1],
        sceneWorkspace.scene.localScale[p0 + 2],
      ];
      addBox(pos, size, sceneWorkspace.defaultMat, rot);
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
  let playerDebugDraw = null;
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
    pieScene.streamingPlayerNodeId = playerNodeId;

    if (charObj.animSMPath) {
      const BlueprintClass = await resources.loadAnimSM(charObj.animSMPath);
      const probe = new AnimSM(BlueprintClass, null, { validate: false });
      const clipNames = new Set();
      for (const sDef of Object.values(probe.script?.states || {})) {
        if (sDef?.clip) clipNames.add(sDef.clip);
        for (const c of sDef?.clips || []) {
          if (c) clipNames.add(c);
        }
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

    if (charObj.nodeDebugDrawConfig && playerNodeId !== INVALID_ID) {
      playerDebugDraw = new NodeDebugDraw(gpu, pieScene, {
        nodeId: playerNodeId,
        label: 'PIE_NodeDebugDraw',
        config: charObj.nodeDebugDrawConfig,
      });
      await playerDebugDraw.init();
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
    playerDebugDraw?.dispose?.();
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

  const recorder = new AnimRecorder();
  const animSMByNodeId = new Map();
  if (playerAnimSM && playerNodeId !== INVALID_ID) {
    animSMByNodeId.set(playerNodeId, playerAnimSM);
  }
  let replayCtrl = null;
  let replayPanelCtrl = null;
  let replayLeftCtrl = null;
  let replayRightCtrl = null;
  let replayUiAccum = 0;
  let lastRecSecShown = -1;
  let savedEditorCam = null;

  function snapshotOrbitCamera(ctrl) {
    if (!ctrl) return null;
    return {
      position: new Float32Array(ctrl.position),
      target: new Float32Array(ctrl.target),
      yaw: ctrl.yaw,
      pitch: ctrl.pitch,
    };
  }

  function restoreOrbitCamera(ctrl, snap) {
    if (!ctrl || !snap) return;
    ctrl.position.set(snap.position);
    ctrl.target.set(snap.target);
    ctrl.yaw = snap.yaw;
    ctrl.pitch = snap.pitch;
  }

  function syncReplayDebugDraw() {
    if (!replayCtrl || !playerDebugDraw || playerNodeId === INVALID_ID) return;
    const frame = replayCtrl.currentFrame;
    const snap = frame?.objects?.find((o) => o.nodeId === playerNodeId);
    if (!snap) return;

    const frames = replayCtrl.recording?.frames || [];
    const curIdx = replayCtrl.frameIndex;
    const trailPts = [];
    const minDist = playerDebugDraw.config.trail.minDist;
    let lastPt = null;
    for (let i = 0; i <= curIdx && i < frames.length; i++) {
      const s = frames[i]?.objects?.find((o) => o.nodeId === playerNodeId);
      if (!s?.pos) continue;
      if (!lastPt || Math.hypot(s.pos[0] - lastPt[0], s.pos[1] - lastPt[1], s.pos[2] - lastPt[2]) >= minDist) {
        trailPts.push(s.pos);
        lastPt = s.pos;
      }
    }
    if (lastPt && Math.hypot(snap.pos[0] - lastPt[0], snap.pos[1] - lastPt[1], snap.pos[2] - lastPt[2]) > 1e-4) {
      trailPts.push(snap.pos);
    }
    playerDebugDraw.setTrailPoints(trailPts);

    let vel = null;
    if (curIdx > 0 && frames[curIdx - 1]) {
      const prevFrame = frames[curIdx - 1];
      const prevSnap = prevFrame.objects?.find((o) => o.nodeId === playerNodeId);
      const dt = Math.max(1e-4, (frame.timeSec ?? 0) - (prevFrame.timeSec ?? 0));
      if (prevSnap?.pos) {
        vel = [
          (snap.pos[0] - prevSnap.pos[0]) / dt,
          (snap.pos[1] - prevSnap.pos[1]) / dt,
          (snap.pos[2] - prevSnap.pos[2]) / dt,
        ];
      }
    }
    playerDebugDraw.updateFromPose(snap.pos, snap.rot, {
      velocity: vel,
      recordTrail: false,
      forceRebuild: true,
    });
  }

  function syncReplayCapsule() {
    if (!replayCtrl || !framework || playerNodeId === INVALID_ID) return;
    const frame = replayCtrl.currentFrame;
    const snap = frame?.objects?.find((o) => o.nodeId === playerNodeId);
    if (!snap) return;
    const onGround = typeof snap.animSM?.params?.isGrounded === 'boolean'
      ? snap.animSM.params.isGrounded
      : (framework.isOnGround?.() ?? true);
    framework.syncKccDebugFromPose?.(snap.pos, snap.rot, onGround);
    syncReplayDebugDraw();
  }

  function refreshReplayDebugPanels() {
    if (!replayCtrl || !playerAnimSM) return;
    const snap = replayCtrl.toDebugSnapshot(playerAnimSM, playerNodeId !== INVALID_ID ? playerNodeId : null);
    if (!snap) return;
    replayLeftCtrl?.updateDynamic?.(snap);
    replayRightCtrl?.updateDynamic?.(snap);
  }

  function stopReplay() {
    replayPanelCtrl?.dispose?.();
    replayPanelCtrl = null;
    replayLeftCtrl = null;
    replayRightCtrl = null;
    replayCtrl?.dispose?.();
    replayCtrl = null;
    if (savedEditorCam && app.cameraCtrl) {
      restoreOrbitCamera(app.cameraCtrl, savedEditorCam);
    }
    savedEditorCam = null;
  }

  function enterReplay(recording) {
    if (!recording || recording.frameCount === 0) return false;
    if (animDebugActive) {
      setAnimSMDebugEnabled(false);
    }
    stopReplay();
    replayCtrl = new ReplayController(recording);
    replayCtrl.seekFrame(recording.frameCount - 1);
    syncReplayCapsule();
    if (app.cameraCtrl) {
      // 回放不录制相机：保持当前 PIE 镜头位置和朝向，再解锁自由 Orbit 相机方便绕到脚底检查
      savedEditorCam = snapshotOrbitCamera(app.cameraCtrl);
      if (framework?.camera) {
        app.cameraCtrl.setLookAt(framework.camera.eyePos, framework.camera.targetPos);
      }
      app.cameraCtrl.enabled = true;
    }
    if (playerAnimSM && app.dom) {
      replayLeftCtrl = renderAnimSMLeftPanel(app.dom.leftPanelEl, debugHost);
      replayRightCtrl = renderAnimSMRightPanel(app.dom.rightPanelEl, debugHost);
      refreshReplayDebugPanels();
    }
    replayPanelCtrl = renderReplayPanel(app.dom?.bottomPanelEl, replayCtrl, {
      onExit: () => {
        app.stopPlay?.();
      },
      onFrameChange: () => {
        syncReplayCapsule();
        refreshReplayDebugPanels();
      },
    });
    app.setStatus?.(`Replay Mode (${recording.frameCount} frames, ${recording.durationSec.toFixed(2)}s) — Drag slider or use ←/→, Space, Esc`);
    app._updateHeaderUI?.();
    return true;
  }

  function toggleRecording() {
    if (replayCtrl) {
      return false;
    }
    if (!recorder.recording) {
      recorder.start(pieScene, animSMByNodeId);
      lastRecSecShown = -1;
      app.setStatus?.('Recording animated objects... (Press F9 or Stop Rec to enter Replay)');
      app._updateHeaderUI?.();
      return true;
    }
    const recording = recorder.stop();
    if (recording.frameCount === 0) {
      app.setStatus?.('Recording stopped (0 frames captured)');
      app._updateHeaderUI?.();
      return false;
    }
    return enterReplay(recording);
  }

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
    // 回放模式下只开关左右 Debug 面板，底部始终保留回放时间轴
    if (replayCtrl) {
      if (next) {
        replayLeftCtrl = renderAnimSMLeftPanel(app.dom.leftPanelEl, debugHost);
        replayRightCtrl = renderAnimSMRightPanel(app.dom.rightPanelEl, debugHost);
        refreshReplayDebugPanels();
        app.setStatus?.('Replay Mode: AnimSM debug panels synced to replay timeline.');
      } else {
        replayLeftCtrl = null;
        replayRightCtrl = null;
        sceneWorkspace?.refreshPanels?.();
        app.setStatus?.('Replay Mode: Closed AnimSM debug panels.');
      }
      app._updateHeaderUI?.();
      return Boolean(replayLeftCtrl || replayRightCtrl);
    }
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
    isRecording() {
      return recorder.recording;
    },
    getRecordingElapsedSec() {
      return recorder.elapsedSec;
    },
    isReplaying() {
      return Boolean(replayCtrl);
    },
    toggleRecording,
    setAnimSMDebugEnabled,
    toggleAnimSMDebug() {
      return setAnimSMDebugEnabled(!animDebugActive);
    },
    async setNodeDebugDrawConfig(nextConfig) {
      if (!nextConfig) {
        playerDebugDraw?.dispose?.();
        playerDebugDraw = null;
        return;
      }
      if (!playerDebugDraw && playerNodeId !== INVALID_ID) {
        playerDebugDraw = new NodeDebugDraw(gpu, pieScene, {
          nodeId: playerNodeId,
          label: 'PIE_NodeDebugDraw',
          config: nextConfig,
        });
        await playerDebugDraw.init();
      } else {
        playerDebugDraw?.setConfig(nextConfig);
      }
      if (replayCtrl) {
        syncReplayDebugDraw();
      }
    },
    clearNodeDebugDrawTrail() {
      playerDebugDraw?.clearTrail?.();
    },
    update(_timeSec, deltaSec, aspect) {
      if (replayCtrl) {
        const changed = replayCtrl.update(deltaSec);
        app.cameraCtrl?.update?.(aspect, deltaSec);
        if (changed) {
          syncReplayCapsule();
          replayUiAccum += deltaSec;
          if (replayUiAccum >= 0.03 || !replayCtrl.playing) {
            replayUiAccum = 0;
            replayPanelCtrl?.update?.();
            refreshReplayDebugPanels();
          }
        }
        return;
      }

      framework.update(deltaSec, aspect);
      if (playerDebugDraw && playerNodeId !== INVALID_ID) {
        const vel = framework.character?.linearVelocity ?? null;
        playerDebugDraw.updateFromScene(deltaSec, { velocity: vel, recordTrail: true });
      }
      if (recorder.recording) {
        recorder.captureFrame(deltaSec);
        const sec = Math.floor(recorder.elapsedSec);
        if (sec !== lastRecSecShown) {
          lastRecSecShown = sec;
          app._updateHeaderUI?.();
        }
      }
      if (animDebugActive) {
        debugUiAccum += deltaSec;
        if (debugUiAccum >= 0.05) {
          debugUiAccum = 0;
          debugHost.refreshDynamicPanels();
        }
      }
    },
    getFrameView() {
      if (replayCtrl && app.cameraCtrl) {
        return { scene: pieScene, cameras: [app.cameraCtrl.camera] };
      }
      return { scene: pieScene, cameras: [framework.camera] };
    },
    async dispose() {
      const hadReplay = Boolean(replayCtrl);
      recorder.clear();
      stopReplay();
      if (hadReplay) {
        sceneWorkspace?.refreshPanels?.();
      }
      if (animDebugActive) {
        setAnimSMDebugEnabled(false);
      }
      framework.dispose();
      playerDebugDraw?.dispose?.();
      playerDebugDraw = null;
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
