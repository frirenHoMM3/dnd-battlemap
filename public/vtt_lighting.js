// ==========================================================================
// D&D Battlemap VTT - Dynamic Lighting & Vision Engine (Raycasting + Explorer)
// ==========================================================================

(function (window) {
  'use strict';

  const lightingState = {
    enabled: false,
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

  function getOccluderSegments() {
    const segments = [];
    if (typeof state === 'undefined') return segments;

    (state.walls || []).forEach((w) => {
      segments.push({ x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 });
    });

    const gs = state.map?.gridSize || 50;
    (state.objects || []).forEach((obj) => {
      if (obj.coverType !== 'total') return;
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

  function updateTokenVisibility(livePolygons) {
    if (typeof state === 'undefined') return;
    const gs = state.map?.gridSize || 50;
    const isDm = state.userRole === 'dm';

    (state.tokens || []).forEach((t) => {
      const el = document.querySelector(`[data-token-id="${t.id}"]`);
      if (!el) return;

      if (!lightingState.enabled || isDm || t.isPlayerToken) {
        el.style.opacity = '';
        el.style.pointerEvents = '';
        return;
      }

      const sizePx = (t.size || 1) * gs;
      const cx = t.x + sizePx / 2;
      const cy = t.y + sizePx / 2;
      const visible = livePolygons.some((p) => {
        const d = Math.hypot(cx - p.ox, cy - p.oy);
        return d <= p.radiusPx && pointInPolygon(cx, cy, p.points);
      });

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

    const segments = getOccluderSegments();
    const sources = [];

    (state.tokens || []).forEach((t) => {
      const sizePx = (t.size || 1) * gs;
      const isDraggingThis = state.draggingTokenId === t.id && state.tokenOriginalPos;
      const useX = isDraggingThis ? state.tokenOriginalPos.x : t.x;
      const useY = isDraggingThis ? state.tokenOriginalPos.y : t.y;
      const cx = useX + sizePx / 2;
      const cy = useY + sizePx / 2;

      const brightFt = Number(t.brightLight) || 0;
      const dimFt = Number(t.dimLight) || 0;
      const lightFt = brightFt + dimFt;
      const dvFt = t.darkvision !== undefined ? Number(t.darkvision) : (t.isPlayerToken ? 60 : 0);

      // Player tokens provide vision (darkvision or default 30ft dim awareness + carried light)
      if (t.isPlayerToken && t.hasSight !== false) {
        const sightFt = Math.max(dvFt, lightFt, 20);
        sources.push({
          ox: cx,
          oy: cy,
          radiusPx: sightFt * pxPerFoot,
          brightPx: Math.max(brightFt, dvFt * 0.5) * pxPerFoot,
          kind: 'vision',
          tint: brightFt > 0 ? 'rgba(255, 224, 150, 0.14)' : null
        });
      } else if (lightFt > 0) {
        // Non-player light source (e.g., campfire/torch token)
        sources.push({
          ox: cx,
          oy: cy,
          radiusPx: lightFt * pxPerFoot,
          brightPx: brightFt * pxPerFoot,
          kind: 'light',
          tint: 'rgba(255, 210, 130, 0.16)'
        });
      }
    });

    const livePolygons = sources.map((src) => ({
      ...src,
      points: computeVisibilityPolygon(src.ox, src.oy, src.radiusPx, segments)
    }));
    lightingState.lastPolygons = livePolygons;

    const isDm = state.userRole === 'dm';
    const baseDarkAlpha = isDm && lightingState.dmSeeAll
      ? Math.min(0.55, lightingState.globalDarkness * 0.62)
      : lightingState.globalDarkness;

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
    if (toggleBtn) {
      toggleBtn.classList.toggle('lighting-on', lightingState.enabled);
    }
    if (toggleLabel) {
      toggleLabel.textContent = lightingState.enabled ? 'Свет: ВКЛ' : 'Свет: ВЫКЛ';
    }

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

  window.VttLighting = {
    state: lightingState,
    renderLighting,
    requestRender,
    resetExploredMemory,
    syncFromState: (roomData) => {
      if (roomData?.lighting) applyLightingData(roomData.lighting);
      else requestRender();
    },
    applyLightingData
  };
})(window);
