// ==========================================================================
// D&D Battlemap VTT - World Map Engine (Глобальная Карта Мира)
// ==========================================================================

(function(window) {
  'use strict';

  // Сокет подключение (берется из app.js или глобального io())
  const getSocket = () => {
    if (window.socket) return window.socket;
    if (typeof socket !== 'undefined') return socket;
    if (typeof io !== 'undefined') {
      try { return io(); } catch (e) { return null; }
    }
    return null;
  };

  const getRoomId = () => {
    if (typeof state !== 'undefined' && (state.room || state.roomId)) {
      return state.room || state.roomId;
    }
    const params = new URLSearchParams(window.location.search);
    return params.get('room') || 'default';
  };

  // Константы размеров мира по умолчанию (совпадают с сервером 2400x1600)
  let WORLD_WIDTH = 2400;
  let WORLD_HEIGHT = 1600;

  // ---------------- Состояние карты мира ----------------
  const wmState = {
    mode: 'battlemap', // 'battlemap' | 'worldmap'
    dimensions: { w: WORLD_WIDTH, h: WORLD_HEIGHT },
    view: {
      x: 60,
      y: 60,
      scale: 0.7,
      minScale: 0.15,
      maxScale: 3.5
    },
    isPanning: false,
    panStart: { x: 0, y: 0 },
    activeTool: 'travel', // 'travel' | 'lasso' | 'poi'

    // Слои
    layers: {
      geology: { visible: true, opacity: 1.0, url: null, image: null, isProcedural: true },
      political: { visible: true, opacity: 0.75, regions: [] },
      religion: { visible: true, opacity: 0.70, regions: [] },
      poi: { visible: true, opacity: 1.0 },
      party: { visible: true, opacity: 1.0 }
    },

    // Отряд (Party Token)
    partyToken: {
      x: 1797,
      y: 781,
      targetX: null,
      targetY: null,
      speed: 3.5,
      isMoving: false,
      isInitiator: false,
      particles: [],
      name: 'Отряд героев (👥)',
      pulseTime: 0,
      enteredPoi: null,
      departingPoiId: null
    },

    // Точки интереса (POI)
    pois: [],

    // Инструмент Лассо (Разметка регионов)
    lasso: {
      step: 'political', // 'political' -> 'religion'
      isDrawing: false,
      currentPoints: [],
      politicalDraft: [],
      religionDraft: [],
      selectedColor: '#d97706',
      selectedSymbol: '☀️',
      regionName: 'Королевство Элдория',
      faithName: 'Орден Серебряной Девы'
    },

    // Случайные встречи
    encounter: {
      active: false,
      cooldown: 0,
      distanceSinceLast: 0,
      currentEvent: null
    },

    // Hover & UI
    hoveredPoi: null,
    hoveredRegion: null,
    pendingPoiCoords: null,
    animFrame: null
  };

  // ---------------- DOM Элементы ----------------
  let dom = {};

  function initDomReferences() {
    dom = {
      viewport: document.getElementById('world-map-viewport'),
      container: document.getElementById('world-map-container'),
      canvasWrap: document.getElementById('world-map-canvas-wrap'),
      
      // Canvases
      geologyCanvas: document.getElementById('wm-geology-canvas'),
      politicalCanvas: document.getElementById('wm-political-canvas'),
      religionCanvas: document.getElementById('wm-religion-canvas'),
      poiCanvas: document.getElementById('wm-poi-canvas'),
      partyCanvas: document.getElementById('wm-party-canvas'),
      interactionCanvas: document.getElementById('wm-interaction-canvas'),

      // Contexts
      geologyCtx: document.getElementById('wm-geology-canvas')?.getContext('2d'),
      politicalCtx: document.getElementById('wm-political-canvas')?.getContext('2d'),
      religionCtx: document.getElementById('wm-religion-canvas')?.getContext('2d'),
      poiCtx: document.getElementById('wm-poi-canvas')?.getContext('2d'),
      partyCtx: document.getElementById('wm-party-canvas')?.getContext('2d'),
      interactionCtx: document.getElementById('wm-interaction-canvas')?.getContext('2d'),

      // Navbar mode toggles
      btnModeBattlemap: document.getElementById('btn-mode-battlemap'),
      btnModeWorldmap: document.getElementById('btn-mode-worldmap'),

      // Toolbar buttons
      btnToolTravel: document.getElementById('btn-wm-tool-travel'),
      btnToolLasso: document.getElementById('btn-wm-tool-lasso'),
      btnToolPoi: document.getElementById('btn-wm-tool-poi'),
      btnGenerate: document.getElementById('btn-wm-generate'),
      btnCenterParty: document.getElementById('btn-wm-center-party'),
      btnResetZoom: document.getElementById('btn-wm-reset-zoom'),

      // Layer switcher pills & sliders
      layerBtnGeology: document.getElementById('wm-layer-btn-geology'),
      layerBtnPolitical: document.getElementById('wm-layer-btn-political'),
      layerBtnReligion: document.getElementById('wm-layer-btn-religion'),
      sliderGeology: document.getElementById('wm-slider-geology'),
      sliderPolitical: document.getElementById('wm-slider-political'),
      sliderReligion: document.getElementById('wm-slider-religion'),

      // Lasso wizard
      lassoWizard: document.getElementById('wm-lasso-wizard'),
      wizardStepTag: document.getElementById('wm-wizard-step-tag'),
      wizardTitle: document.getElementById('wm-wizard-title'),
      wizardNameInput: document.getElementById('wm-wizard-name-input'),
      wizardColorPicker: document.getElementById('wm-wizard-color-picker'),
      paletteChipsWrap: document.getElementById('wm-palette-chips'),
      symbolField: document.getElementById('wm-wizard-symbol-field'),
      symbolChipsWrap: document.getElementById('wm-symbol-chips'),
      wizardHintText: document.getElementById('wm-wizard-hint-text'),
      wizardRegionsList: document.getElementById('wm-wizard-regions-list'),
      btnLassoCancel: document.getElementById('btn-wm-lasso-cancel'),
      btnLassoNext: document.getElementById('btn-wm-lasso-next'),
      btnLassoFinish: document.getElementById('btn-wm-lasso-finish'),

      // POI Modal
      poiModal: document.getElementById('wm-poi-modal'),
      poiNameInput: document.getElementById('wm-poi-input-name'),
      poiTypeSelect: document.getElementById('wm-poi-input-type'),
      poiSeedInput: document.getElementById('wm-poi-input-seed'),
      poiDescInput: document.getElementById('wm-poi-input-desc'),
      btnRegenSeed: document.getElementById('btn-wm-regen-seed'),
      btnPoiSave: document.getElementById('btn-wm-poi-save'),
      btnPoiCancel: document.getElementById('btn-wm-poi-cancel'),
      btnPoiClose: document.getElementById('btn-wm-poi-close'),

      // Tooltip & HUD
      poiTooltip: document.getElementById('wm-poi-tooltip'),
      coordsDisplay: document.getElementById('wm-coords-display'),
      zoomDisplay: document.getElementById('wm-zoom-display'),
      partyStatusDisplay: document.getElementById('wm-party-status'),
      regionHoverDisplay: document.getElementById('wm-region-hover'),

      // Encounter & Transition
      encounterModal: document.getElementById('wm-encounter-modal'),
      encounterTitle: document.getElementById('wm-encounter-title'),
      encounterDesc: document.getElementById('wm-encounter-desc'),
      btnEncounterFight: document.getElementById('btn-wm-encounter-fight'),
      btnEncounterFlee: document.getElementById('btn-wm-encounter-flee'),
      transitionBanner: document.getElementById('wm-transition-banner'),
      transIcon: document.getElementById('wm-trans-icon'),
      transTitle: document.getElementById('wm-trans-title'),
      transSub: document.getElementById('wm-trans-sub')
    };
  }

  // ---------------- Инициализация размеров холстов ----------------
  function setupWorldMapDimensions(w = WORLD_WIDTH, h = WORLD_HEIGHT) {
    WORLD_WIDTH = w;
    WORLD_HEIGHT = h;
    wmState.dimensions = { w, h };

    const canvases = [
      dom.geologyCanvas,
      dom.politicalCanvas,
      dom.religionCanvas,
      dom.poiCanvas,
      dom.partyCanvas,
      dom.interactionCanvas
    ];

    canvases.forEach(cvs => {
      if (!cvs) return;
      cvs.width = w;
      cvs.height = h;
    });

    if (dom.canvasWrap) {
      dom.canvasWrap.style.width = `${w}px`;
      dom.canvasWrap.style.height = `${h}px`;
    }

    updateViewTransform();
  }

  // Обновление CSS трансформации панорамирования и зума
  function updateViewTransform() {
    if (!dom.canvasWrap) return;
    const { x, y, scale } = wmState.view;
    dom.canvasWrap.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    if (dom.zoomDisplay) {
      dom.zoomDisplay.textContent = `Масштаб: ${Math.round(scale * 100)}%`;
    }
  }

  // Преобразование координат экрана (экранный клик -> мировые координаты карты)
  function screenToWorld(clientX, clientY) {
    if (!dom.container) return { x: 0, y: 0 };
    const rect = dom.container.getBoundingClientRect();
    const x = (clientX - rect.left - wmState.view.x) / wmState.view.scale;
    const y = (clientY - rect.top - wmState.view.y) / wmState.view.scale;
    return {
      x: Math.round(Math.max(0, Math.min(WORLD_WIDTH, x))),
      y: Math.round(Math.max(0, Math.min(WORLD_HEIGHT, y)))
    };
  }

  // ==========================================================================
  // 1. Процедурная генерация геологического рельефа (Built-in Terrain Generator)
  // ==========================================================================

  // Простой и быстрый генератор псевдослучайного шума (Octave Simplex/Perlin-style)
  function createNoiseGenerator(seed = 42) {
    const p = new Uint8Array(512);
    let s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    const nextRand = () => (s = (s * 16807) % 2147483647) / 2147483647;

    const perm = [];
    for (let i = 0; i < 256; i++) perm[i] = i;
    for (let i = 255; i > 0; i--) {
      const r = Math.floor(nextRand() * (i + 1));
      const tmp = perm[i];
      perm[i] = perm[r];
      perm[r] = tmp;
    }
    for (let i = 0; i < 512; i++) {
      p[i] = perm[i & 255];
    }

    const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
    const lerp = (t, a, b) => a + t * (b - a);
    const grad = (hash, x, y) => {
      const h = hash & 7;
      const u = h < 4 ? x : y;
      const v = h < 4 ? y : x;
      return ((h & 1) ? -u : u) + ((h & 2) ? -2.0 * v : 2.0 * v);
    };

    return function noise(x, y) {
      const X = Math.floor(x) & 255;
      const Y = Math.floor(y) & 255;
      const xf = x - Math.floor(x);
      const yf = y - Math.floor(y);
      const u = fade(xf);
      const v = fade(yf);

      const A = p[X] + Y;
      const B = p[X + 1] + Y;

      return lerp(v,
        lerp(u, grad(p[A], xf, yf), grad(p[B], xf - 1, yf)),
        lerp(u, grad(p[A + 1], xf, yf - 1), grad(p[B + 1], xf - 1, yf - 1))
      );
    };
  }

  function generateProceduralGeology(seed = Date.now()) {
    if (!dom.geologyCtx) return;
    wmState.layers.geology.image = null;
    wmState.layers.geology.url = null;
    wmState.layers.geology.isProcedural = true;

    const ctx = dom.geologyCtx;
    const w = WORLD_WIDTH;
    const h = WORLD_HEIGHT;

    ctx.clearRect(0, 0, w, h);

    // Фоновая заливка океана
    const oceanGrad = ctx.createRadialGradient(w / 2, h / 2, 200, w / 2, h / 2, Math.max(w, h) * 0.7);
    oceanGrad.addColorStop(0, '#1b3a57');
    oceanGrad.addColorStop(0.5, '#13283e');
    oceanGrad.addColorStop(1, '#091522');
    ctx.fillStyle = oceanGrad;
    ctx.fillRect(0, 0, w, h);

    const noise1 = createNoiseGenerator(seed);
    const noise2 = createNoiseGenerator(seed + 101);

    // Отрисовка тайлами для максимальной производительности и мягкого сглаживания
    const step = 8;
    const cols = Math.ceil(w / step);
    const rows = Math.ceil(h / step);

    const elevationMap = new Float32Array(cols * rows);

    for (let r = 0; r < rows; r++) {
      const y = r * step;
      const ny = y / h - 0.5;
      for (let c = 0; c < cols; c++) {
        const x = c * step;
        const nx = x / w - 0.5;

        // Расстояние от центра для островного/континентального спада к океану
        const distFromCenter = Math.sqrt(nx * nx * 1.3 + ny * ny * 1.8);
        const falloff = Math.max(0, 1 - distFromCenter * 1.4);

        // Фрактальный шум высот (3 октавы)
        let elev = (
          noise1(x * 0.0016, y * 0.0016) * 1.0 +
          noise1(x * 0.004, y * 0.004) * 0.45 +
          noise2(x * 0.012, y * 0.012) * 0.15
        ) * 0.5 + 0.5;

        elev = elev * falloff;
        elevationMap[r * cols + c] = elev;
      }
    }

    // Палитра биомов
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const elev = elevationMap[r * cols + c];
        const x = c * step;
        const y = r * step;

        let color = null;
        if (elev < 0.22) {
          // Глубокий океан (уже залит)
          continue;
        } else if (elev < 0.28) {
          // Прибрежное мелководье (аквамарин)
          color = 'rgba(42, 111, 151, 0.45)';
        } else if (elev < 0.32) {
          // Песчаные пляжи и побережье
          color = '#d4b276';
        } else if (elev < 0.48) {
          // Плодородные равнины
          color = '#527953';
        } else if (elev < 0.62) {
          // Холмы и предгорья
          color = '#6b705c';
        } else if (elev < 0.78) {
          // Скалистые горы
          color = '#495057';
        } else {
          // Заснеженные пики
          color = '#f8fafc';
        }

        ctx.fillStyle = color;
        ctx.fillRect(x, y, step, step);
      }
    }

    // Отрисовка горных хребтов и теней на горах
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        const elev = elevationMap[r * cols + c];
        if (elev > 0.62) {
          const elevNorthWest = elevationMap[(r - 1) * cols + (c - 1)];
          if (elev < elevNorthWest) {
            // Теневой склон горы на юго-востоке
            ctx.fillRect(c * step, r * step, step, step);
          }
        }
      }
    }

    // Отрисовка процедурных лесов (штампы деревьев на равнинах)
    ctx.fillStyle = '#2d5a3f';
    const randForest = createNoiseGenerator(seed + 999);
    for (let r = 2; r < rows - 2; r += 2) {
      for (let c = 2; c < cols - 2; c += 2) {
        const elev = elevationMap[r * cols + c];
        if (elev >= 0.35 && elev <= 0.58) {
          const forestDensity = randForest(c * 0.08, r * 0.08);
          if (forestDensity > 0.15) {
            const tx = c * step;
            const ty = r * step;
            // Маленькая сосна / крона
            ctx.beginPath();
            ctx.arc(tx + 4, ty + 4, 5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // Отрисовка рек
    ctx.strokeStyle = '#2a6f97';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    drawProceduralRivers(ctx, elevationMap, cols, rows, step);

    // Картуш и роза ветров в углу
    drawCompassRose(ctx, w - 220, 220, 80);
    drawVintageBorder(ctx, w, h);
  }

  // Отрисовка рек, текущих с гор к морю
  function drawProceduralRivers(ctx, elevationMap, cols, rows, step) {
    // Находим 4 истока в горах
    const riverSources = [];
    for (let r = 10; r < rows - 10; r += 8) {
      for (let c = 10; c < cols - 10; c += 8) {
        const elev = elevationMap[r * cols + c];
        if (elev > 0.70 && riverSources.length < 5) {
          riverSources.push({ c, r });
        }
      }
    }

    riverSources.forEach(src => {
      let curC = src.c;
      let curR = src.r;
      ctx.beginPath();
      ctx.moveTo(curC * step, curR * step);

      for (let stepCount = 0; stepCount < 80; stepCount++) {
        // Ищем соседнюю клетку с наименьшей высотой
        let bestC = curC;
        let bestR = curR;
        let minElev = elevationMap[curR * cols + curC];

        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nc = curC + dc;
            const nr = curR + dr;
            if (nc >= 0 && nc < cols && nr >= 0 && nr < rows) {
              const e = elevationMap[nr * cols + nc];
              if (e < minElev) {
                minElev = e;
                bestC = nc;
                bestR = nr;
              }
            }
          }
        }

        if (bestC === curC && bestR === curR) break;
        curC = bestC;
        curR = bestR;

        ctx.lineTo(curC * step + (Math.random() * 2 - 1), curR * step + (Math.random() * 2 - 1));
        if (minElev < 0.28) break; // Река впала в море
      }
      ctx.stroke();
    });
  }

  // Морская Роза Ветров (Compass Rose)
  function drawCompassRose(ctx, cx, cy, radius) {
    ctx.save();
    ctx.translate(cx, cy);

    // Окружность
    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.7, 0, Math.PI * 2);
    ctx.stroke();

    // 8 лучей розы ветров
    const points = 8;
    for (let i = 0; i < points; i++) {
      const angle = (i * Math.PI) / 4;
      const isMajor = i % 2 === 0;
      const len = isMajor ? radius * 1.15 : radius * 0.65;

      ctx.save();
      ctx.rotate(angle);

      // Правая половина луча (золото)
      ctx.fillStyle = isMajor ? '#d4af37' : '#997b20';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -len);
      ctx.lineTo(isMajor ? 8 : 4, 0);
      ctx.closePath();
      ctx.fill();

      // Левая половина луча (темная)
      ctx.fillStyle = isMajor ? '#5c4912' : '#382d09';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -len);
      ctx.lineTo(isMajor ? -8 : -4, 0);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }

    // Буквы N, S, E, W
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 15px Cinzel, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', 0, -radius * 1.3);
    ctx.fillText('S', 0, radius * 1.3);
    ctx.fillText('E', radius * 1.3, 0);
    ctx.fillText('W', -radius * 1.3, 0);

    ctx.restore();
  }

  // Винтажная рамка с делениями
  function drawVintageBorder(ctx, w, h) {
    ctx.save();
    ctx.strokeStyle = 'rgba(212, 175, 55, 0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(16, 16, w - 32, h - 32);

    ctx.strokeStyle = 'rgba(212, 175, 55, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(24, 24, w - 48, h - 48);

    // Угловые закругления / виньетки
    const corners = [
      [16, 16],
      [w - 16, 16],
      [16, h - 16],
      [w - 16, h - 16]
    ];
    ctx.fillStyle = '#d4af37';
    corners.forEach(([cx, cy]) => {
      ctx.beginPath();
      ctx.arc(cx, cy, 6, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.restore();
  }

  // Загрузка геологического изображения с сервера (если сгенерировано Python)
  function loadGeologyImage(url) {
    if (!url) return;
    if (wmState.layers.geology.url === url && wmState.layers.geology.image) {
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      wmState.layers.geology.url = url;
      wmState.layers.geology.image = img;
      wmState.layers.geology.isProcedural = false;
      renderGeologyLayer();
    };
    img.src = url;
  }

  function renderGeologyLayer() {
    if (!dom.geologyCtx) return;
    const ctx = dom.geologyCtx;
    const layer = wmState.layers.geology;

    if (!layer.visible) {
      dom.geologyCanvas.style.display = 'none';
      return;
    }
    dom.geologyCanvas.style.display = 'block';
    dom.geologyCanvas.style.opacity = layer.opacity;

    if (layer.image) {
      ctx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
      ctx.drawImage(layer.image, 0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    }
  }

  // ==========================================================================
  // 2. Политический Слой (Королевства, границы, флаги, названия)
  // ==========================================================================

  function renderPoliticalLayer() {
    if (!dom.politicalCtx) return;
    const ctx = dom.politicalCtx;
    const layer = wmState.layers.political;

    ctx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    if (!layer.visible) {
      dom.politicalCanvas.style.display = 'none';
      return;
    }
    dom.politicalCanvas.style.display = 'block';
    dom.politicalCanvas.style.opacity = layer.opacity;

    layer.regions.forEach(region => {
      if (!region.polygonPoints || region.polygonPoints.length < 3) return;

      const pts = region.polygonPoints;

      ctx.save();

      // Заливка полупрозрачным цветом региона
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();

      // Тонкий мягкий градиент заливки
      ctx.fillStyle = hexToRgba(region.color || '#d97706', 0.28);
      ctx.fill();

      // Граница государства с золотым свечением
      ctx.strokeStyle = region.color || '#d97706';
      ctx.lineWidth = 3.5;
      ctx.lineJoin = 'round';
      ctx.shadowColor = region.color || '#d97706';
      ctx.shadowBlur = 8;
      ctx.setLineDash([12, 6]);
      ctx.stroke();

      ctx.restore();

      // Отрисовка названия страны в центроиде полигона
      const center = computePolygonCentroid(pts);
      drawRegionLabel(ctx, center.x, center.y, region.name, region.color, '👑');
    });
  }

  // Отрисовка стильной таблички с названием региона
  function drawRegionLabel(ctx, x, y, name, color, icon) {
    if (!name) return;

    ctx.save();
    ctx.font = 'bold 16px "Cinzel", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const text = `${icon} ${name.toUpperCase()}`;
    const textWidth = ctx.measureText(text).width;
    const paddingX = 14;
    const height = 28;

    // Плашка под текст
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.strokeStyle = color || '#d97706';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x - textWidth / 2 - paddingX, y - height / 2, textWidth + paddingX * 2, height, 6);
    ctx.fill();
    ctx.stroke();

    // Текст с тенью
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
    ctx.shadowBlur = 4;
    ctx.fillText(text, x, y);

    ctx.restore();
  }

  // ==========================================================================
  // 3. Религиозный Слой (Пантеоны, священные символы, сияние ауры)
  // ==========================================================================

  function renderReligionLayer() {
    if (!dom.religionCtx) return;
    const ctx = dom.religionCtx;
    const layer = wmState.layers.religion;

    ctx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    if (!layer.visible) {
      dom.religionCanvas.style.display = 'none';
      return;
    }
    dom.religionCanvas.style.display = 'block';
    dom.religionCanvas.style.opacity = layer.opacity;

    layer.regions.forEach(faith => {
      if (!faith.polygonPoints || faith.polygonPoints.length < 3) return;

      const pts = faith.polygonPoints;
      const center = computePolygonCentroid(pts);

      ctx.save();

      // Священная сияющая радиальная аура веры
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();

      // Радиальный градиент веры
      const maxDist = Math.max(...pts.map(p => Math.hypot(p.x - center.x, p.y - center.y))) || 200;
      const radGrad = ctx.createRadialGradient(center.x, center.y, 20, center.x, center.y, maxDist);
      radGrad.addColorStop(0, hexToRgba(faith.color || '#fbbf24', 0.40));
      radGrad.addColorStop(1, hexToRgba(faith.color || '#fbbf24', 0.08));

      ctx.fillStyle = radGrad;
      ctx.fill();

      // Священная вибрирующая граница
      ctx.strokeStyle = faith.color || '#fbbf24';
      ctx.lineWidth = 2.5;
      ctx.shadowColor = faith.color || '#fbbf24';
      ctx.shadowBlur = 14;
      ctx.setLineDash([6, 6]);
      ctx.stroke();

      ctx.restore();

      // Священный символ в центре и название веры
      drawFaithLabel(ctx, center.x, center.y, faith.name, faith.color, faith.symbol || '☀️');
    });
  }

  function drawFaithLabel(ctx, x, y, name, color, symbol) {
    ctx.save();

    // Сияющий священный знак
    ctx.font = '28px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = color || '#fbbf24';
    ctx.shadowBlur = 16;
    ctx.fillText(symbol, x, y - 16);

    // Подпись конфессии
    ctx.font = '600 13px "Cinzel", Georgia, serif';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = '#000000';
    ctx.shadowBlur = 6;
    ctx.fillText(`✨ ${name}`, x, y + 16);

    ctx.restore();
  }

  // ==========================================================================
  // 4. Слой Точек Интереса (POI Markers & Tooltips)
  // ==========================================================================

  function renderPoiLayer() {
    if (!dom.poiCtx) return;
    const ctx = dom.poiCtx;
    ctx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    if (!wmState.layers.poi.visible) {
      dom.poiCanvas.style.display = 'none';
      return;
    }
    dom.poiCanvas.style.display = 'block';

    const pois = wmState.pois;
    pois.forEach(poi => {
      const isHovered = wmState.hoveredPoi && wmState.hoveredPoi.id === poi.id;
      const radius = isHovered ? 24 : 20;

      ctx.save();
      ctx.translate(poi.x, poi.y);

      // Внешний пульсирующий ореол
      ctx.beginPath();
      ctx.arc(0, 0, radius + 6, 0, Math.PI * 2);
      ctx.fillStyle = isHovered ? 'rgba(217, 119, 6, 0.35)' : 'rgba(255, 255, 255, 0.15)';
      ctx.fill();

      // Фоновый кругляш значка
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fillStyle = getPoiBgColor(poi.type);
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = isHovered ? '#fbbf24' : '#d4af37';
      ctx.stroke();

      // Эмодзи значка
      ctx.font = `${isHovered ? 20 : 16}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(poi.icon || getPoiDefaultIcon(poi.type), 0, 1);

      // Плашка с названием локации под маркером
      ctx.font = '600 12px "Inter", sans-serif';
      const title = poi.name;
      const textW = ctx.measureText(title).width;
      const badgeW = textW + 12;
      const badgeH = 20;
      const badgeY = radius + 4;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.strokeStyle = isHovered ? '#fbbf24' : '#64748b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-badgeW / 2, badgeY, badgeW, badgeH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.fillText(title, 0, badgeY + badgeH / 2);

      ctx.restore();
    });
  }

  function getPoiDefaultIcon(type) {
    switch (type) {
      case 'city': return '🏰';
      case 'cave': return '🕳️';
      case 'village': return '🏘️';
      case 'ruins': return '⛩️';
      case 'tavern': return '🍺';
      case 'shrine': return '🌲';
      case 'fortress': return '🏯';
      default: return '📍';
    }
  }

  function getPoiBgColor(type) {
    switch (type) {
      case 'city': return '#1e3a8a';
      case 'cave': return '#1e293b';
      case 'village': return '#14532d';
      case 'ruins': return '#581c87';
      case 'tavern': return '#78350f';
      case 'shrine': return '#064e3b';
      default: return '#334155';
    }
  }

  // ==========================================================================
  // 5. Слой Отряда (Spore-Style Overworld Party Travel)
  // ==========================================================================

  function renderPartyLayer() {
    if (!dom.partyCtx) return;
    const ctx = dom.partyCtx;
    ctx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    const token = wmState.partyToken;
    token.pulseTime = (token.pulseTime || 0) + 0.05;

    // 1. Отрисовка траектории пути к цели (пунктирная линия с эффектом движения)
    if (token.targetX !== null && token.targetY !== null) {
      ctx.save();

      // Линия пути
      ctx.beginPath();
      ctx.moveTo(token.x, token.y);
      ctx.lineTo(token.targetX, token.targetY);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -token.pulseTime * 20;
      ctx.shadowColor = '#d97706';
      ctx.shadowBlur = 6;
      ctx.stroke();

      // Маркер назначения 🎯 (концентрические пульсирующие кольца)
      const targetRadius = 16 + Math.sin(token.pulseTime * 4) * 3;
      ctx.beginPath();
      ctx.arc(token.targetX, token.targetY, targetRadius, 0, Math.PI * 2);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(token.targetX, token.targetY, 6, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.fill();

      // Оценка дней пути
      const dist = Math.hypot(token.targetX - token.x, token.targetY - token.y);
      const days = Math.max(1, Math.round(dist / 90));
      ctx.font = '600 12px "Inter", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.shadowColor = '#000000';
      ctx.shadowBlur = 4;
      ctx.fillText(`~${days} дн. пути`, token.targetX, token.targetY - targetRadius - 8);

      ctx.restore();
    }

    // 2. Частицы следа отряда (footstep dust trail)
    token.particles.forEach((p, idx) => {
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(217, 119, 6, ${p.alpha})`;
      ctx.fill();
      ctx.restore();

      p.alpha -= 0.02;
      p.size = Math.max(1, p.size - 0.05);
      if (p.alpha <= 0) {
        token.particles.splice(idx, 1);
      }
    });

    // 3. Токен отряда (👥 Отряд)
    ctx.save();
    ctx.translate(token.x, token.y);

    // Внешнее пульсирующее кольцо
    const pulseRad = 28 + Math.sin(token.pulseTime * 3) * 5;
    ctx.beginPath();
    ctx.arc(0, 0, pulseRad, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(217, 119, 6, 0.4)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Основная золотая фишка
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    const radGrad = ctx.createRadialGradient(-4, -4, 2, 0, 0, 22);
    radGrad.addColorStop(0, '#fef08a');
    radGrad.addColorStop(1, '#ca8a04');
    ctx.fillStyle = radGrad;
    ctx.fill();

    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.shadowColor = '#d97706';
    ctx.shadowBlur = 10;
    ctx.stroke();

    // Иконка персонажей
    ctx.font = '18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('👥', 0, 1);

    // Подпись под отрядом
    ctx.font = 'bold 12px "Inter", sans-serif';
    const nameText = '👥 Отряд';
    const textW = ctx.measureText(nameText).width;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.beginPath();
    ctx.roundRect(-textW / 2 - 6, 26, textW + 12, 18, 4);
    ctx.fill();

    ctx.fillStyle = '#fef08a';
    ctx.shadowBlur = 0;
    ctx.fillText(nameText, 0, 35);

    ctx.restore();
  }

  // Обновление положения отряда в цикле движения
  function updatePartyMovement() {
    if (wmState.mode !== 'worldmap') return;
    const token = wmState.partyToken;
    if (token.targetX === null || token.targetY === null) {
      if (token.isMoving) {
        token.isMoving = false;
        if (dom.partyStatusDisplay) dom.partyStatusDisplay.textContent = '👥 Отряд: Привал';
      }
      return;
    }

    token.isMoving = true;
    if (dom.partyStatusDisplay) dom.partyStatusDisplay.textContent = '👥 Отряд: В пути...';

    const dx = token.targetX - token.x;
    const dy = token.targetY - token.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= token.speed) {
      token.x = token.targetX;
      token.y = token.targetY;
      token.targetX = null;
      token.targetY = null;
      token.isMoving = false;
      if (dom.partyStatusDisplay) dom.partyStatusDisplay.textContent = '👥 Отряд: Прибыл';

      if (token.isInitiator) {
        const arrivedAtPoi = checkPoiProximity();
        token.isInitiator = false;
        if (!arrivedAtPoi) {
          const sock = getSocket();
          const roomId = getRoomId();
          if (sock) {
            sock.emit('world_map_party_move', {
              roomId,
              x: Math.round(token.x),
              y: Math.round(token.y),
              targetX: null,
              targetY: null,
              arrived: true
            });
          }
        }
      }
    } else {
      const vx = (dx / dist) * token.speed;
      const vy = (dy / dist) * token.speed;
      token.x += vx;
      token.y += vy;

      // Добавляем пылинку/след
      if (Math.random() < 0.4) {
        token.particles.push({
          x: token.x + (Math.random() * 8 - 4),
          y: token.y + (Math.random() * 8 - 4),
          size: 4,
          alpha: 0.7
        });
      }

      if (token.isInitiator) {
        // Проверка дистанции до POI для автоматического входа!
        const entered = checkPoiProximity();
        // Проверка случайной встречи в пути
        if (!entered) {
          checkRandomEncounter(token.speed);
        }
      }
    }
  }

  // ==========================================================================
  // 6. Проверка POI и Автоматический Переход на Боевую Карту
  // ==========================================================================

  function findPoiAtParty(radius = 45) {
    const token = wmState.partyToken;
    for (const poi of wmState.pois) {
      if (Math.hypot(token.x - poi.x, token.y - poi.y) <= radius) {
        return poi;
      }
    }
    return null;
  }

  function checkPoiProximity() {
    const token = wmState.partyToken;
    const threshold = 32; // пикселей

    // Если отряд сейчас выходит из POI — ждём пока отойдёт дальше 48px
    if (token.departingPoiId) {
      const depPoi = wmState.pois.find(p => p.id === token.departingPoiId);
      if (!depPoi || Math.hypot(token.x - depPoi.x, token.y - depPoi.y) > 48) {
        token.departingPoiId = null;
      }
    }

    for (const poi of wmState.pois) {
      if (token.departingPoiId === poi.id) continue;
      const d = Math.hypot(token.x - poi.x, token.y - poi.y);
      if (d <= threshold) {
        if (token.enteredPoi !== poi.id) {
          token.enteredPoi = poi.id;
          token.targetX = null;
          token.targetY = null;
          token.isMoving = false;
          token.isInitiator = false;
          triggerPoiArrivalTransition(poi, true);
          return true;
        }
      }
    }
    return false;
  }

  function triggerPoiArrivalTransition(poi, emit = true) {
    if (!poi) return;

    wmState.partyToken.targetX = null;
    wmState.partyToken.targetY = null;
    wmState.partyToken.isMoving = false;
    wmState.partyToken.isInitiator = false;
    wmState.partyToken.enteredPoi = poi.id;

    if (dom.transitionBanner) {
      dom.transIcon.textContent = poi.icon || getPoiDefaultIcon(poi.type);
      dom.transTitle.textContent = `Вход в локацию: ${poi.name}...`;
      dom.transSub.textContent = poi.description || 'Отряд вступает на тактическое поле боя подземелья...';
      dom.transitionBanner.classList.remove('hidden');
    }

    // Оповещаем комнату через сокет (только инициатор перехода)
    if (emit) {
      const sock = getSocket();
      const roomId = getRoomId();
      if (sock) {
        sock.emit('world_map_enter_poi', {
          roomId,
          poiId: poi.id,
          poi
        });
      }
    }

    // Через 1.4 секунды плавно переключаем вид на Тактический бой и загружаем карту
    setTimeout(() => {
      if (dom.transitionBanner) {
        dom.transitionBanner.classList.add('hidden');
      }
      if (emit) {
        setMode('battlemap', true);
        // Загрузка или генерация тактической боевой карты локации
        loadPoiBattlemap(poi);
      }
    }, 1400);
  }

  function mapPoiTypeToBattlemapType(poiType) {
    switch (String(poiType || '').toLowerCase()) {
      case 'cave':
      case 'пещера':
        return 'cave';
      case 'tavern':
      case 'таверна':
        return 'tavern';
      case 'shrine':
      case 'temple':
      case 'святилище':
      case 'храм':
        return 'temple';
      case 'village':
      case 'деревня':
        return 'village';
      case 'city':
      case 'capital':
      case 'fortress':
      case 'dungeon':
      case 'город':
      case 'столица':
        return 'dungeon';
      case 'ruins':
      case 'forest':
      default:
        return 'forest';
    }
  }

  async function loadPoiBattlemap(poi) {
    const sock = getSocket();

    // Очищаем стены и объекты предыдущей карты
    if (sock) {
      sock.emit('walls_clear');
      sock.emit('objects_clear');
    }

    // 1. Если у POI уже задан готовый URL тактической карты — загружаем его (без автостен)
    if (poi.battlemapUrl) {
      if (sock) {
        sock.emit('map_update', {
          url: poi.battlemapUrl,
          title: poi.name,
          gridSize: 50,
          gridColor: 'rgba(255, 255, 255, 0.25)',
          gridEnabled: true,
          snapToGrid: true
        });
      }
      return;
    }

    // 2. Иначе генерируем полноценную тактическую карту (сначала через Python backend, затем fallback на Canvas)
    const bmType = mapPoiTypeToBattlemapType(poi.battlemapType || poi.type);
    let genData = null;

    try {
      const resp = await fetch('/api/generate-map', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: bmType,
          width: 2000,
          height: 1500,
          gridSize: 50,
          seed: poi.battlemapSeed || undefined,
          prompt: poi.name || ''
        })
      });
      if (resp.ok) {
        const json = await resp.json();
        if (json && json.ok && json.url) {
          genData = json;
        }
      }
    } catch (e) {
      console.warn('[WorldMap] Серверная генерация POI недоступна, используем локальный генератор:', e);
    }

    if (!genData && typeof window.generateClientSideDndMap === 'function') {
      try {
        genData = window.generateClientSideDndMap(bmType, 2000, 1500, 50, poi.name);
      } catch (err) {
        console.warn('Локальная генерация карты завершилась:', err);
      }
    }

    if (genData && genData.url && sock) {
      if (Array.isArray(genData.walls) && genData.walls.length > 0) {
        sock.emit('walls_batch_create', { walls: genData.walls, replace: true });
      }
      if (Array.isArray(genData.objects) && genData.objects.length > 0) {
        sock.emit('objects_batch_create', { objects: genData.objects, replace: true });
      }
      sock.emit('map_update', {
        url: genData.url,
        title: poi.name || genData.title,
        gridSize: 50,
        gridColor: 'rgba(255, 255, 255, 0.22)',
        gridEnabled: true,
        snapToGrid: true
      });
    }
  }

  // ==========================================================================
  // 7. Случайные Встречи в Пути (Random Encounters)
  // ==========================================================================

  const ENCOUNTER_TABLE = [
    {
      title: 'Вы наткнулись на засаду гоблинов!',
      desc: 'Из придорожного оврага с визгом выпрыгивает банда гоблинов-налетчиков с короткими луками и ржавыми тесаками!',
      type: 'cave',
      badge: '⚔️ ЗАСАДА В ПУТИ!'
    },
    {
      title: 'Стая голодных лютоволков!',
      desc: 'Из лесной чащи доносится утробный рык. Огромные серые хищники с горящими глазами берут отряд в кольцо.',
      type: 'forest',
      badge: '🐺 ХИЩНИКИ!'
    },
    {
      title: 'Таинственный странствующий алхимик',
      desc: 'На обочине тракта стоит расписная повозка. Старый гном предлагает диковинные зелья и показывает карту тайного хода.',
      type: 'tavern',
      badge: '✨ ВСТРЕЧА В ПУТИ'
    },
    {
      title: 'Древний алтарь и магическая аномалия',
      desc: 'Воздух искрится озоном. Посреди поляны возвышается замшелый менгир, окруженный мерцающими рунами.',
      type: 'ruins',
      badge: '🔮 АНОМАЛИЯ'
    }
  ];

  function checkRandomEncounter(speed) {
    const enc = wmState.encounter;
    if (enc.active) return;

    enc.distanceSinceLast += speed;
    if (enc.cooldown > 0) {
      enc.cooldown -= 1;
      return;
    }

    // Каждые ~400-600 пикселей пути есть 0.5% шанс проверки
    if (enc.distanceSinceLast > 350 && Math.random() < 0.005) {
      triggerRandomEncounter(null, true);
    }
  }

  function triggerRandomEncounter(overrideEvent = null, emit = true) {
    const enc = wmState.encounter;
    enc.active = true;
    enc.cooldown = 300; // задержка между событиями
    enc.distanceSinceLast = 0;

    // Останавливаем движение отряда
    wmState.partyToken.targetX = null;
    wmState.partyToken.targetY = null;
    wmState.partyToken.isMoving = false;
    wmState.partyToken.isInitiator = false;

    const eventData = overrideEvent || ENCOUNTER_TABLE[Math.floor(Math.random() * ENCOUNTER_TABLE.length)];
    enc.currentEvent = eventData;

    const titleText = eventData.title || 'Внезапная встреча!';
    const descText = eventData.desc || eventData.text || 'На тропе впереди происходит нечто неожиданное!';
    const badgeText = eventData.badge || (eventData.icon ? `${eventData.icon} ВСТРЕЧА В ПУТИ!` : '⚔️ ВНЕЗАПНАЯ ВСТРЕЧА В ПУТИ!');

    if (dom.encounterTitle) dom.encounterTitle.textContent = titleText;
    if (dom.encounterDesc) dom.encounterDesc.textContent = descText;
    const badge = document.getElementById('wm-encounter-badge');
    if (badge) badge.textContent = badgeText;

    if (dom.encounterModal) {
      dom.encounterModal.classList.remove('hidden');
    }

    // Оповещаем через сокет (только инициатор события)
    if (emit) {
      const sock = getSocket();
      const roomId = getRoomId();
      if (sock) {
        sock.emit('world_map_random_encounter', {
          roomId,
          encounter: eventData,
          coords: {
            x: Math.round(wmState.partyToken.x),
            y: Math.round(wmState.partyToken.y)
          }
        });
      }
    }
  }

  // ==========================================================================
  // 8. Мастер Разметки Регионов Лассо (Lasso Region Selection Tool)
  // Workflow: Click '📐 Разметить регионы'
  // -> Step 1: Draw lasso for countries/regions -> Name & pick color -> Click 'Далее ➡️'
  // -> Step 2: Draw lasso for religions -> Name & pick color -> Click 'Готово ✅'
  // -> Saves & activates 3-layer switcher: [🌍 Геология] [👑 Политика] [✨ Религия]
  // ==========================================================================

  function openLassoWizard() {
    if (typeof state !== 'undefined' && state.userRole !== 'dm') {
      showNotificationToast('⛔ Разметка регионов доступна только Мастеру!');
      return;
    }
    wmState.activeTool = 'lasso';
    wmState.lasso.step = 'political';
    wmState.lasso.politicalDraft = [...wmState.layers.political.regions];
    wmState.lasso.religionDraft = [...wmState.layers.religion.regions];
    wmState.lasso.currentPoints = [];

    updateWizardStepUi();
    dom.lassoWizard.classList.remove('hidden');
    updateToolButtons();
  }

  function updateWizardStepUi() {
    const step = wmState.lasso.step;
    if (step === 'political') {
      dom.wizardStepTag.textContent = 'Шаг 1 из 2: Государства';
      dom.wizardTitle.textContent = '👑 Обведите лассо территорию страны на карте';
      dom.wizardNameInput.value = wmState.lasso.regionName || 'Королевство Элдория';
      dom.wizardColorPicker.value = wmState.lasso.selectedColor || '#d97706';
      dom.symbolField.classList.add('hidden');
      dom.wizardHintText.textContent = 'Зажмите ЛКМ и нарисуйте контур страны. Контур замкнется при отпускании мыши.';
      dom.btnLassoNext.classList.remove('hidden');
      dom.btnLassoFinish.classList.add('hidden');
    } else {
      dom.wizardStepTag.textContent = 'Шаг 2 из 2: Религии и Культы';
      dom.wizardTitle.textContent = '✨ Обведите лассо ареал веры или культа';
      dom.wizardNameInput.value = wmState.lasso.faithName || 'Орден Серебряной Девы';
      dom.wizardColorPicker.value = '#fbbf24';
      dom.symbolField.classList.remove('hidden');
      dom.wizardHintText.textContent = 'Нарисуйте границы влияния веры/божества. Выберите символ и цвет ауры.';
      dom.btnLassoNext.classList.add('hidden');
      dom.btnLassoFinish.classList.remove('hidden');
    }

    renderWizardDraftList();
  }

  function renderWizardDraftList() {
    if (!dom.wizardRegionsList) return;
    const isPol = wmState.lasso.step === 'political';
    const list = isPol ? wmState.lasso.politicalDraft : wmState.lasso.religionDraft;

    dom.wizardRegionsList.innerHTML = '';
    list.forEach((item, index) => {
      const chip = document.createElement('div');
      chip.className = 'wm-region-chip';
      chip.style.borderColor = item.color;
      chip.innerHTML = `
        <span class="chip-color" style="background:${item.color}"></span>
        <span class="chip-title">${item.symbol ? item.symbol + ' ' : ''}${item.name}</span>
        <button type="button" class="chip-del-btn" data-index="${index}" title="Удалить">✕</button>
      `;

      chip.querySelector('.chip-del-btn').addEventListener('click', () => {
        list.splice(index, 1);
        if (isPol) {
          wmState.layers.political.regions = [...list];
          renderPoliticalLayer();
        } else {
          wmState.layers.religion.regions = [...list];
          renderReligionLayer();
        }
        renderWizardDraftList();
      });

      dom.wizardRegionsList.appendChild(chip);
    });
  }

  function finishLassoDrawing() {
    // Сохраняем черновики в актуальные слои
    wmState.layers.political.regions = [...wmState.lasso.politicalDraft];
    wmState.layers.religion.regions = [...wmState.lasso.religionDraft];

    // Синхронизируем через WebSocket
    const sock = getSocket();
    const roomId = getRoomId();
    if (sock) {
      sock.emit('world_map_layer_save', {
        roomId,
        layerType: 'political',
        regions: wmState.layers.political.regions
      });
      sock.emit('world_map_layer_save', {
        roomId,
        layerType: 'religion',
        regions: wmState.layers.religion.regions
      });
    }

    // Активируем кнопки переключения 3 слоев
    enableLayerSwitcher();

    // Закрываем визард и возвращаемся в режим путешествия
    dom.lassoWizard.classList.add('hidden');
    setTool('travel');

    renderPoliticalLayer();
    renderReligionLayer();

    showNotificationToast('✅ Регионы и религии успешно сохранены! 3 слоя активированы.');
  }

  function enableLayerSwitcher() {
    [dom.layerBtnGeology, dom.layerBtnPolitical, dom.layerBtnReligion].forEach(btn => {
      if (btn) btn.classList.add('active');
    });
  }

  // Отрисовка текущей линии лассо на Interaction Canvas
  function drawLassoPreview() {
    if (!dom.interactionCtx) return;
    const ctx = dom.interactionCtx;
    ctx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    const pts = wmState.lasso.currentPoints;
    if (pts.length < 2) return;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }

    const color = dom.wizardColorPicker?.value || wmState.lasso.selectedColor;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 4]);
    ctx.stroke();

    // Полупрозрачная заливка контура во время рисования
    ctx.fillStyle = hexToRgba(color, 0.2);
    ctx.fill();

    ctx.restore();
  }

  // ==========================================================================
  // 9. Инструмент Точек Интереса (POI Creation Modal)
  // ==========================================================================

  function openPoiModal(coords) {
    if (typeof state !== 'undefined' && state.userRole !== 'dm') {
      showNotificationToast('⛔ Создание локаций (POI) доступно только Мастеру!');
      return;
    }
    wmState.pendingPoiCoords = coords;
    dom.poiNameInput.value = 'Забытая пещера';
    dom.poiTypeSelect.value = 'cave';
    dom.poiSeedInput.value = `cave_seed_${Math.floor(1000 + Math.random() * 9000)}`;
    dom.poiDescInput.value = 'Мрачный вход в известняковую расщелину. Местные жители говорят о странных звуках по ночам.';

    dom.poiModal.classList.remove('hidden');
  }

  function saveNewPoi() {
    if (!wmState.pendingPoiCoords) return;

    const name = dom.poiNameInput.value.trim() || 'Безымянная локация';
    const type = dom.poiTypeSelect.value;
    const seed = dom.poiSeedInput.value.trim();
    const desc = dom.poiDescInput.value.trim();

    const newPoi = {
      id: `poi_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      name,
      type,
      x: wmState.pendingPoiCoords.x,
      y: wmState.pendingPoiCoords.y,
      icon: getPoiDefaultIcon(type),
      description: desc,
      battlemapSeed: seed
    };

    wmState.pois.push(newPoi);
    renderPoiLayer();

    // Синхронизируем с сервером
    const sock = getSocket();
    const roomId = getRoomId();
    if (sock) {
      sock.emit('world_map_poi_create', {
        roomId,
        poi: newPoi,
        ...newPoi
      });
    }

    dom.poiModal.classList.add('hidden');
    wmState.pendingPoiCoords = null;
    setTool('travel');

    showNotificationToast(`📍 Локация «${name}» создана на карте!`);
  }

  // ==========================================================================
  // 10. Переключение Режимов и Инструментов
  // ==========================================================================

  function setMode(mode, emit = true) {
    wmState.mode = mode;

    const battlemapViewport = document.getElementById('viewport');
    const combatBar = document.getElementById('combat-tracker-bar');

    if (mode === 'worldmap') {
      if (dom.viewport) dom.viewport.classList.remove('hidden');
      if (battlemapViewport) battlemapViewport.style.visibility = 'hidden';
      if (combatBar) combatBar.style.display = 'none';

      if (dom.btnModeWorldmap) dom.btnModeWorldmap.classList.add('active');
      if (dom.btnModeBattlemap) dom.btnModeBattlemap.classList.remove('active');

      // Центрируем отряд при первом входе
      renderAllLayers();
      centerOnParty();
    } else {
      if (dom.viewport) dom.viewport.classList.add('hidden');
      if (battlemapViewport) battlemapViewport.style.visibility = 'visible';
      if (combatBar) combatBar.style.display = '';

      if (dom.btnModeBattlemap) dom.btnModeBattlemap.classList.add('active');
      if (dom.btnModeWorldmap) dom.btnModeWorldmap.classList.remove('active');
    }

    if (emit) {
      const sock = getSocket();
      const roomId = getRoomId();
      if (sock) {
        sock.emit('view_mode_toggle', { roomId, mode });
      }
    }
  }

  function setTool(tool) {
    wmState.activeTool = tool;
    updateToolButtons();

    if (tool !== 'lasso') {
      dom.lassoWizard.classList.add('hidden');
      if (dom.interactionCtx) dom.interactionCtx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
    }
  }

  function updateToolButtons() {
    [dom.btnToolTravel, dom.btnToolLasso, dom.btnToolPoi].forEach(btn => {
      if (!btn) return;
      const t = btn.getAttribute('data-wm-tool');
      btn.classList.toggle('active', t === wmState.activeTool);
    });

    if (dom.container) {
      dom.container.className = `wm-container tool-${wmState.activeTool}`;
    }
  }

  function centerOnParty() {
    const token = wmState.partyToken;
    if (!dom.container) return;

    const rect = dom.container.getBoundingClientRect();
    wmState.view.x = rect.width / 2 - token.x * wmState.view.scale;
    wmState.view.y = rect.height / 2 - token.y * wmState.view.scale;
    updateViewTransform();
  }

  function renderAllLayers() {
    renderGeologyLayer();
    renderPoliticalLayer();
    renderReligionLayer();
    renderPoiLayer();
    renderPartyLayer();
  }

  // ==========================================================================
  // 11. Обработчики Событий Мыши и Тачскрина (Панорамирование, Зум, Лассо, Клик)
  // ==========================================================================

  function bindEvents() {
    // 1. Переключатель режима в Navbar
    if (dom.btnModeWorldmap) {
      dom.btnModeWorldmap.addEventListener('click', () => setMode('worldmap'));
    }
    if (dom.btnModeBattlemap) {
      dom.btnModeBattlemap.addEventListener('click', () => setMode('battlemap'));
    }

    // 2. Инструменты World Map Toolbar
    if (dom.btnToolTravel) {
      dom.btnToolTravel.addEventListener('click', () => setTool('travel'));
    }
    if (dom.btnToolLasso) {
      dom.btnToolLasso.addEventListener('click', openLassoWizard);
    }
    if (dom.btnToolPoi) {
      dom.btnToolPoi.addEventListener('click', () => setTool('poi'));
    }
    if (dom.btnGenerate) {
      dom.btnGenerate.addEventListener('click', () => {
        const seed = Date.now();
        generateProceduralGeology(seed);
        renderGeologyLayer();

        const sock = getSocket();
        const roomId = getRoomId();
        if (sock) {
          dom.btnGenerate.disabled = true;
          showNotificationToast('🎲 Генерация нового мира...');
          sock.emit('world_map_generate', {
            roomId,
            width: WORLD_WIDTH,
            height: WORLD_HEIGHT,
            seed,
            theme: 'continents',
            title: 'Карта Королевств'
          }, (res) => {
            dom.btnGenerate.disabled = false;
            if (res && res.ok) {
              showNotificationToast('🗺️ Новый мир сгенерирован и синхронизирован!');
            } else {
              showNotificationToast('⚠️ Используется локальная процедурная карта мира.');
            }
          });
        } else {
          showNotificationToast('🎲 Новый процедурный мир сгенерирован!');
        }
      });
    }
    if (dom.btnCenterParty) {
      dom.btnCenterParty.addEventListener('click', centerOnParty);
    }
    if (dom.btnResetZoom) {
      dom.btnResetZoom.addEventListener('click', () => {
        wmState.view.scale = 0.7;
        centerOnParty();
      });
    }

    // 3. Переключатели 3 слоев и слайдеры непрозрачности
    setupLayerControls();

    // 4. Мастер Лассо (Шаги и кнопки)
    setupLassoWizardControls();

    // 5. POI Modal
    setupPoiModalControls();

    // 6. Encounter Modal
    setupEncounterModalControls();

    // 7. События холста (Pointer Events для мыши и тача)
    setupCanvasPointerEvents();
  }

  function setupLayerControls() {
    // Геология
    if (dom.layerBtnGeology) {
      dom.layerBtnGeology.addEventListener('click', (e) => {
        if (e.target.tagName === 'INPUT') return;
        wmState.layers.geology.visible = !wmState.layers.geology.visible;
        dom.layerBtnGeology.classList.toggle('active', wmState.layers.geology.visible);
        renderGeologyLayer();
      });
    }
    if (dom.sliderGeology) {
      dom.sliderGeology.addEventListener('input', (e) => {
        wmState.layers.geology.opacity = parseFloat(e.target.value) / 100;
        renderGeologyLayer();
      });
    }

    // Политика
    if (dom.layerBtnPolitical) {
      dom.layerBtnPolitical.addEventListener('click', (e) => {
        if (e.target.tagName === 'INPUT') return;
        wmState.layers.political.visible = !wmState.layers.political.visible;
        dom.layerBtnPolitical.classList.toggle('active', wmState.layers.political.visible);
        renderPoliticalLayer();
      });
    }
    if (dom.sliderPolitical) {
      dom.sliderPolitical.addEventListener('input', (e) => {
        wmState.layers.political.opacity = parseFloat(e.target.value) / 100;
        renderPoliticalLayer();
      });
    }

    // Религия
    if (dom.layerBtnReligion) {
      dom.layerBtnReligion.addEventListener('click', (e) => {
        if (e.target.tagName === 'INPUT') return;
        wmState.layers.religion.visible = !wmState.layers.religion.visible;
        dom.layerBtnReligion.classList.toggle('active', wmState.layers.religion.visible);
        renderReligionLayer();
      });
    }
    if (dom.sliderReligion) {
      dom.sliderReligion.addEventListener('input', (e) => {
        wmState.layers.religion.opacity = parseFloat(e.target.value) / 100;
        renderReligionLayer();
      });
    }
  }

  function setupLassoWizardControls() {
    // Палитра быстрых цветов
    const colors = ['#d97706', '#dc2626', '#2563eb', '#059669', '#7c3aed', '#0891b2', '#475569'];
    if (dom.paletteChipsWrap) {
      colors.forEach(col => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'wm-color-chip';
        btn.style.backgroundColor = col;
        btn.addEventListener('click', () => {
          dom.wizardColorPicker.value = col;
          wmState.lasso.selectedColor = col;
        });
        dom.paletteChipsWrap.appendChild(btn);
      });
    }

    // Выбор священного символа
    if (dom.symbolChipsWrap) {
      dom.symbolChipsWrap.querySelectorAll('.wm-symbol-chip').forEach(chip => {
        chip.addEventListener('click', () => {
          dom.symbolChipsWrap.querySelectorAll('.wm-symbol-chip').forEach(c => c.classList.remove('active'));
          chip.classList.add('active');
          wmState.lasso.selectedSymbol = chip.getAttribute('data-symbol');
        });
      });
    }

    // Кнопка Далее ➡️
    if (dom.btnLassoNext) {
      dom.btnLassoNext.addEventListener('click', () => {
        wmState.lasso.step = 'religion';
        wmState.lasso.regionName = dom.wizardNameInput.value.trim() || 'Королевство Элдория';
        updateWizardStepUi();
      });
    }

    // Кнопка Готово ✅
    if (dom.btnLassoFinish) {
      dom.btnLassoFinish.addEventListener('click', finishLassoDrawing);
    }

    // Отмена
    if (dom.btnLassoCancel) {
      dom.btnLassoCancel.addEventListener('click', () => {
        dom.lassoWizard.classList.add('hidden');
        setTool('travel');
        renderPoliticalLayer();
        renderReligionLayer();
      });
    }
  }

  function setupPoiModalControls() {
    if (dom.btnPoiClose) dom.btnPoiClose.addEventListener('click', () => dom.poiModal.classList.add('hidden'));
    if (dom.btnPoiCancel) dom.btnPoiCancel.addEventListener('click', () => dom.poiModal.classList.add('hidden'));
    if (dom.btnPoiSave) dom.btnPoiSave.addEventListener('click', saveNewPoi);

    if (dom.btnRegenSeed) {
      dom.btnRegenSeed.addEventListener('click', () => {
        const type = dom.poiTypeSelect.value || 'cave';
        dom.poiSeedInput.value = `${type}_seed_${Math.floor(1000 + Math.random() * 9000)}`;
      });
    }
  }

  function setupEncounterModalControls() {
    const enterEncounterBattle = () => {
      const ev = wmState.encounter.currentEvent || {};
      dom.encounterModal.classList.add('hidden');
      wmState.encounter.active = false;
      wmState.encounter.currentEvent = null;
      setMode('battlemap', true);
      loadPoiBattlemap({
        name: ev.title || 'Случайная встреча',
        type: ev.type || 'forest',
        description: ev.desc || ev.text || ''
      });
    };

    if (dom.btnEncounterFight) {
      dom.btnEncounterFight.addEventListener('click', () => {
        enterEncounterBattle();
        showNotificationToast('⚔️ Вы вступили в бой с засадой!');
      });
    }
    if (dom.btnEncounterFlee) {
      dom.btnEncounterFlee.addEventListener('click', () => {
        const d20 = Math.floor(Math.random() * 20) + 1;
        if (d20 >= 10) {
          dom.encounterModal.classList.add('hidden');
          wmState.encounter.active = false;
          wmState.encounter.currentEvent = null;
          showNotificationToast(`🎲 Бросок Скрытности: ${d20} (Успех!). Отряд благополучно скрылся в чаще.`);
        } else {
          enterEncounterBattle();
          showNotificationToast(`🎲 Бросок Скрытности: ${d20} (Провал!). Приходится принять бой!`);
        }
      });
    }
  }

  // Pointer Events для холста
  function setupCanvasPointerEvents() {
    const target = dom.container;
    if (!target) return;

    let isPointerDown = false;
    let hasMovedMuch = false;
    let downPos = { x: 0, y: 0 };

    target.addEventListener('pointerdown', (e) => {
      // Игнорируем клики по панели инструментов или модальным окнам
      if (e.target.closest('#world-map-toolbar') ||
          e.target.closest('#wm-lasso-wizard') ||
          e.target.closest('.wm-modal') ||
          e.target.closest('#wm-hud-info')) {
        return;
      }

      isPointerDown = true;
      hasMovedMuch = false;
      downPos = { x: e.clientX, y: e.clientY };

      const worldPos = screenToWorld(e.clientX, e.clientY);

      if (wmState.activeTool === 'lasso') {
        wmState.lasso.isDrawing = true;
        wmState.lasso.currentPoints = [{ x: worldPos.x, y: worldPos.y }];
      } else {
        // Панорамирование
        wmState.isPanning = true;
        wmState.panStart = {
          x: e.clientX - wmState.view.x,
          y: e.clientY - wmState.view.y
        };
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (wmState.mode !== 'worldmap') return;

      const worldPos = screenToWorld(e.clientX, e.clientY);

      // Обновление HUD координат
      if (dom.coordsDisplay) {
        dom.coordsDisplay.textContent = `Координаты: ${worldPos.x}, ${worldPos.y}`;
      }

      if (isPointerDown) {
        const moveDist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
        if (moveDist > 6) hasMovedMuch = true;

        if (wmState.activeTool === 'lasso' && wmState.lasso.isDrawing) {
          const lastPt = wmState.lasso.currentPoints[wmState.lasso.currentPoints.length - 1];
          if (!lastPt || Math.hypot(worldPos.x - lastPt.x, worldPos.y - lastPt.y) > 8) {
            wmState.lasso.currentPoints.push({ x: worldPos.x, y: worldPos.y });
            drawLassoPreview();
          }
          return;
        }

        if (wmState.isPanning) {
          wmState.view.x = e.clientX - wmState.panStart.x;
          wmState.view.y = e.clientY - wmState.panStart.y;
          updateViewTransform();
          return;
        }
      }

      // Hover проверка над POI
      checkPoiHover(worldPos, e.clientX, e.clientY);
    });

    window.addEventListener('pointerup', (e) => {
      if (!isPointerDown) return;
      isPointerDown = false;

      const worldPos = screenToWorld(e.clientX, e.clientY);

      // 1. Завершение рисования лассо
      if (wmState.activeTool === 'lasso' && wmState.lasso.isDrawing) {
        wmState.lasso.isDrawing = false;
        if (dom.interactionCtx) dom.interactionCtx.clearRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

        const pts = wmState.lasso.currentPoints;
        if (pts.length >= 3) {
          const isPol = wmState.lasso.step === 'political';
          const nameInput = dom.wizardNameInput?.value.trim() || (isPol ? 'Королевство Элдория' : 'Орден Веры');
          const colorInput = dom.wizardColorPicker?.value || wmState.lasso.selectedColor;

          if (isPol) {
            const newRegion = {
              id: `reg_${Date.now()}`,
              name: nameInput,
              color: colorInput,
              polygonPoints: [...pts]
            };
            wmState.lasso.politicalDraft.push(newRegion);
            wmState.layers.political.regions = [...wmState.lasso.politicalDraft];
            renderPoliticalLayer();
          } else {
            const newFaith = {
              id: `rel_${Date.now()}`,
              name: nameInput,
              color: colorInput,
              symbol: wmState.lasso.selectedSymbol || '☀️',
              polygonPoints: [...pts]
            };
            wmState.lasso.religionDraft.push(newFaith);
            wmState.layers.religion.regions = [...wmState.lasso.religionDraft];
            renderReligionLayer();
          }

          renderWizardDraftList();
        }
        wmState.lasso.currentPoints = [];
        return;
      }

      wmState.isPanning = false;

      // Если был простой клик без перетаскивания
      if (!hasMovedMuch) {
        handleCanvasClick(worldPos, e);
      }
    });

    // Масштабирование колесиком мыши
    target.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = target.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const zoomFactor = e.deltaY < 0 ? 1.15 : 0.85;
      const newScale = Math.max(wmState.view.minScale, Math.min(wmState.view.maxScale, wmState.view.scale * zoomFactor));

      // Зум с фокусом в позицию курсора
      wmState.view.x = mouseX - (mouseX - wmState.view.x) * (newScale / wmState.view.scale);
      wmState.view.y = mouseY - (mouseY - wmState.view.y) * (newScale / wmState.view.scale);
      wmState.view.scale = newScale;

      updateViewTransform();
    }, { passive: false });
  }

  // Обработка клика по холсту
  function handleCanvasClick(worldPos, e) {
    // 1. Если клик по существующему POI
    if (wmState.hoveredPoi) {
      const poi = wmState.hoveredPoi;
      const curStanding = findPoiAtParty(45);
      // Отправляем отряд прямо к POI (если уже стоим в другом POI — помечаем его как покидаемый)
      wmState.partyToken.targetX = poi.x;
      wmState.partyToken.targetY = poi.y;
      wmState.partyToken.departingPoiId = (curStanding && curStanding.id !== poi.id) ? curStanding.id : null;
      wmState.partyToken.enteredPoi = null;
      wmState.partyToken.isInitiator = true;

      const sock = getSocket();
      const roomId = getRoomId();
      if (sock) {
        sock.emit('world_map_party_move', {
          roomId,
          x: Math.round(wmState.partyToken.x),
          y: Math.round(wmState.partyToken.y),
          targetX: poi.x,
          targetY: poi.y
        });
      }

      showNotificationToast(`🧭 Отряд направляется в локацию «${poi.name}»!`);
      return;
    }

    // 2. Если активен инструмент создания POI (только для DM)
    if (wmState.activeTool === 'poi') {
      openPoiModal(worldPos);
      return;
    }

    // 3. Если инструмент перемещения отряда (Spore-style)
    if (wmState.activeTool === 'travel') {
      const curStanding = findPoiAtParty(45);
      wmState.partyToken.targetX = worldPos.x;
      wmState.partyToken.targetY = worldPos.y;
      wmState.partyToken.departingPoiId = curStanding ? curStanding.id : null;
      wmState.partyToken.enteredPoi = null;
      wmState.partyToken.isInitiator = true;

      const sock = getSocket();
      const roomId = getRoomId();
      if (sock) {
        sock.emit('world_map_party_move', {
          roomId,
          x: Math.round(wmState.partyToken.x),
          y: Math.round(wmState.partyToken.y),
          targetX: worldPos.x,
          targetY: worldPos.y
        });
      }
    }
  }

  // Проверка наведения на POI
  function checkPoiHover(worldPos, clientX, clientY) {
    let hit = null;
    for (const poi of wmState.pois) {
      if (Math.hypot(worldPos.x - poi.x, worldPos.y - poi.y) <= 24) {
        hit = poi;
        break;
      }
    }

    if (hit !== wmState.hoveredPoi) {
      wmState.hoveredPoi = hit;
      renderPoiLayer();

      if (hit && dom.poiTooltip) {
        dom.poiTooltip.innerHTML = `
          <div class="tooltip-header">
            <span class="tooltip-icon">${hit.icon || '📍'}</span>
            <strong class="tooltip-title">${hit.name}</strong>
          </div>
          <div class="tooltip-type">Тип: ${hit.type}</div>
          <p class="tooltip-desc">${hit.description || 'Неизведанная область.'}</p>
          <div class="tooltip-hint">Кликните, чтобы направить отряд 🧭</div>
        `;
        dom.poiTooltip.style.left = `${clientX + 14}px`;
        dom.poiTooltip.style.top = `${clientY + 14}px`;
        dom.poiTooltip.classList.remove('hidden');
      } else if (dom.poiTooltip) {
        dom.poiTooltip.classList.add('hidden');
      }
    } else if (hit && dom.poiTooltip) {
      dom.poiTooltip.style.left = `${clientX + 14}px`;
      dom.poiTooltip.style.top = `${clientY + 14}px`;
    }
  }

  // ==========================================================================
  // 12. Главный Анимационный Цикл (60fps Engine Loop)
  // ==========================================================================

  function engineLoop() {
    if (wmState.mode === 'worldmap') {
      updatePartyMovement();
      renderPartyLayer();
    }
    wmState.animFrame = requestAnimationFrame(engineLoop);
  }

  // ==========================================================================
  // 13. Синхронизация WebSocket (Socket.IO Integration)
  // ==========================================================================

  function setupSocketSync() {
    const sock = getSocket();
    if (!sock) {
      // Повторная попытка через 500мс
      setTimeout(setupSocketSync, 500);
      return;
    }

    sock.on('init_state', (roomData) => {
      if (roomData && roomData.worldMap) {
        applyWorldMapData(roomData.worldMap);
      }
      if (roomData && roomData.viewMode && roomData.viewMode !== wmState.mode) {
        setMode(roomData.viewMode, false);
      }
    });

    sock.on('world_map_updated', (worldData) => {
      if (worldData) {
        applyWorldMapData(worldData);
      }
    });

    sock.on('world_map_party_moved', ({ x, y, targetX, targetY }) => {
      wmState.partyToken.isInitiator = false;
      if (typeof x === 'number') wmState.partyToken.x = x;
      if (typeof y === 'number') wmState.partyToken.y = y;
      wmState.partyToken.targetX = targetX !== undefined ? targetX : null;
      wmState.partyToken.targetY = targetY !== undefined ? targetY : null;
      if (wmState.partyToken.targetX === null || wmState.partyToken.targetY === null) {
        wmState.partyToken.isMoving = false;
      }
    });

    sock.on('world_map_enter_poi', (data) => {
      if (data) {
        const poi = data.poi || wmState.pois.find(p => p.id === (data.poiId || (data.poi && data.poi.id)));
        if (poi) triggerPoiArrivalTransition(poi, false);
      }
    });

    sock.on('world_map_poi_created', (data) => {
      const poi = data?.poi || data;
      if (poi && !wmState.pois.some(p => p.id === poi.id)) {
        wmState.pois.push(poi);
        renderPoiLayer();
      }
    });

    sock.on('world_map_poi_deleted', ({ poiId }) => {
      if (poiId) {
        wmState.pois = wmState.pois.filter(p => p.id !== poiId);
        renderPoiLayer();
      }
    });

    sock.on('world_map_random_encounter', (eventData) => {
      const enc = eventData?.encounter || eventData;
      if (enc) triggerRandomEncounter(enc, false);
    });

    sock.on('view_mode_changed', ({ mode }) => {
      if (mode && mode !== wmState.mode) {
        setMode(mode, false);
      }
    });
  }

  function applyWorldMapData(data) {
    if (!data) return;

    if (data.dimensions && data.dimensions.w && data.dimensions.h) {
      if (data.dimensions.w !== WORLD_WIDTH || data.dimensions.h !== WORLD_HEIGHT) {
        setupWorldMapDimensions(data.dimensions.w, data.dimensions.h);
      }
    }

    if (data.layers) {
      const geoUrl = data.layers.geologyUrl || data.url;
      if (geoUrl) {
        loadGeologyImage(geoUrl);
      }
      if (Array.isArray(data.layers.politicalRegions)) {
        wmState.layers.political.regions = data.layers.politicalRegions;
        renderPoliticalLayer();
      }
      if (Array.isArray(data.layers.religionRegions)) {
        wmState.layers.religion.regions = data.layers.religionRegions;
        renderReligionLayer();
      }
    } else if (data.url) {
      loadGeologyImage(data.url);
    }

    if (Array.isArray(data.pois)) {
      wmState.pois = data.pois;
      renderPoiLayer();
    }

    if (data.partyToken && !wmState.partyToken.isMoving) {
      if (typeof data.partyToken.x === 'number') wmState.partyToken.x = data.partyToken.x;
      if (typeof data.partyToken.y === 'number') wmState.partyToken.y = data.partyToken.y;
    }
  }

  // ==========================================================================
  // Вспомогательные функции (Геометрия и Уведомления)
  // ==========================================================================

  function computePolygonCentroid(pts) {
    if (!pts || pts.length === 0) return { x: 0, y: 0 };
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < pts.length; i++) {
      sx += pts[i].x;
      sy += pts[i].y;
    }
    return {
      x: Math.round(sx / pts.length),
      y: Math.round(sy / pts.length)
    };
  }

  function hexToRgba(hex, alpha) {
    if (!hex) return `rgba(217, 119, 6, ${alpha})`;
    const h = hex.replace('#', '');
    const r = parseInt(h.substring(0, 2), 16) || 0;
    const g = parseInt(h.substring(2, 4), 16) || 0;
    const b = parseInt(h.substring(4, 6), 16) || 0;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function showNotificationToast(msg) {
    let toast = document.getElementById('vtt-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'vtt-toast';
      toast.className = 'vtt-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.remove('hidden');
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.classList.remove('show');
      toast.classList.add('hidden');
    }, 2800);
  }

  // ==========================================================================
  // Инициализация при загрузке документа
  // ==========================================================================

  function initDefaultData() {
    // Начальные регионы для демонстрации красоты
    wmState.layers.political.regions = [
      {
        id: 'reg_eldoria',
        name: 'Королевство Элдория',
        color: '#d97706',
        polygonPoints: [
          { x: 600, y: 650 },
          { x: 1200, y: 620 },
          { x: 1350, y: 950 },
          { x: 1100, y: 1350 },
          { x: 550, y: 1100 }
        ]
      },
      {
        id: 'reg_north',
        name: 'Северные Пустоши',
        color: '#2563eb',
        polygonPoints: [
          { x: 1250, y: 350 },
          { x: 1950, y: 320 },
          { x: 2050, y: 750 },
          { x: 1400, y: 650 }
        ]
      }
    ];

    wmState.layers.religion.regions = [
      {
        id: 'rel_sun',
        name: 'Культ Солнечного Света',
        color: '#fbbf24',
        symbol: '☀️',
        polygonPoints: [
          { x: 650, y: 700 },
          { x: 1250, y: 680 },
          { x: 1150, y: 1150 },
          { x: 600, y: 1050 }
        ]
      },
      {
        id: 'rel_nature',
        name: 'Круг Древнего Леса',
        color: '#10b981',
        symbol: '🌿',
        polygonPoints: [
          { x: 1400, y: 900 },
          { x: 2100, y: 850 },
          { x: 2000, y: 1450 },
          { x: 1350, y: 1350 }
        ]
      }
    ];

    wmState.pois = [
      {
        id: 'poi_1',
        name: 'Цитадель Солнца',
        type: 'city',
        icon: '🏰',
        x: 920,
        y: 1040,
        description: 'Столица Королевства Элдория. Величественный белокаменный замок.',
        battlemapSeed: 'city_citadel'
      },
      {
        id: 'poi_2',
        name: 'Забытая пещера',
        type: 'cave',
        icon: '🕳️',
        x: 1450,
        y: 780,
        description: 'Опасный известняковый грот в ущелье. В глубине слышно эхо шагов.',
        battlemapSeed: 'cave_depths_49'
      },
      {
        id: 'poi_3',
        name: 'Деревня Озерный Край',
        type: 'village',
        icon: '🏘️',
        x: 1750,
        y: 1150,
        description: 'Мирное поселение рыбаков и звероловов на берегу зеркального озера.',
        battlemapSeed: 'village_lake'
      },
      {
        id: 'poi_4',
        name: 'Древние руины Архимага',
        type: 'ruins',
        icon: '⛩️',
        x: 1200,
        y: 1350,
        description: 'Остатки башни чародея, разрушенной в дни Великой Войны.',
        battlemapSeed: 'ruins_archmage'
      },
      {
        id: 'poi_5',
        name: 'Таверна «У Пьяного Дракона»',
        type: 'tavern',
        icon: '🍺',
        x: 1100,
        y: 920,
        description: 'Шумный трактир на перекрестке дорог. Здесь всегда свежее пиво и слухи.',
        battlemapSeed: 'tavern_dragon'
      }
    ];
  }

  function start() {
    initDomReferences();
    initDefaultData();
    setupWorldMapDimensions(WORLD_WIDTH, WORLD_HEIGHT);
    generateProceduralGeology(12345);
    renderAllLayers();
    bindEvents();
    setupSocketSync();
    engineLoop();

    // Загрузка карты по умолчанию
    loadGeologyImage('/maps/world_map_default.png');

    // Гидратация состояния из API комнаты (если комната уже указана в URL)
    const roomId = getRoomId();
    if (typeof fetch === 'function' && roomId && roomId !== 'default') {
      fetch(`/api/world-map/${roomId}`)
        .then(res => res.json())
        .then(data => {
          if (data && data.ok && data.worldMap) {
            applyWorldMapData(data.worldMap);
          }
        })
        .catch(() => {});
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }

  // Экспорт API в глобальный объект window
  window.WorldMapEngine = {
    state: wmState,
    setMode,
    setTool,
    openLassoWizard,
    openPoiModal,
    centerOnParty,
    generateProceduralGeology,
    loadGeologyImage,
    renderAllLayers
  };

})(window);
