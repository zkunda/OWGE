/**
 * ScenePanels：场景工作区的左侧 Hierarchy 树（VirtualList 虚拟滚动）与右侧 Instance Inspector（含原地 Resource Edit 入口）。
 */

import {
  el,
  createFieldRow,
  createCheckbox,
  createNumberInput,
  createVec3Row,
  createButton,
  VirtualList,
} from '../Core/UIKit.js';
import { createIcon } from '../Core/Icons.js';

export function renderSceneHierarchy(container, workspace) {
  container.innerHTML = '';

  const menu = el('div', { className: 'ed-dropdown-menu ed-dropdown-right ed-hidden' });
  const closeMenu = () => menu.classList.add('ed-hidden');

  const addMenuItem = (label, action) => {
    menu.appendChild(el('button', {
      className: 'ed-dropdown-item',
      text: label,
      onClick: (e) => {
        e.stopPropagation();
        closeMenu();
        action();
      },
    }));
  };
  addMenuItem('Box', () => workspace.addBox());
  addMenuItem('Import GLB...', () => workspace.importLocalGLB());
  addMenuItem('Import Prefab...', () => workspace.importLocalPrefab());

  const addBtn = createButton('+ Add ▾', (e) => {
    e.stopPropagation();
    const willOpen = menu.classList.contains('ed-hidden');
    menu.classList.toggle('ed-hidden', !willOpen);
    if (willOpen) {
      window.addEventListener('click', closeMenu, { once: true });
    }
  });

  const searchInput = el('input', {
    type: 'text',
    className: 'ed-input',
    placeholder: 'Search...',
    value: workspace.searchQuery || '',
  });

  const vlist = new VirtualList({
    rowHeight: 26,
    overscan: 8,
    emptyText: 'No objects',
    getKey: (obj) => obj.id,
    renderRow: (rowEl, obj) => {
      const nameEl = rowEl.firstChild;
      if (nameEl) nameEl.textContent = obj.name;
    },
    onSelect: (obj) => workspace.selectObject(obj.id),
    onActivate: (obj) => {
      if (obj.type === 'prefab') {
        workspace.app.openResourceEditor('prefab', { targetObject: obj });
      } else if (obj.glbAsset) {
        workspace.app.openResourceEditor('animation', {
          targetObject: obj,
          hasAnimation: Boolean(obj.glbAsset.skeletons?.length > 0),
        });
      }
    },
  });

  const syncItems = () => {
    const q = (workspace.searchQuery || '').trim().toLowerCase();
    let filtered;
    if (!q) {
      filtered = workspace.objects;
    } else {
      filtered = [];
      for (let i = 0; i < workspace.objects.length; i++) {
        const obj = workspace.objects[i];
        const lower = obj.nameLower ?? (obj.nameLower = obj.name.toLowerCase());
        if (lower.includes(q)) filtered.push(obj);
      }
    }
    searchInput.placeholder = q
      ? `Search... (${filtered.length}/${workspace.objects.length})`
      : `Search ${workspace.objects.length} objects...`;
    vlist.selectedKey = workspace.selectedId == null ? null : String(workspace.selectedId);
    vlist.setItems(filtered);
  };

  let searchTimer = 0;
  searchInput.addEventListener('input', () => {
    workspace.searchQuery = searchInput.value;
    if (searchTimer) clearTimeout(searchTimer);
    if (workspace.objects.length <= 500) {
      syncItems();
    } else {
      searchTimer = setTimeout(() => {
        searchTimer = 0;
        syncItems();
      }, 60);
    }
  });

  const headerBar = el('div', { className: 'ed-search-bar' },
    searchInput,
    el('div', { className: 'ed-dropdown' }, addBtn, menu)
  );

  const rootSection = el('div', { className: 'ed-hierarchy' },
    headerBar,
    vlist.el
  );
  container.appendChild(rootSection);
  syncItems();

  return {
    syncItems,
    setSelectedId(id, { scrollIntoView = false } = {}) {
      vlist.setSelectedKey(id);
      if (scrollIntoView) vlist.scrollToKey(id);
    },
    isMounted() {
      return rootSection.parentElement === container;
    },
    dispose() {
      if (searchTimer) clearTimeout(searchTimer);
      window.removeEventListener('click', closeMenu);
      vlist.dispose();
    },
  };
}

