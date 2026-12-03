/**
 * ScenePanels：场景工作区的左侧 Hierarchy 树（VirtualList 虚拟滚动）与右侧 Instance Inspector（含原地 Resource Edit 入口）。
 */

import { el, createSection, createVec3Row, createButton, VirtualList } from '../Core/UIKit.js';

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
      if (obj.type === 'skinned_glb') {
        workspace.app.openResourceEditor('animation', { targetObject: obj });
      } else if (obj.type === 'prefab') {
        workspace.app.openResourceEditor('prefab', { targetObject: obj });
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

  const rootSection = el('div', { className: 'ed-section' },
    headerBar,
    el('div', { className: 'ed-section-body' }, vlist.el)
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

export function renderSceneInspector(container, workspace) {
  container.innerHTML = '';
  const obj = workspace.getSelectedObject();
  if (!obj) {
    container.appendChild(createSection('Inspector', el('div', {
      className: 'ed-muted',
      text: 'Select an object in Scene Hierarchy or import a .glb asset.',
    })));
    return;
  }

  const scene = workspace.scene;
  const p0 = obj.nodeId * 3;
  const pos = [scene.localPos[p0], scene.localPos[p0 + 1], scene.localPos[p0 + 2]];
  const scale = [scene.localScale[p0], scene.localScale[p0 + 1], scene.localScale[p0 + 2]];

  const transformSec = createSection('Instance Transform',
    createVec3Row('Position', pos, (v) => workspace.setObjectTransform(obj, { pos: v }), { step: 0.1 }),
    createVec3Row('Rotation', obj.eulerDeg || [0, 0, 0], (v) => workspace.setObjectTransform(obj, { eulerDeg: v }), { step: 5 }),
    createVec3Row('Scale', scale, (v) => workspace.setObjectTransform(obj, { scale: v }), { step: 0.05 })
  );
  container.appendChild(transformSec);

  if (obj.type === 'skinned_glb' && obj.glbAsset) {
    const animCount = obj.glbAsset.allAnimationNames?.length || obj.glbAsset.animations?.length || 0;
    const boneCount = obj.glbAsset.skeletons?.[0]?.boneCount || 0;
    const resSec = createSection('Resource Asset (In-Place Edit)',
      el('div', { className: 'ed-kv', text: `Asset: ${obj.vfsPath || obj.name}` }),
      el('div', { className: 'ed-kv', text: `Bones: ${boneCount} | Animations: ${animCount}` }),
      el('div', { className: 'ed-hint', text: '进入原地编辑将临时隐藏场景中的该对象，并用独立预览体编辑 Root Motion，不污染场景数据。' }),
      createButton('Edit Animation & Root Motion', () => {
        workspace.app.openResourceEditor('animation', { targetObject: obj });
      }, { variant: 'accent' })
    );
    container.appendChild(resSec);
  }

  if (obj.type === 'prefab') {
    const resSec = createSection('Prefab Asset (In-Place Edit)',
      el('div', { className: 'ed-kv', text: `Prefab: ${obj.prefabPath || obj.name}` }),
      el('div', { className: 'ed-hint', text: '进入原地编辑将隐藏原实例，新增对象强制挂接在 Prefab Root 下，不污染外部场景。' }),
      createButton('Edit Prefab (In-Place)', () => {
        workspace.app.openResourceEditor('prefab', { targetObject: obj });
      }, { variant: 'accent' })
    );
    container.appendChild(resSec);
  }

  container.appendChild(createSection('Actions',
    el('div', { className: 'ed-toolbar-row' },
      createButton('Focus (F)', () => {
        const p = workspace.getSelectedWorldPos();
        if (p) workspace.app.cameraCtrl.focusOn([p[0], p[1] + 0.9, p[2]]);
      }),
      ...(obj.type !== 'prefab' ? [createButton('Save as Prefab...', () => workspace.saveSelectedAsPrefab())] : []),
      createButton('Delete', () => workspace.deleteObject(obj.id), { variant: 'danger' })
    )
  ));
}
