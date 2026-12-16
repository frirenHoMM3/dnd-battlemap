// ==========================================================================
// D&D Battlemap VTT - 3D Minimap, Stacked Levels (5ft) & Blender-like Editor
// ==========================================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';

(function () {
  'use strict';

  const MAP_W_PX = 2200;
  const MAP_H_PX = 1600;

  const dock = document.getElementById('vtt-3d-dock');
  const canvasWrap = document.getElementById('vtt-3d-canvas-wrap');
  const levelsListEl = document.getElementById('vtt-3d-levels-list');
  const activeLvlBadge = document.getElementById('vtt-3d-active-level-badge');
  const gizmoBar = document.getElementById('vtt-3d-gizmo-bar');
  const selReadout = document.getElementById('vtt-3d-sel-readout');

  if (!dock || !canvasWrap) return;

  const uiState = {
    initialized: false,
    editMode: false,
    expanded: false,
    collapsed: false,
    transformMode: 'translate', // 'translate' | 'scale' | 'rotate'
    selected: null, // { kind: 'block' | 'token', id, mesh }
    syncPending: false,
    isPointerOver3D: false,
    cachedTexUrl: '',
    cachedTexture: null
  };

  let scene, camera, renderer, orbit, transform;
  let levelsGroup, wallsGroup, objectsGroup, blocksGroup, tokensGroup, helperGroup;
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const textureLoader = new THREE.TextureLoader();

  function getRoomId() {
    return (window.state && (window.state.roomId || window.state.room)) || 'default';
  }

  function isDm() {
    return !window.state || window.state.userRole === 'dm';
  }

  function getGridMetrics() {
    const gs = (window.state?.map?.gridSize) || 50;
    const fpc = (window.state?.map?.feetPerCell) || 5;
    return {
      gs,
      fpc,
      unitsW: MAP_W_PX / gs,
      unitsH: MAP_H_PX / gs
    };
  }

  function initThree() {
    if (uiState.initialized) return;
    uiState.initialized = true;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1120);

    const w = Math.max(120, canvasWrap.clientWidth || 250);
    const h = Math.max(120, canvasWrap.clientHeight || 200);

    camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 400);
    const { unitsW, unitsH } = getGridMetrics();
    camera.position.set(unitsW * 0.5, Math.max(unitsW, unitsH) * 0.65, unitsH * 1.15);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    canvasWrap.appendChild(renderer.domElement);

    // Освещение сцены
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 1.05);
    scene.add(hemi);
    const dir1 = new THREE.DirectionalLight(0xffffff, 0.9);
    dir1.position.set(30, 50, 25);
    scene.add(dir1);
    const dir2 = new THREE.DirectionalLight(0x93c5fd, 0.35);
    dir2.position.set(-25, 20, -20);
    scene.add(dir2);

    // Группы объектов
    levelsGroup = new THREE.Group();
    wallsGroup = new THREE.Group();
    objectsGroup = new THREE.Group();
    blocksGroup = new THREE.Group();
    tokensGroup = new THREE.Group();
    helperGroup = new THREE.Group();
    scene.add(levelsGroup, wallsGroup, objectsGroup, blocksGroup, tokensGroup, helperGroup);

    // OrbitControls (Blender-стиль навигации)
    orbit = new OrbitControls(camera, renderer.domElement);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.target.set(unitsW * 0.5, 0, unitsH * 0.5);
    orbit.maxPolarAngle = Math.PI * 0.495;
    orbit.minDistance = 5;
    orbit.maxDistance = 120;
    orbit.update();

    // TransformControls (Оси X/Y/Z для перемещения/масштаба/поворота как в Blender)
    transform = new TransformControls(camera, renderer.domElement);
    transform.setSize(0.85);
    scene.add(transform.getHelper());

    transform.addEventListener('dragging-changed', (ev) => {
      orbit.enabled = !ev.value;
      if (!ev.value && uiState.selected) {
        commitSelectedTransform();
      }
    });

    transform.addEventListener('objectChange', () => {
      if (!uiState.selected) return;
      const obj = uiState.selected.mesh;
      const { gs, fpc } = getGridMetrics();
      if (uiState.selected.kind === 'block') {
        // Привязка шага высоты 5 ft (= 1 unit при fpc=5)
        if (uiState.transformMode === 'translate') {
          const halfH = Math.max(0.5, Math.abs(obj.scale.y) / 2);
          const bottomUnits = obj.position.y - halfH;
          const snappedBottomFt = Math.round((bottomUnits * fpc) / 5) * 5;
          obj.position.y = (snappedBottomFt / fpc) + halfH;
          obj.position.x = Math.round(obj.position.x * 2) / 2;
          obj.position.z = Math.round(obj.position.z * 2) / 2;
        } else if (uiState.transformMode === 'scale') {
          obj.scale.x = Math.max(0.5, Math.round(obj.scale.x * 2) / 2);
          obj.scale.z = Math.max(0.5, Math.round(obj.scale.z * 2) / 2);
          obj.scale.y = Math.max(1, Math.round((obj.scale.y * fpc) / 5) * 5 / fpc);
        }
      } else if (uiState.selected.kind === 'token') {
        const elevFt = Math.round(((obj.position.y - 0.25) * fpc) / 5) * 5;
        obj.position.y = (elevFt / fpc) + 0.25;
        obj.position.x = Math.round(obj.position.x * 2) / 2;
        obj.position.z = Math.round(obj.position.z * 2) / 2;
        updateReadout(`Токен: ${Math.round(obj.position.x * gs)}×${Math.round(obj.position.z * gs)} • Высота: ${elevFt > 0 ? '+' : ''}${elevFt} ft`);
      }
    });

    setupCanvasEvents();
    setupUiControls();
    syncScene();
    animate();
  }

  function animate() {
    requestAnimationFrame(animate);
    if (!uiState.collapsed && renderer && scene && camera) {
      orbit.update();
      renderer.render(scene, camera);
    }
  }

  function handleResize() {
    if (!renderer || !camera || uiState.collapsed) return;
    const w = Math.max(120, canvasWrap.clientWidth || 250);
    const h = Math.max(120, canvasWrap.clientHeight || 200);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  function clearGroup(grp) {
    while (grp.children.length > 0) {
      const child = grp.children[0];
      grp.remove(child);
      child.traverse?.((node) => {
        if (node.geometry) node.geometry.dispose();
        if (node.material) {
          if (Array.isArray(node.material)) node.material.forEach((m) => m.dispose());
          else node.material.dispose();
        }
      });
    }
  }

  function updateReadout(text) {
    if (selReadout) selReadout.textContent = text;
  }

  function detachSelection() {
    if (transform) transform.detach();
    uiState.selected = null;
    updateReadout('Кликните по блоку или токену в 3D для редактирования (G/S/R, X/Y/Z, шаг 5 ft)');
  }

  function commitSelectedTransform() {
    if (!uiState.selected || !window.socket || !isDm()) return;
    const { kind, id, mesh } = uiState.selected;
    const { gs, fpc } = getGridMetrics();

    if (kind === 'block') {
      const wPx = Math.max(25, Math.round(mesh.scale.x * gs));
      const dPx = Math.max(25, Math.round(mesh.scale.z * gs));
      const hFt = Math.max(5, Math.round((mesh.scale.y * fpc) / 5) * 5);
      const bottomUnits = mesh.position.y - (hFt / fpc) / 2;
      const zFt = Math.round((bottomUnits * fpc) / 5) * 5;
      const x = Math.round(mesh.position.x * gs);
      const y = Math.round(mesh.position.z * gs);
      const rotY = Number(mesh.rotation.y.toFixed(3));

      const block = (window.state?.blocks3d || []).find((b) => b.id === id);
      if (block) {
        Object.assign(block, { x, y, zFt, wPx, dPx, hFt, rotY });
        window.socket.emit('block3d_update', { roomId: getRoomId(), block });
        if (typeof window.drawWalls === 'function') window.drawWalls();
        if (window.VttLighting) window.VttLighting.requestRender();
        updateReadout(`Блок "${block.name}": ${wPx}×${dPx}px • низ ${zFt > 0 ? '+' : ''}${zFt} ft • выс. ${hFt} ft`);
      }
    } else if (kind === 'token') {
      const tok = (window.state?.tokens || []).find((t) => t.id === id);
      if (!tok) return;
      const sizePx = (tok.size || 1) * gs;
      const newX = Math.round(mesh.position.x * gs - sizePx / 2);
      const newY = Math.round(mesh.position.z * gs - sizePx / 2);
      const newElev = Math.round(((mesh.position.y - 0.25) * fpc) / 5) * 5;

      tok.x = newX;
      tok.y = newY;
      tok.elevationFt = newElev;
      if (newElev !== 0) tok.isFlying = true;
      window.socket.emit('token_update', { id: tok.id, x: newX, y: newY, elevationFt: newElev, isFlying: tok.isFlying });
      if (typeof renderTokens === 'function') renderTokens();
      if (window.VttLighting) window.VttLighting.requestRender();
      updateReadout(`Токен "${tok.name}": ярус ${newElev > 0 ? '+' : ''}${newElev} ft`);
    }
  }

  function addEdgesOverlay(mesh, geom, colorHex, opacity = 0.65) {
    const edges = new THREE.EdgesGeometry(geom);
    const line = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: colorHex, transparent: opacity < 1, opacity })
    );
    mesh.add(line);
  }

  function createPrimitiveMesh(block, gs, fpc, activeElev, isolate) {
    const w3 = Math.max(0.4, (block.wPx || 100) / gs);
    const d3 = Math.max(0.4, (block.dPx || 100) / gs);
    const hFt = Math.max(5, Number(block.hFt) || 10);
    const h3 = Math.max(1, hFt / fpc);
    const zFt = Number(block.zFt) || 0;
    const topFt = zFt + hFt;
    const isConnector = block.type === 'stairs' || block.type === 'platform';
    const onLevel = isConnector
      ? (zFt <= activeElev && topFt >= activeElev)
      : (zFt <= activeElev && topFt > activeElev);
    const dimmed = isolate && !onLevel;
    const isSelected = uiState.selected?.kind === 'block' && uiState.selected.id === block.id;

    let rootObj;
    const colHex = block.color || (block.type === 'stairs' ? '#d97706' : '#64748b');
    const baseOpacity = dimmed ? 0.18 : (block.opacity ?? 0.92);
    const mat = new THREE.MeshStandardMaterial({
      color: colHex,
      roughness: 0.68,
      metalness: 0.12,
      transparent: dimmed || baseOpacity < 1,
      opacity: baseOpacity,
      depthWrite: !dimmed,
      emissive: isSelected ? new THREE.Color(0xf59e0b) : new THREE.Color(0x000000),
      emissiveIntensity: isSelected ? 0.35 : 0
    });

    if (block.type === 'pillar') {
      const geom = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);
      rootObj = new THREE.Mesh(geom, mat);
      addEdgesOverlay(rootObj, geom, isSelected ? 0xfbbf24 : 0xcbd5e1, dimmed ? 0.2 : 0.5);
    } else if (block.type === 'stairs') {
      const grp = new THREE.Group();
      const steps = 5;
      for (let i = 0; i < steps; i++) {
        const stepH = (i + 1) / steps;
        const stepGeom = new THREE.BoxGeometry(1, stepH, 1 / steps);
        const stepMat = mat.clone();
        stepMat.color = new THREE.Color(i % 2 === 0 ? '#d97706' : '#b45309');
        const stepMesh = new THREE.Mesh(stepGeom, stepMat);
        stepMesh.position.set(0, (stepH - 1) / 2, -0.5 + (i + 0.5) / steps);
        stepMesh.userData = { kind: 'block', id: block.id };
        addEdgesOverlay(stepMesh, stepGeom, isSelected ? 0xfef08a : 0xfde68a, dimmed ? 0.25 : 0.85);
        grp.add(stepMesh);
      }
      rootObj = grp;
    } else {
      const geom = new THREE.BoxGeometry(1, 1, 1);
      rootObj = new THREE.Mesh(geom, mat);
      addEdgesOverlay(rootObj, geom, isSelected ? 0xfbbf24 : (block.type === 'platform' ? 0xf59e0b : 0x94a3b8), dimmed ? 0.2 : 0.65);
    }

    rootObj.scale.set(w3, h3, d3);
    rootObj.position.set(block.x / gs, (zFt / fpc) + h3 / 2, block.y / gs);
    rootObj.rotation.y = Number(block.rotY) || 0;
    rootObj.userData = { kind: 'block', id: block.id };
    return rootObj;
  }

  function renderLevelsRail() {
    if (!levelsListEl || !window.state) return;
    const levels = window.state.levels || [{ id: 'lvl-0', name: 'Земля (0 ft)', elevationFt: 0, heightFt: 10 }];
    const activeElev = Number(window.state.activeElevationFt) || 0;
    const tokens = window.state.tokens || [];
    const dm = isDm();

    if (activeLvlBadge) {
      activeLvlBadge.textContent = `${activeElev > 0 ? '+' : ''}${activeElev} ft`;
    }

    const activeLvlObj = levels.find((l) => l.elevationFt === activeElev);
    const activeHasFloor = activeLvlObj ? (activeLvlObj.elevationFt === 0 ? activeLvlObj.hasFloor !== false : !!activeLvlObj.hasFloor) : (activeElev === 0);
    const btnToggleFloor = document.getElementById('btn-3d-toggle-floor');
    if (btnToggleFloor) {
      btnToggleFloor.classList.toggle('has-floor', activeHasFloor);
      if (activeElev === 0) {
        btnToggleFloor.textContent = '🪵 Пол (база)';
        btnToggleFloor.disabled = true;
      } else {
        btnToggleFloor.disabled = false;
        btnToggleFloor.textContent = activeHasFloor ? '🪵 Пол: ЕСТЬ' : '🪵 Пол: НЕТ';
      }
    }

    levelsListEl.innerHTML = '';
    levels.forEach((lvl) => {
      const isAct = lvl.elevationFt === activeElev;
      const hasFloor = lvl.elevationFt === 0 ? (lvl.hasFloor !== false) : !!lvl.hasFloor;
      const tokCount = tokens.filter((t) => {
        if (!dm && window.VttLighting && !window.VttLighting.isTokenVisibleToPlayer(t)) return false;
        return Math.round((Number(t.elevationFt) || 0) / 5) * 5 === lvl.elevationFt;
      }).length;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `vtt-3d-lvl-btn ${isAct ? 'active' : ''}`;
      btn.title = `${lvl.name} (${lvl.elevationFt} ft) — ${hasFloor ? 'Пол есть' : 'Без пола (воздух)'}`;

      const lbl = document.createElement('span');
      const floorMark = (lvl.elevationFt !== 0 && hasFloor) ? '🟫' : '';
      lbl.textContent = `${floorMark}${lvl.elevationFt > 0 ? '+' : ''}${lvl.elevationFt}ft${tokCount > 0 ? ` (${tokCount})` : ''}`;
      btn.appendChild(lbl);

      if (dm && lvl.elevationFt !== 0 && levels.length > 1) {
        const del = document.createElement('span');
        del.className = 'vtt-3d-lvl-del';
        del.textContent = '×';
        del.title = 'Удалить ярус';
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          const nextLevels = levels.filter((l) => l.id !== lvl.id);
          window.state.levels = nextLevels;
          if (activeElev === lvl.elevationFt && window.setActiveElevationLevel) {
            window.setActiveElevationLevel(0);
          }
          window.socket?.emit('levels_update', { roomId: getRoomId(), levels: nextLevels });
          syncScene();
        });
        btn.appendChild(del);
      }

      btn.addEventListener('click', () => {
        window.setActiveElevationLevel?.(lvl.elevationFt);
      });

      levelsListEl.appendChild(btn);
    });
  }

  function syncScene() {
    if (!uiState.initialized || !window.state) return;
    renderLevelsRail();

    const prevSelected = uiState.selected ? { kind: uiState.selected.kind, id: uiState.selected.id } : null;
    if (transform) transform.detach();
    uiState.selected = null;

    clearGroup(levelsGroup);
    clearGroup(wallsGroup);
    clearGroup(objectsGroup);
    clearGroup(blocksGroup);
    clearGroup(tokensGroup);
    clearGroup(helperGroup);

    const { gs, fpc, unitsW, unitsH } = getGridMetrics();
    const activeElev = Number(window.state.activeElevationFt) || 0;
    const levels = window.state.levels || [{ id: 'lvl-0', name: 'Земля (0 ft)', elevationFt: 0, heightFt: 10 }];
    const mapUrl = window.state.map?.url || '';

    if (mapUrl && uiState.cachedTexUrl !== mapUrl) {
      uiState.cachedTexUrl = mapUrl;
      uiState.cachedTexture = textureLoader.load(mapUrl, () => {
        syncScene();
      });
    }

    // 1. Плоскости ярусов + перекрытия пола с проёмами под лестницы!
    levels.forEach((lvl) => {
      const y3 = (Number(lvl.elevationFt) || 0) / fpc;
      const isAct = lvl.elevationFt === activeElev;
      const isGround = lvl.elevationFt === 0;
      const hasFloor = isGround ? (lvl.hasFloor !== false) : !!lvl.hasFloor;

      if (!isGround && hasFloor) {
        // Строим твёрдый пол этажа с вырезами для лестниц, которые выходят на этот ярус
        const shape = new THREE.Shape();
        shape.moveTo(0, 0);
        shape.lineTo(unitsW, 0);
        shape.lineTo(unitsW, -unitsH);
        shape.lineTo(0, -unitsH);
        shape.closePath();

        const stairHoles = (window.state.blocks3d || []).filter((b) => {
          if (b.type !== 'stairs') return false;
          const bBase = Number(b.zFt) || 0;
          const bTop = bBase + Math.max(5, Number(b.hFt) || 10);
          return bBase < lvl.elevationFt && bTop >= lvl.elevationFt;
        });

        stairHoles.forEach((b) => {
          const hw = Math.max(20, Number(b.wPx) || 100) / (2 * gs);
          const hd = Math.max(20, Number(b.dPx) || 100) / (2 * gs);
          const rot = Number(b.rotY) || 0;
          const cos = Math.cos(rot);
          const sin = Math.sin(rot);
          const cx = b.x / gs;
          const cz = b.y / gs;
          const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([lx, lz]) => ({
            x: cx + lx * cos + lz * sin,
            z: cz - lx * sin + lz * cos
          }));
          const hole = new THREE.Path();
          hole.moveTo(corners[0].x, -corners[0].z);
          hole.lineTo(corners[1].x, -corners[1].z);
          hole.lineTo(corners[2].x, -corners[2].z);
          hole.lineTo(corners[3].x, -corners[3].z);
          hole.closePath();
          shape.holes.push(hole);

          const rimPts = corners.map((c) => new THREE.Vector3(c.x, y3 + 0.03, c.z));
          levelsGroup.add(new THREE.LineLoop(
            new THREE.BufferGeometry().setFromPoints(rimPts),
            new THREE.LineBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.9 })
          ));
        });

        const floorGeom = new THREE.ShapeGeometry(shape);
        const floorOpacity = isAct ? 0.78 : (lvl.elevationFt < activeElev ? 0.6 : 0.25);
        const floorMat = new THREE.MeshStandardMaterial({
          color: lvl.elevationFt > 0 ? 0x92400e : 0x4338ca,
          roughness: 0.85,
          transparent: true,
          opacity: floorOpacity,
          side: THREE.DoubleSide,
          depthWrite: isAct
        });
        const floorMesh = new THREE.Mesh(floorGeom, floorMat);
        floorMesh.rotation.x = -Math.PI / 2;
        floorMesh.position.set(0, y3, 0);
        floorMesh.userData = { kind: 'level', elevationFt: lvl.elevationFt };
        levelsGroup.add(floorMesh);
      } else {
        const planeGeom = new THREE.PlaneGeometry(unitsW, unitsH);
        const planeMat = new THREE.MeshBasicMaterial({
          map: isGround ? uiState.cachedTexture : null,
          color: isGround ? (uiState.cachedTexture ? 0xffffff : 0x1e293b) : (isAct ? 0x0ea5e9 : 0x334155),
          transparent: true,
          opacity: isGround ? (isAct ? 0.92 : 0.45) : (isAct ? 0.14 : 0.05),
          side: THREE.DoubleSide,
          depthWrite: isGround
        });
        const plane = new THREE.Mesh(planeGeom, planeMat);
        plane.rotation.x = -Math.PI / 2;
        plane.position.set(unitsW / 2, y3, unitsH / 2);
        plane.userData = { kind: 'level', elevationFt: lvl.elevationFt };
        levelsGroup.add(plane);
      }

      // Рамка яруса
      const borderPts = [
        new THREE.Vector3(0, y3 + 0.01, 0),
        new THREE.Vector3(unitsW, y3 + 0.01, 0),
        new THREE.Vector3(unitsW, y3 + 0.01, unitsH),
        new THREE.Vector3(0, y3 + 0.01, unitsH)
      ];
      const borderGeom = new THREE.BufferGeometry().setFromPoints(borderPts);
      const borderMat = new THREE.LineBasicMaterial({
        color: isAct ? 0x38bdf8 : (hasFloor ? 0xf59e0b : 0x64748b),
        transparent: true,
        opacity: isAct ? 0.95 : 0.45
      });
      levelsGroup.add(new THREE.LineLoop(borderGeom, borderMat));
    });

    // Сетка на активном ярусе
    const gridHelper = new THREE.GridHelper(Math.max(unitsW, unitsH), Math.max(unitsW, unitsH), 0x38bdf8, 0x334155);
    gridHelper.position.set(unitsW / 2, (activeElev / fpc) + 0.02, unitsH / 2);
    gridHelper.material.transparent = true;
    gridHelper.material.opacity = 0.28;
    helperGroup.add(gridHelper);

    // 2. Экструзия 2D-стен (стены с других ярусов — полупрозрачные)
    const isolate = !!window.state.isolateLevel;
    (window.state.walls || []).forEach((wall) => {
      const dx = wall.x2 - wall.x1;
      const dy = wall.y2 - wall.y1;
      const len3 = Math.hypot(dx, dy) / gs;
      if (len3 < 0.05) return;
      const baseFt = Number(wall.elevationFt) || 0;
      const hFt = Number(wall.heightFt) || 10;
      const h3 = hFt / fpc;
      const cx = (wall.x1 + wall.x2) / (2 * gs);
      const cz = (wall.y1 + wall.y2) / (2 * gs);
      const isSameLvl = baseFt <= activeElev && (baseFt + hFt) > activeElev;
      const dimmed = isolate && !isSameLvl;

      const geom = new THREE.BoxGeometry(len3, h3, 0.22);
      const mat = new THREE.MeshStandardMaterial({
        color: dimmed ? 0x475569 : 0xcbd5e1,
        roughness: 0.85,
        transparent: dimmed,
        opacity: dimmed ? 0.15 : 0.94,
        depthWrite: !dimmed
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(cx, (baseFt / fpc) + h3 / 2, cz);
      mesh.rotation.y = -Math.atan2(dy, dx);
      wallsGroup.add(mesh);
    });

    // 3. 2D-преграды и мебель в 3D (другой ярус — полупрозрачные)
    (window.state.objects || []).forEach((obj) => {
      const wPx = obj.width || ((obj.wCells || 1) * gs);
      const dPx = obj.height || ((obj.hCells || 1) * gs);
      const w3 = wPx / gs;
      const d3 = dPx / gs;
      const hFt = Number(obj.heightFt) || 5;
      const h3 = hFt / fpc;
      const baseFt = Number(obj.elevationFt) || 0;
      const isSameLvl = baseFt <= activeElev && (baseFt + hFt) > activeElev;
      const dimmed = isolate && !isSameLvl;

      const geom = new THREE.BoxGeometry(w3, h3, d3);
      const mat = new THREE.MeshStandardMaterial({
        color: obj.color || '#854d0e',
        roughness: 0.75,
        transparent: dimmed,
        opacity: dimmed ? 0.18 : 0.94,
        depthWrite: !dimmed
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set((obj.x + wPx / 2) / gs, (baseFt / fpc) + h3 / 2, (obj.y + dPx / 2) / gs);
      objectsGroup.add(mesh);
    });

    // 4. Редактируемые 3D-блоки (платформы, уступы, башни, лестницы)
    (window.state.blocks3d || []).forEach((b) => {
      const prim = createPrimitiveMesh(b, gs, fpc, activeElev, isolate);
      blocksGroup.add(prim);
      if (prevSelected?.kind === 'block' && prevSelected.id === b.id && uiState.editMode) {
        uiState.selected = { kind: 'block', id: b.id, mesh: prim };
        transform.attach(prim);
      }
    });

    // 5. Токены (с учётом видимости игрока, уровня и вертикальной линии высоты!)
    const dm = isDm();
    (window.state.tokens || []).forEach((t) => {
      if (!dm && window.VttLighting && !window.VttLighting.isTokenVisibleToPlayer(t)) {
        return;
      }
      const sizeCells = t.size || 1;
      const sizePx = sizeCells * gs;
      const cx = (t.x + sizePx / 2) / gs;
      const cz = (t.y + sizePx / 2) / gs;
      const elevFt = Number(t.elevationFt) || 0;
      const tokLvl = Math.round(elevFt / 5) * 5;
      const isSameLvl = tokLvl === activeElev;
      const dimmed = isolate && !isSameLvl;
      const y3 = elevFt / fpc;

      const radius = Math.max(0.32, sizeCells * 0.42);
      const cylGeom = new THREE.CylinderGeometry(radius, radius, 0.5, 22);
      const cylOpacity = t.hidden ? 0.45 : (dimmed ? 0.24 : 1);
      const cylMat = new THREE.MeshStandardMaterial({
        color: t.color || '#2563eb',
        roughness: 0.4,
        metalness: 0.25,
        transparent: cylOpacity < 1,
        opacity: cylOpacity,
        depthWrite: !dimmed
      });
      const tokMesh = new THREE.Mesh(cylGeom, cylMat);
      tokMesh.position.set(cx, y3 + 0.25, cz);
      tokMesh.userData = { kind: 'token', id: t.id };
      tokensGroup.add(tokMesh);

      if (prevSelected?.kind === 'token' && prevSelected.id === t.id && uiState.editMode) {
        uiState.selected = { kind: 'token', id: t.id, mesh: tokMesh };
        transform.attach(tokMesh);
      }

      // Вертикальная линия высоты и кольцо-проекция рисуются ТОЛЬКО для летящих существ (isFlying)
      if (t.isFlying && elevFt !== 0) {
        const linePts = [new THREE.Vector3(cx, 0.03, cz), new THREE.Vector3(cx, y3 + 0.25, cz)];
        const lineGeom = new THREE.BufferGeometry().setFromPoints(linePts);
        const lineMat = new THREE.LineBasicMaterial({ color: elevFt > 0 ? 0x38bdf8 : 0xa855f7 });
        tokensGroup.add(new THREE.Line(lineGeom, lineMat));

        const ringGeom = new THREE.RingGeometry(radius * 0.65, radius * 0.9, 20);
        const ringMat = new THREE.MeshBasicMaterial({
          color: elevFt > 0 ? 0x38bdf8 : 0xa855f7,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.7
        });
        const ring = new THREE.Mesh(ringGeom, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(cx, 0.04, cz);
        tokensGroup.add(ring);
      }
    });
  }

  function requestSync() {
    if (uiState.syncPending) return;
    uiState.syncPending = true;
    requestAnimationFrame(() => {
      uiState.syncPending = false;
      syncScene();
    });
  }

  function setTransformMode(mode) {
    uiState.transformMode = mode;
    if (transform) transform.setMode(mode);
    document.querySelectorAll('[data-3d-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset['3dMode'] === mode);
    });
  }

  function spawnBlock(type) {
    if (!isDm() || !window.socket) return;
    const { gs } = getGridMetrics();
    const targetX = Math.round((orbit?.target.x || 10) * gs);
    const targetY = Math.round((orbit?.target.z || 10) * gs);
    const elev = Number(window.state?.activeElevationFt) || 0;

    const presets = {
      box: { name: 'Уступ / Блок', wPx: gs * 2, dPx: gs * 2, hFt: 10, color: '#64748b' },
      platform: { name: 'Платформа / Ярус', wPx: gs * 4, dPx: gs * 4, hFt: 5, color: '#92400e' },
      pillar: { name: 'Башня / Колонна', wPx: gs * 2, dPx: gs * 2, hFt: 20, color: '#475569' },
      stairs: { name: 'Лестница', wPx: gs * 2, dPx: gs * 3, hFt: 10, color: '#b45309' }
    };
    const p = presets[type] || presets.box;
    window.socket.emit('block3d_create', {
      roomId: getRoomId(),
      block: {
        type,
        name: p.name,
        x: targetX,
        y: targetY,
        zFt: elev,
        wPx: p.wPx,
        dPx: p.dPx,
        hFt: p.hFt,
        color: p.color,
        opacity: 0.92,
        blocksVision: type !== 'stairs'
      }
    });
  }

  function shiftSelectedElevation(deltaFt) {
    if (!uiState.selected || !isDm()) return;
    const { fpc } = getGridMetrics();
    const mesh = uiState.selected.mesh;
    mesh.position.y += deltaFt / fpc;
    commitSelectedTransform();
    syncScene();
  }

  function setupCanvasEvents() {
    let downX = 0;
    let downY = 0;

    renderer.domElement.addEventListener('mouseenter', () => { uiState.isPointerOver3D = true; });
    renderer.domElement.addEventListener('mouseleave', () => { uiState.isPointerOver3D = false; });

    renderer.domElement.addEventListener('pointerdown', (e) => {
      downX = e.clientX;
      downY = e.clientY;
    });

    renderer.domElement.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      if (transform && transform.dragging) return;

      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);

      // В режиме редактирования (только DM): сначала проверяем блоки и токены
      if (uiState.editMode && isDm()) {
        const editableHits = raycaster.intersectObjects([...blocksGroup.children, ...tokensGroup.children], true);
        const hitObj = editableHits.find((h) => h.object?.userData?.kind === 'block' || h.object?.userData?.kind === 'token');
        if (hitObj) {
          const { kind, id } = hitObj.object.userData;
          let targetMesh = hitObj.object;
          while (targetMesh.parent && targetMesh.parent !== blocksGroup && targetMesh.parent !== tokensGroup) {
            targetMesh = targetMesh.parent;
          }
          uiState.selected = { kind, id, mesh: targetMesh };
          if (kind === 'token') {
            setTransformMode('translate');
          }
          transform.attach(targetMesh);
          updateReadout(kind === 'token' ? 'Выбран токен (двигать X/Y/Z с шагом 5 ft)' : 'Выбран 3D-блок (G двигать • S размер • R вращать)');
          return;
        }
      }

      // Клик по плоскости яруса — переключение на этот ярус!
      const levelHits = raycaster.intersectObjects(levelsGroup.children, false);
      if (levelHits.length > 0 && levelHits[0].object?.userData?.kind === 'level') {
        const elev = levelHits[0].object.userData.elevationFt;
        window.setActiveElevationLevel?.(elev);
        return;
      }

      if (uiState.editMode) {
        detachSelection();
      }
    });

    // Горячие клавиши Blender внутри 3D-редактора
    window.addEventListener('keydown', (e) => {
      if (!uiState.editMode || !isDm() || uiState.collapsed) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (!uiState.isPointerOver3D && !uiState.selected) return;

      const k = e.key.toLowerCase();
      if (k === 'g') { setTransformMode('translate'); e.preventDefault(); }
      else if (k === 's') { setTransformMode('scale'); e.preventDefault(); }
      else if (k === 'r') { setTransformMode('rotate'); e.preventDefault(); }
      else if (k === 'delete' || k === 'backspace') {
        if (uiState.selected?.kind === 'block') {
          window.socket?.emit('block3d_delete', { roomId: getRoomId(), id: uiState.selected.id });
          detachSelection();
          e.preventDefault();
        }
      } else if (e.key === 'PageUp') {
        shiftSelectedElevation(5);
        e.preventDefault();
      } else if (e.key === 'PageDown') {
        shiftSelectedElevation(-5);
        e.preventDefault();
      } else if (e.key === 'Escape' && uiState.selected) {
        detachSelection();
      }
    });
  }

  function setupUiControls() {
    const header = document.getElementById('vtt-3d-header');
    const btnToggleDock = document.getElementById('btn-toggle-3d-dock');
    const btnCollapse = document.getElementById('btn-3d-collapse');
    const btnExpand = document.getElementById('btn-3d-expand');
    const btnEdit = document.getElementById('btn-3d-edit-toggle');
    const btnIsolate = document.getElementById('btn-3d-isolate');
    const btnToggleFloor = document.getElementById('btn-3d-toggle-floor');
    const btnAddLvl = document.getElementById('btn-3d-add-level');

    if (btnToggleFloor) {
      btnToggleFloor.addEventListener('click', () => {
        if (!isDm() || !window.state) return;
        const activeElev = Number(window.state.activeElevationFt) || 0;
        if (activeElev === 0) return;
        const levels = window.state.levels || [{ id: 'lvl-0', name: 'Земля (0 ft)', elevationFt: 0, heightFt: 10, hasFloor: true }];
        const idx = levels.findIndex((l) => l.elevationFt === activeElev);
        if (idx !== -1) {
          levels[idx] = { ...levels[idx], hasFloor: !levels[idx].hasFloor };
        } else {
          levels.push({
            id: `lvl-${Date.now()}`,
            name: `Ярус ${activeElev > 0 ? '+' : ''}${activeElev} ft`,
            elevationFt: activeElev,
            heightFt: 10,
            hasFloor: true
          });
        }
        window.state.levels = levels.sort((a, b) => a.elevationFt - b.elevationFt);
        window.socket?.emit('levels_update', { roomId: getRoomId(), levels: window.state.levels });
        if (typeof window.drawWalls === 'function') window.drawWalls();
        syncScene();
      });
    }

    const toggleCollapse = (forceShow) => {
      uiState.collapsed = forceShow !== undefined ? !forceShow : !uiState.collapsed;
      dock.classList.toggle('collapsed', uiState.collapsed);
      if (!uiState.collapsed) {
        handleResize();
        syncScene();
      }
    };

    if (btnToggleDock) btnToggleDock.addEventListener('click', () => toggleCollapse());
    if (btnCollapse) btnCollapse.addEventListener('click', () => toggleCollapse(false));

    if (btnExpand) {
      btnExpand.addEventListener('click', () => {
        uiState.expanded = !uiState.expanded;
        dock.classList.toggle('expanded', uiState.expanded);
        btnExpand.textContent = uiState.expanded ? '⤡' : '⤢';
        setTimeout(handleResize, 220);
      });
    }

    if (btnIsolate) {
      btnIsolate.addEventListener('click', () => {
        if (!window.state) return;
        window.state.isolateLevel = !window.state.isolateLevel;
        btnIsolate.classList.toggle('active', window.state.isolateLevel);
        window.setActiveElevationLevel?.(window.state.activeElevationFt || 0);
      });
    }

    if (btnEdit) {
      btnEdit.addEventListener('click', () => {
        if (!isDm()) return;
        uiState.editMode = !uiState.editMode;
        btnEdit.classList.toggle('active', uiState.editMode);
        if (gizmoBar) gizmoBar.classList.toggle('hidden', !uiState.editMode);
        if (!uiState.editMode) detachSelection();
        syncScene();
      });
    }

    if (btnAddLvl) {
      btnAddLvl.addEventListener('click', () => {
        if (!isDm() || !window.state) return;
        const curLevels = window.state.levels || [{ id: 'lvl-0', name: 'Земля (0 ft)', elevationFt: 0, heightFt: 10 }];
        const maxElev = curLevels.reduce((mx, l) => Math.max(mx, Number(l.elevationFt) || 0), 0);
        const suggested = maxElev + 5;
        const input = window.prompt('Высота нового яруса в футах (кратно 5 ft, например 5, 10, -5):', String(suggested));
        if (input === null) return;
        const parsed = parseInt(input, 10);
        if (Number.isNaN(parsed)) return;
        const elevFt = Math.round(parsed / 5) * 5;
        if (curLevels.some((l) => l.elevationFt === elevFt)) {
          window.setActiveElevationLevel?.(elevFt);
          return;
        }
        const nextLevels = [
          ...curLevels,
          { id: `lvl-${Date.now()}`, name: `Ярус ${elevFt > 0 ? '+' : ''}${elevFt} ft`, elevationFt: elevFt, heightFt: 10 }
        ].sort((a, b) => a.elevationFt - b.elevationFt);
        window.state.levels = nextLevels;
        window.socket?.emit('levels_update', { roomId: getRoomId(), levels: nextLevels });
        window.setActiveElevationLevel?.(elevFt);
      });
    }

    document.getElementById('btn-3d-add-box')?.addEventListener('click', () => spawnBlock('box'));
    document.getElementById('btn-3d-add-platform')?.addEventListener('click', () => spawnBlock('platform'));
    document.getElementById('btn-3d-add-pillar')?.addEventListener('click', () => spawnBlock('pillar'));
    document.getElementById('btn-3d-add-stairs')?.addEventListener('click', () => spawnBlock('stairs'));

    document.querySelectorAll('[data-3d-mode]').forEach((b) => {
      b.addEventListener('click', () => setTransformMode(b.dataset['3dMode']));
    });
    document.getElementById('btn-3d-sel-up')?.addEventListener('click', () => shiftSelectedElevation(5));
    document.getElementById('btn-3d-sel-down')?.addEventListener('click', () => shiftSelectedElevation(-5));
    document.getElementById('btn-3d-del-selected')?.addEventListener('click', () => {
      if (uiState.selected?.kind === 'block') {
        window.socket?.emit('block3d_delete', { roomId: getRoomId(), id: uiState.selected.id });
        detachSelection();
      }
    });

    // Перетаскивание плавающего окна за заголовок
    if (header) {
      let dragWin = false;
      let startX = 0, startY = 0, origRight = 0, origBottom = 0;
      header.addEventListener('mousedown', (e) => {
        if (e.target.closest('button')) return;
        dragWin = true;
        startX = e.clientX;
        startY = e.clientY;
        const rect = dock.getBoundingClientRect();
        origRight = window.innerWidth - rect.right;
        origBottom = window.innerHeight - rect.bottom;
        e.preventDefault();
      });
      window.addEventListener('mousemove', (e) => {
        if (!dragWin) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        const nextRight = Math.max(8, Math.min(window.innerWidth - dock.offsetWidth - 8, origRight - dx));
        const nextBottom = Math.max(8, Math.min(window.innerHeight - dock.offsetHeight - 8, origBottom - dy));
        dock.style.right = `${nextRight}px`;
        dock.style.bottom = `${nextBottom}px`;
      });
      window.addEventListener('mouseup', () => { dragWin = false; });
    }

    window.addEventListener('resize', handleResize);
  }

  window.Vtt3D = {
    init: initThree,
    syncScene,
    requestSync,
    handleResize
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initThree);
  } else {
    initThree();
  }
})();
