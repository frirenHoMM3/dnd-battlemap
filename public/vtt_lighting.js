// ==========================================================================
// D&D Battlemap VTT - Dynamic Lighting & Vision Engine (Raycasting + Explorer)
// ==========================================================================

(function (window) {
  'use strict';

  const lightingState = {
    enabled: false,
    ambientLight: 'bright', // 'bright' | 'dim' | 'dark'
    globalDarkness: 0.85,
    explorerMode: true,
    dmSeeAll: true,
    exploredSceneKey: null,
    exploredCanvas: document.createElement('canvas'),
    fogCanvas: document.createElement('canvas'),
    rafPending: false,
    lastPolygons: []
  };

  function getCanvas() {
    return document.getElementById('lighting-canvas');
  }

  function resizeBuffers(w, h) {
    if (lightingState.fogCanvas.width !== w || lightingState.fogCanvas.height !== h) {
      lightingState.fogCanvas.width = w;
      lightingState.fogCanvas.height = h;
    }
    if (lightingState.exploredCanvas.width !== w || lightingState.exploredCanvas.height !== h) {
      lightingState.exploredCanvas.width = w;
      lightingState.exploredCanvas.height = h;
    }
  }

  function resetExploredMemory() {
    const ctx = lightingState.exploredCanvas.getContext('2d');
    ctx.clearRect(0, 0, lightingState.exploredCanvas.width, lightingState.exploredCanvas.height);
  }

  function getOccluderSegments(viewerElevationFt = 0) {
    const segments = [];
    if (typeof state === 'undefined') return segments;

    const footFt = Number(viewerElevationFt) || 0;
    const eyeFt = footFt + 5;

    (state.walls || []).forEach((w) => {
      const baseFt = Number(w.elevationFt) || 0;
      const topFt = baseFt + (Number(w.heightFt) || 10);
      if (baseFt <= eyeFt && topFt > footFt) {
        segments.push({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 });
      }
    });

    const gs = state.map?.gridSize || 50;
    (state.objects || []).forEach((obj) => {
      if (obj.coverType !== 'total') return;
      const baseFt = Number(obj.elevationFt) || 0;
      const topFt = baseFt + (Number(obj.heightFt) || 10);
      if (!(baseFt <= eyeFt && topFt > footFt)) return;
      const w = obj.width || (obj.wCells ? obj.wCells * gs : gs);
      const h = obj.height || (obj.hCells ? obj.hCells * gs : gs);
      const x1 = obj.x;
      const y1 = obj.y;
      const x2 = obj.x + w;
      const y2 = obj.y + h;
      segments.push({ x1, y1, x2, y2: y1 });
      segments.push({ x1: x2, y1, x2, y2 });
      segments.push({ x1: x2, y1: y2, x2: x1, y2 });
      segments.push({ x1, y1: y2, x2: x1, y2: y1 });
    });

    // 3D-блоки, пересекающие уровень глаз наблюдателя, тоже блокируют линию обзора
    (state.blocks3d || []).forEach((b) => {
      if (b.blocksVision === false) return;
      const baseFt = Number(b.zFt) || 0;
      const topFt = baseFt + (Number(b.hFt) || 10);
      if (!(baseFt <= eyeFt && topFt > footFt)) return;
      const hw = (Number(b.wPx) || 100) / 2;
      const hd = (Number(b.dPx) || 100) / 2;
      const cos = Math.cos(Number(b.rotY) || 0);
      const sin = Math.sin(Number(b.rotY) || 0);
      const corners = [
        [-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]
      ].map(([lx, ly]) => ({
        x: b.x + lx * cos - ly * sin,
        y: b.y + lx * sin + ly * cos
      }));
      for (let i = 0; i < 4; i++) {
        const c1 = corners[i];
        const c2 = corners[(i + 1) % 4];
        segments.push({ x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y });
      }
    });

    return segments;
  }

  function raySegmentIntersection(ox, oy, dx, dy, seg) {
    const rPx = ox;
    const rPy = oy;
    const rDx = dx;
    const rDy = dy;
    const sPx = seg.x1;
    const sPy = seg.y1;
    const sDx = seg.x2 - seg.x1;
    const sDy = seg.y2 - seg.y1;

    const denom = rDx * sDy - rDy * sDx;
    if (Math.abs(denom) < 1e-9) return null;

    const qPx = sPx - rPx;
    const qPy = sPy - rPy;
    const t = (qPx * sDy - qPy * sDx) / denom;
    const u = (qPx * rDy - qPy * rDx) / denom;

    if (t >= 0 && u >= -0.0001 && u <= 1.0001) {
      return {
        x: rPx + t * rDx,
        y: rPy + t * rDy,
        t
      };
    }
    return null;
  }

  function computeVisibilityPolygon(ox, oy, maxRadiusPx, allSegments) {
    const r = Math.max(30, maxRadiusPx);
    const minX = ox - r;
    const maxX = ox + r;
    const minY = oy - r;
    const maxY = oy + r;

    // Filter segments overlapping the bounding box of this light/vision radius
    const localSegments = [];
    for (let i = 0; i < allSegments.length; i++) {
      const s = allSegments[i];
      if (Math.max(s.x1, s.x2) < minX || Math.min(s.x1, s.x2) > maxX ||
          Math.max(s.y1, s.y2) < minY || Math.min(s.y1, s.y2) > maxY) {
        continue;
      }
      localSegments.push(s);
    }

    // Add bounding box walls so rays always resolve
    localSegments.push({ x1: minX, y1: minY, x2: maxX, y2: minY });
    localSegments.push({ x1: maxX, y1: minY, x2: maxX, y2: maxY });
    localSegments.push({ x1: maxX, y1: maxY, x2: minX, y2: maxY });
    localSegments.push({ x1: minX, y1: maxY, x2: minX, y2: minY });

    const angles = [];
    const jitter = 0.0005;
    for (let i = 0; i < localSegments.length; i++) {
      const s = localSegments[i];
      const a1 = Math.atan2(s.y1 - oy, s.x1 - ox);
      const a2 = Math.atan2(s.y2 - oy, s.x2 - ox);
      angles.push(a1 - jitter, a1, a1 + jitter);
      angles.push(a2 - jitter, a2, a2 + jitter);
    }

    // Add 36 circle rays for smooth circular falloff
    const steps = 36;
    for (let i = 0; i < steps; i++) {
      angles.push(-Math.PI + (i / steps) * Math.PI * 2);
    }

    angles.sort((a, b) => a - b);

    const points = [];
    for (let i = 0; i < angles.length; i++) {
      const ang = angles[i];
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);

      let closestT = r;
      let hitX = ox + dx * r;
      let hitY = oy + dy * r;

      for (let j = 0; j < localSegments.length; j++) {
        const hit = raySegmentIntersection(ox, oy, dx, dy, localSegments[j]);
        if (hit && hit.t < closestT) {
          closestT = hit.t;
          hitX = hit.x;
          hitY = hit.y;
        }
      }
      points.push({ x: hitX, y: hitY });
    }

    return points;
  }

  function pointInPolygon(px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x;
      const yi = poly[i].y;
      const xj = poly[j].x;
      const yj = poly[j].y;
      const intersect = ((yi > py) !== (yj > py)) &&
        (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function isTokenVisibleToPlayer(t, livePolygons = lightingState.lastPolygons) {
    if (typeof state === 'undefined' || !t) return true;
    const isDm = state.userRole === 'dm';
    if (isDm) return true;
    // Засада / скрытность: игрок не видит скрытый токен даже на свету
    if (t.hidden && !t.isPlayerToken) return false;
    if (!lightingState.enabled || t.isPlayerToken) return true;

    const gs = state.map?.gridSize || 50;
    const sizePx = (t.size || 1) * gs;
    const cx = t.x + sizePx / 2;
    const cy = t.y + sizePx / 2;
    const tElev = Number(t.elevationFt) || 0;

    return (livePolygons || []).some((p) => {
      // Если существо летит заметно выше стен/земли (например дракон в небе), проверяем радиус/уровень
      const d = Math.hypot(cx - p.ox, cy - p.oy);
      if (d > p.radiusPx) return false;
      // На уровне земли/стен проверяем полигон прямой видимости
      const pElev = Number(p.elevationFt) || 0;
      if (tElev >= pElev + 15) {
        // Высоко летящая цель видна над обычными стенами, если в радиусе видимости
        return true;
      }
      return pointInPolygon(cx, cy, p.points);
    });
  }

  function updateTokenVisibility(livePolygons) {
    if (typeof state === 'undefined') return;
    const isDm = state.userRole === 'dm';

    (state.tokens || []).forEach((t) => {
      const el = document.querySelector(`[data-token-id="${t.id}"]`);
      if (!el) return;

      if (isDm) {
        el.style.opacity = t.hidden ? '0.52' : '';
        el.style.pointerEvents = '';
        el.classList.toggle('token-hidden-dm', !!t.hidden);
        return;
      }

      const visible = isTokenVisibleToPlayer(t, livePolygons);
      el.style.opacity = visible ? '' : '0';
      el.style.pointerEvents = visible ? '' : 'none';
    });
  }

  function renderLighting() {
    const cvs = getCanvas();
    if (!cvs || typeof state === 'undefined') return;
    const ctx = cvs.getContext('2d');
    const w = cvs.width || 2200;
    const h = cvs.height || 1600;

    ctx.clearRect(0, 0, w, h);

    if (!lightingState.enabled) {
      lightingState.lastPolygons = [];
      updateTokenVisibility([]);
      return;
    }

    resizeBuffers(w, h);
    const gs = state.map?.gridSize || 50;
    const fpc = state.map?.feetPerCell || 5;
    const pxPerFoot = gs / fpc;

    const sceneKey = `${state.activeSceneId || 'default'}:${state.map?.url || ''}`;
    if (lightingState.exploredSceneKey !== sceneKey) {
      lightingState.exploredSceneKey = sceneKey;
      resetExploredMemory();
    }

    const ambient = lightingState.ambientLight || 'bright';
    const maxMapSightFt = Math.ceil(Math.hypot(w, h) / Math.max(1, pxPerFoot)) + 50;
    const sources = [];

    (state.tokens || []).forEach((t) => {
      const sizePx = (t.size || 1) * gs;
      const isDraggingThis = state.draggingTokenId === t.id && state.tokenOriginalPos;
      const useX = isDraggingThis ? state.tokenOriginalPos.x : t.x;
      const useY = isDraggingThis ? state.tokenOriginalPos.y : t.y;
      const cx = useX + sizePx / 2;
      const cy = useY + sizePx / 2;
      const elevFt = Number(t.elevationFt) || 0;

      const brightFt = Number(t.brightLight) || 0;
      const dimFt = Number(t.dimLight) || 0;
      const lightFt = brightFt + dimFt;
      const dvFt = t.darkvision !== undefined ? Number(t.darkvision) : (t.isPlayerToken ? 60 : 0);

      if (t.isPlayerToken && t.hasSight !== false) {
        let sightFt;
        let innerBrightFt;
        if (ambient === 'bright') {
          // Светло: видимость на всю карту, блокируется только стенами и засадами!
          sightFt = maxMapSightFt;
          innerBrightFt = maxMapSightFt * 0.92;
        } else if (ambient === 'dim') {
          // Сумерки: увеличенный обзор + свет факелов
          sightFt = Math.max(dvFt * 2, lightFt, 150);
          innerBrightFt = Math.max(brightFt, dvFt, 60);
        } else {
          // Темнота: строгие правила D&D (тёмное зрение + источники света)
          sightFt = Math.max(dvFt, lightFt, 5);
          innerBrightFt = Math.max(brightFt, dvFt * 0.5);
        }
        sources.push({
          ox: cx,
          oy: cy,
          elevationFt: elevFt,
          radiusPx: sightFt * pxPerFoot,
          brightPx: innerBrightFt * pxPerFoot,
          kind: 'vision',
          tint: brightFt > 0 && ambient !== 'bright' ? 'rgba(255, 224, 150, 0.14)' : null
        });
      } else if (lightFt > 0) {
        sources.push({
          ox: cx,
          oy: cy,
          elevationFt: elevFt,
          radiusPx: lightFt * pxPerFoot,
          brightPx: brightFt * pxPerFoot,
          kind: 'light',
          tint: 'rgba(255, 210, 130, 0.16)'
        });
      }
    });

    const livePolygons = sources.map((src) => {
      const segs = getOccluderSegments(src.elevationFt || 0);
      return {
        ...src,
        points: computeVisibilityPolygon(src.ox, src.oy, src.radiusPx, segs)
      };
    });
    lightingState.lastPolygons = livePolygons;

    const isDm = state.userRole === 'dm';
    const ambientMult = ambient === 'bright' ? 0.58 : ambient === 'dim' ? 0.72 : 1;
    const rawDark = lightingState.globalDarkness * ambientMult;
    const baseDarkAlpha = isDm && lightingState.dmSeeAll
      ? Math.min(0.5, rawDark * 0.6)
      : rawDark;

    const fogCtx = lightingState.fogCanvas.getContext('2d');
    fogCtx.globalCompositeOperation = 'source-over';
    fogCtx.clearRect(0, 0, w, h);
    fogCtx.fillStyle = `rgba(5, 7, 14, ${baseDarkAlpha})`;
    fogCtx.fillRect(0, 0, w, h);

    // Explorer mode: keep previously explored rooms partially lit
    if (lightingState.explorerMode) {
      const expCtx = lightingState.exploredCanvas.getContext('2d');
      expCtx.fillStyle = '#ffffff';
      livePolygons.forEach((poly) => {
        if (poly.points.length < 3) return;
        expCtx.beginPath();
        expCtx.moveTo(poly.points[0].x, poly.points[0].y);
        for (let i = 1; i < poly.points.length; i++) {
          expCtx.lineTo(poly.points[i].x, poly.points[i].y);
        }
        expCtx.closePath();
        expCtx.fill();
      });

      // Punch explored memory softly out of fog (leaves ~0.48 dim veil)
      fogCtx.save();
      fogCtx.globalCompositeOperation = 'destination-out';
      fogCtx.globalAlpha = 0.48;
      fogCtx.drawImage(lightingState.exploredCanvas, 0, 0);
      fogCtx.restore();
    }

    // Punch live visibility polygons completely out of darkness
    fogCtx.save();
    fogCtx.globalCompositeOperation = 'destination-out';
    livePolygons.forEach((poly) => {
      if (poly.points.length < 3) return;
      fogCtx.save();
      fogCtx.beginPath();
      fogCtx.moveTo(poly.points[0].x, poly.points[0].y);
      for (let i = 1; i < poly.points.length; i++) {
        fogCtx.lineTo(poly.points[i].x, poly.points[i].y);
      }
      fogCtx.closePath();
      fogCtx.clip();

      const innerR = Math.max(10, Math.min(poly.radiusPx * 0.75, poly.brightPx || poly.radiusPx * 0.55));
      const grad = fogCtx.createRadialGradient(poly.ox, poly.oy, innerR, poly.ox, poly.oy, poly.radiusPx);
      grad.addColorStop(0, 'rgba(0, 0, 0, 1)');
      grad.addColorStop(0.75, 'rgba(0, 0, 0, 0.92)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      fogCtx.fillStyle = grad;
      fogCtx.fillRect(poly.ox - poly.radiusPx, poly.oy - poly.radiusPx, poly.radiusPx * 2, poly.radiusPx * 2);
      fogCtx.restore();
    });
    fogCtx.restore();

    ctx.drawImage(lightingState.fogCanvas, 0, 0);

    // Subtle warm light tint inside bright torches
    livePolygons.forEach((poly) => {
      if (!poly.tint || poly.points.length < 3) return;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(poly.points[0].x, poly.points[0].y);
      for (let i = 1; i < poly.points.length; i++) {
        ctx.lineTo(poly.points[i].x, poly.points[i].y);
      }
      ctx.closePath();
      ctx.clip();
      const grad = ctx.createRadialGradient(poly.ox, poly.oy, 4, poly.ox, poly.oy, poly.radiusPx);
      grad.addColorStop(0, poly.tint);
      grad.addColorStop(1, 'rgba(255, 200, 100, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(poly.ox - poly.radiusPx, poly.oy - poly.radiusPx, poly.radiusPx * 2, poly.radiusPx * 2);
      ctx.restore();
    });

    updateTokenVisibility(livePolygons);
  }

  function requestRender() {
    if (lightingState.rafPending) return;
    lightingState.rafPending = true;
    requestAnimationFrame(() => {
      lightingState.rafPending = false;
      renderLighting();
    });
  }

  function syncUiControls() {
    const toggleBtn = document.getElementById('btn-lighting-toggle');
    const toggleLabel = document.getElementById('lighting-toggle-label');
    const amb = lightingState.ambientLight || 'bright';
    const ambText = amb === 'bright' ? '☀️' : amb === 'dim' ? '🌆' : '🌑';
    if (toggleBtn) {
      toggleBtn.classList.toggle('lighting-on', lightingState.enabled);
    }
    if (toggleLabel) {
      toggleLabel.textContent = lightingState.enabled ? `Свет ${ambText}: ВКЛ` : 'Свет: ВЫКЛ';
    }

    document.querySelectorAll('[data-ambient-light]').forEach((b) => {
      b.classList.toggle('active', b.dataset.ambientLight === amb);
    });

    const enabledChk = document.getElementById('lighting-enabled-check');
    const explorerChk = document.getElementById('lighting-explorer-check');
    const dmSeeChk = document.getElementById('lighting-dm-see-check');
    const slider = document.getElementById('lighting-darkness-slider');
    const sliderVal = document.getElementById('lighting-darkness-val');
    if (enabledChk) enabledChk.checked = lightingState.enabled;
    if (explorerChk) explorerChk.checked = lightingState.explorerMode;
    if (dmSeeChk) dmSeeChk.checked = lightingState.dmSeeAll;
    if (slider) slider.value = Math.round(lightingState.globalDarkness * 100);
    if (sliderVal) sliderVal.textContent = `${Math.round(lightingState.globalDarkness * 100)}%`;
  }

  function applyLightingData(data) {
    if (!data) return;
    if (data.enabled !== undefined) lightingState.enabled = !!data.enabled;
    if (data.ambientLight !== undefined) lightingState.ambientLight = data.ambientLight;
    if (data.globalDarkness !== undefined) lightingState.globalDarkness = Number(data.globalDarkness) || 0.85;
    if (data.explorerMode !== undefined) lightingState.explorerMode = !!data.explorerMode;
    if (data.dmSeeAll !== undefined) lightingState.dmSeeAll = !!data.dmSeeAll;
    syncUiControls();
    requestRender();
  }

  function init() {
    const toggleBtn = document.getElementById('btn-lighting-toggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        const next = !lightingState.enabled;
        lightingState.enabled = next;
        syncUiControls();
        requestRender();
        if (window.socket) {
          window.socket.emit('lighting_update', {
            roomId: state?.roomId || state?.room || 'default',
            enabled: next
          });
        }
      });
    }

    const slider = document.getElementById('lighting-darkness-slider');
    const sliderVal = document.getElementById('lighting-darkness-val');
    if (slider && sliderVal) {
      slider.addEventListener('input', () => {
        sliderVal.textContent = `${slider.value}%`;
      });
    }

    document.querySelectorAll('[data-ambient-light]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        setAmbientLight(btn.dataset.ambientLight);
      });
    });

    if (window.socket) {
      window.socket.on('lighting_updated', applyLightingData);
      window.socket.on('init_state', (roomData) => {
        if (roomData && roomData.lighting) {
          applyLightingData(roomData.lighting);
        }
      });
    }

    syncUiControls();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  function setAmbientLight(mode) {
    if (!['bright', 'dim', 'dark'].includes(mode)) return;
    lightingState.ambientLight = mode;
    if (!lightingState.enabled) lightingState.enabled = true;
    syncUiControls();
    requestRender();
    if (window.socket) {
      window.socket.emit('lighting_update', {
        roomId: state?.roomId || state?.room || 'default',
        enabled: lightingState.enabled,
        ambientLight: mode
      });
    }
  }

  window.VttLighting = {
    state: lightingState,
    renderLighting,
    requestRender,
    resetExploredMemory,
    isTokenVisibleToPlayer,
    setAmbientLight,
    syncFromState: (roomData) => {
      if (roomData?.lighting) applyLightingData(roomData.lighting);
      else requestRender();
    },
    applyLightingData
  };
})(window);