function renderObjectPropertyTab(container, workspace) {
  const obj = workspace.getSelectedObject();
  if (!obj) {
    container.appendChild(el('div', {
      className: 'ed-muted',
      text: 'Select an object in Scene Hierarchy or import a .glb asset.',
    }));
    return;
  }

  const scene = workspace.scene;
  const p0 = obj.nodeId * 3;
  const pos = [scene.localPos[p0], scene.localPos[p0 + 1], scene.localPos[p0 + 2]];
  const scale = [scene.localScale[p0], scene.localScale[p0 + 1], scene.localScale[p0 + 2]];

  container.appendChild(createVec3Row('Position', pos, (v) => workspace.setObjectTransform(obj, { pos: v }), { step: 0.1 }));
  container.appendChild(createVec3Row('Rotation', obj.eulerDeg || [0, 0, 0], (v) => workspace.setObjectTransform(obj, { eulerDeg: v }), { step: 5 }));
  container.appendChild(createVec3Row('Scale', scale, (v) => workspace.setObjectTransform(obj, { scale: v }), { step: 0.05 }));

  if (obj.type !== 'prefab' && obj.glbAsset) {
    const hasSkel = Boolean(obj.glbAsset.skeletons?.length > 0);
    const animCount = obj.glbAsset.allAnimationNames?.length || obj.glbAsset.animations?.length || 0;
    const boneCount = obj.glbAsset.skeletons?.[0]?.boneCount || 0;
    container.appendChild(el('div', { className: 'ed-prop-divider' }));
    container.appendChild(el('div', { className: 'ed-prop-label', text: 'Components' }));
    const topBtns = el('div', { className: 'ed-toolbar-row ed-comp-top-actions' },
      createButton('Model Editor', () => {
        workspace.app.openResourceEditor('animation', {
          targetObject: obj,
          hasAnimation: hasSkel,
        });
      }, { variant: 'accent' })
    );
    if (hasSkel) {
      topBtns.appendChild(createButton('Debug StateMachine', () => {
        workspace.app.openResourceEditor('animsm', { targetObject: obj });
      }));
    }
    container.appendChild(topBtns);
    container.appendChild(el('div', { className: 'ed-kv', text: `Asset: ${obj.vfsPath || obj.name}` }));
    container.appendChild(el('div', { className: 'ed-kv', text: `Bones: ${boneCount} | Animations: ${animCount}` }));
  }

  if (obj.type === 'prefab') {
    container.appendChild(el('div', { className: 'ed-prop-divider' }));
    container.appendChild(el('div', { className: 'ed-prop-label', text: 'Prefab' }));
    container.appendChild(el('div', { className: 'ed-kv', text: `Asset: ${obj.prefabPath || obj.name}` }));
    container.appendChild(createButton('Edit Prefab', () => {
      workspace.app.openResourceEditor('prefab', { targetObject: obj });
    }, { variant: 'accent' }));

    const compEntries = Array.isArray(obj.componentEntries) ? obj.componentEntries : [];
    if (compEntries.length > 0) {
      container.appendChild(el('div', { className: 'ed-prop-divider' }));
      container.appendChild(el('div', { className: 'ed-prop-label', text: 'Components' }));

      // 如果包含 mesh 或 animation 组件，在 Components 下第一行提供 Model Editor 入口
      let modelEntry = null;
      let animEntry = null;
      for (const ne of compEntries) {
        if (!ne?.glbAsset) continue;
        if (ne.components?.animation && !animEntry) animEntry = ne;
        if ((ne.components?.mesh || ne.components?.animation) && !modelEntry) modelEntry = ne;
      }
      const primaryEntry = animEntry || modelEntry;
      if (primaryEntry) {
        const hasAnimComp = Boolean(animEntry) && Boolean(primaryEntry.glbAsset?.skeletons?.length > 0);
        const topRow = el('div', { className: 'ed-toolbar-row ed-comp-top-actions' },
          createButton('Model Editor', () => {
            workspace.app.openResourceEditor('animation', {
              targetObject: obj,
              glbAsset: primaryEntry.glbAsset,
              hasAnimation: hasAnimComp,
            });
          }, { variant: 'accent' })
        );
        if (hasAnimComp && animEntry?.components?.animation) {
          topRow.appendChild(createButton('Debug StateMachine', () => {
            workspace.app.openResourceEditor('animsm', {
              targetObject: obj,
              glbAsset: animEntry.glbAsset,
              animSMPath: animEntry.components.animation.animSM || null,
            });
          }));
        }
        container.appendChild(topRow);
      }

      for (const nodeEntry of compEntries) {
        const nodeLabel = nodeEntry.isRoot ? 'root' : nodeEntry.nodeName;
        for (const [compName, compVal] of Object.entries(nodeEntry.components || {})) {
          if (!compVal || typeof compVal !== 'object') continue;
          if (compName === 'nodeDebugDraw') continue;
          const card = el('div', { className: 'ed-comp-card' },
            el('div', { className: 'ed-comp-head' },
              el('span', { text: compName }),
              el('span', { className: 'ed-comp-node-tag', text: `@${nodeLabel}` })
            )
          );

          if (compName === 'mesh') {
            if (compVal.src) {
              card.appendChild(el('div', { className: 'ed-kv', text: `model: ${compVal.src}` }));
            } else if (compVal.primitive) {
              card.appendChild(el('div', { className: 'ed-kv', text: `primitive: ${compVal.primitive}` }));
            }
            if (nodeEntry.glbAsset?.skeletons?.length > 0) {
              const bones = nodeEntry.glbAsset.skeletons[0].boneCount || 0;
              const anims = nodeEntry.glbAsset.allAnimationNames?.length || nodeEntry.glbAsset.animations?.length || 0;
              card.appendChild(el('div', { className: 'ed-kv', text: `bones: ${bones} | clips: ${anims}` }));
            }
          } else if (compName === 'animation') {
            if (compVal.animSM) {
              card.appendChild(el('div', { className: 'ed-kv', text: `animSM: ${compVal.animSM}` }));
            }
            if (compVal.clip !== undefined && compVal.clip !== null) {
              card.appendChild(el('div', { className: 'ed-kv', text: `clip: ${compVal.clip}` }));
            }
            if (Array.isArray(compVal.sockets) && compVal.sockets.length > 0) {
              card.appendChild(el('div', { className: 'ed-kv', text: `sockets: ${compVal.sockets.length}` }));
            }
          } else if (compName === 'characterController' || compName === 'kcc') {
            card.appendChild(el('div', {
              className: 'ed-kv',
              text: `capsule: r=${compVal.radius ?? 0.35} | halfH=${compVal.halfHeightOfCylinder ?? 0.45}`,
            }));
            card.appendChild(el('div', {
              className: 'ed-kv',
              text: `speed: run=${compVal.runSpeed ?? 5.5} | sprint=${compVal.sprintSpeed ?? 8.5} m/s`,
            }));
            card.appendChild(el('div', {
              className: 'ed-kv',
              text: `ground: accel=${compVal.groundAccel ?? 12.0} | decel=${compVal.groundDecel ?? 22.0} m/s²`,
            }));
            card.appendChild(el('div', {
              className: 'ed-kv',
              text: `air: accel=${compVal.airAccel ?? 10.0} | decel=${compVal.airDecel ?? 4.0} m/s²`,
            }));
            const showCapsuleInput = el('input', {
              type: 'checkbox',
              checked: compVal.showCapsule !== false,
              onChange: (e) => {
                const next = Boolean(e.target?.checked);
                compVal.showCapsule = next;
                if (obj?.kccConfig) obj.kccConfig.showCapsule = next;
                workspace.app?.pieSession?.framework?.setShowCapsule?.(next);
              },
            });
            card.appendChild(el('label', { className: 'ed-kv ed-checkbox-row' },
              showCapsuleInput,
              el('span', { text: 'Show Capsule' })
            ));
          } else if (compName === 'particle') {
            card.appendChild(el('div', { className: 'ed-kv', text: `effect: ${compVal.effect ?? '-'}` }));
          } else if (compName === 'pointLight') {
            card.appendChild(el('div', {
              className: 'ed-kv',
              text: `intensity: ${compVal.intensity ?? 10} | radius: ${compVal.radius ?? 8}`,
            }));
          } else if (compName === 'rigidBody') {
            card.appendChild(el('div', {
              className: 'ed-kv',
              text: `motion: ${compVal.motionType ?? 'static'} | shape: ${compVal.shape?.type ?? 'box'}`,
            }));
          } else {
            card.appendChild(el('div', { className: 'ed-kv', text: JSON.stringify(compVal) }));
          }

          container.appendChild(card);
        }
      }
    }
  }

  renderNodeDebugDrawSection(container, workspace, obj);

  container.appendChild(el('div', { className: 'ed-prop-divider' }));
  container.appendChild(el('div', { className: 'ed-toolbar-row' },
    createButton('Focus (F)', () => {
      const p = workspace.getSelectedWorldPos();
      if (p) workspace.app.cameraCtrl.focusOn([p[0], p[1] + 0.9, p[2]]);
    }),
    ...(obj.type !== 'prefab' ? [createButton('Save as Prefab...', () => workspace.saveSelectedAsPrefab())] : []),
    createButton('Delete', () => workspace.deleteObject(obj.id), { variant: 'danger' })
  ));
}

