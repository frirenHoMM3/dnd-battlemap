// ==========================================================================
// D&D Battlemap VTT - Drawing / AoE Geometry Engine, FX Particles & Conditions
// ==========================================================================

(function (window) {
  'use strict';

  const DND_CONDITIONS = [
    { id: 'poisoned', icon: '☠️', label: 'Отравлен' },
    { id: 'stunned', icon: '💫', label: 'Оглушён' },
    { id: 'concentration', icon: '🌀', label: 'Концентрация' },
    { id: 'prone', icon: '⬇️', label: 'Сбит с ног' },
    { id: 'frightened', icon: '😱', label: 'Испуган' },
    { id: 'restrained', icon: '🕸️', label: 'Опутан' },
    { id: 'invisible', icon: '👁️', label: 'Невидим' },
    { id: 'burning', icon: '🔥', label: 'Горит' },
    { id: 'blessed', icon: '🛡️', label: 'Благословен' },
    { id: 'unconscious', icon: '💀', label: 'Без сознания' }
  ];

  const FX_PRESETS = {
    fire: { colors: ['#fef08a', '#f97316', '#dc2626'], ring: '#f97316', count: 36, label: 'Огненный взрыв' },
    ice: { colors: ['#e0f2fe', '#38bdf8', '#0284c7'], ring: '#38bdf8', count: 32, label: 'Ледяная вспышка' },
    lightning: { colors: ['#fef9c3', '#fde047', '#60a5fa'], ring: '#eab308', count: 28, label: 'Разряд молнии' },
    heal: { colors: ['#dcfce7', '#4ade80', '#10b981'], ring: '#10b981', count: 30, label: 'Исцеление' },
    necrotic: { colors: ['#f3e8ff', '#a855f7', '#581c87'], ring: '#a855f7', count: 30, label: 'Некротика' },
    arcane: { colors: ['#fae8ff', '#ec216b', '#8b5cf6'], ring: '#ec216b', count: 34, label: 'Аркана' }
  };

  const drawState = {
    mode: 'freehand', // 'freehand' | 'line' | 'circle' | 'cone' | 'cube' | 'text'
    color: '#ef4444',
    isDrawing: false,
    previewShape: null,
    drawings: [],
    fxType: 'fire',
    fxEffects: [],
    fxAnimRunning: false
  };

  function getDrawingsCanvas() {
    return document.getElementById('drawings-canvas');
  }

  function hexToRgba(hex, alpha) {
    if (!hex || !hex.startsWith('#')) return `rgba(239, 68, 68, ${alpha})`;
    const clean = hex.slice(1);
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const r = parseInt(full.slice(0, 2), 16) || 0;
    const g = parseInt(full.slice(2, 4), 16) || 0;
    const b = parseInt(full.slice(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function normalizeAngleDiff(a, b) {
    let diff = a - b;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return Math.abs(diff);
  }

  function pointToSegmentDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  // Движок геометрических расчетов фигур (клетки, футы, площадь, задетые цели)
  function computeShapeGeometry(shape) {
    const gs = (typeof state !== 'undefined' && state.map?.gridSize) ? state.map.gridSize : 50;
    const fpc = (typeof state !== 'undefined' && state.map?.feetPerCell) ? state.map.feetPerCell : 5;
    const cvs = getDrawingsCanvas();
    const maxW = cvs?.width || 2200;
    const maxH = cvs?.height || 1600;
    const cols = Math.ceil(maxW / gs);
    const rows = Math.ceil(maxH / gs);

    const affectedCells = [];
    const hitTokens = [];
    let summary = '';

    const tokens = (typeof state !== 'undefined' && Array.isArray(state.tokens)) ? state.tokens : [];
    const testPoint = (px, py) => {
      if (shape.tool === 'circle') {
        const r = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1);
        return Math.hypot(px - shape.x1, py - shape.y1) <= r;
      }
      if (shape.tool === 'cone') {
        const len = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1);
        const dir = Math.atan2(shape.y2 - shape.y1, shape.x2 - shape.x1);
        const halfCone = Math.atan(0.5); // D&D 5e cone (~53.1 deg total)
        const d = Math.hypot(px - shape.x1, py - shape.y1);
        if (d > len || d < 1) return false;
        const ang = Math.atan2(py - shape.y1, px - shape.x1);
        return normalizeAngleDiff(ang, dir) <= halfCone;
      }
      if (shape.tool === 'cube') {
        const side = Math.max(Math.abs(shape.x2 - shape.x1), Math.abs(shape.y2 - shape.y1));
        const sx = shape.x2 >= shape.x1 ? shape.x1 : shape.x1 - side;
        const sy = shape.y2 >= shape.y1 ? shape.y1 : shape.y1 - side;
        return px >= sx && px <= sx + side && py >= sy && py <= sy + side;
      }
      if (shape.tool === 'line') {
        return pointToSegmentDist(px, py, shape.x1, shape.y1, shape.x2, shape.y2) <= gs * 0.48;
      }
      return false;
    };

    if (['circle', 'cone', 'cube', 'line'].includes(shape.tool)) {
      // Bound scan region for speed
      let minX = Math.min(shape.x1, shape.x2) - gs;
      let maxX = Math.max(shape.x1, shape.x2) + gs;
      let minY = Math.min(shape.y1, shape.y2) - gs;
      let maxY = Math.max(shape.y1, shape.y2) + gs;
      if (shape.tool === 'circle' || shape.tool === 'cone') {
        const r = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1) + gs;
        minX = shape.x1 - r;
        maxX = shape.x1 + r;
        minY = shape.y1 - r;
        maxY = shape.y1 + r;
      } else if (shape.tool === 'cube') {
        const side = Math.max(Math.abs(shape.x2 - shape.x1), Math.abs(shape.y2 - shape.y1)) + gs;
        minX = shape.x1 - side;
        maxX = shape.x1 + side;
        minY = shape.y1 - side;
        maxY = shape.y1 + side;
      }

      const cStart = Math.max(0, Math.floor(minX / gs));
      const cEnd = Math.min(cols - 1, Math.ceil(maxX / gs));
      const rStart = Math.max(0, Math.floor(minY / gs));
      const rEnd = Math.min(rows - 1, Math.ceil(maxY / gs));

      for (let r = rStart; r <= rEnd; r++) {
        for (let c = cStart; c <= cEnd; c++) {
          const cx = c * gs + gs / 2;
          const cy = r * gs + gs / 2;
          if (testPoint(cx, cy)) {
            affectedCells.push({ c, r });
          }
        }
      }

      tokens.forEach((t) => {
        const sz = (t.size || 1) * gs;
        const tcx = t.x + sz / 2;
        const tcy = t.y + sz / 2;
        if (testPoint(tcx, tcy)) {
          hitTokens.push(t.name);
        }
      });
    }

    if (shape.tool === 'circle') {
      const rPx = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1);
      const rFt = Math.round((rPx / gs) * fpc);
      const area = Math.round(Math.PI * rFt * rFt);
      summary = `⭕ R=${rFt} ft (${area} кв.ft) • ${affectedCells.length} кл.`;
    } else if (shape.tool === 'cone') {
      const lenPx = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1);
      const lenFt = Math.round((lenPx / gs) * fpc);
      summary = `📐 Конус ${lenFt} ft • ${affectedCells.length} кл.`;
    } else if (shape.tool === 'cube') {
      const sidePx = Math.max(Math.abs(shape.x2 - shape.x1), Math.abs(shape.y2 - shape.y1));
      const sideFt = Math.round((sidePx / gs) * fpc);
      summary = `⬜ Куб ${sideFt}×${sideFt} ft • ${affectedCells.length} кл.`;
    } else if (shape.tool === 'line') {
      const lenPx = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1);
      const lenFt = Math.round((lenPx / gs) * fpc);
      summary = `📏 Линия ${lenFt} ft • ${affectedCells.length} кл.`;
    } else if (shape.tool === 'freehand' && Array.isArray(shape.points) && shape.points.length > 1) {
      let totalPx = 0;
      for (let i = 1; i < shape.points.length; i++) {
        totalPx += Math.hypot(shape.points[i].x - shape.points[i - 1].x, shape.points[i].y - shape.points[i - 1].y);
      }
      const lenFt = Math.round((totalPx / gs) * fpc);
      summary = `✏️ Штрих ~${lenFt} ft`;
    } else if (shape.tool === 'text') {
      summary = `🔤 "${shape.text || ''}"`;
    }

    if (hitTokens.length > 0) {
      summary += ` • Цели (${hitTokens.length}): ${hitTokens.slice(0, 3).join(', ')}${hitTokens.length > 3 ? '…' : ''}`;
    }

    return { affectedCells, hitTokens, summary };
  }

  function drawSingleShape(ctx, shape, gs) {
    const color = shape.color || '#ef4444';
    const geo = computeShapeGeometry(shape);

    ctx.save();

    // Подсветка затронутых клеток сетки
    if (geo.affectedCells.length > 0) {
      ctx.fillStyle = hexToRgba(color, 0.16);
      ctx.strokeStyle = hexToRgba(color, 0.35);
      ctx.lineWidth = 1;
      geo.affectedCells.forEach(({ c, r }) => {
        ctx.fillRect(c * gs + 1, r * gs + 1, gs - 2, gs - 2);
        ctx.strokeRect(c * gs + 1, r * gs + 1, gs - 2, gs - 2);
      });
    }

    ctx.strokeStyle = color;
    ctx.fillStyle = hexToRgba(color, 0.14);
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    let labelX = shape.x1 || 0;
    let labelY = shape.y1 || 0;

    if (shape.tool === 'freehand' && Array.isArray(shape.points) && shape.points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(shape.points[0].x, shape.points[0].y);
      for (let i = 1; i < shape.points.length; i++) {
        ctx.lineTo(shape.points[i].x, shape.points[i].y);
      }
      ctx.stroke();
      ctx.restore();
      return geo;
    }

    if (shape.tool === 'line') {
      ctx.beginPath();
      ctx.moveTo(shape.x1, shape.y1);
      ctx.lineTo(shape.x2, shape.y2);
      ctx.stroke();
      labelX = (shape.x1 + shape.x2) / 2;
      labelY = (shape.y1 + shape.y2) / 2 - 14;
    } else if (shape.tool === 'circle') {
      const r = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1);
      ctx.beginPath();
      ctx.arc(shape.x1, shape.y1, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      labelX = shape.x1;
      labelY = shape.y1 - r - 12;
    } else if (shape.tool === 'cone') {
      const len = Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1);
      const dir = Math.atan2(shape.y2 - shape.y1, shape.x2 - shape.x1);
      const halfCone = Math.atan(0.5);
      ctx.beginPath();
      ctx.moveTo(shape.x1, shape.y1);
      ctx.arc(shape.x1, shape.y1, len, dir - halfCone, dir + halfCone);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      labelX = shape.x2;
      labelY = shape.y2 - 14;
    } else if (shape.tool === 'cube') {
      const side = Math.max(Math.abs(shape.x2 - shape.x1), Math.abs(shape.y2 - shape.y1));
      const sx = shape.x2 >= shape.x1 ? shape.x1 : shape.x1 - side;
      const sy = shape.y2 >= shape.y1 ? shape.y1 : shape.y1 - side;
      ctx.fillRect(sx, sy, side, side);
      ctx.strokeRect(sx, sy, side, side);
      labelX = sx + side / 2;
      labelY = sy - 12;
    } else if (shape.tool === 'text') {
      ctx.font = 'bold 16px "Inter", sans-serif';
      const txt = shape.text || '';
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(shape.x1 - 6, shape.y1 - 18, tw + 14, 26, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(txt, shape.x1 + 1, shape.y1);
      ctx.restore();
      return geo;
    }

    if (geo.summary) {
      ctx.font = 'bold 12px "Inter", sans-serif';
      const tw = ctx.measureText(geo.summary).width;
      const bx = Math.max(8, labelX - tw / 2 - 8);
      const by = Math.max(24, labelY);
      ctx.fillStyle = 'rgba(17, 19, 23, 0.9)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(bx, by - 16, tw + 16, 22, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(geo.summary, bx + 8, by - 1);
    }

    ctx.restore();
    return geo;
  }

  function renderDrawings() {
    const cvs = getDrawingsCanvas();
    if (!cvs) return;
    const ctx = cvs.getContext('2d');
    const gs = (typeof state !== 'undefined' && state.map?.gridSize) ? state.map.gridSize : 50;
    ctx.clearRect(0, 0, cvs.width, cvs.height);

    drawState.drawings.forEach((d) => drawSingleShape(ctx, d, gs));

    if (drawState.previewShape) {
      const geo = drawSingleShape(ctx, drawState.previewShape, gs);
      const readout = document.getElementById('draw-geometry-readout');
      if (readout && geo.summary) {
        readout.textContent = geo.summary;
      }
    }
  }

  function showInlineTextInput(clientX, clientY, worldPos) {
    const existing = document.getElementById('vtt-inline-text-input');
    if (existing) existing.remove();

    const inp = document.createElement('input');
    inp.id = 'vtt-inline-text-input';
    inp.type = 'text';
    inp.placeholder = 'Введите текст + Enter...';
    inp.style.cssText = `position:fixed; left:${clientX}px; top:${clientY}px; z-index:2000; padding:6px 10px; border-radius:6px; border:2px solid ${drawState.color}; background:#1b1d23; color:#fff; font-size:13px; font-weight:700; outline:none; min-width:190px; box-shadow:0 8px 24px rgba(0,0,0,0.5);`;
    document.body.appendChild(inp);
    inp.focus();

    const commit = () => {
      const text = inp.value.trim();
      inp.remove();
      if (!text) return;
      const shape = {
        id: `draw-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        tool: 'text',
        color: drawState.color,
        x1: Math.round(worldPos.x),
        y1: Math.round(worldPos.y),
        text
      };
      if (window.socket) {
        window.socket.emit('drawing_create', {
          ...shape,
          roomId: state?.roomId || state?.room || 'default'
        });
      }
    };

    inp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') commit();
      if (ev.key === 'Escape') inp.remove();
    });
    inp.addEventListener('blur', () => {
      if (document.body.contains(inp)) inp.remove();
    });
  }

  // ---------------- FX Частицы на #effects-canvas ----------------
  function spawnFxEffect(fxData) {
    const preset = FX_PRESETS[fxData.type] || FX_PRESETS.fire;
    const x = Number(fxData.x) || 0;
    const y = Number(fxData.y) || 0;
    const particles = [];

    for (let i = 0; i < preset.count; i++) {
      const ang = (Math.PI * 2 * i) / preset.count + (Math.random() * 0.35 - 0.175);
      const speed = 1.8 + Math.random() * 5.2;
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        size: 3 + Math.random() * 6,
        alpha: 1,
        color: preset.colors[i % preset.colors.length]
      });
    }

    drawState.fxEffects.push({
      x,
      y,
      ringRadius: 8,
      ringAlpha: 0.95,
      ringColor: preset.ring,
      particles
    });

    if (!drawState.fxAnimRunning) {
      drawState.fxAnimRunning = true;
      requestAnimationFrame(stepFxAnimation);
    }
  }

  function stepFxAnimation() {
    const fxCanvas = document.getElementById('effects-canvas');
    if (!fxCanvas) {
      drawState.fxAnimRunning = false;
      return;
    }
    const ctx = fxCanvas.getContext('2d');
    ctx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);

    const alive = [];
    drawState.fxEffects.forEach((fx) => {
      fx.ringRadius += 3.8;
      fx.ringAlpha -= 0.035;

      if (fx.ringAlpha > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, fx.ringRadius, 0, Math.PI * 2);
        ctx.strokeStyle = fx.ringColor;
        ctx.globalAlpha = Math.max(0, fx.ringAlpha);
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }

      fx.particles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.96;
        p.vy *= 0.96;
        p.alpha -= 0.028;
        if (p.alpha > 0) {
          ctx.save();
          ctx.globalAlpha = Math.max(0, p.alpha);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      });

      fx.particles = fx.particles.filter((p) => p.alpha > 0);
      if (fx.ringAlpha > 0 || fx.particles.length > 0) {
        alive.push(fx);
      }
    });

    drawState.fxEffects = alive;
    if (alive.length > 0) {
      requestAnimationFrame(stepFxAnimation);
    } else {
      drawState.fxAnimRunning = false;
    }
  }

  // ---------------- Pointer Hooks для Draw и FX ----------------
  function handleMouseDown(e, worldPos) {
    if (typeof state === 'undefined') return false;
    if (state.tool === 'fx') {
      if (window.socket) {
        window.socket.emit('fx_trigger', {
          roomId: state.roomId || state.room || 'default',
          type: drawState.fxType,
          x: Math.round(worldPos.x),
          y: Math.round(worldPos.y),
          author: state.playerName || 'Игрок'
        });
      } else {
        spawnFxEffect({ type: drawState.fxType, x: worldPos.x, y: worldPos.y });
      }
      return true;
    }

    if (state.tool === 'draw') {
      if (drawState.mode === 'text') {
        showInlineTextInput(e.clientX, e.clientY, worldPos);
        return true;
      }

      drawState.isDrawing = true;
      const sx = state.map?.snapToGrid && drawState.mode !== 'freehand'
        ? Math.round(worldPos.x / (state.map.gridSize || 50)) * (state.map.gridSize || 50)
        : worldPos.x;
      const sy = state.map?.snapToGrid && drawState.mode !== 'freehand'
        ? Math.round(worldPos.y / (state.map.gridSize || 50)) * (state.map.gridSize || 50)
        : worldPos.y;

      drawState.previewShape = {
        id: `draw-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        tool: drawState.mode,
        color: drawState.color,
        x1: sx,
        y1: sy,
        x2: sx,
        y2: sy,
        points: drawState.mode === 'freehand' ? [{ x: sx, y: sy }] : undefined
      };
      renderDrawings();
      return true;
    }

    return false;
  }

  function handleMouseMove(worldPos) {
    if (!drawState.isDrawing || !drawState.previewShape) return false;

    if (drawState.previewShape.tool === 'freehand') {
      const pts = drawState.previewShape.points;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(worldPos.x - last.x, worldPos.y - last.y) >= 4) {
        pts.push({ x: Math.round(worldPos.x), y: Math.round(worldPos.y) });
      }
    } else {
      drawState.previewShape.x2 = worldPos.x;
      drawState.previewShape.y2 = worldPos.y;
    }
    renderDrawings();
    return true;
  }

  function handleMouseUp() {
    if (!drawState.isDrawing || !drawState.previewShape) return false;
    drawState.isDrawing = false;

    const finished = drawState.previewShape;
    drawState.previewShape = null;

    const isValid = finished.tool === 'freehand'
      ? (finished.points && finished.points.length >= 2)
      : Math.hypot(finished.x2 - finished.x1, finished.y2 - finished.y1) > 8;

    if (isValid) {
      const geo = computeShapeGeometry(finished);
      const readout = document.getElementById('draw-geometry-readout');
      if (readout && geo.summary) readout.textContent = geo.summary;

      if (window.socket) {
        window.socket.emit('drawing_create', {
          ...finished,
          roomId: state?.roomId || state?.room || 'default'
        });
      } else {
        drawState.drawings.push(finished);
      }
    }
    renderDrawings();
    return true;
  }

  // ---------------- Состояния D&D 5e и Свет в Контекстном Меню ----------------
  function renderContextConditions(token) {
    const grid = document.getElementById('ctx-conditions-grid');
    if (!grid) return;
    const activeSet = new Set(Array.isArray(token?.conditions) ? token.conditions : []);
    grid.innerHTML = '';

    DND_CONDITIONS.forEach((cond) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ctx-cond-btn ${activeSet.has(cond.id) ? 'active' : ''}`;
      btn.textContent = cond.icon;
      btn.title = cond.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!token) return;
        const next = new Set(Array.isArray(token.conditions) ? token.conditions : []);
        if (next.has(cond.id)) next.delete(cond.id);
        else next.add(cond.id);
        const updated = Array.from(next);
        token.conditions = updated;
        btn.classList.toggle('active', next.has(cond.id));
        if (window.socket) {
          window.socket.emit('token_update', { id: token.id, conditions: updated });
        }
        if (typeof renderTokens === 'function') renderTokens();
      });
      grid.appendChild(btn);
    });

    const lightSel = document.getElementById('ctx-token-light-select');
    if (lightSel && token) {
      const key = `${token.brightLight || 0}:${token.dimLight || 0}`;
      const hasOpt = Array.from(lightSel.options).some((o) => o.value === key);
      lightSel.value = hasOpt ? key : '0:0';
    }
  }

  function decorateTokenElement(el, token) {
    if (!el || !token) return;
    const oldBar = el.querySelector('.token-conditions-bar');
    if (oldBar) oldBar.remove();
    const oldRing = el.querySelector('.token-light-ring');
    if (oldRing) oldRing.remove();

    const conds = Array.isArray(token.conditions) ? token.conditions : [];
    if (conds.length > 0) {
      const bar = document.createElement('div');
      bar.className = 'token-conditions-bar';
      conds.forEach((cid) => {
        const def = DND_CONDITIONS.find((c) => c.id === cid);
        if (!def) return;
        const badge = document.createElement('span');
        badge.className = 'token-cond-badge';
        badge.textContent = def.icon;
        badge.title = def.label;
        bar.appendChild(badge);
      });
      el.appendChild(bar);
    }

    if ((token.brightLight || 0) > 0 || (token.dimLight || 0) > 0) {
      const ring = document.createElement('div');
      ring.className = 'token-light-ring';
      ring.title = `Свет: ${token.brightLight || 0}/${token.dimLight || 0} ft`;
      el.appendChild(ring);
    }
  }

  function init() {
    // Draw subbar mode buttons
    document.querySelectorAll('#draw-subtoolbar [data-draw-mode]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        drawState.mode = btn.dataset.drawMode;
        document.querySelectorAll('#draw-subtoolbar [data-draw-mode]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (typeof setTool === 'function') setTool('draw');
      });
    });

    const colorPicker = document.getElementById('draw-color-picker');
    if (colorPicker) {
      colorPicker.addEventListener('input', (e) => {
        drawState.color = e.target.value;
      });
    }

    const clearBtn = document.getElementById('btn-draw-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.socket) {
          window.socket.emit('drawings_clear', { roomId: state?.roomId || state?.room || 'default' });
        } else {
          drawState.drawings = [];
          renderDrawings();
        }
      });
    }

    // FX subbar type buttons
    document.querySelectorAll('#fx-subtoolbar [data-fx-type]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        drawState.fxType = btn.dataset.fxType;
        document.querySelectorAll('#fx-subtoolbar [data-fx-type]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        if (typeof setTool === 'function') setTool('fx');
      });
    });

    // Context menu light selector
    const lightSel = document.getElementById('ctx-token-light-select');
    if (lightSel) {
      lightSel.addEventListener('change', (e) => {
        if (!state?.contextTokenId) return;
        const [b, d] = String(e.target.value).split(':').map((n) => parseInt(n, 10) || 0);
        if (window.socket) {
          window.socket.emit('token_update', {
            id: state.contextTokenId,
            brightLight: b,
            dimLight: d
          });
        }
      });
    }

    // Socket listeners
    if (window.socket) {
      window.socket.on('drawing_created', (d) => {
        if (!drawState.drawings.some((x) => x.id === d.id)) {
          drawState.drawings.push(d);
          renderDrawings();
        }
      });
      window.socket.on('drawing_deleted', ({ id }) => {
        drawState.drawings = drawState.drawings.filter((d) => d.id !== id);
        renderDrawings();
      });
      window.socket.on('drawings_cleared', () => {
        drawState.drawings = [];
        renderDrawings();
      });
      window.socket.on('fx_triggered', (fxData) => {
        spawnFxEffect(fxData);
      });
      window.socket.on('init_state', (roomData) => {
        if (roomData && Array.isArray(roomData.drawings)) {
          drawState.drawings = roomData.drawings;
          renderDrawings();
        }
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.VttDrawFx = {
    state: drawState,
    conditions: DND_CONDITIONS,
    renderDrawings,
    computeShapeGeometry,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    spawnFxEffect,
    renderContextConditions,
    decorateTokenElement,
    syncFromState: (roomData) => {
      if (roomData && Array.isArray(roomData.drawings)) {
        drawState.drawings = roomData.drawings;
        renderDrawings();
      }
    }
  };
})(window);