function renderNodeDebugDrawSection(container, workspace, obj) {
  container.appendChild(el('div', { className: 'ed-prop-divider' }));
  if (!obj.nodeDebugDrawConfig) {
    container.appendChild(createButton('+ Add NodeDebugDraw', async () => {
      await workspace.attachNodeDebugDraw(obj, {});
      workspace.refreshPanels();
    }));
    return;
  }

  const cfg = obj.nodeDebugDrawConfig;
  const apply = () => workspace.updateNodeDebugDrawConfig(obj, cfg);

  const checkRow = (label, checked, onChange) => {
    const input = el('input', {
      type: 'checkbox',
      checked: Boolean(checked),
      onChange: (e) => {
        onChange(Boolean(e.target?.checked));
        apply();
      },
    });
    return el('label', { className: 'ed-kv ed-checkbox-row' }, input, el('span', { text: label }));
  };

  const numRow = (label, value, opts, onChange) =>
    createFieldRow(
      label,
      createNumberInput(value, {
        ...opts,
        onChange: (v) => {
          if (!Number.isFinite(v)) return;
          onChange(opts.integer ? Math.round(v) : v);
          apply();
        },
      })
    );

  const card = el('div', { className: 'ed-comp-card' },
    el('div', { className: 'ed-comp-head' },
      el('span', { text: 'NodeDebugDraw' }),
      createButton('Remove', () => workspace.removeNodeDebugDraw(obj), { variant: 'danger' })
    )
  );

  card.appendChild(checkRow('Enabled', cfg.enabled, (v) => { cfg.enabled = v; }));
  card.appendChild(checkRow('Depth Test', cfg.depthTest, (v) => { cfg.depthTest = v; }));

  card.appendChild(el('div', { className: 'ed-prop-divider' }));
  card.appendChild(checkRow('Foot Grid (Snap to Grid)', cfg.footGrid.enabled, (v) => { cfg.footGrid.enabled = v; }));
  card.appendChild(checkRow('Snap to Grid', cfg.footGrid.snapToGrid, (v) => { cfg.footGrid.snapToGrid = v; }));
  card.appendChild(checkRow('Follow Foot Y', cfg.footGrid.followY, (v) => { cfg.footGrid.followY = v; }));
  card.appendChild(numRow('Grid Size (m)', cfg.footGrid.size, { step: 1, min: 1, max: 100 }, (v) => { cfg.footGrid.size = v; }));
  card.appendChild(numRow('Cell Size (m)', cfg.footGrid.cellSize, { step: 0.25, min: 0.05, max: 10 }, (v) => { cfg.footGrid.cellSize = v; }));
  card.appendChild(numRow('Subdivisions', cfg.footGrid.subDivisions, { step: 1, min: 1, max: 10, integer: true }, (v) => { cfg.footGrid.subDivisions = v; }));

  card.appendChild(el('div', { className: 'ed-prop-divider' }));
  card.appendChild(checkRow('Foot Ring', cfg.footRing.enabled, (v) => { cfg.footRing.enabled = v; }));
  card.appendChild(numRow('Ring Radius (m)', cfg.footRing.radius, { step: 0.05, min: 0.05, max: 5 }, (v) => { cfg.footRing.radius = v; }));

  card.appendChild(el('div', { className: 'ed-prop-divider' }));
  card.appendChild(checkRow('Local Axes', cfg.axes.enabled, (v) => { cfg.axes.enabled = v; }));
  card.appendChild(checkRow('Velocity Arrow', cfg.velocity.enabled, (v) => { cfg.velocity.enabled = v; }));
  card.appendChild(checkRow('Move Trail', cfg.trail.enabled, (v) => { cfg.trail.enabled = v; }));
  card.appendChild(createButton('Clear Trail', () => {
    obj.nodeDebugDraw?.clearTrail?.();
    workspace.app?.pieSession?.clearNodeDebugDrawTrail?.();
  }));

  container.appendChild(card);
}

function renderNavSettingsSubTab(container, workspace) {
  const cfg = workspace.navMeshConfig;
  const numField = (label, key, opts) => createFieldRow(
    label,
    createNumberInput(cfg[key], {
      ...opts,
      onChange: (v) => {
        if (Number.isFinite(v)) cfg[key] = opts.integer ? Math.round(v) : v;
      },
    })
  );

  container.appendChild(numField('Cell Size', 'cellSize', { step: 0.05, min: 0.05, max: 2 }));
  container.appendChild(numField('Cell Height', 'cellHeight', { step: 0.05, min: 0.05, max: 1 }));
  container.appendChild(numField('Max Slope°', 'walkableSlopeAngleDegrees', { step: 1, min: 5, max: 85 }));
  container.appendChild(numField('Climb Vox', 'walkableClimbVoxels', { step: 1, min: 0, max: 20, integer: true }));
  container.appendChild(numField('Height Vox', 'walkableHeightVoxels', { step: 1, min: 2, max: 60, integer: true }));
  container.appendChild(numField('Radius Vox', 'walkableRadiusVoxels', { step: 1, min: 0, max: 20, integer: true }));
  container.appendChild(createFieldRow('Preview', createCheckbox(workspace.navMeshVisible, (checked) => {
    workspace.setNavMeshVisible(checked);
  })));
  container.appendChild(el('div', { className: 'ed-toolbar-row' },
    createButton('Build NavMesh', async () => {
      if (workspace.app.pieSession) return;
      try {
        await workspace.buildNavMesh({ save: true });
      } catch (err) {
        workspace.app.setStatus(`Build Nav Failed: ${err.message}`);
        console.error(err);
      }
    }, { variant: 'accent' }),
    createButton('Reset', () => workspace.resetNavMeshConfig())
  ));

  container.appendChild(el('div', { className: 'ed-prop-divider' }));
  const stats = workspace.navMeshStats;
  if (stats) {
    container.appendChild(el('div', { className: 'ed-kv', text: `Polys: ${stats.polyCount} | Verts: ${stats.vertexCount}` }));
    container.appendChild(el('div', { className: 'ed-kv', text: `Boxes: ${stats.boxCount} | Time: ${stats.buildMs}ms` }));
  } else {
    container.appendChild(el('div', { className: 'ed-muted', text: 'Not built yet. Click Build NavMesh to bake and export .navmesh.json beside scene.' }));
  }
}

function renderSceneSettingsTab(container, workspace) {
  const subTabs = [
    { id: 'nav', label: 'NavMesh', icon: 'nav' },
  ];
  const activeSubTab = workspace.sceneSettingsTab || 'nav';

  const subTabBar = el('div', { className: 'ed-subtab-bar' },
    ...subTabs.map((t) => el('button', {
      className: `ed-subtab${activeSubTab === t.id ? ' active' : ''}`,
      title: t.label,
      onClick: () => {
        workspace.sceneSettingsTab = t.id;
        workspace.refreshPanels();
      },
    }, createIcon(t.icon, 15)))
  );

  const subContent = el('div', { className: 'ed-subtab-content' });
  if (activeSubTab === 'nav') {
    renderNavSettingsSubTab(subContent, workspace);
  }

  container.appendChild(subTabBar);
  container.appendChild(subContent);
}

export function renderSceneInspector(container, workspace) {
  container.innerHTML = '';

  const activeTab = workspace.inspectorTab || 'object';
  const topTabBar = el('div', { className: 'ed-tabbar' },
    el('button', {
      className: `ed-tab${activeTab === 'object' ? ' active' : ''}`,
      text: 'ObjectProperties',
      onClick: () => {
        workspace.inspectorTab = 'object';
        workspace.refreshPanels();
      },
    }),
    el('button', {
      className: `ed-tab${activeTab === 'scene' ? ' active' : ''}`,
      text: 'SceneSettings',
      onClick: () => {
        workspace.inspectorTab = 'scene';
        workspace.refreshPanels();
      },
    })
  );
  const tabPanel = el('div', { className: 'ed-tab-panel' });
  if (activeTab === 'scene') {
    renderSceneSettingsTab(tabPanel, workspace);
  } else {
    renderObjectPropertyTab(tabPanel, workspace);
  }

  container.appendChild(el('div', { className: 'ed-tab-shell' }, topTabBar, tabPanel));
}
