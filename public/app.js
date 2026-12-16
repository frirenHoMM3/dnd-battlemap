// ==========================================================================
// D&D Battlemap VTT - Enhanced Client Engine
// ==========================================================================

const socket = io();
window.socket = socket;

// ---------------- Глобальное состояние ----------------
const state = {
  room: '',
  roomId: '',
  userRole: 'player', // 'dm' | 'player'
  joined: false,
  characterData: null,
  isDmOccupied: false,
  map: {
    url: '/presets/dungeon.svg',
    title: 'Подземелье Древних',
    gridSize: 50,
    gridColor: 'rgba(0, 0, 0, 0.35)',
    gridEnabled: true,
    snapToGrid: true,
    feetPerCell: 5
  },
  tokens: [],
  walls: [],
  objects: [],
  combat: {
    active: false,
    round: 1,
    turnIndex: 0,
    isPaused: false,
    pendingPlacement: null,
    order: []
  },
  tool: 'select', // 'select' | 'ruler' | 'cover' | 'weapon' | 'wall' | 'object' | 'ping'
  activeWeaponId: 'longsword',
  playerName: 'Игрок',
  playerColor: '#2563eb',
  collisionEnabled: true,
  theme: localStorage.getItem('vtt_theme') || 'dark',
  view: {
    x: 80,
    y: 80,
    scale: 1,
    minScale: 0.15,
    maxScale: 3.5
  },
  isPanning: false,
  panStart: { x: 0, y: 0 },
  draggingTokenId: null,
  dragOffset: { x: 0, y: 0 },
  tokenOriginalPos: { x: 0, y: 0 },
  tokenOriginalElev: 0,

  draggingObjectId: null,
  objDragOffset: { x: 0, y: 0 },

  ruler: {
    active: false,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0
  },

  coverRay: {
    active: false,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0,
    attackerName: 'Атакующий',
    targetName: 'Цель',
    lastResult: null
  },

  wallDrawing: {
    isDrawing: false,
    mode: 'line', // 'line' | 'edit' | 'freehand' | 'rect' | 'circle'
    snap: true,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0,
    points: []
  },

  wallVertexDrag: {
    active: false,
    pending: false,
    startTool: 'wall',
    startClientX: 0,
    startClientY: 0,
    origX: 0,
    origY: 0,
    currentX: 0,
    currentY: 0,
    targets: []
  },
  hoveredWallVertex: null,
  wallSnapTarget: null,

  inpaintSelection: {
    active: false,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0
  },

  pendingInpaintBox: {
    col: 0,
    row: 0,
    wCells: 5,
    hCells: 6
  },

  selectedTokenId: null,
  contextTokenId: null,
  contextObjectId: null,
  contextWallId: null,
  hoveredWallId: null,
  diceRollMode: 'normal', // 'normal' | 'adv' | 'dis'
  levels: [{ id: 'lvl-0', name: 'Земля (0 ft)', elevationFt: 0, heightFt: 10 }],
  blocks3d: [],
  activeElevationFt: 0,
  isolateLevel: true,
  viewingSceneId: 'scene-1',
  partySceneId: 'scene-1'
};
window.state = state;

window.setActiveElevationLevel = function (elevFt) {
  const snapped = Math.round((Number(elevFt) || 0) / 5) * 5;
  state.activeElevationFt = snapped;
  drawWalls();
  renderObjects();
  renderTokens();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
};

// ---------------- DOM Элементы ----------------
const viewport = document.getElementById('viewport');
const world = document.getElementById('world');
const bgCanvas = document.getElementById('bg-canvas');
const mapImg = document.getElementById('map-image');
const gridCanvas = document.getElementById('grid-canvas');
const wallsCanvas = document.getElementById('walls-canvas');
const effectsCanvas = document.getElementById('effects-canvas');
const tokensLayer = document.getElementById('tokens-layer');
const objectsLayer = document.getElementById('objects-layer');

const zoomLevelText = document.getElementById('zoom-level');
const gridStatusText = document.getElementById('grid-status');
const collisionStatusText = document.getElementById('collision-status');
const toolHintText = document.getElementById('tool-hint');

// Плавающий баннер укрытия
const coverBanner = document.getElementById('cover-banner');
const bannerCoverIcon = document.getElementById('banner-cover-icon');
const bannerCoverTitle = document.getElementById('banner-cover-title');
const bannerDistance = document.getElementById('banner-distance');
const bannerAcBonus = document.getElementById('banner-ac-bonus');
const bannerTotalAc = document.getElementById('banner-total-ac');
const bannerObstacleName = document.getElementById('banner-obstacle-name');
const bannerRollAttackBtn = document.getElementById('banner-roll-attack-btn');
const bannerCloseBtn = document.getElementById('banner-close-btn');

// Сайдбар стены
const wallsSummaryList = document.getElementById('walls-summary-list');
const wallsCountBadge = document.getElementById('walls-count-badge');

// Контекстное меню стены
const wallCtxMenu = document.getElementById('wall-context-menu');
const ctxWallTitle = document.getElementById('ctx-wall-title');
const ctxWallInfo = document.getElementById('ctx-wall-info');
const ctxWallDelete = document.getElementById('ctx-wall-delete');

// Контексты Canvas
const bgCtx = bgCanvas.getContext('2d');
const gridCtx = gridCanvas.getContext('2d');
const wallsCtx = wallsCanvas.getContext('2d');
const fxCtx = effectsCanvas.getContext('2d');

// ---------------- Инициализация темы ----------------
function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('vtt_theme', theme);
  const themeIcon = document.getElementById('theme-icon');
  if (themeIcon) {
    themeIcon.textContent = theme === 'light' ? '🌙' : '☀️';
  }
  // Перерисовываем фоны и сетку
  drawProceduralBackground();
  drawGrid();
  drawWalls();
}

document.getElementById('btn-theme-toggle').addEventListener('click', () => {
  applyTheme(state.theme === 'light' ? 'dark' : 'light');
});

applyTheme(state.theme);

// ---------------- Подключение Socket.io ----------------
// Предварительная инициализация фона и холста
setupCanvasDimensions(2200, 1600);
updateTransform();
loadMapImage(state.map.url);

socket.on('init_state', (roomData) => {
  if (roomData.map) state.map = { ...state.map, ...roomData.map };
  if (roomData.viewingSceneId || roomData.activeSceneId) {
    state.activeSceneId = roomData.viewingSceneId || roomData.activeSceneId;
    state.viewingSceneId = state.activeSceneId;
  }
  if (roomData.partySceneId) state.partySceneId = roomData.partySceneId;
  state.tokens = roomData.tokens || [];
  state.walls = roomData.walls || [];
  state.objects = roomData.objects || [];
  state.levels = Array.isArray(roomData.levels) && roomData.levels.length > 0
    ? roomData.levels
    : [{ id: 'lvl-0', name: 'Земля (0 ft)', elevationFt: 0, heightFt: 10 }];
  state.blocks3d = Array.isArray(roomData.blocks3d) ? roomData.blocks3d : [];
  if (roomData.combat) state.combat = roomData.combat;

  // Если ярус не входит в список новой сцены — переключаемся на ближайший или уровень игрока
  if (state.userRole === 'player') {
    const myTok = state.tokens.find((t) =>
      t.ownerSocketId === socket.id ||
      (t.isPlayerToken && t.name && state.playerName && t.name.trim().toLowerCase() === state.playerName.trim().toLowerCase())
    );
    if (myTok && myTok.elevationFt !== undefined) {
      state.activeElevationFt = Math.round((Number(myTok.elevationFt) || 0) / 5) * 5;
    } else if (!state.levels.some((l) => l.elevationFt === state.activeElevationFt)) {
      state.activeElevationFt = state.levels[0]?.elevationFt || 0;
    }
  } else if (!state.levels.some((l) => l.elevationFt === state.activeElevationFt)) {
    state.activeElevationFt = state.levels[0]?.elevationFt || 0;
  }

  setupCanvasDimensions(2200, 1600);
  loadMapImage(state.map.url);
  renderTokens();
  renderObjects();
  drawWalls();
  updateHud();
  renderCombatTracker();
  updateObjectsSummaryList();
  updateWallsSummaryList();
  updateTokensRosterList();
  if (window.Vtt3D) window.Vtt3D.requestSync();

  if (roomData.messages) {
    const msgListEl = document.getElementById('chat-messages');
    if (msgListEl && msgListEl.children.length === 0) {
      roomData.messages.forEach(addMessageToUi);
    }
  }
});

function setupCanvasDimensions(w, h) {
  bgCanvas.width = w;
  bgCanvas.height = h;
  gridCanvas.width = w;
  gridCanvas.height = h;
  wallsCanvas.width = w;
  wallsCanvas.height = h;
  effectsCanvas.width = w;
  effectsCanvas.height = h;
  const drawingsCvs = document.getElementById('drawings-canvas');
  if (drawingsCvs) {
    drawingsCvs.width = w;
    drawingsCvs.height = h;
  }
  const lightingCvs = document.getElementById('lighting-canvas');
  if (lightingCvs) {
    lightingCvs.width = w;
    lightingCvs.height = h;
  }

  world.style.width = `${w}px`;
  world.style.height = `${h}px`;

  drawProceduralBackground();
  drawGrid();
  drawWalls();
  if (window.VttDrawFx) window.VttDrawFx.renderDrawings();
  if (window.VttLighting) window.VttLighting.requestRender();
}

// ---------------- Процедурный красивый фон ----------------
function drawProceduralBackground() {
  const w = bgCanvas.width;
  const h = bgCanvas.height;
  const isLight = state.theme === 'light';

  // Фоновый градиент стола/пергамента
  const grad = bgCtx.createRadialGradient(w / 2, h / 2, 100, w / 2, h / 2, Math.max(w, h) * 0.7);
  if (isLight) {
    grad.addColorStop(0, '#f8fafc');
    grad.addColorStop(1, '#e2e8f0');
  } else {
    grad.addColorStop(0, '#1e293b');
    grad.addColorStop(1, '#090b10');
  }

  bgCtx.fillStyle = grad;
  bgCtx.fillRect(0, 0, w, h);

  // Текстурные каменные плиты
  bgCtx.strokeStyle = isLight ? 'rgba(203, 213, 225, 0.4)' : 'rgba(255, 255, 255, 0.04)';
  bgCtx.lineWidth = 1;

  const gs = state.map.gridSize;
  for (let x = 0; x < w; x += gs * 2) {
    for (let y = 0; y < h; y += gs * 2) {
      bgCtx.strokeRect(x, y, gs * 2, gs * 2);
    }
  }

  // Декоративная рамка стола
  bgCtx.strokeStyle = isLight ? '#cbd5e1' : '#334155';
  bgCtx.lineWidth = 6;
  bgCtx.strokeRect(3, 3, w - 6, h - 6);
}

// ---------------- Отрисовка Карты и Сетки ----------------
function loadMapImage(url) {
  if (!url) return;
  mapImg.src = url;
  mapImg.onload = () => {
    const w = mapImg.naturalWidth || 2000;
    const h = mapImg.naturalHeight || 1500;
    setupCanvasDimensions(w, h);
  };
  mapImg.onerror = () => {
    console.warn('Не удалось загрузить изображение карты, используется процедурный боевой мат.');
    setupCanvasDimensions(2200, 1600);
  };
}

function drawGrid() {
  gridCtx.clearRect(0, 0, gridCanvas.width, gridCanvas.height);
  if (!state.map.gridEnabled) return;

  const gs = state.map.gridSize;
  const w = gridCanvas.width;
  const h = gridCanvas.height;

  gridCtx.beginPath();
  gridCtx.strokeStyle = state.map.gridColor || (state.theme === 'light' ? 'rgba(0, 0, 0, 0.3)' : 'rgba(255, 255, 255, 0.25)');
  gridCtx.lineWidth = 1;

  for (let x = 0; x <= w; x += gs) {
    gridCtx.moveTo(x, 0);
    gridCtx.lineTo(x, h);
  }
  for (let y = 0; y <= h; y += gs) {
    gridCtx.moveTo(0, y);
    gridCtx.lineTo(w, y);
  }
  gridCtx.stroke();

  // Отметки перекрестий для максимальной читаемости
  gridCtx.fillStyle = state.map.gridColor || (state.theme === 'light' ? 'rgba(0, 0, 0, 0.4)' : 'rgba(255, 255, 255, 0.3)');
  for (let x = gs; x < w; x += gs) {
    for (let y = gs; y < h; y += gs) {
      gridCtx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  }
}

// ---------------- Отрисовка пола выбранного яруса (с вырезами под лестницы) ----------------
function drawActiveLevelFloorOn2D() {
  const activeElev = Number(state.activeElevationFt) || 0;
  if (activeElev === 0) return;
  const lvl = (state.levels || []).find((l) => l.elevationFt === activeElev);
  if (!lvl || !lvl.hasFloor) return;

  const w = wallsCanvas.width;
  const h = wallsCanvas.height;
  const stairsOpenings = (state.blocks3d || []).filter((b) => {
    if (b.type !== 'stairs') return false;
    const bBase = Number(b.zFt) || 0;
    const bTop = bBase + Math.max(5, Number(b.hFt) || 10);
    return bBase < activeElev && bTop >= activeElev;
  });

  wallsCtx.save();
  wallsCtx.beginPath();
  wallsCtx.rect(0, 0, w, h);

  // Вырезаем проёмы над лестницами (для rule 'evenodd')
  for (const b of stairsOpenings) {
    const hw = Math.max(20, Number(b.wPx) || 100) / 2;
    const hd = Math.max(20, Number(b.dPx) || 100) / 2;
    const rot = -(Number(b.rotY) || 0);
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const pts = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([lx, ly]) => ({
      x: b.x + lx * cos - ly * sin,
      y: b.y + lx * sin + ly * cos
    }));
    wallsCtx.moveTo(pts[0].x, pts[0].y);
    wallsCtx.lineTo(pts[1].x, pts[1].y);
    wallsCtx.lineTo(pts[2].x, pts[2].y);
    wallsCtx.lineTo(pts[3].x, pts[3].y);
    wallsCtx.closePath();
  }

  wallsCtx.fillStyle = activeElev > 0 ? 'rgba(180, 120, 48, 0.22)' : 'rgba(99, 102, 241, 0.2)';
  wallsCtx.fill('evenodd');

  // Контур проёмов над лестницами
  for (const b of stairsOpenings) {
    const hw = Math.max(20, Number(b.wPx) || 100) / 2;
    const hd = Math.max(20, Number(b.dPx) || 100) / 2;
    wallsCtx.save();
    wallsCtx.translate(b.x, b.y);
    wallsCtx.rotate(-(Number(b.rotY) || 0));
    wallsCtx.strokeStyle = '#fbbf24';
    wallsCtx.lineWidth = 2;
    wallsCtx.setLineDash([5, 4]);
    wallsCtx.strokeRect(-hw, -hd, hw * 2, hd * 2);
    wallsCtx.restore();
  }
  wallsCtx.restore();
}

// ---------------- Отрисовка 3D-блоков и лестниц на 2D-карте ----------------
function drawBlocks3dOn2D() {
  drawActiveLevelFloorOn2D();
  const blocks = state.blocks3d || [];
  if (blocks.length === 0) return;

  const activeElev = Number(state.activeElevationFt) || 0;
  for (const b of blocks) {
    const bBase = Number(b.zFt) || 0;
    const bH = Math.max(5, Number(b.hFt) || 10);
    const bTop = bBase + bH;
    const isConnector = b.type === 'stairs' || b.type === 'platform';
    const onLevel = isConnector
      ? (bBase <= activeElev && bTop >= activeElev)
      : (bBase <= activeElev && bTop > activeElev);
    const alpha = onLevel ? 0.9 : (state.isolateLevel ? 0.2 : 0.65);

    const wPx = Math.max(20, Number(b.wPx) || 100);
    const dPx = Math.max(20, Number(b.dPx) || 100);
    const hw = wPx / 2;
    const hd = dPx / 2;
    const rot = -(Number(b.rotY) || 0);

    wallsCtx.save();
    wallsCtx.translate(b.x, b.y);
    wallsCtx.rotate(rot);
    wallsCtx.globalAlpha = alpha;

    if (b.type === 'stairs') {
      // Лестница: корпус + чёткие ступеньки + стрелка подъёма ▲
      wallsCtx.fillStyle = 'rgba(120, 53, 15, 0.85)';
      wallsCtx.fillRect(-hw, -hd, wPx, dPx);
      wallsCtx.strokeStyle = '#fbbf24';
      wallsCtx.lineWidth = 2;
      wallsCtx.strokeRect(-hw, -hd, wPx, dPx);

      const steps = Math.max(4, Math.round(dPx / 18));
      wallsCtx.strokeStyle = '#fde68a';
      wallsCtx.lineWidth = 1.5;
      for (let i = 1; i < steps; i++) {
        const sy = -hd + (i / steps) * dPx;
        wallsCtx.beginPath();
        wallsCtx.moveTo(-hw + 3, sy);
        wallsCtx.lineTo(hw - 3, sy);
        wallsCtx.stroke();
      }

      // Стрелка направления вверх (от -hd к +hd, как в 3D-модели)
      wallsCtx.strokeStyle = '#fef08a';
      wallsCtx.lineWidth = 2.5;
      wallsCtx.beginPath();
      wallsCtx.moveTo(0, -hd + 8);
      wallsCtx.lineTo(0, hd - 8);
      wallsCtx.moveTo(-8, hd - 16);
      wallsCtx.lineTo(0, hd - 8);
      wallsCtx.lineTo(8, hd - 16);
      wallsCtx.stroke();
    } else if (b.type === 'pillar') {
      const rad = Math.min(hw, hd);
      wallsCtx.beginPath();
      wallsCtx.arc(0, 0, rad, 0, Math.PI * 2);
      wallsCtx.fillStyle = b.color || '#475569';
      wallsCtx.fill();
      wallsCtx.lineWidth = 2.5;
      wallsCtx.strokeStyle = '#cbd5e1';
      wallsCtx.stroke();
    } else {
      wallsCtx.fillStyle = b.color || (b.type === 'platform' ? '#92400e' : '#64748b');
      wallsCtx.fillRect(-hw, -hd, wPx, dPx);
      wallsCtx.lineWidth = b.type === 'platform' ? 2.5 : 2;
      wallsCtx.strokeStyle = b.type === 'platform' ? '#f59e0b' : '#cbd5e1';
      wallsCtx.strokeRect(-hw, -hd, wPx, dPx);
    }

    // Подпись типа и диапазона высоты (например +0→+10 ft)
    const zLabel = `${bBase > 0 ? '+' : ''}${bBase}→${bTop > 0 ? '+' : ''}${bTop}ft`;
    const icon = b.type === 'stairs' ? '🪜 ' : b.type === 'pillar' ? '🏛️ ' : b.type === 'platform' ? '🟫 ' : '📦 ';
    wallsCtx.rotate(-rot);
    wallsCtx.font = 'bold 11px Inter, sans-serif';
    wallsCtx.textAlign = 'center';
    wallsCtx.textBaseline = 'middle';
    wallsCtx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    const lblText = `${icon}${zLabel}`;
    const tw = wallsCtx.measureText(lblText).width;
    wallsCtx.fillRect(-tw / 2 - 5, -9, tw + 10, 18);
    wallsCtx.fillStyle = b.type === 'stairs' ? '#fde68a' : '#f8fafc';
    wallsCtx.fillText(lblText, 0, 0);
    wallsCtx.restore();
  }
}

// ---------------- Отрисовка Стен (Walls) ----------------
function drawWalls() {
  wallsCtx.clearRect(0, 0, wallsCanvas.width, wallsCanvas.height);

  drawBlocks3dOn2D();

  state.walls.forEach((wall) => {
    const isHovered = wall.id === state.hoveredWallId;
    const wElev = Number(wall.elevationFt) || 0;
    const wTop = wElev + (Number(wall.heightFt) || 10);
    const activeElev = Number(state.activeElevationFt) || 0;
    const isOtherLevel = state.isolateLevel && !(wElev <= activeElev && wTop > activeElev);

    wallsCtx.save();
    if (isOtherLevel) {
      wallsCtx.globalAlpha = 0.2;
      wallsCtx.setLineDash([6, 6]);
    }

    // Внешняя тень/каменная граница
    wallsCtx.beginPath();
    wallsCtx.strokeStyle = isHovered ? 'rgba(239, 68, 68, 0.95)' : 'rgba(15, 23, 42, 0.9)';
    wallsCtx.lineWidth = isHovered ? 11 : 8;
    wallsCtx.lineCap = 'round';
    wallsCtx.moveTo(wall.x1, wall.y1);
    wallsCtx.lineTo(wall.x2, wall.y2);
    wallsCtx.stroke();

    // Внутренняя кладка стены
    wallsCtx.beginPath();
    wallsCtx.strokeStyle = isHovered ? '#f87171' : '#475569';
    wallsCtx.lineWidth = isHovered ? 5 : 4;
    wallsCtx.lineCap = 'round';
    wallsCtx.moveTo(wall.x1, wall.y1);
    wallsCtx.lineTo(wall.x2, wall.y2);
    wallsCtx.stroke();

    // Заклёпки / узлы на концах
    wallsCtx.fillStyle = isHovered ? '#ef4444' : '#d97706';
    wallsCtx.beginPath();
    wallsCtx.arc(wall.x1, wall.y1, 4, 0, Math.PI * 2);
    wallsCtx.arc(wall.x2, wall.y2, 4, 0, Math.PI * 2);
    wallsCtx.fill();

    wallsCtx.restore();

    // Бейдж разрушения / удаления стены по центру
    if (isHovered) {
      const midX = (wall.x1 + wall.x2) / 2;
      const midY = (wall.y1 + wall.y2) / 2;

      wallsCtx.beginPath();
      wallsCtx.fillStyle = '#dc2626';
      wallsCtx.arc(midX, midY, 11, 0, Math.PI * 2);
      wallsCtx.fill();
      wallsCtx.strokeStyle = '#ffffff';
      wallsCtx.lineWidth = 2;
      wallsCtx.stroke();

      wallsCtx.fillStyle = '#ffffff';
      wallsCtx.font = 'bold 12px sans-serif';
      wallsCtx.textAlign = 'center';
      wallsCtx.textBaseline = 'middle';
      wallsCtx.fillText('✕', midX, midY);
    }
  });

  // Если активен инструмент стен, подсвечиваем узлы
  if (state.tool === 'wall') {
    state.walls.forEach((wall) => {
      wallsCtx.strokeStyle = '#ef4444';
      wallsCtx.lineWidth = 1;
      wallsCtx.strokeRect(wall.x1 - 6, wall.y1 - 6, 12, 12);
      wallsCtx.strokeRect(wall.x2 - 6, wall.y2 - 6, 12, 12);
    });
  }

  // Подсветка угла стены при наведении Мастера (доступно в режимах 'wall' и 'select')
  if (state.userRole === 'dm' && state.hoveredWallVertex && (state.tool === 'wall' || state.tool === 'select')) {
    const hv = state.hoveredWallVertex;
    wallsCtx.save();
    wallsCtx.beginPath();
    wallsCtx.arc(hv.x, hv.y, 7, 0, Math.PI * 2);
    wallsCtx.fillStyle = '#fbbf24';
    wallsCtx.fill();
    wallsCtx.lineWidth = 2;
    wallsCtx.strokeStyle = '#ffffff';
    wallsCtx.stroke();
    wallsCtx.strokeStyle = '#f59e0b';
    wallsCtx.lineWidth = 1.5;
    wallsCtx.strokeRect(hv.x - 9, hv.y - 9, 18, 18);
    wallsCtx.restore();
  }

  // Индикатор магнитного слияния угла с существующей точкой стены
  if (state.wallVertexDrag.active && state.wallSnapTarget) {
    const st = state.wallSnapTarget;
    wallsCtx.save();
    wallsCtx.beginPath();
    wallsCtx.arc(st.x, st.y, 11, 0, Math.PI * 2);
    wallsCtx.strokeStyle = '#22c55e';
    wallsCtx.lineWidth = 2.5;
    wallsCtx.stroke();
    wallsCtx.restore();
  }
}
window.drawWalls = drawWalls;

// ---------------- Pan & Zoom Холста ----------------
function updateTransform() {
  world.style.transform = `translate(${state.view.x}px, ${state.view.y}px) scale(${state.view.scale})`;
  zoomLevelText.textContent = `${Math.round(state.view.scale * 100)}%`;
}

viewport.addEventListener('wheel', (e) => {
  e.preventDefault();
  const zoomFactor = e.deltaY < 0 ? 1.12 : 0.89;
  const newScale = Math.min(Math.max(state.view.scale * zoomFactor, state.view.minScale), state.view.maxScale);

  if (newScale === state.view.scale) return;

  const rect = viewport.getBoundingClientRect();
  const mouseX = e.clientX - rect.left;
  const mouseY = e.clientY - rect.top;

  state.view.x = mouseX - (mouseX - state.view.x) * (newScale / state.view.scale);
  state.view.y = mouseY - (mouseY - state.view.y) * (newScale / state.view.scale);
  state.view.scale = newScale;

  updateTransform();
}, { passive: false });

function screenToWorld(clientX, clientY) {
  const wRect = world.getBoundingClientRect();
  return {
    x: (clientX - wRect.left) / state.view.scale,
    y: (clientY - wRect.top) / state.view.scale
  };
}

function snapToGridPoint(x, y) {
  const gs = state.map.gridSize;
  return {
    x: Math.round(x / gs) * gs,
    y: Math.round(y / gs) * gs
  };
}

function getWallVertexSnapRadius() {
  return Math.min(24, Math.max(12, 14 / (state.view.scale || 1)));
}

function findNearestWallVertex(x, y, maxDist = getWallVertexSnapRadius(), excludeTargets = null) {
  let best = null;
  let minDist = maxDist;
  for (const wall of state.walls) {
    const ends = [
      { end: '1', vx: wall.x1, vy: wall.y1 },
      { end: '2', vx: wall.x2, vy: wall.y2 }
    ];
    for (const item of ends) {
      if (excludeTargets && excludeTargets.some((t) => t.wallId === wall.id && t.end === item.end)) {
        continue;
      }
      const d = Math.hypot(x - item.vx, y - item.vy);
      if (d <= minDist) {
        minDist = d;
        best = { x: item.vx, y: item.vy, dist: d };
      }
    }
  }
  return best;
}

function findWallVertexCluster(x, y, maxDist = getWallVertexSnapRadius()) {
  const nearest = findNearestWallVertex(x, y, maxDist, null);
  if (!nearest) return null;
  const matches = [];
  for (const wall of state.walls) {
    if (Math.hypot(wall.x1 - nearest.x, wall.y1 - nearest.y) <= 1.5) {
      matches.push({ wallId: wall.id, end: '1', origX: wall.x1, origY: wall.y1 });
    }
    if (Math.hypot(wall.x2 - nearest.x, wall.y2 - nearest.y) <= 1.5) {
      matches.push({ wallId: wall.id, end: '2', origX: wall.x2, origY: wall.y2 });
    }
  }
  return { x: nearest.x, y: nearest.y, dist: nearest.dist, matches };
}

function resolveWallPoint(x, y, { allowGridSnap = true, excludeTargets = null } = {}) {
  const nearVertex = findNearestWallVertex(x, y, getWallVertexSnapRadius(), excludeTargets);
  if (nearVertex) {
    return { x: nearVertex.x, y: nearVertex.y, snappedToVertex: true };
  }
  if (allowGridSnap && state.wallDrawing.snap && state.map.snapToGrid) {
    const snapped = snapToGridPoint(x, y);
    return { x: snapped.x, y: snapped.y, snappedToVertex: false };
  }
  return { x: Math.round(x), y: Math.round(y), snappedToVertex: false };
}

// ---------------- Обработка Мыши на Холсте ----------------
viewport.addEventListener('mousedown', (e) => {
  hideContextMenus();

  const worldPos = screenToWorld(e.clientX, e.clientY);

  // Правая кнопка мыши: проверка клика по стене (контекстное меню разрушения — только для Мастера)
  if (e.button === 2 && state.userRole === 'dm') {
    const clickedWall = findWallNear(worldPos.x, worldPos.y, 16);
    if (clickedWall) {
      e.preventDefault();
      e.stopPropagation();
      showWallContextMenu(e.clientX, e.clientY, clickedWall.id);
      return;
    }
  }

  // Панорамирование (Средняя кнопка, Правая кнопка или Пробел)
  if (e.button === 1 || e.button === 2 || e.spaceKey) {
    e.preventDefault();
    startPan(e.clientX, e.clientY);
    return;
  }

  // Левая кнопка мыши
  if (e.button === 0) {
    // В режиме стен: если кликнули по бейджу [✕] в центре стены или с зажатым Alt — удаляем стену (только DM)
    if (state.tool === 'wall' && state.userRole === 'dm' && !state.wallDrawing.isDrawing) {
      const clickedWall = findWallNear(worldPos.x, worldPos.y, 14);
      const vertexHit = findWallVertexCluster(worldPos.x, worldPos.y, getWallVertexSnapRadius());
      if (clickedWall) {
        const midX = (clickedWall.x1 + clickedWall.x2) / 2;
        const midY = (clickedWall.y1 + clickedWall.y2) / 2;
        const distToMid = Math.hypot(worldPos.x - midX, worldPos.y - midY);
        const preferVertex = vertexHit && !e.altKey && (vertexHit.dist <= 10 || vertexHit.dist < distToMid);
        if (!preferVertex && (distToMid <= 16 || e.altKey)) {
          socket.emit('wall_delete', clickedWall.id);
          state.hoveredWallId = null;
          drawWalls();
          return;
        }
      }
    }

    // 1. Инструмент: Линейка
    if (state.tool === 'ruler') {
      state.ruler.active = true;
      state.ruler.startX = worldPos.x;
      state.ruler.startY = worldPos.y;
      state.ruler.currentX = worldPos.x;
      state.ruler.currentY = worldPos.y;
      return;
    }

    // 2. Инструмент: Атака оружием / Луч укрытия
    if (state.tool === 'cover' || state.tool === 'weapon') {
      state.coverRay.active = true;
      const attacker = findTokenNear(worldPos.x, worldPos.y);
      let startX = worldPos.x;
      let startY = worldPos.y;

      if (attacker) {
        const sz = ((attacker.size || 1) * state.map.gridSize) / 2;
        startX = attacker.x + sz;
        startY = attacker.y + sz;
        state.coverRay.attackerToken = attacker;
        state.coverRay.attackerName = attacker.name;
      } else {
        const snapped = state.map.snapToGrid ? snapToGridPoint(worldPos.x, worldPos.y) : worldPos;
        startX = snapped.x;
        startY = snapped.y;
        state.coverRay.attackerToken = null;
        state.coverRay.attackerName = state.playerName || 'Герой';
      }

      state.coverRay.startX = startX;
      state.coverRay.startY = startY;
      state.coverRay.currentX = startX;
      state.coverRay.currentY = startY;
      state.coverRay.isCancelled = false;
      return;
    }

    // 3. Инструмент: Постройка и редактирование углов стен (только Мастер)
    if (state.tool === 'wall') {
      if (state.userRole !== 'dm') {
        showToast('⛔ Управлять стенами может только Мастер!', 'warning');
        setTool('select');
        return;
      }
      const mode = state.wallDrawing.mode || 'line';

      if (!state.wallDrawing.isDrawing) {
        const vertexHit = findWallVertexCluster(worldPos.x, worldPos.y, getWallVertexSnapRadius());
        if (mode === 'edit') {
          if (vertexHit) {
            state.wallVertexDrag = {
              active: true,
              pending: false,
              startTool: 'wall',
              startClientX: e.clientX,
              startClientY: e.clientY,
              origX: vertexHit.x,
              origY: vertexHit.y,
              currentX: vertexHit.x,
              currentY: vertexHit.y,
              targets: vertexHit.matches
            };
            viewport.classList.add('grabbing');
          }
          return;
        }
        if (mode === 'line' && vertexHit) {
          state.wallVertexDrag = {
            active: false,
            pending: true,
            startTool: 'wall',
            startClientX: e.clientX,
            startClientY: e.clientY,
            origX: vertexHit.x,
            origY: vertexHit.y,
            currentX: vertexHit.x,
            currentY: vertexHit.y,
            targets: vertexHit.matches
          };
          return;
        }
      }

      const pt = resolveWallPoint(worldPos.x, worldPos.y, { allowGridSnap: mode !== 'freehand' });

      if (mode === 'line') {
        if (!state.wallDrawing.isDrawing) {
          state.wallDrawing.isDrawing = true;
          state.wallDrawing.startX = pt.x;
          state.wallDrawing.startY = pt.y;
          state.wallDrawing.currentX = pt.x;
          state.wallDrawing.currentY = pt.y;
          state.wallSnapTarget = pt.snappedToVertex ? { x: pt.x, y: pt.y } : null;
          drawWallPreview();
        } else {
          const dx = pt.x - state.wallDrawing.startX;
          const dy = pt.y - state.wallDrawing.startY;
          if (Math.hypot(dx, dy) > 4) {
            socket.emit('wall_create', {
              x1: state.wallDrawing.startX,
              y1: state.wallDrawing.startY,
              x2: pt.x,
              y2: pt.y,
              elevationFt: state.activeElevationFt || 0,
              heightFt: 10,
              coverType: 'total'
            });
          }
          state.wallDrawing.isDrawing = false;
          state.wallSnapTarget = null;
          clearEffectsCanvas();
        }
      } else {
        state.wallDrawing.isDrawing = true;
        state.wallDrawing.startX = pt.x;
        state.wallDrawing.startY = pt.y;
        state.wallDrawing.currentX = pt.x;
        state.wallDrawing.currentY = pt.y;
        state.wallSnapTarget = pt.snappedToVertex ? { x: pt.x, y: pt.y } : null;
        state.wallDrawing.points = mode === 'freehand' ? [{ x: pt.x, y: pt.y }] : [];
        drawWallPreview();
      }
      return;
    }

    // 4. Инструмент: Пинг
    if (state.tool === 'ping') {
      triggerPing(worldPos.x, worldPos.y, state.playerColor, true);
      return;
    }

    // 5. Инструмент: Мебель / Размещение преграды кликом
    if (state.tool === 'object') {
      const pt = state.map.snapToGrid ? snapToGridPoint(worldPos.x, worldPos.y) : worldPos;
      socket.emit('object_create', {
        name: 'Деревянная баррикада',
        x: pt.x,
        y: pt.y,
        elevationFt: state.activeElevationFt || 0,
        heightFt: 5,
        wCells: 2,
        hCells: 1,
        width: state.map.gridSize * 2,
        height: state.map.gridSize,
        coverType: 'half',
        color: '#854d0e',
        icon: '🛡️'
      });
      setTool('select');
      return;
    }

    // 6. Инструмент: Достроить область (Inpainting)
    if (state.tool === 'inpaint') {
      const gs = state.map.gridSize || 50;
      const snappedX = Math.floor(worldPos.x / gs) * gs;
      const snappedY = Math.floor(worldPos.y / gs) * gs;
      state.inpaintSelection.active = true;
      state.inpaintSelection.startX = snappedX;
      state.inpaintSelection.startY = snappedY;
      state.inpaintSelection.currentX = snappedX + gs * 5;
      state.inpaintSelection.currentY = snappedY + gs * 6;
      drawInpaintSelectionPreview();
      return;
    }

    // 7. Инструмент: Рисование / AoE фигуры / FX эффекты
    if (window.VttDrawFx && window.VttDrawFx.handleMouseDown(e, worldPos)) {
      return;
    }

    // Клик на свободное поле в режиме 'select': сначала проверяем угол стены для ДМ, иначе панорамирование
    const drawingsCvs = document.getElementById('drawings-canvas');
    const lightingCvs = document.getElementById('lighting-canvas');
    if (e.target === viewport || e.target === mapImg || e.target === gridCanvas || e.target === wallsCanvas || e.target === bgCanvas || e.target === effectsCanvas || e.target === drawingsCvs || e.target === lightingCvs) {
      if (state.tool === 'select' && state.userRole === 'dm') {
        const vertexHit = findWallVertexCluster(worldPos.x, worldPos.y, getWallVertexSnapRadius());
        if (vertexHit) {
          state.wallVertexDrag = {
            active: true,
            pending: false,
            startTool: 'select',
            startClientX: e.clientX,
            startClientY: e.clientY,
            origX: vertexHit.x,
            origY: vertexHit.y,
            currentX: vertexHit.x,
            currentY: vertexHit.y,
            targets: vertexHit.matches
          };
          viewport.classList.add('grabbing');
          return;
        }
      }
      startPan(e.clientX, e.clientY);
    }
  }
});

viewport.addEventListener('contextmenu', (e) => {
  if (state.userRole !== 'dm') return;
  const worldPos = screenToWorld(e.clientX, e.clientY);
  const clickedWall = findWallNear(worldPos.x, worldPos.y, 16);
  if (clickedWall) {
    e.preventDefault();
    e.stopPropagation();
    showWallContextMenu(e.clientX, e.clientY, clickedWall.id);
  }
});

window.addEventListener('mousemove', (e) => {
  if (state.isPanning) {
    state.view.x = e.clientX - state.panStart.x;
    state.view.y = e.clientY - state.panStart.y;
    updateTransform();
    return;
  }

  const worldPos = screenToWorld(e.clientX, e.clientY);

  // Отрисовка Линейки
  if (state.ruler.active) {
    state.ruler.currentX = worldPos.x;
    state.ruler.currentY = worldPos.y;
    drawRuler();
    return;
  }

  // Отрисовка Луча укрытия (Cover Raycast)
  if (state.coverRay.active) {
    state.coverRay.currentX = worldPos.x;
    state.coverRay.currentY = worldPos.y;
    drawCoverRay();
    return;
  }

  // Перетаскивание угла (вершины) стены Мастером
  if (state.wallVertexDrag.pending || state.wallVertexDrag.active) {
    const vd = state.wallVertexDrag;
    if (vd.pending) {
      if (Math.hypot(e.clientX - vd.startClientX, e.clientY - vd.startClientY) < 5) {
        return;
      }
      vd.pending = false;
      vd.active = true;
      viewport.classList.add('grabbing');
    }

    const pt = resolveWallPoint(worldPos.x, worldPos.y, {
      allowGridSnap: !e.altKey,
      excludeTargets: vd.targets
    });
    vd.currentX = pt.x;
    vd.currentY = pt.y;
    state.wallSnapTarget = pt.snappedToVertex ? { x: pt.x, y: pt.y } : null;
    state.hoveredWallVertex = { x: pt.x, y: pt.y, matches: vd.targets };

    for (const t of vd.targets) {
      const wall = state.walls.find((w) => w.id === t.wallId);
      if (!wall) continue;
      if (t.end === '1') {
        wall.x1 = pt.x;
        wall.y1 = pt.y;
      } else {
        wall.x2 = pt.x;
        wall.y2 = pt.y;
      }
    }
    drawWalls();
    if (window.VttLighting) window.VttLighting.requestRender();
    return;
  }

  // Отрисовка превью стены
  if (state.wallDrawing.isDrawing) {
    const mode = state.wallDrawing.mode || 'line';
    const pt = resolveWallPoint(worldPos.x, worldPos.y, { allowGridSnap: mode !== 'freehand' });
    state.wallDrawing.currentX = pt.x;
    state.wallDrawing.currentY = pt.y;
    state.wallSnapTarget = pt.snappedToVertex ? { x: pt.x, y: pt.y } : null;
    if (mode === 'freehand') {
      const pts = state.wallDrawing.points;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 26) {
        pts.push({ x: pt.x, y: pt.y });
      }
    }
    drawWallPreview();
    return;
  }

  // Отрисовка рамки выделения области (Inpainting selection)
  if (state.inpaintSelection.active) {
    const gs = state.map.gridSize || 50;
    state.inpaintSelection.currentX = Math.round(worldPos.x / gs) * gs;
    state.inpaintSelection.currentY = Math.round(worldPos.y / gs) * gs;
    drawInpaintSelectionPreview();
    return;
  }

  // Отрисовка превью рисования / AoE фигуры
  if (window.VttDrawFx && window.VttDrawFx.handleMouseMove(worldPos)) {
    return;
  }

  // Перетаскивание токена с пунктирным маршрутом (толщиной в полклетки) и проверкой коллизий
  if (state.draggingTokenId) {
    let targetX = worldPos.x - state.dragOffset.x;
    let targetY = worldPos.y - state.dragOffset.y;

    if (state.map.snapToGrid) {
      const gs = state.map.gridSize;
      targetX = Math.round(targetX / gs) * gs;
      targetY = Math.round(targetY / gs) * gs;
    }

    const token = state.tokens.find((t) => t.id === state.draggingTokenId);
    if (token) {
      if (targetX === token.x && targetY === token.y) {
        return;
      }

      const isCombatActiveNow = state.combat && state.combat.active && !state.combat.isPaused;
      const dmBypassAll = state.userRole === 'dm' && !isCombatActiveNow && e.altKey;
      const dmBypassWalls = state.userRole === 'dm' && !isCombatActiveNow;
      const tokenSizePx = (token.size || 1) * state.map.gridSize;
      const prevStepCenter = { x: token.x + tokenSizePx / 2, y: token.y + tokenSizePx / 2 };
      const origCenter = { x: state.tokenOriginalPos.x + tokenSizePx / 2, y: state.tokenOriginalPos.y + tokenSizePx / 2 };
      const newCenter = { x: targetX + tokenSizePx / 2, y: targetY + tokenSizePx / 2 };

      // Проверка столкновения со стенами (до начала боя или на паузе Мастер может переносить токены сквозь 2D-стены)
      if (state.collisionEnabled && !dmBypassWalls) {
        if (checkPathIntersectsWall(origCenter.x, origCenter.y, newCenter.x, newCenter.y, token.elevationFt || 0)) {
          flashCollisionWarning();
          return; // Блокируем перемещение сквозь стену!
        }
      }

      // Проверка коллизии 3D-объектов и лестниц (правильная сторона входа + средняя высота ступенек; Alt у DM обходит)
      if (state.collisionEnabled && !dmBypassAll) {
        const res3d = evaluate3dMovementAndStairs(
          prevStepCenter.x,
          prevStepCenter.y,
          newCenter.x,
          newCenter.y,
          token,
          Number(token.elevationFt) || 0
        );
        if (res3d.blocked) {
          flashCollisionWarning(res3d.reason);
          return;
        }
        if (res3d.nextElevationFt !== undefined && res3d.nextElevationFt !== (Number(token.elevationFt) || 0)) {
          token.elevationFt = res3d.nextElevationFt;
          updateTokenElevationBadge(token);
          if (window.Vtt3D) window.Vtt3D.requestSync();
        }
        if (res3d.fellNote) {
          flashCollisionWarning(res3d.fellNote, '#38bdf8');
        }
      }

      token.x = targetX;
      token.y = targetY;
      updateTokenDomPosition(token);

      // Расчет расстояния и оставшейся скорости существа
      const gs = state.map.gridSize;
      const fpc = state.map.feetPerCell || 5;
      const dxCells = Math.round(Math.abs(targetX - state.tokenOriginalPos.x) / gs);
      const dyCells = Math.round(Math.abs(targetY - state.tokenOriginalPos.y) / gs);
      const distCells = Math.max(dxCells, dyCells);
      const distFeet = distCells * fpc;

      const isCombatActive = state.combat && state.combat.active && !state.combat.isPaused;
      const combatant = isCombatActive ? state.combat.order?.find((c) => c.tokenId === token.id) : null;
      const remSpeed = combatant ? (combatant.remainingSpeed !== undefined ? combatant.remainingSpeed : combatant.speed) : (token.speed || 30);
      const maxSpeed = combatant ? (combatant.speed || 30) : (token.speed || 30);

      // Отрисовка пунктирного маршрута перемещения в полклетки толщиной
      drawDashedMovementPath(state.tokenOriginalPos.x, state.tokenOriginalPos.y, targetX, targetY, token, remSpeed, maxSpeed);

      // Трансляция движения ДМ-у
      emitThrottledDragPath(token.id, state.tokenOriginalPos.x, state.tokenOriginalPos.y, targetX, targetY, !!token.isPlayerToken, distFeet, remSpeed, maxSpeed);
    }
    return;
  }

  // Перетаскивание объекта мебели
  if (state.draggingObjectId) {
    let targetX = worldPos.x - state.objDragOffset.x;
    let targetY = worldPos.y - state.objDragOffset.y;
    const gs = state.map.gridSize || 50;

    const col = Math.round(targetX / gs);
    const row = Math.round(targetY / gs);
    const snappedX = col * gs;
    const snappedY = row * gs;

    const obj = state.objects.find((o) => o.id === state.draggingObjectId);
    if (obj) {
      obj.col = col;
      obj.row = row;
      obj.x = snappedX;
      obj.y = snappedY;
      updateObjectDomPosition(obj);
      socket.emit('object_move', { id: obj.id, x: snappedX, y: snappedY, col, row });
    }
    return;
  }

  // Подсветка стены и её углов при наведении курсора в режимах [W] или [V]
  if (state.tool === 'wall' || state.tool === 'select') {
    const nearWall = findWallNear(worldPos.x, worldPos.y, 14);
    const newHoveredId = nearWall ? nearWall.id : null;
    const canHoverVertex = state.userRole === 'dm' && !state.wallDrawing.isDrawing;
    const nearVertex = canHoverVertex ? findWallVertexCluster(worldPos.x, worldPos.y, getWallVertexSnapRadius()) : null;
    const prevVertex = state.hoveredWallVertex;
    const vertexChanged = (!!nearVertex !== !!prevVertex) ||
      (nearVertex && prevVertex && (nearVertex.x !== prevVertex.x || nearVertex.y !== prevVertex.y));

    if (newHoveredId !== state.hoveredWallId || vertexChanged) {
      state.hoveredWallId = newHoveredId;
      state.hoveredWallVertex = nearVertex;
      viewport.classList.toggle('wall-vertex-hover', !!nearVertex);
      drawWalls();
    }
  } else if (state.hoveredWallId || state.hoveredWallVertex) {
    state.hoveredWallId = null;
    state.hoveredWallVertex = null;
    viewport.classList.remove('wall-vertex-hover');
    drawWalls();
  }
});

window.addEventListener('mouseup', () => {
  if (state.isPanning) {
    state.isPanning = false;
    viewport.classList.remove('grabbing');
  }

  if (state.wallVertexDrag.pending) {
    const vd = state.wallVertexDrag;
    vd.pending = false;
    if (vd.startTool === 'wall' && (state.wallDrawing.mode || 'line') === 'line') {
      state.wallDrawing.isDrawing = true;
      state.wallDrawing.startX = vd.origX;
      state.wallDrawing.startY = vd.origY;
      state.wallDrawing.currentX = vd.origX;
      state.wallDrawing.currentY = vd.origY;
      state.wallSnapTarget = { x: vd.origX, y: vd.origY };
      drawWallPreview();
    }
    vd.targets = [];
  } else if (state.wallVertexDrag.active) {
    const vd = state.wallVertexDrag;
    vd.active = false;
    viewport.classList.remove('grabbing');

    const updates = [];
    const removeIds = [];
    for (const t of vd.targets) {
      const wall = state.walls.find((w) => w.id === t.wallId);
      if (!wall) continue;
      if (Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) < 4) {
        removeIds.push(wall.id);
      } else {
        updates.push({ id: wall.id, end: t.end, x: vd.currentX, y: vd.currentY });
      }
    }

    if (removeIds.length > 0) {
      const rmSet = new Set(removeIds);
      state.walls = state.walls.filter((w) => !rmSet.has(w.id));
    }

    const moved = vd.currentX !== vd.origX || vd.currentY !== vd.origY || removeIds.length > 0;
    if (moved && (updates.length > 0 || removeIds.length > 0)) {
      socket.emit('walls_vertex_move', { updates, removeIds });
    }

    vd.targets = [];
    state.wallSnapTarget = null;
    drawWalls();
    updateWallsSummaryList();
    if (window.VttLighting) window.VttLighting.requestRender();
  }

  if (state.ruler.active) {
    state.ruler.active = false;
    clearEffectsCanvas();
  }

  if (state.wallDrawing.isDrawing && state.wallDrawing.mode && state.wallDrawing.mode !== 'line') {
    const mode = state.wallDrawing.mode;
    const { startX, startY, currentX, currentY, points } = state.wallDrawing;
    state.wallDrawing.isDrawing = false;
    clearEffectsCanvas();

    const newWalls = [];
    if (mode === 'freehand' && Array.isArray(points) && points.length >= 2) {
      const lastIdx = points.length - 1;
      const endSnap = findNearestWallVertex(points[lastIdx].x, points[lastIdx].y, getWallVertexSnapRadius(), null);
      if (endSnap) {
        points[lastIdx] = { x: endSnap.x, y: endSnap.y };
      }
      for (let i = 1; i < points.length; i++) {
        if (Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y) >= 8) {
          newWalls.push({ x1: points[i - 1].x, y1: points[i - 1].y, x2: points[i].x, y2: points[i].y, coverType: 'total' });
        }
      }
    } else if (mode === 'rect') {
      const minX = Math.min(startX, currentX);
      const maxX = Math.max(startX, currentX);
      const minY = Math.min(startY, currentY);
      const maxY = Math.max(startY, currentY);
      if (maxX - minX >= 15 && maxY - minY >= 15) {
        newWalls.push(
          { x1: minX, y1: minY, x2: maxX, y2: minY, coverType: 'total' },
          { x1: maxX, y1: minY, x2: maxX, y2: maxY, coverType: 'total' },
          { x1: maxX, y1: maxY, x2: minX, y2: maxY, coverType: 'total' },
          { x1: minX, y1: maxY, x2: minX, y2: minY, coverType: 'total' }
        );
      }
    } else if (mode === 'circle') {
      const r = Math.hypot(currentX - startX, currentY - startY);
      if (r >= 20) {
        const segs = 16;
        for (let i = 0; i < segs; i++) {
          const a1 = (i / segs) * Math.PI * 2;
          const a2 = ((i + 1) / segs) * Math.PI * 2;
          newWalls.push({
            x1: Math.round(startX + Math.cos(a1) * r),
            y1: Math.round(startY + Math.sin(a1) * r),
            x2: Math.round(startX + Math.cos(a2) * r),
            y2: Math.round(startY + Math.sin(a2) * r),
            coverType: 'total'
          });
        }
      }
    }

    state.wallDrawing.points = [];
    state.wallSnapTarget = null;
    if (newWalls.length > 0) {
      const elev = state.activeElevationFt || 0;
      const stamped = newWalls.map((w) => ({ ...w, elevationFt: elev, heightFt: 10 }));
      socket.emit('walls_batch_create', { walls: stamped, replace: false });
    }
  }

  if (state.inpaintSelection.active) {
    state.inpaintSelection.active = false;
    clearEffectsCanvas();

    const gs = state.map.gridSize || 50;
    const minX = Math.min(state.inpaintSelection.startX, state.inpaintSelection.currentX);
    const maxX = Math.max(state.inpaintSelection.startX, state.inpaintSelection.currentX);
    const minY = Math.min(state.inpaintSelection.startY, state.inpaintSelection.currentY);
    const maxY = Math.max(state.inpaintSelection.startY, state.inpaintSelection.currentY);

    let wCells = Math.round((maxX - minX) / gs);
    let hCells = Math.round((maxY - minY) / gs);
    if (wCells < 2) wCells = 5;
    if (hCells < 2) hCells = 6;
    const col = Math.round(minX / gs);
    const row = Math.round(minY / gs);

    state.pendingInpaintBox = { col, row, wCells, hCells };
    openInpaintModal(col, row, wCells, hCells);
  }

  if (state.coverRay.active) {
    state.coverRay.active = false;
    clearEffectsCanvas();

    // Если курсор был в красной зоне — выстрел / атака ОТМЕНЯЕТСЯ при отпускании!
    if (state.coverRay.isCancelled) {
      const weapon = getActiveWeapon();
      const cancelReason = weapon.type === 'melee'
        ? `Атака отменена: цель вне квадрата досягаемости (${weapon.reach} ft)`
        : `Выстрел отменен: цель вне предельной дистанции оружия (${weapon.longRange} ft)`;
      showAttackCancelToast(cancelReason);
      state.coverRay.lastResult = null;
      return;
    }

    if (state.coverRay.lastResult) {
      showCoverBanner(state.coverRay.lastResult);
    }
  }

  if (state.draggingTokenId) {
    const token = state.tokens.find((t) => t.id === state.draggingTokenId);
    const tokenEl = document.querySelector(`[data-token-id="${state.draggingTokenId}"]`);
    if (tokenEl) tokenEl.classList.remove('dragging');

    // Пунктирная линия маршрута сразу пропадает, как только движение подтверждено!
    clearEffectsCanvas();
    socket.emit('token_drag_end', { tokenId: state.draggingTokenId });

    if (token) {
      const gs = state.map.gridSize;
      const fpc = state.map.feetPerCell || 5;
      const dxCells = Math.round(Math.abs(token.x - state.tokenOriginalPos.x) / gs);
      const dyCells = Math.round(Math.abs(token.y - state.tokenOriginalPos.y) / gs);
      const distCells = Math.max(dxCells, dyCells);
      const distFeet = distCells * fpc;

      const isCombatActive = state.combat && state.combat.active && !state.combat.isPaused;
      const combatant = isCombatActive ? state.combat.order?.find((c) => c.tokenId === token.id) : null;
      const remSpeed = combatant ? (combatant.remainingSpeed !== undefined ? combatant.remainingSpeed : combatant.speed) : (token.speed || 30);

      if (isCombatActive && distFeet > remSpeed) {
        // Превышена скорость: возвращаем токен на исходную клетку и высоту
        token.x = state.tokenOriginalPos.x;
        token.y = state.tokenOriginalPos.y;
        token.elevationFt = state.tokenOriginalElev;
        updateTokenElevationBadge(token);
        updateTokenDomPosition(token);
        showToast(`🚫 Превышена скорость! Требуется: ${distFeet} ft, а осталось: ${remSpeed} ft.`, 'warning');
      } else if (distFeet > 0 || (Number(token.elevationFt) || 0) !== (Number(state.tokenOriginalElev) || 0)) {
        // Движение подтверждено: отправляем на сервер вместе с высотой на лестнице/ярусе
        socket.emit('token_move', {
          id: token.id,
          x: token.x,
          y: token.y,
          elevationFt: Number(token.elevationFt) || 0
        });
      }
    }

    state.draggingTokenId = null;
    if (window.VttLighting) window.VttLighting.requestRender();
  }

  if (window.VttDrawFx) {
    window.VttDrawFx.handleMouseUp();
  }

  if (state.draggingObjectId) {
    const objEl = document.querySelector(`[data-obj-id="${state.draggingObjectId}"]`);
    if (objEl) objEl.classList.remove('dragging');
    state.draggingObjectId = null;
  }
});

function startPan(clientX, clientY) {
  state.isPanning = true;
  state.panStart.x = clientX - state.view.x;
  state.panStart.y = clientY - state.view.y;
  viewport.classList.add('grabbing');
}

// ---------------- Коллизия Стен (Проверка пересечения отрезков) ----------------
function linesIntersect(x1, y1, x2, y2, x3, y3, x4, y4) {
  const denom = (y4 - y3) * (x2 - x1) - (x4 - x3) * (y2 - y1);
  if (denom === 0) return false;
  const ua = ((x4 - x3) * (y1 - y3) - (y4 - y3) * (x1 - x3)) / denom;
  const ub = ((x2 - x1) * (y1 - y3) - (y2 - y1) * (x1 - x3)) / denom;
  return ua >= 0 && ua <= 1 && ub >= 0 && ub <= 1;
}

function getLineIntersectionPoint(x1, y1, x2, y2, x3, y3, x4, y4) {
  const denom = (y4 - y3) * (x2 - x1) - (x4 - x3) * (y2 - y1);
  if (denom === 0) return null;
  const ua = ((x4 - x3) * (y1 - y3) - (y4 - y3) * (x1 - x3)) / denom;
  const ub = ((x2 - x1) * (y1 - y3) - (y2 - y1) * (x1 - x3)) / denom;
  if (ua >= 0 && ua <= 1 && ub >= 0 && ub <= 1) {
    return {
      x: x1 + ua * (x2 - x1),
      y: y1 + ua * (y2 - y1)
    };
  }
  return null;
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

function findWallNear(x, y, maxDist = 14) {
  let closestWall = null;
  let minDist = maxDist;
  for (const wall of state.walls) {
    const d = distanceToSegment(x, y, wall.x1, wall.y1, wall.x2, wall.y2);
    if (d < minDist) {
      minDist = d;
      closestWall = wall;
    }
  }
  return closestWall;
}

function getRectDistance(r1, r2) {
  const dx = Math.max(0, Math.max(r2.x - (r1.x + r1.w), r1.x - (r2.x + r2.w)));
  const dy = Math.max(0, Math.max(r2.y - (r1.y + r1.h), r1.y - (r2.y + r2.h)));
  return Math.hypot(dx, dy);
}

function getRayIntersectionWithRect(ax, ay, tx, ty, rect) {
  const edges = [
    [rect.x, rect.y, rect.x + rect.w, rect.y],
    [rect.x + rect.w, rect.y, rect.x + rect.w, rect.y + rect.h],
    [rect.x + rect.w, rect.y + rect.h, rect.x, rect.y + rect.h],
    [rect.x, rect.y + rect.h, rect.x, rect.y]
  ];
  let closestPt = null;
  let minDist = Infinity;
  for (const [x1, y1, x2, y2] of edges) {
    const pt = getLineIntersectionPoint(ax, ay, tx, ty, x1, y1, x2, y2);
    if (pt) {
      const d = Math.hypot(pt.x - ax, pt.y - ay);
      if (d < minDist) {
        minDist = d;
        closestPt = pt;
      }
    }
  }
  return closestPt;
}

function getTokenBaseAc(token) {
  if (!token) return 10;
  if (token.ac !== undefined && token.ac !== null && !isNaN(token.ac)) return parseInt(token.ac, 10);
  if (token.notes) {
    const m = token.notes.match(/AC\s*[:=]?\s*(\d+)/i) || token.notes.match(/КД\s*[:=]?\s*(\d+)/i) || token.notes.match(/\b(\d+)\b/);
    if (m) return parseInt(m[1], 10);
  }
  return 10;
}

function checkPathIntersectsWall(startX, startY, endX, endY, tokenElevationFt = 0) {
  const footFt = Number(tokenElevationFt) || 0;
  const topFt = footFt + 5;
  for (const wall of state.walls) {
    const wBase = Number(wall.elevationFt) || 0;
    const wTop = wBase + (Number(wall.heightFt) || 10);
    // Существо в полёте над стеной (или под полом ниже стены) не сталкивается со стеной
    if (footFt >= wTop || topFt <= wBase) continue;
    if (linesIntersect(startX, startY, endX, endY, wall.x1, wall.y1, wall.x2, wall.y2)) {
      return true;
    }
  }
  return false;
}

let flashTimeout = null;
function flashCollisionWarning(message = '🚫 Стена блокирует перемещение токена!', color = '#ef4444') {
  toolHintText.textContent = message;
  toolHintText.style.color = color;
  if (flashTimeout) clearTimeout(flashTimeout);
  flashTimeout = setTimeout(() => {
    updateHud();
    toolHintText.style.color = '';
  }, 2000);
}

function findSupportSurfaceBelow(cx, cy, currentElevFt) {
  const levels = state.levels || [{ elevationFt: 0, hasFloor: true }];
  let bestSupport = -Infinity;

  // 1. Ярусы, на которых создан пол (и 0 ft по умолчанию)
  for (const lvl of levels) {
    const hasFloor = lvl.elevationFt === 0 ? (lvl.hasFloor !== false) : !!lvl.hasFloor;
    if (!hasFloor) continue;
    const elev = Number(lvl.elevationFt) || 0;
    if (elev <= currentElevFt + 0.5 && elev > bestSupport) {
      bestSupport = elev;
    }
  }
  if (bestSupport === -Infinity) bestSupport = 0;

  // 2. Верхние грани 3D-объектов под ногами
  for (const b of (state.blocks3d || [])) {
    if (b.type === 'stairs') continue;
    const bBase = Number(b.zFt) || 0;
    const bTop = bBase + Math.max(5, Number(b.hFt) || 10);
    if (bTop > currentElevFt + 0.5) continue;

    const hw = Math.max(20, Number(b.wPx) || 100) / 2;
    const hd = Math.max(20, Number(b.dPx) || 100) / 2;
    if (b.type === 'pillar') {
      if (Math.hypot(cx - b.x, cy - b.y) <= Math.min(hw, hd) + 6 && bTop > bestSupport) {
        bestSupport = bTop;
      }
    } else {
      const p = worldToBlockLocal(cx, cy, b);
      if (Math.abs(p.lx) <= hw + 6 && Math.abs(p.ly) <= hd + 6 && bTop > bestSupport) {
        bestSupport = bTop;
      }
    }
  }

  return bestSupport;
}

// ---------------- Коллизия 3D-объектов и подъём по лестницам ----------------
function worldToBlockLocal(px, py, b) {
  const rot = Number(b.rotY) || 0;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const dx = px - b.x;
  const dy = py - b.y;
  return {
    lx: dx * c - dy * s,
    ly: dx * s + dy * c
  };
}

function isPointInRect(pt, r) {
  return pt.lx >= r.minX && pt.lx <= r.maxX && pt.ly >= r.minY && pt.ly <= r.maxY;
}

// Возвращает первую пересечённую грань прямоугольника ('left' | 'right' | 'bottom' | 'top') по ходу отрезка p0 -> p1
function getFirstRectEdgeHit(p0, p1, r) {
  const dx = p1.lx - p0.lx;
  const dy = p1.ly - p0.ly;
  const candidates = [];

  const testVertical = (edgeX, edgeName) => {
    if (Math.abs(dx) < 1e-6) return;
    const t = (edgeX - p0.lx) / dx;
    if (t >= 0 && t <= 1) {
      const yHit = p0.ly + t * dy;
      if (yHit >= r.minY - 1e-4 && yHit <= r.maxY + 1e-4) {
        candidates.push({ t, edge: edgeName });
      }
    }
  };

  const testHorizontal = (edgeY, edgeName) => {
    if (Math.abs(dy) < 1e-6) return;
    const t = (edgeY - p0.ly) / dy;
    if (t >= 0 && t <= 1) {
      const xHit = p0.lx + t * dx;
      if (xHit >= r.minX - 1e-4 && xHit <= r.maxX + 1e-4) {
        candidates.push({ t, edge: edgeName });
      }
    }
  };

  testVertical(r.minX, 'left');
  testVertical(r.maxX, 'right');
  testHorizontal(r.minY, 'bottom');
  testHorizontal(r.maxY, 'top');

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.t - b.t);
  return candidates[0].edge;
}

function getStairsStepElevationFt(b, ly, tokenSizePx) {
  const dPx = Math.max(20, Number(b.dPx) || 100);
  const hd = dPx / 2;
  const bBase = Number(b.zFt) || 0;
  const bH = Math.max(5, Number(b.hFt) || 10);
  const steps = 5;
  const halfSpan = Math.min(hd, (tokenSizePx || 50) * 0.42);
  const tokMinY = Math.max(-hd, ly - halfSpan);
  const tokMaxY = Math.min(hd, ly + halfSpan);

  const matched = [];
  for (let i = 0; i < steps; i++) {
    const s0 = -hd + (i / steps) * dPx;
    const s1 = -hd + ((i + 1) / steps) * dPx;
    if (s1 >= tokMinY && s0 <= tokMaxY) {
      matched.push(bBase + ((i + 1) / steps) * bH);
    }
  }
  if (matched.length === 0) {
    const idx = Math.max(0, Math.min(steps - 1, Math.floor(((ly + hd) / dPx) * steps)));
    matched.push(bBase + ((idx + 1) / steps) * bH);
  }
  const avg = matched.reduce((acc, v) => acc + v, 0) / matched.length;
  return Math.round(avg * 10) / 10;
}

function evaluate3dMovementAndStairs(prevCx, prevCy, nextCx, nextCy, token, prevElevFt) {
  const blocks = state.blocks3d || [];
  if (blocks.length === 0) return { blocked: false };

  const gs = state.map.gridSize || 50;
  const tokenSizePx = (token.size || 1) * gs;
  const pad = Math.min(18, tokenSizePx * 0.3);

  // 1. Запрет залезания на любые НЕ-лестничные 3D-объекты (блоки, башни, платформы)
  for (const b of blocks) {
    if (b.type === 'stairs') continue;
    const bBase = Number(b.zFt) || 0;
    const bTop = bBase + Math.max(5, Number(b.hFt) || 10);
    if (prevElevFt >= bTop - 1 || prevElevFt + 5 <= bBase + 1) continue;

    const hw = Math.max(20, Number(b.wPx) || 100) / 2;
    const hd = Math.max(20, Number(b.dPx) || 100) / 2;

    if (b.type === 'pillar') {
      const rad = Math.min(hw, hd) + pad;
      const distSeg = distanceToSegment(b.x, b.y, prevCx, prevCy, nextCx, nextCy);
      if (distSeg < rad) {
        const dPrev = Math.hypot(prevCx - b.x, prevCy - b.y);
        const dNext = Math.hypot(nextCx - b.x, nextCy - b.y);
        // Разрешаем только выйти наружу, если уже внутри, но запрещаем заходить/двигаться глубже
        if (dPrev >= rad * 0.9 || dNext < dPrev) {
          return { blocked: true, reason: '🚫 На этот 3D-объект пока нельзя залезать!' };
        }
      }
    } else {
      const r = { minX: -hw - pad, maxX: hw + pad, minY: -hd - pad, maxY: hd + pad };
      const p0 = worldToBlockLocal(prevCx, prevCy, b);
      const p1 = worldToBlockLocal(nextCx, nextCy, b);
      const p0In = isPointInRect(p0, r);
      const p1In = isPointInRect(p1, r);
      if ((p0In && p1In) || (!p0In && (p1In || getFirstRectEdgeHit(p0, p1, r)))) {
        return { blocked: true, reason: '🚫 На этот 3D-объект пока нельзя залезать!' };
      }
    }
  }

  // 2. Лестницы: проверка стороны входа/выхода и расчёт средней арифметической ступенек
  let nextElevationFt;
  let onStairsNow = false;
  for (const b of blocks) {
    if (b.type !== 'stairs') continue;
    const bBase = Number(b.zFt) || 0;
    const bTop = bBase + Math.max(5, Number(b.hFt) || 10);
    if (prevElevFt >= bTop + 3) continue; // Летит высоко над лестницей

    const hw = Math.max(20, Number(b.wPx) || 100) / 2;
    const hd = Math.max(20, Number(b.dPx) || 100) / 2;
    const inPadX = Math.min(hw * 0.45, pad * 0.55);
    const inPadY = Math.min(hd * 0.35, pad * 0.55);
    const r = { minX: -hw - inPadX, maxX: hw + inPadX, minY: -hd - inPadY, maxY: hd + inPadY };

    const p0 = worldToBlockLocal(prevCx, prevCy, b);
    const p1 = worldToBlockLocal(nextCx, nextCy, b);
    const p0In = isPointInRect(p0, r);
    const p1In = isPointInRect(p1, r);
    const hitEdge = getFirstRectEdgeHit(p0, p1, r);

    if (!p0In && !p1In && !hitEdge) continue;

    if (!p0In) {
      if (hitEdge === 'left' || hitEdge === 'right') {
        return { blocked: true, reason: '🚫 Сбоку к лестнице не подойти — заходите со стороны ступенек!' };
      }
      if (hitEdge === 'top') {
        if (Math.abs(prevElevFt - bTop) > 4.5) {
          return { blocked: true, reason: '🚫 Неправильная сторона лестницы — подойдите со стороны нижних ступенек!' };
        }
      } else if (hitEdge === 'bottom') {
        if (Math.abs(prevElevFt - bBase) > 4.5) {
          return { blocked: true, reason: '🚫 Высота не совпадает со входом лестницы!' };
        }
      }

      if (p1In) {
        onStairsNow = true;
        nextElevationFt = getStairsStepElevationFt(b, p1.ly, tokenSizePx);
      } else if (hitEdge === 'bottom') {
        nextElevationFt = bTop;
      } else if (hitEdge === 'top') {
        nextElevationFt = bBase;
      }
    } else {
      if (p1In) {
        onStairsNow = true;
        nextElevationFt = getStairsStepElevationFt(b, p1.ly, tokenSizePx);
      } else {
        if (hitEdge === 'left' || hitEdge === 'right') {
          return { blocked: true, reason: '🚫 По лестнице можно идти только вдоль ступенек, сбоку бортик!' };
        }
        if (hitEdge === 'top') {
          if (prevElevFt < bTop - 4.5 && p0.ly < 0) {
            return { blocked: true, reason: '🚫 Сначала поднимитесь по ступенькам до верха лестницы!' };
          }
          nextElevationFt = bTop;
        } else if (hitEdge === 'bottom') {
          nextElevationFt = bBase;
        }
      }
    }
  }

  // 3. Гравитация / проверка наличия пола: без «Полёта» и без пола под ногами токен не зависает в воздухе!
  let fellNote = null;
  if (!onStairsNow && !token.isFlying) {
    const targetElev = nextElevationFt !== undefined ? nextElevationFt : prevElevFt;
    const supportFt = findSupportSurfaceBelow(nextCx, nextCy, targetElev);
    if (targetElev - supportFt > 1.5) {
      nextElevationFt = supportFt;
      fellNote = `⬇️ На ${targetElev > 0 ? '+' : ''}${targetElev} ft нет пола — спуск на ${supportFt > 0 ? '+' : ''}${supportFt} ft (создайте «🪵 Пол» в 3D или включите Полёт)`;
    }
  }

  return { blocked: false, nextElevationFt, fellNote };
}

function updateTokenElevationBadge(token, elOverride = null) {
  const el = elOverride || document.querySelector(`[data-token-id="${token.id}"]`);
  if (!el) return;
  let badge = el.querySelector('.token-elev-badge');
  const tokElev = Number(token.elevationFt) || 0;
  const activeElev = Number(state.activeElevationFt) || 0;
  const relElev = Math.round((tokElev - activeElev) * 10) / 10;
  const isFly = !!token.isFlying;

  if (relElev === 0 && !isFly) {
    if (badge) badge.remove();
    return;
  }
  if (!badge) {
    badge = document.createElement('span');
    el.appendChild(badge);
  }
  const signStr = relElev > 0 ? `+${relElev}` : `${relElev}`;
  if (isFly) {
    badge.className = 'token-elev-badge elev-flying';
    badge.textContent = relElev !== 0 ? `🪽 ${signStr} ft` : '🪽';
  } else {
    badge.className = `token-elev-badge ${relElev > 0 ? 'elev-up' : 'elev-down'}`;
    badge.textContent = `${signStr} ft`;
  }
  badge.title = `Относительно яруса: ${relElev !== 0 ? `${signStr} ft` : '0 ft'} (уровень: ${tokElev > 0 ? '+' : ''}${tokElev} ft)${isFly ? ' • Полёт' : ''}`;
}

// ---------------- Механика Укрытий (D&D 5e Cover Raycast) ----------------
function calculateCoverAlongRay(ax, ay, tx, ty) {
  const dx = tx - ax;
  const dy = ty - ay;
  const totalDistance = Math.hypot(dx, dy);
  const gs = state.map.gridSize;
  const feet2d = Math.round((totalDistance / gs) * state.map.feetPerCell);

  // Ищем токены на концах луча
  const attackerToken = findTokenNear(ax, ay);
  const targetToken = findTokenNear(tx, ty);
  const aElev = Number(attackerToken?.elevationFt) || Number(state.activeElevationFt) || 0;
  const tElev = Number(targetToken?.elevationFt) || Number(state.activeElevationFt) || 0;
  const dzFt = Math.abs(tElev - aElev);
  const feet = dzFt > 0 ? Math.round(Math.hypot(feet2d, dzFt)) : feet2d;
  const cells = (feet / (state.map.feetPerCell || 5)).toFixed(1);

  // Габариты стрелка и цели
  const attackerRect = attackerToken
    ? { x: attackerToken.x, y: attackerToken.y, w: (attackerToken.size || 1) * gs, h: (attackerToken.size || 1) * gs }
    : { x: ax - gs / 2, y: ay - gs / 2, w: gs, h: gs };

  const targetRect = targetToken
    ? { x: targetToken.x, y: targetToken.y, w: (targetToken.size || 1) * gs, h: (targetToken.size || 1) * gs }
    : { x: tx - gs / 2, y: ty - gs / 2, w: gs, h: gs };

  // Порог прилегания к укрытию (в пределах ~5 футов / 1 клетки)
  const adjacentThreshold = gs * 0.75;

  let highestCover = 'none'; // 'none' | 'half' | 'three-quarters' | 'total'
  let coveringObstacleName = 'Нет преград';
  let intersectPoint = null;

  // 1. Проверка стен (Walls) с учётом 3D-высоты луча (стрельба по летящим в небе поверх стен!)
  for (const wall of state.walls) {
    const pt = getLineIntersectionPoint(ax, ay, tx, ty, wall.x1, wall.y1, wall.x2, wall.y2);
    if (pt) {
      const distFromAttacker = Math.hypot(pt.x - ax, pt.y - ay);
      const distFromTarget = Math.hypot(pt.x - tx, pt.y - ty);
      const rayT = totalDistance > 0 ? distFromAttacker / totalDistance : 0.5;
      const rayZFt = (aElev + 5) + ((tElev + 5) - (aElev + 5)) * rayT;
      const wBaseFt = Number(wall.elevationFt) || 0;
      const wTopFt = wBaseFt + (Number(wall.heightFt) || 10);
      if (rayZFt > wTopFt + 1 || rayZFt < wBaseFt - 1) {
        continue; // Луч прошёл выше или ниже стены по Z
      }

      const wallCover = wall.coverType || 'total';
      if (wallCover === 'total') {
        if (distFromAttacker > 5 && distFromTarget > 5) {
          highestCover = 'total';
          coveringObstacleName = 'Каменная стена';
          intersectPoint = pt;
          break; // Полное укрытие перебивает всё
        }
      } else {
        const wallAdjAttacker = distanceToSegment(attackerRect.x + attackerRect.w / 2, attackerRect.y + attackerRect.h / 2, wall.x1, wall.y1, wall.x2, wall.y2) <= gs * 1.1;
        const wallAdjTarget = distanceToSegment(targetRect.x + targetRect.w / 2, targetRect.y + targetRect.h / 2, wall.x1, wall.y1, wall.x2, wall.y2) <= gs * 1.1;

        if (wallAdjAttacker) {
          continue; // Стрелок выглядывает поверх низкой стены
        }
        if (wallAdjTarget) {
          if (isCoverHigher(wallCover, highestCover)) {
            highestCover = wallCover;
            coveringObstacleName = 'Низкая стена';
            intersectPoint = pt;
          }
        }
      }
    }
  }

  // 2. Проверка объектов мебели / баррикад / колонн (Objects)
  if (highestCover !== 'total') {
    for (const obj of state.objects) {
      const dims = getObjectDimensions(obj);
      const objRect = { x: obj.x, y: obj.y, w: dims.wPx, h: dims.hPx };

      // Пересекает ли луч прямоугольник объекта
      const pt = getRayIntersectionWithRect(ax, ay, tx, ty, objRect);
      if (!pt) continue;

      // Дистанции между прямоугольниками
      const distToAttacker = getRectDistance(attackerRect, objRect);
      const distToTarget = getRectDistance(targetRect, objRect);

      // ПРАВИЛО 1: Преграда прилегает к стрелку (в пределах 5 футов):
      // Стрелок выглядывает из-за неё / стреляет поверх — преграда НЕ даёт укрытия цели!
      if (distToAttacker <= adjacentThreshold) {
        continue;
      }

      // ПРАВИЛО 2: Получает ли цель укрытие?
      // Преграда даёт бонус цели ТОЛЬКО если цель прилегает к ней (стоит вплотную за преградой).
      // Если преграда стоит посреди поля вдали от цели — бонус цели не начисляется.
      if (distToTarget <= adjacentThreshold) {
        const objCover = obj.coverType || 'half';
        if (isCoverHigher(objCover, highestCover)) {
          highestCover = objCover;
          coveringObstacleName = obj.name || 'Преграда';
          intersectPoint = pt;
        }
      }
    }
  }

  // Расчет базового КД цели и итоговой сложности попадания
  const baseAc = targetToken ? getTokenBaseAc(targetToken) : null;
  const acBonus = highestCover === 'three-quarters' ? 5 : highestCover === 'half' ? 2 : 0;
  const finalAc = baseAc !== null ? baseAc + acBonus : null;

  return {
    distancePx: totalDistance,
    feet,
    feet2d,
    dzFt,
    cells,
    cover: highestCover,
    obstacleName: coveringObstacleName,
    intersectPoint,
    baseAc,
    acBonus,
    finalAc,
    targetTokenName: targetToken ? targetToken.name : null,
    attackerTokenName: attackerToken ? attackerToken.name : null
  };
}

function isCoverHigher(a, b) {
  const rank = { none: 0, half: 1, 'three-quarters': 2, total: 3 };
  return rank[a] > rank[b];
}

// ==========================================================================
// БАЗА ДАННЫХ И МЕХАНИКА ОРУЖИЯ D&D 5e (По правилам dnd.su)
// ==========================================================================
const DND_WEAPONS = {
  // Ближний бой (квадрат досягаемости)
  longsword: { id: 'longsword', name: 'Длинный меч', type: 'melee', reach: 5, damage: '1d8', damageType: 'рубящий', icon: '⚔️' },
  shortsword: { id: 'shortsword', name: 'Короткий меч', type: 'melee', reach: 5, damage: '1d6', damageType: 'колющий', icon: '🗡️' },
  dagger_melee: { id: 'dagger_melee', name: 'Кинжал', type: 'melee', reach: 5, damage: '1d4', damageType: 'колющий', icon: '🗡️' },
  battleaxe: { id: 'battleaxe', name: 'Боевой топор', type: 'melee', reach: 5, damage: '1d8', damageType: 'рубящий', icon: '🪓' },
  greatsword: { id: 'greatsword', name: 'Двуручный меч', type: 'melee', reach: 5, damage: '2d6', damageType: 'рубящий', icon: '⚔️' },
  halberd: { id: 'halberd', name: 'Алебарда', type: 'melee', reach: 10, damage: '1d10', damageType: 'рубящий', icon: '🔱' },
  spear: { id: 'spear', name: 'Копье', type: 'melee', reach: 5, damage: '1d6', damageType: 'колющий', icon: '🔱' },
  unarmed: { id: 'unarmed', name: 'Безоружный удар', type: 'melee', reach: 5, damage: '1', damageType: 'дробящий', icon: '👊' },

  // Дальний бой (правила dnd.su: нормальная и предельная дистанции с помехой)
  longbow: { id: 'longbow', name: 'Длинный лук', type: 'ranged', normalRange: 150, longRange: 600, damage: '1d8', damageType: 'колющий', icon: '🏹' },
  shortbow: { id: 'shortbow', name: 'Короткий лук', type: 'ranged', normalRange: 80, longRange: 320, damage: '1d6', damageType: 'колющий', icon: '🏹' },
  heavy_crossbow: { id: 'heavy_crossbow', name: 'Тяжелый арбалет', type: 'ranged', normalRange: 100, longRange: 400, damage: '1d10', damageType: 'колющий', icon: '🎯' },
  light_crossbow: { id: 'light_crossbow', name: 'Легкий арбалет', type: 'ranged', normalRange: 80, longRange: 320, damage: '1d8', damageType: 'колющий', icon: '🎯' },
  hand_crossbow: { id: 'hand_crossbow', name: 'Ручной арбалет', type: 'ranged', normalRange: 30, longRange: 120, damage: '1d6', damageType: 'колющий', icon: '🎯' },
  dagger_thrown: { id: 'dagger_thrown', name: 'Метательный кинжал', type: 'ranged', normalRange: 20, longRange: 60, damage: '1d4', damageType: 'колющий', icon: '🗡️' },
  handaxe_thrown: { id: 'handaxe_thrown', name: 'Метательный топор', type: 'ranged', normalRange: 20, longRange: 60, damage: '1d6', damageType: 'рубящий', icon: '🪓' },
  eldritch_blast: { id: 'eldritch_blast', name: 'Мистический заряд', type: 'ranged', normalRange: 120, longRange: 120, damage: '1d10', damageType: 'силовое поле', icon: '🔮' },
  fire_bolt: { id: 'fire_bolt', name: 'Огненный снаряд', type: 'ranged', normalRange: 120, longRange: 120, damage: '1d10', damageType: 'огонь', icon: '🔥' }
};

function getActiveWeapon() {
  const select = document.getElementById('weapon-select');
  const id = select ? select.value : (state.activeWeaponId || 'longsword');
  return DND_WEAPONS[id] || DND_WEAPONS.longsword;
}

function drawTagBadge(x, y, text, bgColor) {
  fxCtx.save();
  fxCtx.font = 'bold 11px Inter, sans-serif';
  const tw = fxCtx.measureText(text).width;
  fxCtx.fillStyle = bgColor;
  fxCtx.fillRect(x - tw / 2 - 8, y - 9, tw + 16, 18);
  fxCtx.fillStyle = '#ffffff';
  fxCtx.textAlign = 'center';
  fxCtx.textBaseline = 'middle';
  fxCtx.fillText(text, x, y);
  fxCtx.restore();
}

function showAttackCancelToast(message) {
  const toast = document.getElementById('attack-cancel-toast');
  if (!toast) return;
  toast.innerHTML = `<span>🚫</span><span>${message}</span>`;
  toast.classList.remove('hidden');
  clearTimeout(toast._timeout);
  toast._timeout = setTimeout(() => {
    toast.classList.add('hidden');
  }, 2300);
}

// ---------------- Отрисовка атаки оружием / луча укрытия ----------------
function drawWeaponAttackVisuals() {
  clearEffectsCanvas();
  const { startX, startY, currentX, currentY } = state.coverRay;
  const weapon = getActiveWeapon();

  // Ищем токен цели под курсором (не целимся в себя)
  const targetToken = findTokenNear(currentX, currentY);
  let targetX = currentX;
  let targetY = currentY;
  if (targetToken && (!state.coverRay.attackerToken || targetToken.id !== state.coverRay.attackerToken.id)) {
    const sz = ((targetToken.size || 1) * state.map.gridSize) / 2;
    targetX = targetToken.x + sz;
    targetY = targetToken.y + sz;
    state.coverRay.targetName = targetToken.name;
    state.coverRay.targetToken = targetToken;
  } else {
    state.coverRay.targetName = 'Клетка цели';
    state.coverRay.targetToken = null;
  }

  // Проверка укрытия вдоль линии (стены, объекты 1/2 и 3/4)
  const result = calculateCoverAlongRay(startX, startY, targetX, targetY);
  result.weapon = weapon;
  state.coverRay.lastResult = result;

  const distFeet = result.feet;
  let rayColor = '#10b981';
  let lineDash = [];
  let statusText = '';
  let isCancelled = false;
  let rangeMode = 'normal';

  if (weapon.type === 'melee') {
    // ---------------- ОРУЖИЕ БЛИЖНЕГО БОЯ ----------------
    // Зона досягаемости: квадрат клеток вокруг атакующего
    const reachFeet = weapon.reach || 5;
    const reachCells = Math.max(1, Math.round(reachFeet / state.map.feetPerCell));
    const attackerTok = state.coverRay.attackerToken;
    let minX, maxX, minY, maxY;

    if (attackerTok) {
      const tW = (attackerTok.size || 1) * state.map.gridSize;
      minX = attackerTok.x - reachCells * state.map.gridSize;
      maxX = attackerTok.x + tW + reachCells * state.map.gridSize;
      minY = attackerTok.y - reachCells * state.map.gridSize;
      maxY = attackerTok.y + tW + reachCells * state.map.gridSize;
    } else {
      const cellX = Math.floor(startX / state.map.gridSize) * state.map.gridSize;
      const cellY = Math.floor(startY / state.map.gridSize) * state.map.gridSize;
      minX = cellX - reachCells * state.map.gridSize;
      maxX = cellX + state.map.gridSize + reachCells * state.map.gridSize;
      minY = cellY - reachCells * state.map.gridSize;
      maxY = cellY + state.map.gridSize + reachCells * state.map.gridSize;
    }

    // 1. Отрисовка зоны досягаемости (квадрат на поле)
    fxCtx.fillStyle = 'rgba(239, 68, 68, 0.13)';
    fxCtx.fillRect(minX, minY, maxX - minX, maxY - minY);

    fxCtx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
    fxCtx.lineWidth = 2.5;
    fxCtx.setLineDash([8, 6]);
    fxCtx.strokeRect(minX, minY, maxX - minX, maxY - minY);
    fxCtx.setLineDash([]);

    // Сетка внутри зоны
    fxCtx.strokeStyle = 'rgba(239, 68, 68, 0.22)';
    fxCtx.lineWidth = 1;
    for (let x = minX; x <= maxX; x += state.map.gridSize) {
      fxCtx.beginPath();
      fxCtx.moveTo(x, minY);
      fxCtx.lineTo(x, maxY);
      fxCtx.stroke();
    }
    for (let y = minY; y <= maxY; y += state.map.gridSize) {
      fxCtx.beginPath();
      fxCtx.moveTo(minX, y);
      fxCtx.lineTo(maxX, y);
      fxCtx.stroke();
    }

    // Метка зоны досягаемости
    drawTagBadge((minX + maxX) / 2, minY - 10, `⚔️ Квадрат досягаемости: ${reachFeet} ft (${weapon.name})`, '#dc2626');

    // Проверяем, находится ли цель внутри квадрата досягаемости (включая разницу высот dzFt!)
    const isInReach = targetX >= minX && targetX <= maxX && targetY >= minY && targetY <= maxY && (result.dzFt || 0) <= reachFeet;

    if (result.cover === 'total') {
      rayColor = '#dc2626';
      lineDash = [6, 6];
      statusText = '🚫 Полное укрытие (стена блокирует удар!)';
      isCancelled = true;
      rangeMode = 'total_cover';
    } else if (isInReach) {
      rayColor = '#f59e0b'; // Amber / Gold для удара ближнего боя
      lineDash = [];
      statusText = `⚔️ Ближний бой (${distFeet} ft) [${weapon.name}: ${weapon.damage} ${weapon.damageType}]`;
      isCancelled = false;
      rangeMode = 'melee';
    } else {
      rayColor = '#ef4444'; // Red для выхода за зону
      lineDash = [8, 6];
      statusText = `🚫 Вне досягаемости ближнего боя (${distFeet} ft > ${reachFeet} ft) — выстрел/атака отменится!`;
      isCancelled = true;
      rangeMode = 'out_of_reach';
    }
  } else {
    // ---------------- ДАЛЬНЕЕ ОРУЖИЕ (ПО ПРАВИЛАМ DND.SU) ----------------
    const normalRadiusPx = (weapon.normalRange / state.map.feetPerCell) * state.map.gridSize;
    const longRadiusPx = (weapon.longRange / state.map.feetPerCell) * state.map.gridSize;

    // 1. Желтый круг предельной дистанции (атака с помехой)
    fxCtx.fillStyle = 'rgba(245, 158, 11, 0.05)';
    fxCtx.beginPath();
    fxCtx.arc(startX, startY, longRadiusPx, 0, Math.PI * 2);
    fxCtx.fill();

    fxCtx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
    fxCtx.lineWidth = 2;
    fxCtx.setLineDash([10, 8]);
    fxCtx.stroke();
    fxCtx.setLineDash([]);

    drawTagBadge(startX, startY - longRadiusPx - 10, `⚠️ Предельная дистанция (с помехой): ${weapon.longRange} ft`, '#d97706');

    // 2. Зеленый круг нормальной дистанции (обычная атака)
    fxCtx.fillStyle = 'rgba(16, 185, 129, 0.08)';
    fxCtx.beginPath();
    fxCtx.arc(startX, startY, normalRadiusPx, 0, Math.PI * 2);
    fxCtx.fill();

    fxCtx.strokeStyle = 'rgba(16, 185, 129, 0.7)';
    fxCtx.lineWidth = 2.5;
    fxCtx.setLineDash([8, 6]);
    fxCtx.stroke();
    fxCtx.setLineDash([]);

    drawTagBadge(startX, startY - normalRadiusPx - 10, `🎯 Нормальная дистанция: ${weapon.normalRange} ft`, '#059669');

    // 3. Зоны стрельбы по правилам dnd.su:
    if (result.cover === 'total') {
      rayColor = '#dc2626';
      lineDash = [6, 6];
      statusText = '🚫 Полное укрытие (линия огня заблокирована стеной!)';
      isCancelled = true;
      rangeMode = 'total_cover';
    } else if (distFeet <= weapon.normalRange) {
      // Зеленая зона: обычный выстрел
      rayColor = '#10b981';
      lineDash = [];
      const coverNote = result.cover === 'half' ? ' [1/2 Укрытия: +2 КД]' : result.cover === 'three-quarters' ? ' [3/4 Укрытия: +5 КД]' : '';
      statusText = `🎯 Нормальная дистанция (${distFeet} ft) — Обычный выстрел${coverNote}`;
      isCancelled = false;
      rangeMode = 'normal';
    } else if (distFeet <= weapon.longRange) {
      // Желтая зона: выстрел с помехой по правилам dnd.su!
      rayColor = '#f59e0b';
      lineDash = [];
      const coverNote = result.cover === 'half' ? ' [+2 КД]' : result.cover === 'three-quarters' ? ' [+5 КД]' : '';
      statusText = `⚠️ ДАЛЬНЯЯ ДИСТАНЦИЯ (${distFeet} ft) — Бросок с ПОМЕХОЙ (dnd.su)!${coverNote}`;
      isCancelled = false;
      rangeMode = 'disadvantage';
    } else {
      // Красная зона: вне дистанции, отмена выстрела при отпускании!
      rayColor = '#ef4444';
      lineDash = [8, 6];
      statusText = `🚫 ВНЕ ПРЕДЕЛЬНОЙ ДИСТАНЦИИ (${distFeet} ft > ${weapon.longRange} ft) — Выстрел отменится!`;
      isCancelled = true;
      rangeMode = 'out_of_range';
    }
  }

  state.coverRay.isCancelled = isCancelled;
  result.rangeMode = rangeMode;

  // ---------------- Отрисовка линии атаки ----------------
  fxCtx.beginPath();
  fxCtx.strokeStyle = rayColor;
  fxCtx.lineWidth = 3;
  if (lineDash.length) fxCtx.setLineDash(lineDash);
  fxCtx.moveTo(startX, startY);
  fxCtx.lineTo(targetX, targetY);
  fxCtx.stroke();
  fxCtx.setLineDash([]);

  // Отмечаем точку пересечения с укрытием (если есть)
  if (result.intersectPoint) {
    fxCtx.beginPath();
    fxCtx.fillStyle = rayColor;
    fxCtx.arc(result.intersectPoint.x, result.intersectPoint.y, 6, 0, Math.PI * 2);
    fxCtx.fill();
    fxCtx.strokeStyle = '#fff';
    fxCtx.lineWidth = 2;
    fxCtx.stroke();
  }

  // ---------------- Прицельная метка цели ----------------
  fxCtx.beginPath();
  fxCtx.strokeStyle = rayColor;
  fxCtx.lineWidth = 2.5;
  fxCtx.arc(targetX, targetY, 15, 0, Math.PI * 2);
  fxCtx.moveTo(targetX - 20, targetY);
  fxCtx.lineTo(targetX + 20, targetY);
  fxCtx.moveTo(targetX, targetY - 20);
  fxCtx.lineTo(targetX, targetY + 20);
  fxCtx.stroke();

  // ---------------- Информационная плашка на луче ----------------
  const midX = (startX + targetX) / 2;
  const midY = (startY + targetY) / 2;
  let bannerText = statusText;
  if (result.finalAc !== null && !isCancelled) {
    bannerText += ` [КД: ${result.finalAc}]`;
  }

  fxCtx.font = 'bold 13px Inter, sans-serif';
  const tw = fxCtx.measureText(bannerText).width;

  fxCtx.fillStyle = 'rgba(15, 23, 42, 0.92)';
  fxCtx.fillRect(midX - tw / 2 - 10, midY - 14, tw + 20, 28);
  fxCtx.strokeStyle = rayColor;
  fxCtx.lineWidth = 2;
  fxCtx.strokeRect(midX - tw / 2 - 10, midY - 14, tw + 20, 28);

  fxCtx.fillStyle = '#fff';
  fxCtx.textAlign = 'center';
  fxCtx.textBaseline = 'middle';
  fxCtx.fillText(bannerText, midX, midY);
}

// Для обратной совместимости
const drawCoverRay = drawWeaponAttackVisuals;

function showCoverBanner(res) {
  const weapon = res.weapon || getActiveWeapon();
  coverBanner.classList.remove('hidden');

  const bannerWeaponName = document.getElementById('banner-weapon-name');
  if (bannerWeaponName) {
    bannerWeaponName.textContent = `${weapon.name} (${weapon.damage} ${weapon.damageType})`;
  }

  bannerDistance.textContent = res.dzFt > 0
    ? `${res.feet} ft 3D (ΔZ ${res.dzFt} ft • ${res.cells} кл.)`
    : `${res.feet} ft (${res.cells} кл.)`;
  bannerObstacleName.textContent = res.obstacleName || 'Нет';

  const bannerRangeMode = document.getElementById('banner-range-mode');
  if (bannerRangeMode) {
    if (res.rangeMode === 'disadvantage') {
      bannerRangeMode.textContent = '⚠️ Дальняя дистанция: Бросок с ПОМЕХОЙ (dnd.su)';
      bannerRangeMode.className = 'highlight-stat disadvantage';
    } else if (res.rangeMode === 'normal') {
      bannerRangeMode.textContent = '🎯 Нормальная дистанция: Обычный бросок';
      bannerRangeMode.className = 'highlight-stat normal-range';
    } else {
      bannerRangeMode.textContent = '⚔️ Ближний бой (квадрат досягаемости)';
      bannerRangeMode.className = 'highlight-stat normal-range';
    }
  }

  if (bannerTotalAc) {
    if (res.cover === 'total') {
      bannerTotalAc.textContent = 'Недоступен (Полное укрытие)';
      bannerTotalAc.style.color = '#ef4444';
    } else if (res.baseAc !== null) {
      if (res.acBonus > 0) {
        bannerTotalAc.textContent = `КД ${res.baseAc} + ${res.acBonus} = ${res.finalAc} (Сложность попадания)`;
        bannerTotalAc.style.color = '#f59e0b';
      } else {
        bannerTotalAc.textContent = `КД ${res.baseAc} (Без бонуса укрытия)`;
        bannerTotalAc.style.color = '#10b981';
      }
    } else {
      bannerTotalAc.textContent = res.acBonus > 0 ? `+${res.acBonus} к КД цели` : '+0 к КД цели';
      bannerTotalAc.style.color = res.acBonus > 0 ? '#f59e0b' : '#10b981';
    }
  }

  if (res.cover === 'half') {
    bannerCoverIcon.textContent = '🛡️';
    bannerCoverTitle.textContent = '1/2 Укрытия (Half Cover)';
    bannerAcBonus.textContent = '+2 к Классу Доспеха и спасброскам Ловкости';
  } else if (res.cover === 'three-quarters') {
    bannerCoverIcon.textContent = '🛡️';
    bannerCoverTitle.textContent = '3/4 Укрытия (Three-Quarters)';
    bannerAcBonus.textContent = '+5 к Классу Доспеха и спасброскам Ловкости';
  } else if (res.cover === 'total') {
    bannerCoverIcon.textContent = '🚫';
    bannerCoverTitle.textContent = 'Полное укрытие (Total Cover)';
    bannerAcBonus.textContent = 'Цель недосягаема для прямой атаки!';
  } else {
    bannerCoverIcon.textContent = weapon.icon || '🎯';
    bannerCoverTitle.textContent = `${weapon.name}: Чистая линия атаки`;
    bannerAcBonus.textContent = 'Нет бонуса к КД цели (+0)';
  }

  bannerRollAttackBtn.textContent = `🎲 Бросить атаку и урон (${weapon.name})`;
}

bannerCloseBtn.addEventListener('click', () => {
  coverBanner.classList.add('hidden');
});

bannerRollAttackBtn.addEventListener('click', () => {
  if (!state.coverRay.lastResult) return;
  const res = state.coverRay.lastResult;
  const weapon = res.weapon || getActiveWeapon();

  if (res.cover === 'total' || state.coverRay.isCancelled) {
    showAttackCancelToast('Атака заблокирована укрытием!');
    coverBanner.classList.add('hidden');
    return;
  }

  // Бросок d20 на атаку (с помехой, если дистанция дальняя по dnd.su)
  const isDisadvantage = res.rangeMode === 'disadvantage';
  const d20_1 = Math.floor(Math.random() * 20) + 1;
  const d20_2 = Math.floor(Math.random() * 20) + 1;
  let finalD20 = d20_1;
  let d20Detail = `${d20_1}`;

  if (isDisadvantage) {
    finalD20 = Math.min(d20_1, d20_2);
    d20Detail = `мин(${d20_1}, ${d20_2}) = ${finalD20}`;
  }

  const attackMod = 3; // Базовый бонус мастерства + характеристики
  const attackTotal = finalD20 + attackMod;

  // Бросок урона оружия
  const dmgMatch = String(weapon.damage).match(/^(\d+)d(\d+)$/);
  let dmgTotal = 0;
  const dmgRolls = [];
  if (dmgMatch) {
    const count = parseInt(dmgMatch[1], 10);
    const sides = parseInt(dmgMatch[2], 10);
    for (let i = 0; i < count; i++) {
      const r = Math.floor(Math.random() * sides) + 1;
      dmgRolls.push(r);
      dmgTotal += r;
    }
  } else {
    dmgTotal = parseInt(weapon.damage, 10) || 1;
  }
  const dmgBonus = 2;
  const finalDamage = dmgTotal + dmgBonus;

  // Определение попадания
  const targetAc = res.finalAc || 15;
  let hitStatus = '';
  if (finalD20 === 20) {
    hitStatus = '🔥 КРИТИЧЕСКОЕ ПОПАДАНИЕ!';
  } else if (finalD20 === 1) {
    hitStatus = '💀 КРИТИЧЕСКИЙ ПРОМАХ!';
  } else if (attackTotal >= targetAc) {
    hitStatus = `💥 ПОПАДАНИЕ (КД ${targetAc})!`;
  } else {
    hitStatus = `💨 ПРОМАХ (КД ${targetAc})!`;
  }

  const modeText = isDisadvantage ? ' [⚠️ С ПОМЕХОЙ: дальняя дистанция]' : '';
  const coverText = res.cover === 'half' ? ' [1/2 укрытия +2 КД]' : res.cover === 'three-quarters' ? ' [3/4 укрытия +5 КД]' : '';

  const combatText = `${weapon.icon} **${state.coverRay.attackerName}** атакует **${state.coverRay.targetName}** (${res.feet} ft) оружием **${weapon.name}**${modeText}${coverText}:\n` +
    `🎲 Бросок атаки: **${attackTotal}** (${d20Detail} + ${attackMod}) ➔ **${hitStatus}**\n` +
    `🗡️ Урон: **${finalDamage}** (${dmgRolls.length ? dmgRolls.join('+') : dmgTotal} + ${dmgBonus}) ${weapon.damageType} урона.`;

  socket.emit('chat_send', { author: state.coverRay.attackerName || state.playerName, text: combatText });
  coverBanner.classList.add('hidden');
});

// ---------------- Линейка (Ruler) ----------------
function drawRuler() {
  clearEffectsCanvas();
  const { startX, startY, currentX, currentY } = state.ruler;

  fxCtx.beginPath();
  fxCtx.strokeStyle = '#d97706';
  fxCtx.lineWidth = 3;
  fxCtx.setLineDash([8, 6]);
  fxCtx.moveTo(startX, startY);
  fxCtx.lineTo(currentX, currentY);
  fxCtx.stroke();
  fxCtx.setLineDash([]);

  const dx = currentX - startX;
  const dy = currentY - startY;
  const distancePx = Math.hypot(dx, dy);
  const fpc = state.map.feetPerCell || 5;
  const feet2d = Math.round((distancePx / state.map.gridSize) * fpc);
  const startTok = findTokenNear(startX, startY);
  const endTok = findTokenNear(currentX, currentY);
  const dzFt = (startTok && endTok && startTok.id !== endTok.id)
    ? Math.abs((Number(endTok.elevationFt) || 0) - (Number(startTok.elevationFt) || 0))
    : 0;
  const feet = dzFt > 0 ? Math.round(Math.hypot(feet2d, dzFt)) : feet2d;
  const cells = (feet / fpc).toFixed(1);

  const midX = (startX + currentX) / 2;
  const midY = (startY + currentY) / 2;
  const text = dzFt > 0 ? `${feet} ft 3D (ΔZ ${dzFt} ft)` : `${feet} ft (${cells} кл.)`;

  fxCtx.font = 'bold 15px Inter, sans-serif';
  const tw = fxCtx.measureText(text).width;

  fxCtx.fillStyle = 'rgba(15, 23, 42, 0.9)';
  fxCtx.fillRect(midX - tw / 2 - 8, midY - 14, tw + 16, 26);
  fxCtx.strokeStyle = '#d97706';
  fxCtx.lineWidth = 1;
  fxCtx.strokeRect(midX - tw / 2 - 8, midY - 14, tw + 16, 26);

  fxCtx.fillStyle = '#fff';
  fxCtx.textAlign = 'center';
  fxCtx.textBaseline = 'middle';
  fxCtx.fillText(text, midX, midY);
}

// Превью создания стены
function drawWallPreview() {
  clearEffectsCanvas();
  const { mode = 'line', startX, startY, currentX, currentY, points } = state.wallDrawing;

  fxCtx.save();
  fxCtx.strokeStyle = '#ef4444';
  fxCtx.lineWidth = 5;
  fxCtx.setLineDash([6, 6]);
  fxCtx.beginPath();

  if (mode === 'freehand' && Array.isArray(points) && points.length > 0) {
    fxCtx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      fxCtx.lineTo(points[i].x, points[i].y);
    }
    fxCtx.lineTo(currentX, currentY);
    fxCtx.stroke();
  } else if (mode === 'rect') {
    const x = Math.min(startX, currentX);
    const y = Math.min(startY, currentY);
    const w = Math.abs(currentX - startX);
    const h = Math.abs(currentY - startY);
    fxCtx.strokeRect(x, y, w, h);
  } else if (mode === 'circle') {
    const r = Math.hypot(currentX - startX, currentY - startY);
    fxCtx.arc(startX, startY, r, 0, Math.PI * 2);
    fxCtx.stroke();
  } else {
    fxCtx.moveTo(startX, startY);
    fxCtx.lineTo(currentX, currentY);
    fxCtx.stroke();
  }

  fxCtx.setLineDash([]);
  fxCtx.fillStyle = '#ef4444';
  fxCtx.beginPath();
  fxCtx.arc(startX, startY, 5, 0, Math.PI * 2);
  fxCtx.arc(currentX, currentY, 5, 0, Math.PI * 2);
  fxCtx.fill();

  if (state.wallSnapTarget) {
    fxCtx.beginPath();
    fxCtx.arc(state.wallSnapTarget.x, state.wallSnapTarget.y, 10, 0, Math.PI * 2);
    fxCtx.strokeStyle = '#22c55e';
    fxCtx.lineWidth = 2.5;
    fxCtx.stroke();
  }
  fxCtx.restore();
}

function clearEffectsCanvas() {
  fxCtx.clearRect(0, 0, effectsCanvas.width, effectsCanvas.height);
}

// ---------------- Пинг по карте ----------------
function triggerPing(x, y, color = '#d97706', emit = false) {
  if (emit) {
    socket.emit('ping_map', { x, y, color });
  }

  let radius = 6;
  const maxRadius = 70;
  let alpha = 1;

  function animate() {
    clearEffectsCanvas();
    fxCtx.beginPath();
    fxCtx.arc(x, y, radius, 0, Math.PI * 2);
    fxCtx.strokeStyle = color;
    fxCtx.lineWidth = 4;
    fxCtx.globalAlpha = alpha;
    fxCtx.stroke();

    fxCtx.beginPath();
    fxCtx.arc(x, y, radius * 0.5, 0, Math.PI * 2);
    fxCtx.fillStyle = color;
    fxCtx.globalAlpha = alpha * 0.4;
    fxCtx.fill();

    fxCtx.globalAlpha = 1;

    radius += 2.8;
    alpha -= 0.04;

    if (radius < maxRadius && alpha > 0) {
      requestAnimationFrame(animate);
    } else {
      clearEffectsCanvas();
    }
  }
  animate();
}

socket.on('ping_received', ({ x, y, color }) => {
  triggerPing(x, y, color, false);
});

// ---------------- Отрисовка Токенов ----------------
function renderTokens() {
  tokensLayer.innerHTML = '';
  state.tokens.forEach((token) => createTokenElement(token));
}

function createTokenElement(token) {
  const sizePx = (token.size || 1) * state.map.gridSize;
  const el = document.createElement('div');
  el.className = 'token';
  el.dataset.tokenId = token.id;
  el.style.width = `${sizePx}px`;
  el.style.height = `${sizePx}px`;
  el.style.backgroundColor = token.color || '#2563eb';
  el.style.border = `3px solid ${token.color || '#fff'}`;

  // Иконка / Аватар или инициалы
  if (token.avatar) {
    const img = document.createElement('img');
    img.className = 'token-avatar';
    img.src = token.avatar;
    el.appendChild(img);
  } else {
    const initials = document.createElement('span');
    initials.className = 'token-initials';
    initials.style.fontSize = `${Math.max(14, sizePx * 0.4)}px`;
    initials.textContent = (token.name || 'T').substring(0, 2).toUpperCase();
    el.appendChild(initials);
  }

  // Бейдж КД (AC)
  if (token.notes && token.notes.includes('AC')) {
    const acBadge = document.createElement('span');
    acBadge.className = 'token-ac-badge';
    acBadge.textContent = token.notes;
    el.appendChild(acBadge);
  }

  // Полоска HP
  if (token.maxHp) {
    const hpBar = document.createElement('div');
    hpBar.className = 'token-hp-bar';
    const hpFill = document.createElement('div');
    hpFill.className = 'token-hp-fill';
    const pct = Math.max(0, Math.min(100, (token.hp / token.maxHp) * 100));
    hpFill.style.width = `${pct}%`;
    if (pct < 30) hpFill.classList.add('danger');
    hpBar.appendChild(hpFill);
    el.appendChild(hpBar);
  }

  // Бейдж относительной высоты (крылышки — только при полёте; иначе просто +/- ft относительно яруса)
  const elevFt = Number(token.elevationFt) || 0;
  updateTokenElevationBadge(token, el);

  // Подпись имени
  const label = document.createElement('span');
  label.className = 'token-label';
  label.textContent = token.name;
  el.appendChild(label);

  if (state.isolateLevel && Math.abs(elevFt - (Number(state.activeElevationFt) || 0)) >= 5) {
    el.classList.add('token-other-level');
  }

  // Drag токена
  el.addEventListener('mousedown', (e) => {
    if (e.button === 0 && (state.tool === 'select' || state.tool === 'cover' || state.tool === 'weapon')) {
      if (state.tool === 'cover' || state.tool === 'weapon') {
        // Запуск атаки оружием от этого токена
        state.coverRay.active = true;
        const center = { x: token.x + sizePx / 2, y: token.y + sizePx / 2 };
        state.coverRay.startX = center.x;
        state.coverRay.startY = center.y;
        state.coverRay.currentX = center.x;
        state.coverRay.currentY = center.y;
        state.coverRay.attackerToken = token;
        state.coverRay.attackerName = token.name;
        state.coverRay.isCancelled = false;
        e.stopPropagation();
        return;
      }

      // Проверка очередности хода, ролей и прав на перемещение по правилам D&D 5e
      const check = canUserDragToken(token);
      if (!check.allowed) {
        showToast(check.reason, 'warning');
        return;
      }

      e.stopPropagation();
      state.draggingTokenId = token.id;
      state.tokenOriginalPos = { x: token.x, y: token.y };
      state.tokenOriginalElev = Number(token.elevationFt) || 0;
      const worldPos = screenToWorld(e.clientX, e.clientY);
      state.dragOffset.x = worldPos.x - token.x;
      state.dragOffset.y = worldPos.y - token.y;
      el.classList.add('dragging');
    }
  });

  // Правый клик по токену - контекстное меню
  el.addEventListener('contextmenu', (e) => {
    e.stopPropagation();
    e.preventDefault();
    showTokenContextMenu(e.clientX, e.clientY, token.id);
  });

  tokensLayer.appendChild(el);
  if (window.VttDrawFx) window.VttDrawFx.decorateTokenElement(el, token);
  updateTokenDomPosition(token);
}

function updateTokenDomPosition(token) {
  const el = document.querySelector(`[data-token-id="${token.id}"]`);
  if (!el) return;
  el.style.left = `${token.x}px`;
  el.style.top = `${token.y}px`;
  if (window.VttLighting && state.draggingTokenId !== token.id) {
    window.VttLighting.requestRender();
  }
  if (window.VttDrawFx) window.VttDrawFx.renderDrawings();
  if (window.Vtt3D) window.Vtt3D.requestSync();
}

function findTokenNear(x, y) {
  return state.tokens.find((t) => {
    const sizePx = (t.size || 1) * state.map.gridSize;
    return x >= t.x && x <= t.x + sizePx && y >= t.y && y <= t.y + sizePx;
  });
}

// ---------------- Отрисовка Мебели и Объектов ----------------
function getObjectDimensions(obj) {
  const gs = state.map.gridSize || 50;
  const wCells = obj.wCells || Math.max(1, Math.round((obj.width || gs) / gs));
  const hCells = obj.hCells || Math.max(1, Math.round((obj.height || gs) / gs));
  obj.wCells = wCells;
  obj.hCells = hCells;
  obj.width = wCells * gs;
  obj.height = hCells * gs;

  if (obj.col === undefined || obj.row === undefined) {
    obj.col = Math.round((obj.x || 0) / gs);
    obj.row = Math.round((obj.y || 0) / gs);
  }
  obj.x = obj.col * gs;
  obj.y = obj.row * gs;

  return { wCells, hCells, wPx: wCells * gs, hPx: hCells * gs };
}

function renderObjects() {
  objectsLayer.innerHTML = '';
  state.objects.forEach((obj) => createObjectElement(obj));
}

function createObjectElement(obj) {
  const { wPx, hPx } = getObjectDimensions(obj);
  const el = document.createElement('div');
  el.className = 'battle-obstacle';
  const objElev = Number(obj.elevationFt) || 0;
  const objTop = objElev + (Number(obj.heightFt) || 5);
  const activeElev = Number(state.activeElevationFt) || 0;
  if (state.isolateLevel && !(objElev <= activeElev && objTop > activeElev)) {
    el.classList.add('token-other-level');
  }
  el.dataset.objId = obj.id;
  el.style.left = `${obj.x}px`;
  el.style.top = `${obj.y}px`;
  el.style.width = `${wPx}px`;
  el.style.height = `${hPx}px`;
  el.style.backgroundColor = obj.color || '#854d0e';

  // Иконка
  const icon = document.createElement('span');
  icon.className = 'obstacle-icon';
  icon.textContent = obj.icon || '🛡️';
  el.appendChild(icon);

  // Бейдж укрытия
  const coverBadge = document.createElement('span');
  coverBadge.className = `obstacle-cover-badge ${obj.coverType || 'half'}`;
  coverBadge.textContent = obj.coverType === 'three-quarters' ? '3/4' : obj.coverType === 'total' ? 'FULL' : '1/2';
  el.appendChild(coverBadge);

  // Подпись названия
  const nameTag = document.createElement('span');
  nameTag.className = 'obstacle-name-tag';
  nameTag.textContent = obj.name;
  el.appendChild(nameTag);

  // Drag объекта
  el.addEventListener('mousedown', (e) => {
    if (e.button === 0 && (state.tool === 'select' || state.tool === 'object')) {
      e.stopPropagation();
      state.draggingObjectId = obj.id;
      const worldPos = screenToWorld(e.clientX, e.clientY);
      state.objDragOffset.x = worldPos.x - obj.x;
      state.objDragOffset.y = worldPos.y - obj.y;
      el.classList.add('dragging');
    }
  });

  // Правый клик
  el.addEventListener('contextmenu', (e) => {
    e.stopPropagation();
    e.preventDefault();
    showObjectContextMenu(e.clientX, e.clientY, obj.id);
  });

  objectsLayer.appendChild(el);
}

function updateObjectDomPosition(obj) {
  const el = document.querySelector(`[data-obj-id="${obj.id}"]`);
  if (!el) return;
  const { wPx, hPx } = getObjectDimensions(obj);
  el.style.left = `${obj.x}px`;
  el.style.top = `${obj.y}px`;
  el.style.width = `${wPx}px`;
  el.style.height = `${hPx}px`;
}

// ---------------- Socket События: Стены и Объекты ----------------
socket.on('wall_created', (newWall) => {
  state.walls.push(newWall);
  drawWalls();
  updateWallsSummaryList();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

socket.on('wall_deleted', (wallId) => {
  state.walls = state.walls.filter((w) => w.id !== wallId);
  if (state.hoveredWallId === wallId) state.hoveredWallId = null;
  drawWalls();
  updateWallsSummaryList();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

socket.on('walls_cleared', () => {
  state.walls = [];
  state.hoveredWallId = null;
  drawWalls();
  updateWallsSummaryList();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

socket.on('walls_batch_created', ({ walls }) => {
  state.walls = Array.isArray(walls) ? walls : [];
  state.hoveredWallId = null;
  drawWalls();
  updateWallsSummaryList();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

socket.on('walls_updated', ({ walls }) => {
  state.walls = Array.isArray(walls) ? walls : [];
  state.hoveredWallId = null;
  drawWalls();
  updateWallsSummaryList();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

// 3D Ярусы и 3D-блоки
socket.on('levels_updated', ({ levels }) => {
  if (Array.isArray(levels) && levels.length > 0) {
    state.levels = levels;
    drawWalls();
    if (window.Vtt3D) window.Vtt3D.requestSync();
  }
});

socket.on('block3d_created', (block) => {
  if (!Array.isArray(state.blocks3d)) state.blocks3d = [];
  if (block && !state.blocks3d.some((b) => b.id === block.id)) {
    state.blocks3d.push(block);
  }
  drawWalls();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

socket.on('block3d_updated', (block) => {
  if (!Array.isArray(state.blocks3d)) state.blocks3d = [];
  const idx = state.blocks3d.findIndex((b) => b.id === block?.id);
  if (idx !== -1) state.blocks3d[idx] = block;
  drawWalls();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

socket.on('block3d_deleted', ({ id }) => {
  state.blocks3d = (state.blocks3d || []).filter((b) => b.id !== id);
  drawWalls();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

socket.on('object_created', (newObj) => {
  state.objects.push(newObj);
  createObjectElement(newObj);
  updateObjectsSummaryList();
  if (window.VttLighting) window.VttLighting.requestRender();
});

socket.on('object_moved', ({ id, x, y }) => {
  const obj = state.objects.find((o) => o.id === id);
  if (obj) {
    obj.x = x;
    obj.y = y;
    updateObjectDomPosition(obj);
    if (window.VttLighting) window.VttLighting.requestRender();
  }
});

socket.on('object_updated', (updatedObj) => {
  const idx = state.objects.findIndex((o) => o.id === updatedObj.id);
  if (idx !== -1) {
    state.objects[idx] = updatedObj;
    renderObjects();
    updateObjectsSummaryList();
    if (window.VttLighting) window.VttLighting.requestRender();
  }
});

socket.on('object_deleted', (id) => {
  state.objects = state.objects.filter((o) => o.id !== id);
  const el = document.querySelector(`[data-obj-id="${id}"]`);
  if (el) el.remove();
  updateObjectsSummaryList();
  if (window.VttLighting) window.VttLighting.requestRender();
});

socket.on('objects_cleared', () => {
  state.objects = [];
  renderObjects();
  updateObjectsSummaryList();
  if (window.VttLighting) window.VttLighting.requestRender();
});

socket.on('objects_batch_created', ({ objects }) => {
  state.objects = Array.isArray(objects) ? objects : [];
  renderObjects();
  updateObjectsSummaryList();
  if (window.VttLighting) window.VttLighting.requestRender();
});

// Socket: Токены
socket.on('tokens_sync', ({ tokens }) => {
  if (Array.isArray(tokens)) {
    state.tokens = tokens;
    renderTokens();
    updateTokensRosterList();
    if (window.VttLighting) window.VttLighting.requestRender();
    if (window.Vtt3D) window.Vtt3D.requestSync();
  }
});

socket.on('token_moved', ({ id, x, y, elevationFt }) => {
  const token = state.tokens.find((t) => t.id === id);
  if (token) {
    token.x = x;
    token.y = y;
    if (elevationFt !== undefined && token.elevationFt !== elevationFt) {
      token.elevationFt = elevationFt;
      renderTokens();
    } else {
      updateTokenDomPosition(token);
    }
  }
});

socket.on('token_created', (token) => {
  state.tokens.push(token);
  createTokenElement(token);
  updateTokensRosterList();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

socket.on('token_updated', (token) => {
  const idx = state.tokens.findIndex((t) => t.id === token.id);
  if (idx !== -1) {
    state.tokens[idx] = token;
    renderTokens();
    updateTokensRosterList();
    if (window.VttLighting) window.VttLighting.requestRender();
    if (window.Vtt3D) window.Vtt3D.requestSync();
  }
});

socket.on('token_deleted', (id) => {
  state.tokens = state.tokens.filter((t) => t.id !== id);
  const el = document.querySelector(`[data-token-id="${id}"]`);
  if (el) el.remove();
  updateTokensRosterList();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
});

// Socket: Бой и Инициатива D&D 5e
socket.on('combat_updated', (combatData) => {
  state.combat = combatData;
  renderCombatTracker();
});

// Socket: Трансляция пунктирного маршрута перемещения
socket.on('token_drag_path', (dragData) => {
  renderRemoteDragPath(dragData);
});

socket.on('token_drag_end', () => {
  clearEffectsCanvas();
});

socket.on('move_rejected', ({ id, oldX, oldY, reason }) => {
  showToast(reason || 'Перемещение отклонено!', 'error');
  const token = state.tokens.find((t) => t.id === id);
  if (token && oldX !== undefined && oldY !== undefined) {
    token.x = oldX;
    token.y = oldY;
    updateTokenDomPosition(token);
  }
});

// Socket: Карта
socket.on('map_updated', (mapData) => {
  const oldUrl = state.map.url;
  const oldGs = state.map.gridSize || 50;
  state.map = { ...state.map, ...mapData };
  const newGs = state.map.gridSize || 50;

  if (oldUrl !== state.map.url) {
    loadMapImage(state.map.url);
  } else {
    drawGrid();
  }

  // Если изменился размер сетки — пропорционально масштабируем позиции и размеры препятствий и токенов
  if (oldGs !== newGs && oldGs > 0 && newGs > 0) {
    if (state.objects) {
      state.objects.forEach((obj) => {
        const wCells = obj.wCells || Math.max(1, Math.round((obj.width || oldGs) / oldGs));
        const hCells = obj.hCells || Math.max(1, Math.round((obj.height || oldGs) / oldGs));
        obj.wCells = wCells;
        obj.hCells = hCells;
        obj.width = wCells * newGs;
        obj.height = hCells * newGs;
        const col = Math.round(obj.x / oldGs);
        const row = Math.round(obj.y / oldGs);
        obj.x = col * newGs;
        obj.y = row * newGs;
      });
    }
    if (state.tokens) {
      state.tokens.forEach((t) => {
        const col = Math.round(t.x / oldGs);
        const row = Math.round(t.y / oldGs);
        t.x = col * newGs;
        t.y = row * newGs;
      });
    }
  }

  renderTokens();
  renderObjects();
  drawWalls();
  updateHud();
});

// ---------------- HUD & Тулбар ----------------
function updateHud() {
  gridStatusText.textContent = `Сетка: ${state.map.gridSize}px`;
  collisionStatusText.textContent = state.collisionEnabled ? '🧱 Коллизии стен: ВКЛ' : 'Коллизии стен: ВЫКЛ';
  collisionStatusText.className = `hud-tag ${state.collisionEnabled ? 'active' : ''}`;
}

function setTool(toolName) {
  state.tool = toolName;
  document.querySelectorAll('.tool-btn').forEach((b) => {
    const isThisTool = b.dataset.tool === toolName || 
      ((toolName === 'weapon' || toolName === 'cover') && (b.dataset.tool === 'weapon' || b.dataset.tool === 'cover'));
    b.classList.toggle('active', isThisTool);
  });

  viewport.className = '';
  if (toolName === 'ruler') viewport.classList.add('tool-ruler');
  if (toolName === 'cover' || toolName === 'weapon') viewport.classList.add('tool-cover');
  if (toolName === 'wall') viewport.classList.add('tool-wall');
  if (toolName === 'ping') viewport.classList.add('tool-ping');
  if (toolName === 'inpaint') viewport.classList.add('tool-inpaint');
  if (toolName === 'draw' || toolName === 'fx') viewport.classList.add('tool-ruler');

  const wallSub = document.getElementById('wall-subtoolbar');
  const drawSub = document.getElementById('draw-subtoolbar');
  const fxSub = document.getElementById('fx-subtoolbar');
  if (wallSub) wallSub.classList.toggle('hidden', toolName !== 'wall');
  if (drawSub) drawSub.classList.toggle('hidden', toolName !== 'draw');
  if (fxSub) fxSub.classList.toggle('hidden', toolName !== 'fx');

  // Подсказка в HUD
  if (toolName === 'cover' || toolName === 'weapon') {
    const w = getActiveWeapon();
    if (w.type === 'melee') {
      toolHintText.textContent = `⚔️ ${w.name}: Тяните от героя к цели (квадрат досягаемости: ${w.reach} ft, при выходе атака отменится)`;
    } else {
      toolHintText.textContent = `🏹 ${w.name}: Тяните от героя (зеленый: ${w.normalRange} ft, желтый: с помехой ${w.longRange} ft, красный: отмена)`;
    }
  } else if (toolName === 'draw') {
    toolHintText.textContent = '✏️ Выберите фигуру (линия, круг, конус, куб, текст) и тяните по карте — движок рассчитает клетки и цели';
  } else if (toolName === 'fx') {
    toolHintText.textContent = '✨ Выберите тип эффекта и кликните на карту для запуска заклинания FX';
  } else if (toolName === 'inpaint') {
    toolHintText.textContent = '🖌️ Зажмите ЛКМ и тяните прямоугольник для достройки комнаты нейросетью / генератором';
  } else if (toolName === 'wall') {
    toolHintText.textContent = '🧱 Кликните точки стены (рядом с углом — объединит), или потяните за угол чтобы сдвинуть';
  } else if (toolName === 'ruler') {
    toolHintText.textContent = '📏 Зажмите мышь и тяните для измерения расстояния в футах';
  } else {
    toolHintText.textContent = 'Подсказка: [V] выбор, [W] стена, [I] достроить область, [C] атака оружием, [R] линейка, [P] пинг';
  }

  state.hoveredWallVertex = null;
  state.wallSnapTarget = null;
  drawWalls();
}

document.querySelectorAll('.tool-btn').forEach((btn) => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
});

// Подпанель инструмента стен (отрезок, углы, кривая, прямоугольник, круг, привязка к сетке)
const WALL_MODE_HINTS = {
  line: 'Клик-клик • Углы можно тянуть',
  edit: 'Зажмите и перетащите угол стены',
  freehand: 'Зажмите ЛКМ и ведите кривую стену',
  rect: 'Зажмите и растяните комнату (4 стены)',
  circle: 'Зажмите и растяните круглую стену'
};

document.querySelectorAll('#wall-subtoolbar [data-wall-mode]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.wallDrawing.mode = btn.dataset.wallMode;
    state.wallDrawing.isDrawing = false;
    state.wallDrawing.points = [];
    clearEffectsCanvas();
    document.querySelectorAll('#wall-subtoolbar [data-wall-mode]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const readout = document.getElementById('wall-mode-readout');
    if (readout) {
      readout.textContent = `${WALL_MODE_HINTS[state.wallDrawing.mode] || ''} (${state.wallDrawing.snap ? 'с сеткой' : 'свободно'})`;
    }
    setTool('wall');
  });
});

const wallSnapCheck = document.getElementById('wall-snap-check');
if (wallSnapCheck) {
  wallSnapCheck.addEventListener('change', (e) => {
    state.wallDrawing.snap = !!e.target.checked;
    const readout = document.getElementById('wall-mode-readout');
    if (readout) {
      readout.textContent = `${WALL_MODE_HINTS[state.wallDrawing.mode] || ''} (${state.wallDrawing.snap ? 'с сеткой' : 'свободно'})`;
    }
  });
}

const btnWallClearQuick = document.getElementById('btn-wall-clear-quick');
if (btnWallClearQuick) {
  btnWallClearQuick.addEventListener('click', (e) => {
    e.stopPropagation();
    if (confirm('Удалить все стены на карте?')) {
      socket.emit('walls_clear');
    }
  });
}

// Слушатель выбора оружия в выпадающем списке
const weaponSelectEl = document.getElementById('weapon-select');
if (weaponSelectEl) {
  weaponSelectEl.addEventListener('change', (e) => {
    state.activeWeaponId = e.target.value;
    const w = getActiveWeapon();
    const iconEl = document.getElementById('weapon-tool-icon');
    const labelEl = document.getElementById('weapon-tool-label');
    if (iconEl) iconEl.textContent = w.icon;
    if (labelEl) labelEl.textContent = w.type === 'melee' ? 'Ближний' : 'Дальний';
    setTool('weapon');
  });
}

// Горячие клавиши
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

  const key = e.key.toUpperCase();
  if (key === 'V') setTool('select');
  if (key === 'R') setTool('ruler');
  if (key === 'C') setTool('weapon');
  if (key === 'W' && state.userRole === 'dm') setTool('wall');
  if (key === 'O' && state.userRole === 'dm') setTool('object');
  if (key === 'I' && state.userRole === 'dm') setTool('inpaint');
  if (key === 'P') setTool('ping');
  if (key === 'D') setTool('draw');
  if (key === 'F') setTool('fx');
  if (key === 'ESCAPE') {
    if (state.wallVertexDrag.active) {
      for (const t of state.wallVertexDrag.targets) {
        const wall = state.walls.find((w) => w.id === t.wallId);
        if (!wall) continue;
        if (t.end === '1') {
          wall.x1 = t.origX;
          wall.y1 = t.origY;
        } else {
          wall.x2 = t.origX;
          wall.y2 = t.origY;
        }
      }
      state.wallVertexDrag.active = false;
      state.wallVertexDrag.targets = [];
      viewport.classList.remove('grabbing');
      drawWalls();
      if (window.VttLighting) window.VttLighting.requestRender();
    }
    state.wallVertexDrag.pending = false;
    state.wallDrawing.isDrawing = false;
    state.wallSnapTarget = null;
    state.inpaintSelection.active = false;
    clearEffectsCanvas();
    hideContextMenus();
    coverBanner.classList.add('hidden');
  }
});

// Сброс вида к началу
document.getElementById('btn-reset-view').addEventListener('click', () => {
  state.view.x = 80;
  state.view.y = 80;
  state.view.scale = 1;
  updateTransform();
});

// ---------------- Пресеты Мебели и Преград ----------------
document.querySelectorAll('.preset-obj-card').forEach((card) => {
  card.addEventListener('click', () => {
    const preset = card.dataset.preset;
    const gs = state.map.gridSize;
    const worldCenter = screenToWorld(viewport.clientWidth / 2, viewport.clientHeight / 2);
    const snapCenter = snapToGridPoint(worldCenter.x, worldCenter.y);

    let objData = {
      name: 'Баррикада',
      x: snapCenter.x,
      y: snapCenter.y,
      wCells: 2,
      hCells: 1,
      width: gs * 2,
      height: gs,
      coverType: 'half',
      color: '#854d0e',
      icon: '🛡️'
    };

    if (preset === 'table') {
      objData = { name: 'Дубовый стол', x: snapCenter.x, y: snapCenter.y, wCells: 2, hCells: 1, width: gs * 2, height: gs, coverType: 'half', color: '#78350f', icon: '🪵' };
    } else if (preset === 'pillar') {
      objData = { name: 'Каменная колонна', x: snapCenter.x, y: snapCenter.y, wCells: 1, hCells: 1, width: gs, height: gs, coverType: 'three-quarters', color: '#475569', icon: '🏛️' };
    } else if (preset === 'sandbags') {
      objData = { name: 'Мешки с песком', x: snapCenter.x, y: snapCenter.y, wCells: 2, hCells: 1, width: gs * 2, height: gs, coverType: 'half', color: '#b45309', icon: '🪨' };
    } else if (preset === 'iron-door') {
      objData = { name: 'Железная дверь', x: snapCenter.x, y: snapCenter.y, wCells: 1, hCells: 1, width: gs, height: gs, coverType: 'total', color: '#334155', icon: '🚪' };
    } else if (preset === 'crates') {
      objData = { name: 'Штабель ящиков', x: snapCenter.x, y: snapCenter.y, wCells: 2, hCells: 2, width: gs * 2, height: gs * 2, coverType: 'three-quarters', color: '#92400e', icon: '📦' };
    }

    socket.emit('object_create', objData);
  });
});

// Очистка всех стен и объектов
document.getElementById('btn-clear-walls').addEventListener('click', () => {
  if (confirm('Удалить все стены на карте?')) {
    socket.emit('walls_clear');
  }
});

document.getElementById('btn-clear-objects').addEventListener('click', () => {
  if (confirm('Удалить все объекты мебели и преграды на карте?')) {
    socket.emit('objects_clear');
  }
});

document.getElementById('btn-draw-wall-mode').addEventListener('click', () => {
  setTool('wall');
});

// Списки объектов и токенов в сайдбаре
function updateObjectsSummaryList() {
  const container = document.getElementById('objects-summary-list');
  if (!container) return;
  container.innerHTML = '';

  state.objects.forEach((obj) => {
    const item = document.createElement('div');
    item.className = 'summary-item';
    item.innerHTML = `
      <span>${obj.icon || '🛡️'} <strong>${obj.name}</strong> (${obj.coverType})</span>
      <button class="del-btn" title="Удалить">✕</button>
    `;
    item.querySelector('.del-btn').addEventListener('click', () => {
      socket.emit('object_delete', obj.id);
    });
    container.appendChild(item);
  });
}

function updateWallsSummaryList() {
  if (!wallsSummaryList) return;
  wallsSummaryList.innerHTML = '';
  if (wallsCountBadge) {
    wallsCountBadge.textContent = state.walls.length;
  }

  if (state.walls.length === 0) {
    wallsSummaryList.innerHTML = '<div class="empty-list-hint" style="color:var(--text-muted);font-size:12px;padding:8px 4px;">Стен пока нет. Постройте стену инструментом [W].</div>';
    return;
  }

  state.walls.forEach((wall, idx) => {
    const lenPx = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
    const cells = (lenPx / state.map.gridSize).toFixed(1);
    const feet = Math.round(cells * state.map.feetPerCell);

    const isDm = state.userRole === 'dm';
    const item = document.createElement('div');
    item.className = 'summary-item';
    item.innerHTML = `
      <span>🧱 <strong>Стена #${idx + 1}</strong> (${feet} ft / ${cells} кл.)</span>
      ${isDm ? '<button class="del-btn" title="Сломать / удалить эту стену">✕</button>' : ''}
    `;

    item.addEventListener('mouseenter', () => {
      state.hoveredWallId = wall.id;
      drawWalls();
    });
    item.addEventListener('mouseleave', () => {
      if (state.hoveredWallId === wall.id) {
        state.hoveredWallId = null;
        drawWalls();
      }
    });

    const delBtn = item.querySelector('.del-btn');
    if (delBtn) {
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        socket.emit('wall_delete', wall.id);
      });
    }

    wallsSummaryList.appendChild(item);
  });
}

function updateTokensRosterList() {
  const container = document.getElementById('tokens-roster-list');
  if (!container) return;
  container.innerHTML = '';

  state.tokens.forEach((token) => {
    const item = document.createElement('div');
    item.className = 'summary-item';
    item.innerHTML = `
      <span><strong>${token.name}</strong> — ${token.hp}/${token.maxHp} HP</span>
      <button class="del-btn" title="Удалить">✕</button>
    `;
    item.querySelector('.del-btn').addEventListener('click', () => {
      socket.emit('token_delete', token.id);
    });
    container.appendChild(item);
  });
}

// ---------------- Модальные окна ----------------
const modalToken = document.getElementById('modal-token');
const modalObstacle = document.getElementById('modal-obstacle');
const modalMap = document.getElementById('modal-map');

document.getElementById('btn-add-token').addEventListener('click', () => modalToken.classList.add('open'));
document.getElementById('btn-quick-add-token').addEventListener('click', () => modalToken.classList.add('open'));
document.getElementById('btn-add-obstacle').addEventListener('click', () => modalObstacle.classList.add('open'));
document.getElementById('btn-map-settings').addEventListener('click', () => {
  document.getElementById('grid-size-slider').value = state.map.gridSize;
  document.getElementById('grid-size-val').textContent = `${state.map.gridSize} px`;
  document.getElementById('grid-enabled-check').checked = state.map.gridEnabled;
  document.getElementById('snap-to-grid-check').checked = state.map.snapToGrid;
  document.getElementById('collision-enabled-check').checked = state.collisionEnabled;
  document.getElementById('map-url-input').value = state.map.url;
  modalMap.classList.add('open');
});

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById(btn.dataset.close).classList.remove('open');
  });
});

// Создание токена
document.getElementById('btn-confirm-add-token').addEventListener('click', () => {
  const name = document.getElementById('token-name-input').value.trim() || 'Герой';
  const hp = parseInt(document.getElementById('token-hp-input').value, 10) || 20;
  const ac = parseInt(document.getElementById('token-ac-input').value, 10) || 15;
  const size = parseInt(document.getElementById('token-size-input').value, 10) || 1;
  const color = document.getElementById('token-color-input').value;
  const avatar = document.getElementById('token-avatar-input').value.trim();
  const brightLight = parseInt(document.getElementById('token-bright-light-input')?.value, 10) || 0;
  const dimLight = parseInt(document.getElementById('token-dim-light-input')?.value, 10) || 0;
  const rawDv = parseInt(document.getElementById('token-darkvision-input')?.value, 10);
  const darkvision = Number.isNaN(rawDv) ? 60 : rawDv;

  const worldCenter = screenToWorld(viewport.clientWidth / 2, viewport.clientHeight / 2);
  const snapCenter = snapToGridPoint(worldCenter.x, worldCenter.y);

  socket.emit('token_create', {
    name,
    hp,
    maxHp: hp,
    size,
    color,
    notes: `AC ${ac}`,
    avatar,
    brightLight,
    dimLight,
    darkvision,
    speed: 30,
    remainingSpeed: 30,
    dex: 10,
    isPlayerToken: false,
    x: snapCenter.x,
    y: snapCenter.y
  });

  modalToken.classList.remove('open');
});

// ---------------- Управление Боем и Инициативой D&D 5e ----------------
document.getElementById('btn-start-combat')?.addEventListener('click', (e) => {
  e.preventDefault();
  const roomId = state.roomId || state.room || 'default';
  console.log('[Combat] Запуск боя для комнаты:', roomId, 'роль:', state.userRole);
  showToast('⚔️ Запуск боя и бросок инициативы D&D 5e...', 'success');
  socket.emit('combat_start', {
    roomId,
    isDm: state.userRole === 'dm'
  });
});

document.getElementById('btn-next-turn')?.addEventListener('click', (e) => {
  e.preventDefault();
  const roomId = state.roomId || state.room || 'default';
  socket.emit('combat_next_turn', {
    roomId,
    isDm: state.userRole === 'dm'
  });
});

document.getElementById('btn-end-combat')?.addEventListener('click', (e) => {
  e.preventDefault();
  if (confirm('Вы уверены, что хотите завершить текущий бой и вернуть свободный режим расстановки?')) {
    const roomId = state.roomId || state.room || 'default';
    socket.emit('combat_end', {
      roomId,
      isDm: state.userRole === 'dm'
    });
  }
});

document.getElementById('btn-confirm-placement-init')?.addEventListener('click', (e) => {
  e.preventDefault();
  const roomId = state.roomId || state.room || 'default';
  socket.emit('combat_placement_confirm', {
    roomId,
    isDm: state.userRole === 'dm'
  });
});

// ---------------- Уведомления и Тосты VTT ----------------
function showToast(text, type = 'error') {
  const toast = document.getElementById('vtt-toast');
  if (!toast) return;
  toast.textContent = text;
  toast.className = `vtt-toast ${type}`;
  toast.classList.remove('hidden');
  clearTimeout(toast._timeout);
  toast._timeout = setTimeout(() => {
    toast.classList.add('hidden');
  }, 2800);
}

// ---------------- Проверка прав на перемещение и очередности хода D&D 5e ----------------
function canUserDragToken(token) {
  if (!token) return { allowed: false, reason: 'Токен не найден' };

  // 1. ЕСЛИ БОЙ АКТИВЕН: строгое соблюдение очередности ходов и лимитов скорости
  if (state.combat && state.combat.active) {
    // А. Бой приостановлен (подключился новый игрок)
    if (state.combat.isPaused) {
      if (state.userRole === 'dm' && state.combat.pendingPlacement?.tokenId === token.id) {
        return { allowed: true };
      }
      return { allowed: false, reason: '⏸️ Бой приостановлен! Мастер расставляет нового игрока на карте.' };
    }

    // Б. Бой идет: проверяем чей ход
    const activeCombatant = state.combat.order && state.combat.order[state.combat.turnIndex];
    if (!activeCombatant) return { allowed: false, reason: 'Очередь боя пуста' };

    const isTokenTurn = activeCombatant.tokenId === token.id;

    if (state.userRole === 'player') {
      const isMyToken = (token.ownerSocketId === socket.id) ||
                        (state.characterData?.tokenId && token.id === state.characterData.tokenId) ||
                        (token.isPlayerToken && token.name && token.name.trim().toLowerCase() === state.playerName.trim().toLowerCase());
      if (!isMyToken) {
        return { allowed: false, reason: '✋ Вы можете перемещать только своего персонажа!' };
      }
      if (!isTokenTurn) {
        return { allowed: false, reason: `⌛ Сейчас не ваш ход! Текущий ход делает: ${activeCombatant.name}` };
      }
      const remSpeed = activeCombatant.remainingSpeed !== undefined ? activeCombatant.remainingSpeed : (activeCombatant.speed || 30);
      if (remSpeed <= 0) {
        return { allowed: false, reason: '🚫 У вас закончилась скорость перемещения в этом раунде (0 ft)!' };
      }
      return { allowed: true, remainingSpeed: remSpeed, maxSpeed: activeCombatant.speed || 30 };
    } else if (state.userRole === 'dm') {
      // Мастер перемещает существ только в их ходы
      if (!isTokenTurn) {
        return { allowed: false, reason: `⌛ В бою существа ходят по очереди! Сейчас ходит: ${activeCombatant.name}` };
      }
      const remSpeed = activeCombatant.remainingSpeed !== undefined ? activeCombatant.remainingSpeed : (activeCombatant.speed || 30);
      return { allowed: true, remainingSpeed: remSpeed, maxSpeed: activeCombatant.speed || 30 };
    }
  }

  // 2. ЕСЛИ БОЙ НЕ АКТИВЕН (Свободный режим / смена локаций / подготовка)
  // Мастер может свободно расставлять и перемещать абсолютно ВСЕХ существ без ограничений
  if (state.userRole === 'dm') {
    return { allowed: true, remainingSpeed: 9999, maxSpeed: 9999 };
  }

  // Игрок вне боя может двигать только своего персонажа
  const isMyToken = (token.ownerSocketId === socket.id) ||
                    (state.characterData?.tokenId && token.id === state.characterData.tokenId) ||
                    (token.isPlayerToken && token.name && token.name.trim().toLowerCase() === state.playerName.trim().toLowerCase());
  if (!isMyToken) {
    return { allowed: false, reason: '✋ Вы можете перемещать только своего персонажа!' };
  }

  return { allowed: true, remainingSpeed: token.speed || 30, maxSpeed: token.speed || 30 };
}

// ---------------- Отрисовка пунктирного маршрута перемещения (в полклетки толщиной) ----------------
function drawDashedMovementPath(origX, origY, currentX, currentY, token, remSpeed, maxSpeed) {
  clearEffectsCanvas();
  const gs = state.map.gridSize;
  const fpc = state.map.feetPerCell || 5;
  const sizePx = (token.size || 1) * gs;

  const startCenter = { x: origX + sizePx / 2, y: origY + sizePx / 2 };
  const currentCenter = { x: currentX + sizePx / 2, y: currentY + sizePx / 2 };

  const dxCells = Math.round(Math.abs(currentX - origX) / gs);
  const dyCells = Math.round(Math.abs(currentY - origY) / gs);
  const distCells = Math.max(dxCells, dyCells);
  const distFeet = distCells * fpc;

  const isCombatActive = state.combat && state.combat.active && !state.combat.isPaused;
  const isExceeded = isCombatActive ? (distFeet > remSpeed) : false;

  fxCtx.save();

  // 1. Широкая полуклеточная пунктирная линия (gs * 0.5 толщиной)
  fxCtx.lineWidth = Math.max(16, gs * 0.5);
  fxCtx.lineCap = 'round';
  fxCtx.lineJoin = 'round';
  fxCtx.setLineDash([gs * 0.35, gs * 0.25]);

  if (isExceeded) {
    fxCtx.strokeStyle = 'rgba(239, 68, 68, 0.45)';
  } else {
    fxCtx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
  }

  fxCtx.beginPath();
  fxCtx.moveTo(startCenter.x, startCenter.y);
  fxCtx.lineTo(currentCenter.x, currentCenter.y);
  fxCtx.stroke();

  // 2. Четкая внутренняя линия
  fxCtx.lineWidth = 4;
  fxCtx.strokeStyle = isExceeded ? '#ef4444' : '#10b981';
  fxCtx.stroke();
  fxCtx.setLineDash([]);

  // 3. Маркер начальной клетки
  fxCtx.beginPath();
  fxCtx.arc(startCenter.x, startCenter.y, 8, 0, Math.PI * 2);
  fxCtx.fillStyle = isExceeded ? '#ef4444' : '#10b981';
  fxCtx.fill();

  // 4. Плавающий бейдж с расстоянием и шагами
  const midX = (startCenter.x + currentCenter.x) / 2;
  const midY = (startCenter.y + currentCenter.y) / 2;

  const badgeText = isCombatActive
    ? `👣 ${distFeet} ft (${distCells} кл.) / ост. ${Math.max(0, remSpeed - distFeet)} ft`
    : `👣 ${distFeet} ft (${distCells} кл.)`;

  fxCtx.font = 'bold 14px "Segoe UI", sans-serif';
  const textWidth = fxCtx.measureText(badgeText).width;
  const pad = 12;
  const bh = 30;
  const bw = textWidth + pad * 2;
  const bx = midX - bw / 2;
  const by = midY - bh / 2 - 20;

  fxCtx.fillStyle = isExceeded ? 'rgba(127, 29, 29, 0.94)' : 'rgba(15, 23, 42, 0.92)';
  fxCtx.strokeStyle = isExceeded ? '#ef4444' : '#10b981';
  fxCtx.lineWidth = 2;
  fxCtx.beginPath();
  fxCtx.roundRect(bx, by, bw, bh, 8);
  fxCtx.fill();
  fxCtx.stroke();

  fxCtx.fillStyle = '#ffffff';
  fxCtx.textAlign = 'center';
  fxCtx.textBaseline = 'middle';
  fxCtx.fillText(badgeText, midX, by + bh / 2);

  fxCtx.restore();
}

let lastDragPathTime = 0;
function emitThrottledDragPath(tokenId, startX, startY, currentX, currentY, isPlayerToken, distFeet, remSpeed, maxSpeed) {
  const now = performance.now();
  if (now - lastDragPathTime > 40) {
    lastDragPathTime = now;
    socket.emit('token_drag_path', {
      tokenId,
      startX,
      startY,
      currentX,
      currentY,
      isPlayerToken,
      distFeet,
      remSpeed,
      maxSpeed,
      isExceeded: distFeet > remSpeed
    });
  }
}

function renderRemoteDragPath(dragData) {
  // ДМ видит перемещение всех героев и NPC; игроки видят только своих собственных героев
  if (state.userRole !== 'dm') return;
  const token = state.tokens.find((t) => t.id === dragData.tokenId);
  if (!token) return;
  drawDashedMovementPath(
    dragData.startX,
    dragData.startY,
    dragData.currentX,
    dragData.currentY,
    token,
    dragData.remSpeed || 30,
    dragData.maxSpeed || 30
  );
}

// ---------------- Отрисовка Трекера Инициативы и Боя ----------------
function renderCombatTracker() {
  const idleView = document.getElementById('combat-idle-view');
  const activeView = document.getElementById('combat-active-view');
  const roundNumEl = document.getElementById('combat-round-num');
  const activeNameEl = document.getElementById('combat-active-name');
  const remSpeedEl = document.getElementById('combat-remaining-speed');
  const maxSpeedEl = document.getElementById('combat-max-speed');
  const speedBadge = document.getElementById('combat-speed-badge');
  const nextTurnBtn = document.getElementById('btn-next-turn');
  const orderListEl = document.getElementById('initiative-order-list');
  const pauseBanner = document.getElementById('combat-pause-banner');
  const pausePlayerName = document.getElementById('pause-player-name');

  const combat = state.combat || { active: false, order: [] };

  if (!combat.active) {
    if (idleView) idleView.classList.remove('hidden');
    if (activeView) activeView.classList.add('hidden');
    if (pauseBanner) pauseBanner.classList.add('hidden');
    if (orderListEl) orderListEl.innerHTML = '';
    return;
  }

  // Бой активен
  if (idleView) idleView.classList.add('hidden');
  if (activeView) activeView.classList.remove('hidden');

  if (roundNumEl) roundNumEl.textContent = combat.round || 1;

  const currentCombatant = combat.order && combat.order[combat.turnIndex];
  if (currentCombatant) {
    if (activeNameEl) activeNameEl.textContent = currentCombatant.name;
    const remSpeed = currentCombatant.remainingSpeed !== undefined ? currentCombatant.remainingSpeed : (currentCombatant.speed || 30);
    const maxSpd = currentCombatant.speed || 30;
    if (remSpeedEl) remSpeedEl.textContent = remSpeed;
    if (maxSpeedEl) maxSpeedEl.textContent = maxSpd;

    if (speedBadge) {
      speedBadge.className = 'speed-badge';
      if (remSpeed <= 0) speedBadge.classList.add('exhausted');
      else if (remSpeed < maxSpd) speedBadge.classList.add('warning');
    }

    // Проверяем: наш ли это ход?
    const isMyTurn = (currentCombatant.ownerSocketId === socket.id) ||
                     (state.characterData?.tokenId && currentCombatant.tokenId === state.characterData.tokenId) ||
                     (currentCombatant.isPlayer && currentCombatant.name.trim().toLowerCase() === state.playerName.trim().toLowerCase());

    if (nextTurnBtn) {
      if (state.userRole === 'dm' || isMyTurn) {
        nextTurnBtn.style.display = 'inline-flex';
        if (isMyTurn) nextTurnBtn.classList.add('pulse-active');
        else nextTurnBtn.classList.remove('pulse-active');
      } else {
        nextTurnBtn.style.display = 'none';
      }
    }
  }

  // Отрисовка очереди инициативы
  if (orderListEl && combat.order) {
    orderListEl.innerHTML = '';
    combat.order.forEach((item, idx) => {
      const isTurn = idx === combat.turnIndex;
      const chip = document.createElement('div');
      chip.className = `initiative-chip ${isTurn ? 'active-turn' : ''} ${item.isPlayer ? 'player-chip' : 'monster-chip'}`;
      chip.title = `Инициатива: ${item.initiative} (d20: ${item.d20}, ЛОВ ${item.dexMod >= 0 ? '+' : ''}${item.dexMod}). Нажмите для центрирования на фигурке.`;

      const orderSpan = document.createElement('span');
      orderSpan.className = 'chip-order-num';
      orderSpan.textContent = `#${idx + 1}`;
      chip.appendChild(orderSpan);

      const scoreSpan = document.createElement('span');
      scoreSpan.className = 'chip-score';
      scoreSpan.textContent = `🎲 ${item.initiative}`;
      chip.appendChild(scoreSpan);

      const dot = document.createElement('span');
      dot.className = 'chip-dot';
      dot.style.backgroundColor = item.color || '#3b82f6';
      chip.appendChild(dot);

      const nameSpan = document.createElement('span');
      nameSpan.className = 'chip-name';
      nameSpan.textContent = item.name;
      chip.appendChild(nameSpan);

      const spdSpan = document.createElement('span');
      spdSpan.className = 'chip-speed';
      const curSpd = item.remainingSpeed !== undefined ? item.remainingSpeed : (item.speed || 30);
      spdSpan.textContent = `👣 ${curSpd} ft`;
      chip.appendChild(spdSpan);

      chip.addEventListener('click', () => {
        panToToken(item.tokenId);
      });

      orderListEl.appendChild(chip);
    });
  }

  // Баннер паузы боя при заходе нового игрока
  if (pauseBanner) {
    if (combat.isPaused) {
      pauseBanner.classList.remove('hidden');
      if (pausePlayerName) {
        pausePlayerName.textContent = combat.pendingPlacement?.characterName || combat.pendingPlacement?.playerName || 'Новый игрок';
      }
    } else {
      pauseBanner.classList.add('hidden');
    }
  }
}

function panToToken(tokenId) {
  const token = state.tokens.find((t) => t.id === tokenId);
  if (!token) return;
  const sizePx = ((token.size || 1) * state.map.gridSize) / 2;
  const targetX = token.x + sizePx;
  const targetY = token.y + sizePx;

  const vpRect = viewport.getBoundingClientRect();
  state.view.x = vpRect.width / 2 - targetX * state.view.scale;
  state.view.y = vpRect.height / 2 - targetY * state.view.scale;
  updateTransform();
}

// Пресеты токенов в модалке
document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('token-name-input').value = btn.dataset.name;
    document.getElementById('token-color-input').value = btn.dataset.color;
    document.getElementById('token-hp-input').value = btn.dataset.hp;
    if (btn.dataset.ac) document.getElementById('token-ac-input').value = btn.dataset.ac;
    if (btn.dataset.size) document.getElementById('token-size-input').value = btn.dataset.size;
  });
});

// Создание мебели/преграды
document.getElementById('btn-confirm-add-obstacle').addEventListener('click', () => {
  const name = document.getElementById('obj-name-input').value.trim() || 'Преграда';
  const coverType = document.getElementById('obj-cover-select').value;
  const wCells = parseInt(document.getElementById('obj-width-input').value, 10) || 2;
  const hCells = parseInt(document.getElementById('obj-height-input').value, 10) || 1;
  const icon = document.getElementById('obj-icon-input').value.trim() || '🛡️';
  const color = document.getElementById('obj-color-input').value;
  const imageUrl = document.getElementById('obj-img-input').value.trim();

  const worldCenter = screenToWorld(viewport.clientWidth / 2, viewport.clientHeight / 2);
  const snapCenter = snapToGridPoint(worldCenter.x, worldCenter.y);

  socket.emit('object_create', {
    name,
    coverType,
    wCells,
    hCells,
    width: wCells * state.map.gridSize,
    height: hCells * state.map.gridSize,
    color,
    icon,
    imageUrl,
    x: snapCenter.x,
    y: snapCenter.y
  });

  modalObstacle.classList.remove('open');
});

// Настройки карты: живое пропорциональное масштабирование сетки, препятствий и токенов
document.getElementById('grid-size-slider').addEventListener('input', (e) => {
  const newGs = parseInt(e.target.value, 10) || 50;
  document.getElementById('grid-size-val').textContent = `${newGs} px`;
  state.map.gridSize = newGs;
  drawGrid();

  // Препятствия мгновенно подстраиваются под новый размер клеток!
  if (state.objects) {
    state.objects.forEach((obj) => {
      getObjectDimensions(obj);
      updateObjectDomPosition(obj);
    });
  }

  // Токены также сохраняют свои клетки
  if (state.tokens) {
    state.tokens.forEach((t) => {
      const col = t.col !== undefined ? t.col : Math.round(t.x / (state.map.gridSize || 50));
      const row = t.row !== undefined ? t.row : Math.round(t.y / (state.map.gridSize || 50));
      t.col = col;
      t.row = row;
      t.x = col * newGs;
      t.y = row * newGs;
      updateTokenDomPosition(t);
    });
  }
  updateHud();
});

document.querySelectorAll('.map-card').forEach((card) => {
  card.addEventListener('click', () => {
    document.querySelectorAll('.map-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    document.getElementById('map-url-input').value = card.dataset.url;
  });
});

document.getElementById('btn-save-map').addEventListener('click', () => {
  const newUrl = document.getElementById('map-url-input').value.trim() || state.map.url;
  const gridSize = parseInt(document.getElementById('grid-size-slider').value, 10);
  const gridColor = document.getElementById('grid-color-select').value;
  const gridEnabled = document.getElementById('grid-enabled-check').checked;
  const snapToGrid = document.getElementById('snap-to-grid-check').checked;
  state.collisionEnabled = document.getElementById('collision-enabled-check').checked;

  socket.emit('map_update', {
    url: newUrl,
    gridSize,
    gridColor,
    gridEnabled,
    snapToGrid
  });

  const lightEnabledEl = document.getElementById('lighting-enabled-check');
  if (lightEnabledEl) {
    socket.emit('lighting_update', {
      roomId: state.roomId || state.room || 'default',
      enabled: lightEnabledEl.checked,
      explorerMode: document.getElementById('lighting-explorer-check')?.checked !== false,
      dmSeeAll: document.getElementById('lighting-dm-see-check')?.checked !== false,
      globalDarkness: (parseInt(document.getElementById('lighting-darkness-slider')?.value, 10) || 85) / 100
    });
  }

  updateHud();
  modalMap.classList.remove('open');
});

// --------------------------------------------------------------------------
// ИНТЕЛЛЕКТУАЛЬНЫЙ АНАЛИЗАТОР ПРОМПТОВ И СИНТЕЗАТОР ТАКТИЧЕСКИХ КАРТ D&D
// --------------------------------------------------------------------------

// Парсер семантики текстового описания (поддерживает русский и английский языки)
function analyzeTacticalPrompt(promptStr) {
  const p = String(promptStr || '').toLowerCase();
  if (!p.trim()) return [];

  const requests = [];
  const seenTypes = new Set();

  const addReq = (req) => {
    if (!seenTypes.has(req.type)) {
      seenTypes.add(req.type);
      requests.push(req);
    }
  };

  const isSpiral = /винтов|спирал|spiral/i.test(p);
  const mentionsUp = /(вверх|наверх|подъем|верхн|2\s*этаж|втор.*этаж|выход|наружу|up)/i.test(p);
  const mentionsDown = /(вниз|спуск|катакомб|подвал|глуб|глубок|down)/i.test(p);
  const mentionsStairs = /(лестниц|ступен|трап|спуск|подъем|stair|step)/i.test(p);

  // 1. Лестницы: Четко разделяем "вверх" и "вниз"
  if (mentionsStairs || mentionsUp || mentionsDown) {
    if (mentionsUp && mentionsDown) {
      addReq({ type: 'stairs_up', label: isSpiral ? '🌀 Винтовая лестница вверх' : '🪜 Каменная лестница вверх', shortName: 'Лестница вверх', isSpiral });
      addReq({ type: 'stairs_down', label: isSpiral ? '🌀 Винтовая лестница вниз' : '🪜 Каменная лестница вниз', shortName: 'Лестница вниз', isSpiral });
    } else if (mentionsUp) {
      addReq({ type: 'stairs_up', label: isSpiral ? '🌀 Винтовая лестница вверх' : '🪜 Каменная лестница вверх', shortName: 'Лестница вверх', isSpiral });
    } else if (mentionsDown) {
      addReq({ type: 'stairs_down', label: isSpiral ? '🌀 Винтовая лестница вниз' : '🪜 Каменная лестница вниз', shortName: 'Лестница вниз', isSpiral });
    } else if (mentionsStairs) {
      addReq({ type: 'stairs_down', label: isSpiral ? '🌀 Винтовая лестница' : '🪜 Каменная лестница вниз', shortName: 'Лестница', isSpiral });
    }
  }

  // 2. Руны / Магический круг
  if (/рун|магическ.*круг|круг.*призыв|пентаграмм|rune|circle|sigil/i.test(p)) {
    addReq({ type: 'magic_runes', label: '✨ Магический круг рун', shortName: 'Руны' });
  }

  // 3. Алтарь / Жертвенник
  if (/алтар|жертвенник|altar|shrine/i.test(p)) {
    addReq({ type: 'altar', label: '🩸 Кровавый алтарь', shortName: 'Алтарь' });
  }

  // 4. Тюрьма / камеры с решетками
  if (/тюрьм|клетк|решетк|камер|плен|кандал|заключен|prison|jail|cells|bars/i.test(p)) {
    addReq({ type: 'prison_block', label: '⛓️ Тюремный блок с решетками', shortName: 'Тюрьма' });
  }

  // 5. Тронный зал
  if (/трон|корол|цар|throne/i.test(p)) {
    addReq({ type: 'throne_room', label: '👑 Тронный зал', shortName: 'Трон' });
  }

  // 6. Сокровищница / сундуки
  if (/сокровищ|сундук|клад|золот|драгоцен|treasure|chest/i.test(p)) {
    addReq({ type: 'treasury', label: '💰 Сокровищница', shortName: 'Сокровищница' });
  }

  // 7. Библиотека / книги / архив
  if (/библиот|книг|архив|свитк|library|book/i.test(p)) {
    addReq({ type: 'library', label: '📚 Библиотека', shortName: 'Библиотека' });
  }

  // 8. Колодец / бассейн / фонтан
  if (/колодец|фонтан|бассейн|вод|источник|well|fountain|pool/i.test(p)) {
    addReq({ type: 'well', label: '💧 Каменный колодец', shortName: 'Колодец' });
  }

  // 9. Склеп / саркофаги / гробница
  if (/склеп|саркофаг|гробниц|могил|усыпальниц|crypt|tomb/i.test(p)) {
    addReq({ type: 'crypt', label: '⚰️ Склеп с саркофагами', shortName: 'Склеп' });
  }

  // 10. Кузница / лава / наковальня
  if (/кузниц|наковальн|лав|горн|forge|anvil|lava/i.test(p)) {
    addReq({ type: 'forge', label: '🔥 Кузница', shortName: 'Кузница' });
  }

  // 11. Оружейная / казармы
  if (/оружейн|казарм|стойк.*оружи|armory|barracks/i.test(p)) {
    addReq({ type: 'armory', label: '⚔️ Оружейная', shortName: 'Оружейная' });
  }

  return requests;
}

// Отрисовка красивого тактического бейджа на карте
function drawTacticalBadge(ctx, x, y, text, bgColor, borderColor) {
  ctx.save();
  ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const tw = ctx.measureText(text).width;
  const padX = 10;
  const h = 22;
  const w = tw + padX * 2;
  const rx = x - w / 2;
  const ry = y - h / 2;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath(); ctx.roundRect(rx + 2, ry + 2, w, h, 6); ctx.fill();
    ctx.fillStyle = bgColor;
    ctx.beginPath(); ctx.roundRect(rx, ry, w, h, 6); ctx.fill();
    ctx.strokeStyle = borderColor; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(rx, ry, w, h, 6); ctx.stroke();
  } else {
    ctx.fillRect(rx + 2, ry + 2, w, h);
    ctx.fillStyle = bgColor;
    ctx.fillRect(rx, ry, w, h);
    ctx.strokeStyle = borderColor; ctx.lineWidth = 1.5;
    ctx.strokeRect(rx, ry, w, h);
  }

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 1);
  ctx.restore();
}

// Helper: Название карты с полным перечислением всех сгенерированных элементов
function getMapTitleByType(type, prompt = '') {
  let baseTitle = '🗺️ Боевая карта D&D';
  switch (type) {
    case 'dungeon': baseTitle = '🏰 Подземелье'; break;
    case 'tavern': baseTitle = '🍺 Таверна'; break;
    case 'house': baseTitle = '🏠 Жилой дом'; break;
    case 'cave': baseTitle = '⛰️ Пещера'; break;
    case 'temple': baseTitle = '🏛️ Храм'; break;
    case 'forest': baseTitle = '🌲 Лесные руины'; break;
    case 'village': baseTitle = '🏘️ Деревня'; break;
  }

  const reqs = analyzeTacticalPrompt(prompt);
  if (reqs.length > 0) {
    const names = reqs.map(r => r.shortName);
    return `${baseTitle} (${names.join(', ')})`;
  }
  return baseTitle;
}

function extractClientGridWalls(grid, cols, rows, gs) {
  const walls = [];
  for (let r = 0; r < rows; r++) {
    let startC = null;
    for (let c = 0; c <= cols; c++) {
      const isEdge = c < cols && grid[r][c] > 0 && (r === 0 || grid[r - 1][c] === 0);
      if (isEdge && startC === null) startC = c;
      else if (!isEdge && startC !== null) {
        walls.push({ x1: startC * gs, y1: r * gs, x2: c * gs, y2: r * gs, coverType: 'total' });
        startC = null;
      }
    }
    startC = null;
    for (let c = 0; c <= cols; c++) {
      const isEdge = c < cols && grid[r][c] > 0 && (r === rows - 1 || grid[r + 1][c] === 0);
      if (isEdge && startC === null) startC = c;
      else if (!isEdge && startC !== null) {
        walls.push({ x1: startC * gs, y1: (r + 1) * gs, x2: c * gs, y2: (r + 1) * gs, coverType: 'total' });
        startC = null;
      }
    }
  }
  for (let c = 0; c < cols; c++) {
    let startR = null;
    for (let r = 0; r <= rows; r++) {
      const isEdge = r < rows && grid[r][c] > 0 && (c === 0 || grid[r][c - 1] === 0);
      if (isEdge && startR === null) startR = r;
      else if (!isEdge && startR !== null) {
        walls.push({ x1: c * gs, y1: startR * gs, x2: c * gs, y2: r * gs, coverType: 'total' });
        startR = null;
      }
    }
    startR = null;
    for (let r = 0; r <= rows; r++) {
      const isEdge = r < rows && grid[r][c] > 0 && (c === cols - 1 || grid[r][c + 1] === 0);
      if (isEdge && startR === null) startR = r;
      else if (!isEdge && startR !== null) {
        walls.push({ x1: (c + 1) * gs, y1: startR * gs, x2: (c + 1) * gs, y2: r * gs, coverType: 'total' });
        startR = null;
      }
    }
  }
  return walls;
}

// Процедурный генератор тактических карт D&D (клиентский движок на Canvas)
function generateClientSideDndMap(type, width = 2000, height = 1500, customGs = null, prompt = '') {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  
  // ВАЖНО: Размер клеток генератора СТРОГО равен активному размеру сетки VTT
  const gs = customGs || parseInt(document.getElementById('grid-size-slider')?.value, 10) || state.map?.gridSize || 50;
  const cols = Math.floor(width / gs);
  const rows = Math.floor(height / gs);
  let generatedWalls = [];
  let generatedObjects = [];

  // Семантический анализ промпта: выявляем ВСЕ запрошенные тактические элементы
  const requests = analyzeTacticalPrompt(prompt);

  if (type === 'dungeon') {
    ctx.fillStyle = '#14161d';
    ctx.fillRect(0, 0, width, height);

    // Генерируем количество комнат, достаточное для всех запрошенных элементов
    const minRooms = Math.max(9, requests.length + 4);
    const numRooms = Math.min(16, minRooms + Math.floor(Math.random() * 3));
    const rooms = [];

    for (let i = 0; i < numRooms * 4; i++) {
      const rw = 5 + Math.floor(Math.random() * 5);
      const rh = 4 + Math.floor(Math.random() * 4);
      const rx = 2 + Math.floor(Math.random() * Math.max(1, cols - rw - 3));
      const ry = 2 + Math.floor(Math.random() * Math.max(1, rows - rh - 3));

      let overlap = false;
      for (const r of rooms) {
        if (rx < r.x + r.w + 1 && rx + rw + 1 > r.x && ry < r.y + r.h + 1 && ry + rh + 1 > r.y) {
          overlap = true;
          break;
        }
      }
      if (!overlap) {
        rooms.push({ x: rx, y: ry, w: rw, h: rh });
        if (rooms.length >= numRooms) break;
      }
    }

    const grid = Array.from({ length: rows }, () => new Uint8Array(cols));
    for (const r of rooms) {
      for (let y = r.y; y < r.y + r.h; y++) {
        for (let x = r.x; x < r.x + r.w; x++) {
          grid[y][x] = 1;
        }
      }
    }

    // Соединяем комнаты сквозными коридорами шириной в 2 клетки
    for (let i = 0; i < rooms.length - 1; i++) {
      const r1 = rooms[i];
      const r2 = rooms[i + 1];
      let cx = Math.floor(r1.x + r1.w / 2);
      let cy = Math.floor(r1.y + r1.h / 2);
      const targetX = Math.floor(r2.x + r2.w / 2);
      const targetY = Math.floor(r2.y + r2.h / 2);

      while (cx !== targetX) {
        grid[cy][cx] = 2;
        if (cy + 1 < rows) grid[cy + 1][cx] = 2;
        cx += cx < targetX ? 1 : -1;
      }
      while (cy !== targetY) {
        grid[cy][cx] = 2;
        if (cx + 1 < cols) grid[cy][cx + 1] = 2;
        cy += cy < targetY ? 1 : -1;
      }
    }

    // Дополнительный связующий коридор для нелинейности перемещения
    if (rooms.length >= 4) {
      const rFirst = rooms[0];
      const rLast = rooms[rooms.length - 1];
      let cx = Math.floor(rFirst.x + rFirst.w / 2);
      let cy = Math.floor(rFirst.y + rFirst.h / 2);
      const tx = Math.floor(rLast.x + rLast.w / 2);
      const ty = Math.floor(rLast.y + rLast.h / 2);
      while (cy !== ty) {
        grid[cy][cx] = 2;
        if (cx + 1 < cols) grid[cy][cx + 1] = 2;
        cy += cy < ty ? 1 : -1;
      }
      while (cx !== tx) {
        grid[cy][cx] = 2;
        if (cy + 1 < rows) grid[cy + 1][cx] = 2;
        cx += cx < tx ? 1 : -1;
      }
    }

    // Отрисовка каменного пола (1 плита = 1 игровая клетка gs x gs)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c] > 0) {
          const x = c * gs;
          const y = r * gs;
          const seedVal = Math.sin(c * 12.9898 + r * 78.233);
          const shade = Math.floor(138 + seedVal * 20);

          ctx.fillStyle = `rgb(${shade}, ${shade - 5}, ${shade - 12})`;
          ctx.fillRect(x, y, gs, gs);

          // Фаски по границам клеток
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
          ctx.beginPath();
          ctx.moveTo(x, y + gs);
          ctx.lineTo(x, y);
          ctx.lineTo(x + gs, y);
          ctx.stroke();

          ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
          ctx.beginPath();
          ctx.moveTo(x + gs, y);
          ctx.lineTo(x + gs, y + gs);
          ctx.lineTo(x, y + gs);
          ctx.stroke();
        }
      }
    }

    // Стены подземелья
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#374151';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c] > 0) {
          const x = c * gs;
          const y = r * gs;
          if (r === 0 || grid[r - 1][c] === 0) {
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.fillRect(x, y, gs, 8);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + gs, y); ctx.stroke();
          }
          if (r === rows - 1 || grid[r + 1][c] === 0) {
            ctx.beginPath(); ctx.moveTo(x, y + gs); ctx.lineTo(x + gs, y + gs); ctx.stroke();
          }
          if (c === 0 || grid[r][c - 1] === 0) {
            ctx.fillStyle = 'rgba(0,0,0,0.45)';
            ctx.fillRect(x, y, 8, gs);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + gs); ctx.stroke();
          }
          if (c === cols - 1 || grid[r][c + 1] === 0) {
            ctx.beginPath(); ctx.moveTo(x + gs, y); ctx.lineTo(x + gs, y + gs); ctx.stroke();
          }
        }
      }
    }

    // Фоновое освещение комнат (факелы)
    for (const r of rooms) {
      const fx = (r.x + Math.floor(r.w / 2)) * gs + gs / 2;
      const fy = (r.y + Math.floor(r.h / 2)) * gs + gs / 2;
      const rad = ctx.createRadialGradient(fx, fy, 10, fx, fy, Math.max(r.w, r.h) * gs * 0.7);
      rad.addColorStop(0, 'rgba(255, 183, 3, 0.45)');
      rad.addColorStop(0.5, 'rgba(251, 133, 0, 0.15)');
      rad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = rad;
      ctx.fillRect(fx - r.w * gs, fy - r.h * gs, r.w * gs * 2, r.h * gs * 2);
    }

    // ------------------------------------------------------------------------
    // РАСПРЕДЕЛЕНИЕ И ГЕНЕРАЦИЯ ЗАПРОШЕННЫХ АРХИТЕКТУРНЫХ ЗОН ПО КОМНАТАМ
    // ------------------------------------------------------------------------
    const featureRoomMap = new Map();
    const usedRoomIndices = new Set();

    // Безопасные комнаты с отступом от краев холста, чтобы лестницы и руны никогда не обрезались!
    const safeRoomIndices = [];
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i];
      if (r.x >= 2 && r.y >= 2 && r.x + r.w <= cols - 2 && r.y + r.h <= rows - 2) {
        safeRoomIndices.push(i);
      }
    }
    const poolIndices = safeRoomIndices.length >= 3 ? safeRoomIndices : rooms.map((_, i) => i);

    // 1. Лестница вниз
    const reqStairsDown = requests.find(r => r.type === 'stairs_down');
    if (reqStairsDown && poolIndices.length > 0) {
      const downIdx = poolIndices[0];
      featureRoomMap.set('stairs_down', rooms[downIdx]);
      usedRoomIndices.add(downIdx);
    }

    // 2. Лестница вверх -> Максимально удаленная от лестницы вниз комната!
    const reqStairsUp = requests.find(r => r.type === 'stairs_up');
    if (reqStairsUp && poolIndices.length > 1) {
      let maxDist = -1;
      let bestUpIdx = poolIndices.find(i => !usedRoomIndices.has(i)) || 1;
      const baseRoom = featureRoomMap.get('stairs_down') || rooms[poolIndices[0]];
      for (const idx of poolIndices) {
        if (usedRoomIndices.has(idx)) continue;
        const d = Math.hypot(rooms[idx].x - baseRoom.x, rooms[idx].y - baseRoom.y);
        if (d > maxDist) {
          maxDist = d;
          bestUpIdx = idx;
        }
      }
      featureRoomMap.set('stairs_up', rooms[bestUpIdx]);
      usedRoomIndices.add(bestUpIdx);
    }

    // 3. Остальные запрошенные элементы -> Распределяем по оставшимся комнатам
    for (const req of requests) {
      if (req.type === 'stairs_down' || req.type === 'stairs_up') continue;
      let availableIndices = poolIndices.filter(i => !usedRoomIndices.has(i));
      if (availableIndices.length === 0) {
        availableIndices = rooms.map((_, i) => i).filter(i => !usedRoomIndices.has(i));
      }
      if (availableIndices.length === 0) break;

      let chosenIdx = availableIndices[0];
      if (req.type === 'prison_block' || req.type === 'throne_room') {
        chosenIdx = availableIndices.sort((a, b) => (rooms[b].w * rooms[b].h) - (rooms[a].w * rooms[a].h))[0];
      }

      usedRoomIndices.add(chosenIdx);
      featureRoomMap.set(req.type, rooms[chosenIdx]);
    }

    // ---------------- СИНТЕЗ ЭЛЕМЕНТОВ В НАЗНАЧЕННЫХ КОМНАТАХ ----------------

    // 1. КАМЕННАЯ ЛЕСТНИЦА ВВЕРХ
    if (featureRoomMap.has('stairs_up')) {
      const r = featureRoomMap.get('stairs_up');
      const req = reqStairsUp || {};
      if (req.isSpiral) {
        // Винтовая лестница наверх
        const cx = (r.x + Math.floor(r.w / 2)) * gs + gs / 2;
        const cy = (r.y + Math.floor(r.h / 2)) * gs + gs / 2;
        const radius = Math.min(r.w, r.h) * gs * 0.38;

        ctx.fillStyle = '#0f1115';
        ctx.beginPath(); ctx.arc(cx, cy, radius + 4, 0, Math.PI * 2); ctx.fill();

        const steps = 14;
        for (let i = 0; i < steps; i++) {
          const a1 = (i / steps) * Math.PI * 2;
          const a2 = ((i + 1) / steps) * Math.PI * 2;
          const shade = Math.floor(70 + (i / steps) * 135);
          ctx.fillStyle = `rgb(${shade}, ${shade - 5}, ${shade - 10})`;
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, radius, a1, a2); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a1) * radius, cy + Math.sin(a1) * radius); ctx.stroke();
        }

        ctx.fillStyle = '#fef08a';
        ctx.beginPath(); ctx.arc(cx, cy, gs * 0.32, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#ca8a04'; ctx.lineWidth = 2; ctx.stroke();

        ctx.strokeStyle = '#34d399'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.stroke();

        drawTacticalBadge(ctx, cx, cy + radius + 18, '🌀 ВВЕРХ (на верхний ярус)', '#065f46', '#34d399');
      } else {
        // Прямая лестница, поднимающаяся вверх к залитому светом проему
        const stairCols = Math.min(r.w - 2, 2);
        const stairRows = Math.min(r.h - 2, 4);
        const sx = (r.x + Math.floor((r.w - stairCols) / 2)) * gs;
        const sy = (r.y + 1) * gs;
        const stairW = stairCols * gs;
        const stairH = stairRows * gs;

        // Свет сверху
        const stairGrad = ctx.createLinearGradient(sx, sy, sx, sy + stairH);
        stairGrad.addColorStop(0, '#fef08a');
        stairGrad.addColorStop(0.3, '#ca8a04');
        stairGrad.addColorStop(0.7, '#44403c');
        stairGrad.addColorStop(1, '#1c1917');
        ctx.fillStyle = stairGrad;
        ctx.fillRect(sx, sy, stairW, stairH);

        const numSteps = 8;
        const stepH = stairH / numSteps;
        for (let s = 0; s < numSteps; s++) {
          const stepY = sy + s * stepH;
          const t = 1 - (s / numSteps);
          const rCol = Math.floor(75 + t * 140);
          const gCol = Math.floor(75 + t * 125);
          const bCol = Math.floor(75 + t * 70);
          ctx.fillStyle = `rgb(${rCol}, ${gCol}, ${bCol})`;
          ctx.fillRect(sx + 3, stepY, stairW - 6, stepH);

          ctx.strokeStyle = `rgba(255, 255, 255, ${0.15 + t * 0.45})`;
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(sx + 3, stepY); ctx.lineTo(sx + stairW - 3, stepY); ctx.stroke();

          ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(sx + 3, stepY + stepH); ctx.lineTo(sx + stairW - 3, stepY + stepH); ctx.stroke();
        }

        // Арочный портал перехода на верхний ярус
        ctx.fillStyle = '#64748b';
        ctx.fillRect(sx - 4, sy - 8, stairW + 8, 8);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(sx + 4, sy - 6, stairW - 8, 5);

        // Перила
        ctx.fillStyle = '#374151';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 2;
        ctx.fillRect(sx - 4, sy, 7, stairH); ctx.strokeRect(sx - 4, sy, 7, stairH);
        ctx.fillRect(sx + stairW - 3, sy, 7, stairH); ctx.strokeRect(sx + stairW - 3, sy, 7, stairH);

        drawTacticalBadge(ctx, sx + stairW / 2, sy + stairH + 18, '▲ ВВЕРХ (на верхний ярус)', '#065f46', '#34d399');
      }
    }

    // 2. КАМЕННАЯ ЛЕСТНИЦА ВНИЗ
    if (featureRoomMap.has('stairs_down')) {
      const r = featureRoomMap.get('stairs_down');
      const req = reqStairsDown || {};
      if (req.isSpiral) {
        // Винтовая лестница вниз
        const cx = (r.x + Math.floor(r.w / 2)) * gs + gs / 2;
        const cy = (r.y + Math.floor(r.h / 2)) * gs + gs / 2;
        const radius = Math.min(r.w, r.h) * gs * 0.38;

        ctx.fillStyle = '#0f1115';
        ctx.beginPath(); ctx.arc(cx, cy, radius + 4, 0, Math.PI * 2); ctx.fill();

        const steps = 14;
        for (let i = 0; i < steps; i++) {
          const a1 = (i / steps) * Math.PI * 2;
          const a2 = ((i + 1) / steps) * Math.PI * 2;
          const shade = Math.floor(145 - (i / steps) * 95);
          ctx.fillStyle = `rgb(${shade}, ${shade - 5}, ${shade - 10})`;
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, radius, a1, a2); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a1) * radius, cy + Math.sin(a1) * radius); ctx.stroke();
        }

        ctx.fillStyle = '#374151';
        ctx.beginPath(); ctx.arc(cx, cy, gs * 0.3, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#9ca3af'; ctx.lineWidth = 2; ctx.stroke();

        ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.stroke();

        drawTacticalBadge(ctx, cx, cy + radius + 18, '🌀 ВНИЗ (в катакомбы)', '#78350f', '#f59e0b');
      } else {
        // Прямая лестница в темную бездну
        const stairCols = Math.min(r.w - 2, 2);
        const stairRows = Math.min(r.h - 2, 4);
        const sx = (r.x + Math.floor((r.w - stairCols) / 2)) * gs;
        const sy = (r.y + 1) * gs;
        const stairW = stairCols * gs;
        const stairH = stairRows * gs;

        const stairGrad = ctx.createLinearGradient(sx, sy, sx, sy + stairH);
        stairGrad.addColorStop(0, '#524e47');
        stairGrad.addColorStop(0.65, '#181614');
        stairGrad.addColorStop(1, '#050608');
        ctx.fillStyle = stairGrad;
        ctx.fillRect(sx, sy, stairW, stairH);

        const numSteps = 8;
        const stepH = stairH / numSteps;
        for (let s = 0; s < numSteps; s++) {
          const stepY = sy + s * stepH;
          const shade = Math.floor(140 - (s / numSteps) * 95);
          ctx.fillStyle = `rgb(${shade}, ${shade - 5}, ${shade - 12})`;
          ctx.fillRect(sx + 3, stepY, stairW - 6, stepH);

          ctx.strokeStyle = `rgba(255, 255, 255, ${0.35 - (s / numSteps) * 0.28})`;
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(sx + 3, stepY); ctx.lineTo(sx + stairW - 3, stepY); ctx.stroke();

          ctx.strokeStyle = `rgba(0, 0, 0, ${0.45 + (s / numSteps) * 0.45})`;
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(sx + 3, stepY + stepH); ctx.lineTo(sx + stairW - 3, stepY + stepH); ctx.stroke();
        }

        ctx.fillStyle = '#374151';
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 2;
        ctx.fillRect(sx - 4, sy, 7, stairH); ctx.strokeRect(sx - 4, sy, 7, stairH);
        ctx.fillRect(sx + stairW - 3, sy, 7, stairH); ctx.strokeRect(sx + stairW - 3, sy, 7, stairH);

        drawTacticalBadge(ctx, sx + stairW / 2, sy + stairH + 18, '▼ ВНИЗ (в катакомбы)', '#78350f', '#f59e0b');
      }
    }

    // 3. МАГИЧЕСКИЙ КРУГ РУН
    if (featureRoomMap.has('magic_runes')) {
      const r = featureRoomMap.get('magic_runes');
      const cx = (r.x + r.w / 2) * gs;
      const cy = (r.y + r.h / 2) * gs;
      const radius = Math.min(r.w, r.h) * gs * 0.38;

      ctx.fillStyle = '#0f0e17';
      ctx.beginPath(); ctx.arc(cx, cy, radius + 4, 0, Math.PI * 2); ctx.fill();

      // Внешнее фиолетовое светящееся кольцо
      ctx.strokeStyle = '#a855f7';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.stroke();

      ctx.strokeStyle = 'rgba(192, 132, 252, 0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(cx, cy, radius * 0.75, 0, Math.PI * 2); ctx.stroke();

      // 12 рунических символов
      const runeChars = ['ᚠ', 'ᚢ', 'ᚦ', 'ᚨ', 'ᚱ', 'ᚲ', 'ᚷ', 'ᚹ', 'ᛏ', 'ᛒ', 'ᛖ', 'ᛗ'];
      ctx.fillStyle = '#e9d5ff';
      ctx.font = `bold ${Math.floor(gs * 0.22)}px serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < 12; i++) {
        const angle = (i / 12) * Math.PI * 2;
        const rx = cx + Math.cos(angle) * (radius * 0.88);
        const ry = cy + Math.sin(angle) * (radius * 0.88);
        ctx.fillText(runeChars[i], rx, ry);
      }

      // Геометрическая фигура (гексаграмма / лучи призыва)
      ctx.strokeStyle = 'rgba(168, 85, 247, 0.45)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) {
        const a1 = (i / 6) * Math.PI * 2;
        const a2 = ((i + 2) / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a1) * (radius * 0.75), cy + Math.sin(a1) * (radius * 0.75));
        ctx.lineTo(cx + Math.cos(a2) * (radius * 0.75), cy + Math.sin(a2) * (radius * 0.75));
        ctx.stroke();
      }

      // Центральное свечение
      const runeGlow = ctx.createRadialGradient(cx, cy, 2, cx, cy, radius * 0.5);
      runeGlow.addColorStop(0, 'rgba(233, 213, 255, 0.7)');
      runeGlow.addColorStop(0.5, 'rgba(168, 85, 247, 0.3)');
      runeGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = runeGlow;
      ctx.beginPath(); ctx.arc(cx, cy, radius * 0.5, 0, Math.PI * 2); ctx.fill();

      // 4 ритуальные жаровни с фиолетовым пламенем
      const brazierD = radius * 0.95;
      const bCoords = [[-brazierD, -brazierD], [brazierD, -brazierD], [-brazierD, brazierD], [brazierD, brazierD]];
      for (const [bx, by] of bCoords) {
        const px = cx + bx * 0.7;
        const py = cy + by * 0.7;
        ctx.fillStyle = '#1e1b4b'; ctx.beginPath(); ctx.arc(px, py, gs * 0.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#6366f1'; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = '#a855f7'; ctx.beginPath(); ctx.arc(px, py, gs * 0.1, 0, Math.PI * 2); ctx.fill();
      }

      drawTacticalBadge(ctx, cx, cy + radius + 18, '✨ МАГИЧЕСКИЙ КРУГ РУН', '#4c1d95', '#c084fc');
    }

    // 4. ТЮРЕМНЫЙ БЛОК С РЕШЕТКАМИ
    if (featureRoomMap.has('prison_block')) {
      const r = featureRoomMap.get('prison_block');
      const rx = r.x * gs;
      const ry = r.y * gs;
      const rw = r.w * gs;
      const rh = r.h * gs;

      const numCells = Math.min(3, Math.max(2, Math.floor(r.w / 2)));
      const cellW = Math.floor(rw / numCells);
      const cellH = Math.min(rh * 0.55, gs * 2.5);

      for (let i = 0; i < numCells; i++) {
        const cx = rx + i * cellW;
        const cy = ry + 4;
        const cw = cellW - 4;
        const ch = cellH;

        // Пол камеры (грязь и пыль)
        ctx.fillStyle = 'rgba(28, 25, 23, 0.75)';
        ctx.fillRect(cx + 2, cy, cw, ch);

        // Соломенная подстилка
        ctx.fillStyle = '#78350f';
        ctx.fillRect(cx + 6, cy + 6, gs * 0.9, gs * 0.7);
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1;
        for (let s = 0; s < 6; s++) {
          ctx.beginPath();
          ctx.moveTo(cx + 6 + s * 6, cy + 6);
          ctx.lineTo(cx + 12 + s * 6, cy + 6 + gs * 0.65);
          ctx.stroke();
        }

        // Кандалы на задней стене
        ctx.fillStyle = '#475569';
        ctx.fillRect(cx + cw / 2 - 10, cy + 2, 20, 4);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx + cw / 2 - 8, cy + 6, 6, 8);
        ctx.strokeRect(cx + cw / 2 + 2, cy + 6, 6, 8);

        if (i === 0) {
          ctx.fillStyle = '#e2e8f0';
          ctx.font = `${Math.floor(gs * 0.35)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillText('💀', cx + cw / 2, cy + ch * 0.55);
        } else {
          ctx.fillStyle = '#475569';
          ctx.beginPath();
          ctx.arc(cx + cw - 16, cy + 16, 7, 0, Math.PI * 2);
          ctx.fill();
        }

        // Каменные перегородки между камерами
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(cx, cy, 6, ch);
        if (i === numCells - 1) {
          ctx.fillRect(cx + cw, cy, 6, ch);
        }

        // Передняя решетка (Iron Bars)
        const barY = cy + ch;
        ctx.fillStyle = '#334155';
        ctx.fillRect(cx, barY - ch, cw + 4, 4);
        ctx.fillRect(cx, barY - ch / 2, cw + 4, 4);
        ctx.fillRect(cx, barY - 4, cw + 4, 4);

        // Вертикальные прутья
        for (let bx = cx + 8; bx <= cx + cw - 4; bx += 10) {
          ctx.strokeStyle = 'rgba(0,0,0,0.6)';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(bx + 1, barY - ch); ctx.lineTo(bx + 1, barY); ctx.stroke();

          ctx.strokeStyle = '#94a3b8';
          ctx.beginPath(); ctx.moveTo(bx, barY - ch); ctx.lineTo(bx, barY); ctx.stroke();
        }

        // Замок
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(cx + cw / 2 - 6, barY - ch / 2 - 6, 12, 12);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx + cw / 2 - 6, barY - ch / 2 - 6, 12, 12);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(cx + cw / 2 - 1.5, barY - ch / 2 - 1.5, 3, 5);
      }

      drawTacticalBadge(ctx, rx + rw / 2, ry + rh - 16, '⛓️ ТЮРЕМНЫЕ КАМЕРЫ (с решетками)', '#1e293b', '#94a3b8');
    }

    // 5. КРОВАВЫЙ АЛТАРЬ
    if (featureRoomMap.has('altar')) {
      const r = featureRoomMap.get('altar');
      const ax = (r.x + Math.floor(r.w / 2) - 1) * gs;
      const ay = (r.y + Math.floor(r.h / 2)) * gs;
      // 2-уровневый постамент
      ctx.fillStyle = '#1e1b18';
      ctx.fillRect(ax - 8, ay - 8, gs * 2 + 16, gs + 16);
      ctx.fillStyle = '#450a0a';
      ctx.fillRect(ax, ay, gs * 2, gs);
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(ax, ay, gs * 2, gs);

      // Рунический круг крови
      ctx.strokeStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(ax + gs, ay + gs / 2, gs * 0.38, 0, Math.PI * 2);
      ctx.stroke();

      drawTacticalBadge(ctx, ax + gs, ay + gs + 18, '🩸 КРОВАВЫЙ АЛТАРЬ', '#450a0a', '#ef4444');
    }

    // 6. ТРОННЫЙ ЗАЛ
    if (featureRoomMap.has('throne_room')) {
      const r = featureRoomMap.get('throne_room');
      const tx = (r.x + Math.floor(r.w / 2)) * gs;
      const ty = (r.y + 1) * gs;
      // Красный ковер от входа до трона
      ctx.fillStyle = '#991b1b';
      ctx.fillRect(tx - gs / 2, ty, gs, (r.h - 2) * gs);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.strokeRect(tx - gs / 2, ty, gs, (r.h - 2) * gs);

      // Постамент и трон
      ctx.fillStyle = '#78350f';
      ctx.fillRect(tx - 24, ty, 48, 36);
      ctx.fillStyle = '#b45309';
      ctx.fillRect(tx - 18, ty + 4, 36, 28);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.strokeRect(tx - 18, ty + 4, 36, 28);

      ctx.fillStyle = '#fef08a';
      ctx.font = '20px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('👑', tx, ty + 24);

      drawTacticalBadge(ctx, tx, ty + (r.h - 2) * gs + 18, '👑 ТРОННЫЙ ЗАЛ', '#78350f', '#fbbf24');
    }

    // 7. СОКРОВИЩНИЦА
    if (featureRoomMap.has('treasury')) {
      const r = featureRoomMap.get('treasury');
      const cx = (r.x + Math.floor(r.w / 2)) * gs;
      const cy = (r.y + Math.floor(r.h / 2)) * gs;

      // Сундуки
      ctx.fillStyle = '#78350f';
      ctx.fillRect(cx - 28, cy - 14, 24, 20);
      ctx.strokeStyle = '#d97706'; ctx.lineWidth = 2; ctx.strokeRect(cx - 28, cy - 14, 24, 20);
      ctx.fillStyle = '#b45309';
      ctx.fillRect(cx + 6, cy - 14, 26, 20);
      ctx.strokeStyle = '#d97706'; ctx.lineWidth = 2; ctx.strokeRect(cx + 6, cy - 14, 26, 20);

      // Россыпь золотых монет
      ctx.fillStyle = '#fbbf24';
      for (let i = 0; i < 16; i++) {
        const mx = cx - 20 + (i * 7) % 40;
        const my = cy + 10 + (i * 5) % 18;
        ctx.beginPath(); ctx.arc(mx, my, 3, 0, Math.PI * 2); ctx.fill();
      }

      drawTacticalBadge(ctx, cx, cy + gs + 14, '💰 СОКРОВИЩНИЦА', '#78350f', '#f59e0b');
    }

    // 8. БИБЛИОТЕКА
    if (featureRoomMap.has('library')) {
      const r = featureRoomMap.get('library');
      const rx = r.x * gs;
      const ry = r.y * gs;
      const rw = r.w * gs;

      // Книжные шкафы вдоль стен
      ctx.fillStyle = '#451a03';
      ctx.fillRect(rx + 6, ry + 6, rw - 12, 14);
      // Корешки книг
      const bookColors = ['#dc2626', '#2563eb', '#16a34a', '#d97706', '#9333ea', '#e2e8f0'];
      for (let bx = rx + 8; bx < rx + rw - 14; bx += 5) {
        ctx.fillStyle = bookColors[Math.floor(Math.random() * bookColors.length)];
        ctx.fillRect(bx, ry + 7, 4, 12);
      }

      // Читальный стол мага
      const cx = rx + rw / 2;
      const cy = ry + (r.h * gs) / 2;
      ctx.fillStyle = '#78350f';
      ctx.fillRect(cx - 30, cy - 16, 60, 32);
      ctx.strokeStyle = '#b45309'; ctx.lineWidth = 2; ctx.strokeRect(cx - 30, cy - 16, 60, 32);
      // Свиток
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(cx - 14, cy - 8, 28, 16);

      drawTacticalBadge(ctx, cx, cy + 30, '📚 БИБЛИОТЕКА', '#451a03', '#d97706');
    }

    // 9. КАМЕННЫЙ КОЛОДЕЦ
    if (featureRoomMap.has('well')) {
      const r = featureRoomMap.get('well');
      const wx = (r.x + Math.floor(r.w / 2)) * gs + gs / 2;
      const wy = (r.y + Math.floor(r.h / 2)) * gs + gs / 2;
      ctx.fillStyle = '#0369a1';
      ctx.beginPath(); ctx.arc(wx, wy, gs * 0.45, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#64748b'; ctx.lineWidth = 6; ctx.stroke();
      ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(wx, wy, gs * 0.22, 0, Math.PI * 2); ctx.stroke();

      drawTacticalBadge(ctx, wx, wy + gs * 0.55 + 16, '💧 КАМЕННЫЙ КОЛОДЕЦ', '#0369a1', '#38bdf8');
    }

    // 10. СКЛЕП С САРКОФАГАМИ
    if (featureRoomMap.has('crypt')) {
      const r = featureRoomMap.get('crypt');
      const cx = (r.x + Math.floor(r.w / 2)) * gs;
      const cy = (r.y + Math.floor(r.h / 2)) * gs;

      // 2 саркофага
      for (const off of [-gs * 0.8, gs * 0.8]) {
        const sx = cx + off - gs * 0.4;
        const sy = cy - gs * 0.7;
        ctx.fillStyle = '#1e293b'; ctx.fillRect(sx - 4, sy - 4, gs * 0.8 + 8, gs * 1.4 + 8);
        ctx.fillStyle = '#475569'; ctx.fillRect(sx, sy, gs * 0.8, gs * 1.4);
        ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 2; ctx.strokeRect(sx, sy, gs * 0.8, gs * 1.4);
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '14px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('✝️', sx + gs * 0.4, sy + gs * 0.7);
      }

      drawTacticalBadge(ctx, cx, cy + gs + 16, '⚰️ СКЛЕП С САРКОФАГАМИ', '#1e293b', '#94a3b8');
    }

    // В остальных пустых комнатах (без спецзон) расставляем колонны
    for (let i = 0; i < rooms.length; i++) {
      if (usedRoomIndices.has(i)) continue;
      const r = rooms[i];
      if (r.w >= 6 && r.h >= 5) {
        const colPoses = [
          { c: r.x + 1, r: r.y + 1 },
          { c: r.x + r.w - 2, r: r.y + 1 }
        ];
        for (const cp of colPoses) {
          const px = cp.c * gs;
          const py = cp.r * gs;
          ctx.fillStyle = 'rgba(0,0,0,0.5)';
          ctx.fillRect(px + 4, py + 6, gs - 4, gs - 4);
          ctx.fillStyle = '#4b5563';
          ctx.fillRect(px + 2, py + 2, gs - 4, gs - 4);
          ctx.strokeStyle = '#9ca3af';
          ctx.lineWidth = 2;
          ctx.strokeRect(px + 2, py + 2, gs - 4, gs - 4);
        }
      }
    }

    generatedWalls = extractClientGridWalls(grid, cols, rows, gs);

  } else if (type === 'cave') {
    ctx.fillStyle = '#171615';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#2d2b27';
    ctx.beginPath();
    ctx.ellipse(width / 2, height / 2, width * 0.42, height * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Стены пещеры по краю каверны (восьмиугольник для рейкаста)
    const cx = width / 2;
    const cy = height / 2;
    const rx = width * 0.42;
    const ry = height * 0.4;
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const a1 = (i / segs) * Math.PI * 2;
      const a2 = ((i + 1) / segs) * Math.PI * 2;
      generatedWalls.push({
        x1: Math.round(cx + Math.cos(a1) * rx),
        y1: Math.round(cy + Math.sin(a1) * ry),
        x2: Math.round(cx + Math.cos(a2) * rx),
        y2: Math.round(cy + Math.sin(a2) * ry),
        coverType: 'total'
      });
    }

    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = gs * 1.5;
    ctx.beginPath();
    ctx.moveTo(width * 0.4, 0);
    ctx.bezierCurveTo(width * 0.6, height * 0.35, width * 0.3, height * 0.65, width * 0.6, height);
    ctx.stroke();

    ctx.fillStyle = '#785938';
    ctx.fillRect(width * 0.42, height * 0.48, gs * 2, gs);
    ctx.strokeStyle = '#452c16';
    ctx.strokeRect(width * 0.42, height * 0.48, gs * 2, gs);

    ctx.fillStyle = '#47443e';
    ctx.strokeStyle = '#252320';
    ctx.lineWidth = 3;
    for (let i = 0; i < 14; i++) {
      const sx = Math.floor((150 + Math.sin(i * 1.7) * (width * 0.35) + width * 0.45) / gs) * gs + gs / 2;
      const sy = Math.floor((150 + Math.cos(i * 2.3) * (height * 0.35) + height * 0.45) / gs) * gs + gs / 2;
      ctx.beginPath();
      ctx.arc(sx, sy, gs * 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

  } else if (type === 'tavern' || type === 'house') {
    ctx.fillStyle = '#1b1c1e';
    ctx.fillRect(0, 0, width, height);

    const tw = Math.floor((width - gs * 4) / gs) * gs;
    const th = Math.floor((height - gs * 4) / gs) * gs;
    const startX = gs * 2;
    const startY = gs * 2;
    ctx.fillStyle = '#7c5335';
    ctx.fillRect(startX, startY, tw, th);
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#3e2717';
    ctx.strokeRect(startX, startY, tw, th);

    // Доски пола кратны клеткам
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.15)';
    ctx.lineWidth = 1;
    for (let y = startY; y <= startY + th; y += gs) {
      ctx.beginPath(); ctx.moveTo(startX, y); ctx.lineTo(startX + tw, y); ctx.stroke();
    }

    // Барная стойка (кратна клеткам)
    ctx.fillStyle = '#54331d';
    ctx.fillRect(startX + gs * 3, startY + gs * 2, gs * 6, gs);
    ctx.fillRect(startX + gs * 8, startY + gs * 2, gs, gs * 4);

    // Обеденные столы (размером 2x1 клетки)
    ctx.fillStyle = '#9c6644';
    ctx.strokeStyle = '#4a2f1b';
    ctx.lineWidth = 3;
    for (let tx = startX + gs * 2; tx < startX + tw - gs * 3; tx += gs * 4) {
      for (let ty = startY + gs * 7; ty < startY + th - gs * 2; ty += gs * 3) {
        ctx.fillRect(tx, ty, gs * 2, gs);
        ctx.strokeRect(tx, ty, gs * 2, gs);
      }
    }

    // Камин
    ctx.fillStyle = '#374151';
    ctx.fillRect(startX - 4, startY + Math.floor(th / 2) - gs, gs, gs * 2);
    const fireGrad = ctx.createRadialGradient(startX + gs, startY + Math.floor(th / 2), 10, startX + gs, startY + Math.floor(th / 2), gs * 5);
    fireGrad.addColorStop(0, 'rgba(249, 115, 22, 0.6)');
    fireGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = fireGrad;
    ctx.fillRect(startX, startY + Math.floor(th / 2) - gs * 4, gs * 8, gs * 8);

    const midDoorX = startX + Math.floor(tw / 2 / gs) * gs;
    generatedWalls.push(
      { x1: startX, y1: startY, x2: startX + tw, y2: startY, coverType: 'total' },
      { x1: startX, y1: startY, x2: startX, y2: startY + th, coverType: 'total' },
      { x1: startX + tw, y1: startY, x2: startX + tw, y2: startY + th, coverType: 'total' },
      { x1: startX, y1: startY + th, x2: midDoorX - gs, y2: startY + th, coverType: 'total' },
      { x1: midDoorX + gs, y1: startY + th, x2: startX + tw, y2: startY + th, coverType: 'total' }
    );

  } else if (type === 'temple') {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, width, height);

    // Шахматный мрамор ровно по клеткам gs (1 клетка = 1 мраморная плита)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#f1f5f9' : '#cbd5e1';
        ctx.fillRect(c * gs, r * gs, gs, gs);
      }
    }

    // Алтарь (кратен клеткам)
    ctx.fillStyle = '#334155';
    ctx.fillRect(Math.floor(cols / 2 - 2) * gs, gs * 3, gs * 4, gs * 2);

    // Магический круг
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(width / 2, height / 2 + gs * 2, gs * 3.5, 0, Math.PI * 2);
    ctx.stroke();

    // Колоннада (ровно 1 клетка на колонну)
    ctx.fillStyle = '#64748b';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    for (let r = 4; r < rows - 4; r += 3) {
      ctx.fillRect(gs * 5 + 4, r * gs + 4, gs - 8, gs - 8);
      ctx.strokeRect(gs * 5 + 4, r * gs + 4, gs - 8, gs - 8);
      ctx.fillRect((cols - 6) * gs + 4, r * gs + 4, gs - 8, gs - 8);
      ctx.strokeRect((cols - 6) * gs + 4, r * gs + 4, gs - 8, gs - 8);
    }

    const bx1 = gs * 2;
    const by1 = gs * 2;
    const bx2 = (cols - 2) * gs;
    const by2 = (rows - 2) * gs;
    const doorLeft = Math.floor(cols / 2 - 1) * gs;
    const doorRight = Math.floor(cols / 2 + 1) * gs;
    generatedWalls.push(
      { x1: bx1, y1: by1, x2: bx2, y2: by1, coverType: 'total' },
      { x1: bx1, y1: by1, x2: bx1, y2: by2, coverType: 'total' },
      { x1: bx2, y1: by1, x2: bx2, y2: by2, coverType: 'total' },
      { x1: bx1, y1: by2, x2: doorLeft, y2: by2, coverType: 'total' },
      { x1: doorRight, y1: by2, x2: bx2, y2: by2, coverType: 'total' }
    );

  } else if (type === 'village') {
    // Полноценная деревня: луга, дороги, брусчатая площадь, колодец, 6 домов со стенами и дверями
    ctx.fillStyle = '#36582a';
    ctx.fillRect(0, 0, width, height);

    const midC = Math.floor(cols / 2);
    const midR = Math.floor(rows / 2);

    // Дороги (крест-накрест)
    ctx.fillStyle = '#8a6a48';
    ctx.fillRect(0, (midR - 1) * gs, width, gs * 3);
    ctx.fillRect((midC - 1) * gs, 0, gs * 3, height);

    // Брусчатая площадь в центре
    for (let r = midR - 3; r < midR + 4; r++) {
      for (let c = midC - 4; c < midC + 5; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#918e86' : '#85827a';
        ctx.fillRect(c * gs + 1, r * gs + 1, gs - 2, gs - 2);
      }
    }

    // Колодец в центре
    const wcx = midC * gs + gs / 2;
    const wcy = midR * gs + gs / 2;
    ctx.fillStyle = '#78808a';
    ctx.beginPath(); ctx.arc(wcx, wcy, gs * 0.48, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2070a8';
    ctx.beginPath(); ctx.arc(wcx, wcy, gs * 0.3, 0, Math.PI * 2); ctx.fill();

    const houses = [
      { c: 4, r: 3, w: 9, h: 7, door: 'bottom', floor: '#946238', wall: '#523824', label: 'ТАВЕРНА' },
      { c: cols - 13, r: 3, w: 8, h: 6, door: 'bottom', floor: '#706c66', wall: '#484442', label: 'КУЗНИЦА' },
      { c: 5, r: rows - 10, w: 7, h: 6, door: 'top', floor: '#8a5c34', wall: '#563a24', label: 'ЛАВКА' },
      { c: cols - 12, r: rows - 10, w: 7, h: 6, door: 'top', floor: '#807c76', wall: '#4c505a', label: 'ЗАСТАВА' },
      { c: 3, r: midR + 3, w: 5, h: 4, door: 'right', floor: '#8e5f37', wall: '#5c3e26', label: 'ДОМ СТАРОСТЫ' },
      { c: cols - 8, r: midR - 6, w: 5, h: 4, door: 'left', floor: '#885c36', wall: '#583c26', label: 'ХИЖИНА' }
    ];

    houses.forEach((b) => {
      const bx1 = b.c * gs;
      const by1 = b.r * gs;
      const bx2 = (b.c + b.w) * gs;
      const by2 = (b.r + b.h) * gs;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(bx1 + 6, by1 + 6, bx2 - bx1, by2 - by1);
      ctx.fillStyle = b.floor;
      ctx.fillRect(bx1, by1, bx2 - bx1, by2 - by1);
      ctx.strokeStyle = b.wall;
      ctx.lineWidth = 8;
      ctx.strokeRect(bx1, by1, bx2 - bx1, by2 - by1);

      const dHalf = Math.floor(gs / 2);
      const dx = Math.floor((bx1 + bx2) / 2);
      const dy = Math.floor((by1 + by2) / 2);
      ctx.fillStyle = b.floor;
      if (b.door === 'top') {
        ctx.fillRect(dx - dHalf, by1 - 5, gs, 10);
        generatedWalls.push({ x1: bx1, y1: by1, x2: dx - dHalf, y2: by1, coverType: 'total' });
        generatedWalls.push({ x1: dx + dHalf, y1: by1, x2: bx2, y2: by1, coverType: 'total' });
      } else {
        generatedWalls.push({ x1: bx1, y1: by1, x2: bx2, y2: by1, coverType: 'total' });
      }
      if (b.door === 'bottom') {
        ctx.fillRect(dx - dHalf, by2 - 5, gs, 10);
        generatedWalls.push({ x1: bx1, y1: by2, x2: dx - dHalf, y2: by2, coverType: 'total' });
        generatedWalls.push({ x1: dx + dHalf, y1: by2, x2: bx2, y2: by2, coverType: 'total' });
      } else {
        generatedWalls.push({ x1: bx1, y1: by2, x2: bx2, y2: by2, coverType: 'total' });
      }
      if (b.door === 'left') {
        ctx.fillRect(bx1 - 5, dy - dHalf, 10, gs);
        generatedWalls.push({ x1: bx1, y1: by1, x2: bx1, y2: dy - dHalf, coverType: 'total' });
        generatedWalls.push({ x1: bx1, y1: dy + dHalf, x2: bx1, y2: by2, coverType: 'total' });
      } else {
        generatedWalls.push({ x1: bx1, y1: by1, x2: bx1, y2: by2, coverType: 'total' });
      }
      if (b.door === 'right') {
        ctx.fillRect(bx2 - 5, dy - dHalf, 10, gs);
        generatedWalls.push({ x1: bx2, y1: by1, x2: bx2, y2: dy - dHalf, coverType: 'total' });
        generatedWalls.push({ x1: bx2, y1: dy + dHalf, x2: bx2, y2: by2, coverType: 'total' });
      } else {
        generatedWalls.push({ x1: bx2, y1: by1, x2: bx2, y2: by2, coverType: 'total' });
      }

      drawTacticalBadge(ctx, dx, by1 - 14, b.label, '#181c26', '#d97706');
    });

    generatedObjects.push({
      name: 'Повозка на площади',
      x: (midC - 3) * gs,
      y: (midR + 1) * gs,
      wCells: 2,
      hCells: 1,
      coverType: 'half',
      color: '#784a22',
      icon: '🛒'
    });

  } else {
    // 5. Лесные руины
    ctx.fillStyle = '#23441e';
    ctx.fillRect(0, 0, width, height);

    // Грунтовая тропа
    ctx.fillStyle = '#855b38';
    ctx.beginPath();
    ctx.moveTo(0, height * 0.45);
    ctx.bezierCurveTo(width * 0.4, height * 0.35, width * 0.6, height * 0.65, width, height * 0.55);
    ctx.lineTo(width, height * 0.7);
    ctx.bezierCurveTo(width * 0.6, height * 0.8, width * 0.4, height * 0.5, 0, height * 0.6);
    ctx.closePath();
    ctx.fill();

    // Руины крепости (стены кратны клеткам gs)
    ctx.fillStyle = '#64748b';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 4;
    ctx.fillRect(gs * 6, gs * 4, gs * 8, gs);
    ctx.fillRect(gs * 6, gs * 4, gs, gs * 6);
    ctx.fillRect(gs * 18, gs * 12, gs * 8, gs);

    generatedWalls.push(
      { x1: gs * 6, y1: gs * 4, x2: gs * 14, y2: gs * 4, coverType: 'total' },
      { x1: gs * 6, y1: gs * 4, x2: gs * 6, y2: gs * 10, coverType: 'total' },
      { x1: gs * 18, y1: gs * 12, x2: gs * 26, y2: gs * 12, coverType: 'total' }
    );

    // Валуны и кроны деревьев
    ctx.fillStyle = '#143812';
    for (let i = 0; i < 10; i++) {
      const bx = 100 + ((i * 197) % (width - 200));
      const by = 100 + ((i * 283) % (height - 200));
      ctx.beginPath();
      ctx.arc(bx, by, gs * 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ВАЖНО: В изображение намеренно НЕ запекаются жесткие линии сетки,
  // так как сетку поверх карты отрисовывает интерактивный слой VTT (gridCanvas).
  // Благодаря этому сетка идеально совпадает с плитами 1-в-1, без двойных линий!

  return {
    ok: true,
    url: canvas.toDataURL('image/png'),
    width,
    height,
    walls: generatedWalls,
    objects: generatedObjects,
    title: getMapTitleByType(type, prompt)
  };
}

// Локальная генерация карт на ресурсах ПК
const btnRunMapGen = document.getElementById('btn-run-map-gen');
const genSpinner = document.getElementById('gen-spinner');
const genBtnText = document.getElementById('gen-btn-text');
const genStatusMsg = document.getElementById('gen-status-msg');

if (btnRunMapGen) {
  btnRunMapGen.addEventListener('click', async () => {
    const locType = document.getElementById('gen-map-type').value;
    const sizeStr = document.getElementById('gen-map-size').value;
    const [wStr, hStr] = sizeStr.split('x');
    const width = parseInt(wStr, 10) || 2000;
    const height = parseInt(hStr, 10) || 1500;
    const promptText = document.getElementById('gen-map-prompt')?.value.trim() || '';

    btnRunMapGen.disabled = true;
    if (genSpinner) genSpinner.style.display = 'inline';
    if (genBtnText) genBtnText.textContent = 'Генерация на ПК...';
    if (genStatusMsg) {
      genStatusMsg.className = 'gen-status-msg loading';
      genStatusMsg.textContent = '⚡ Синтез тактической карты D&D на ресурсах ПК...';
    }

    try {
      let data = null;

      const activeGridSize = parseInt(document.getElementById('grid-size-slider')?.value, 10) || state.map?.gridSize || 50;

      // 1. Пытаемся вызвать бэкенд Python на сервере
      try {
        const resp = await fetch('/api/generate-map', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: locType, width, height, gridSize: activeGridSize, prompt: promptText })
        });

        if (resp.ok) {
          const text = await resp.text();
          if (text && text.trim().startsWith('{')) {
            try {
              data = JSON.parse(text);
            } catch (jsonErr) {
              console.warn('[AI Map Gen] JSON.parse backend fallback:', jsonErr);
            }
          }
        }
      } catch (backendFetchErr) {
        console.warn('Backend /api/generate-map недоступен или сервер не перезапущен. Используем локальный Canvas-генератор.');
      }

      // 2. Если бэкенд вернул ошибку или еще не перезапущен — гарантированно генерируем на клиенте!
      if (!data || !data.ok) {
        data = generateClientSideDndMap(locType, width, height, activeGridSize, promptText);
      }

      if (!data || !data.ok) {
        throw new Error('Не удалось сгенерировать тактическую карту');
      }

      if (genStatusMsg) {
        genStatusMsg.className = 'gen-status-msg success';
        genStatusMsg.textContent = `✅ Карта "${data.title}" (${data.width}×${data.height}px) готова!`;
      }

      document.getElementById('map-url-input').value = data.url;

      // Автоматически создаем стены для сгенерированной карты (если включено в настройках генератора)
      const autoWallsEnabled = document.getElementById('gen-autowalls-check')?.checked !== false;
      if (autoWallsEnabled && Array.isArray(data.walls) && data.walls.length > 0) {
        socket.emit('walls_batch_create', { walls: data.walls, replace: true });
      } else {
        state.walls = [];
        drawWalls();
        updateWallsSummaryList();
        socket.emit('walls_clear');
      }

      if (Array.isArray(data.objects) && data.objects.length > 0) {
        socket.emit('objects_batch_create', { objects: data.objects, replace: true });
      } else {
        state.objects = [];
        renderObjects();
        updateObjectsSummaryList();
        socket.emit('objects_clear');
      }

      // Центрируем камеру на новой карте
      state.view.x = 0;
      state.view.y = 0;
      state.view.scale = 1;
      updateTransform();

      // Автоматически применяем новую сгенерированную карту к столу
      state.map.url = data.url;
      state.map.title = data.title;
      state.map.gridSize = activeGridSize;
      loadMapImage(data.url);

      // Синхронизируем карту со всеми игроками через WebSocket
      socket.emit('map_update', {
        url: data.url,
        title: data.title,
        gridSize: activeGridSize,
        gridColor: state.map.gridColor,
        gridEnabled: state.map.gridEnabled,
        snapToGrid: state.map.snapToGrid
      });

      updateHud();

      // Закрываем модальное окно через секунду
      setTimeout(() => {
        modalMap.classList.remove('open');
        if (genStatusMsg) genStatusMsg.textContent = '';
      }, 900);
    } catch (err) {
      console.error('Ошибка генерации карты:', err);
      if (genStatusMsg) {
        genStatusMsg.className = 'gen-status-msg error';
        genStatusMsg.textContent = '❌ ' + (err.message || 'Ошибка генерации');
      }
    } finally {
      btnRunMapGen.disabled = false;
      if (genSpinner) genSpinner.style.display = 'none';
      if (genBtnText) genBtnText.textContent = '🎲 Сгенерировать карту на ПК';
    }
  });
}

// Быстрые теги деталей карты (промпт)
document.querySelectorAll('.prompt-tag').forEach((tagBtn) => {
  tagBtn.addEventListener('click', () => {
    const input = document.getElementById('gen-map-prompt');
    const tag = tagBtn.dataset.tag;
    if (!input || !tag) return;
    const cur = input.value.trim();
    if (!cur) {
      input.value = tag;
    } else if (!cur.toLowerCase().includes(tag.toLowerCase())) {
      input.value = `${cur}, ${tag}`;
    }
    input.focus();
  });
});

// ---------------- Контекстные меню ----------------
const tokenCtxMenu = document.getElementById('token-context-menu');
const objCtxMenu = document.getElementById('object-context-menu');

function showTokenContextMenu(clientX, clientY, tokenId) {
  state.contextTokenId = tokenId;
  const token = state.tokens.find((t) => t.id === tokenId);
  if (!token) return;

  document.getElementById('ctx-token-name').textContent = token.name;
  document.getElementById('ctx-token-hp').textContent = `${token.hp} / ${token.maxHp || token.hp} HP`;
  const elevEl = document.getElementById('ctx-token-elev');
  if (elevEl) {
    const elev = Number(token.elevationFt) || 0;
    elevEl.textContent = `⛰️ ${elev > 0 ? '+' : ''}${elev} ft`;
  }
  const hiddenEl = document.getElementById('ctx-toggle-hidden');
  if (hiddenEl) {
    hiddenEl.textContent = token.hidden ? '🥷 Скрыт от игроков (Засада): ДА' : '🥷 Скрыт от игроков (Засада): НЕТ';
  }
  const flyEl = document.getElementById('ctx-toggle-flying');
  if (flyEl) {
    flyEl.textContent = token.isFlying ? '🕊️ Полёт (парит в воздухе): ДА' : '🕊️ Полёт (парит в воздухе): НЕТ';
  }
  if (window.VttDrawFx) window.VttDrawFx.renderContextConditions(token);

  tokenCtxMenu.style.left = `${clientX + 5}px`;
  tokenCtxMenu.style.top = `${clientY + 5}px`;
  tokenCtxMenu.classList.add('open');
}

function showObjectContextMenu(clientX, clientY, objId) {
  state.contextObjectId = objId;
  const obj = state.objects.find((o) => o.id === objId);
  if (!obj) return;

  document.getElementById('ctx-obj-name').textContent = obj.name;
  const coverLabel = obj.coverType === 'three-quarters' ? '3/4 Укрытия (+5 КД)' : obj.coverType === 'total' ? 'Полное укрытие' : '1/2 Укрытия (+2 КД)';
  document.getElementById('ctx-obj-cover-info').textContent = coverLabel;

  objCtxMenu.style.left = `${clientX + 5}px`;
  objCtxMenu.style.top = `${clientY + 5}px`;
  objCtxMenu.classList.add('open');
}

function showWallContextMenu(clientX, clientY, wallId) {
  if (state.userRole !== 'dm') return;
  hideContextMenus();
  state.contextWallId = wallId;
  const wall = state.walls.find((w) => w.id === wallId);
  if (!wall) return;

  const lenPx = Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1);
  const cells = (lenPx / state.map.gridSize).toFixed(1);
  const feet = Math.round(cells * state.map.feetPerCell);

  if (ctxWallInfo) {
    ctxWallInfo.textContent = `Длина: ${feet} ft (${cells} кл.)`;
  }

  if (wallCtxMenu) {
    wallCtxMenu.style.left = `${clientX + 5}px`;
    wallCtxMenu.style.top = `${clientY + 5}px`;
    wallCtxMenu.classList.add('open');
  }
}

function hideContextMenus() {
  if (tokenCtxMenu) tokenCtxMenu.classList.remove('open');
  if (objCtxMenu) objCtxMenu.classList.remove('open');
  if (wallCtxMenu) wallCtxMenu.classList.remove('open');
  state.contextTokenId = null;
  state.contextObjectId = null;
  state.contextWallId = null;
}

// Управление HP токена
function modifyTokenHp(delta) {
  if (!state.contextTokenId) return;
  const token = state.tokens.find((t) => t.id === state.contextTokenId);
  if (token) {
    const newHp = Math.max(0, token.hp + delta);
    socket.emit('token_update', { id: token.id, hp: newHp });
    document.getElementById('ctx-token-hp').textContent = `${newHp} / ${token.maxHp} HP`;
  }
}

document.getElementById('ctx-hp-sub').addEventListener('click', () => modifyTokenHp(-5));
document.getElementById('ctx-hp-sub1').addEventListener('click', () => modifyTokenHp(-1));
document.getElementById('ctx-hp-add1').addEventListener('click', () => modifyTokenHp(1));
document.getElementById('ctx-hp-add').addEventListener('click', () => modifyTokenHp(5));

function modifyTokenElevation(delta) {
  if (!state.contextTokenId) return;
  const token = state.tokens.find((t) => t.id === state.contextTokenId);
  if (!token) return;
  const nextElev = (Math.round((Number(token.elevationFt) || 0) / 5) * 5) + delta;
  const gs = state.map.gridSize || 50;
  const sz = (token.size || 1) * gs;
  const support = findSupportSurfaceBelow(token.x + sz / 2, token.y + sz / 2, nextElev);
  const autoFly = nextElev > support + 1.5 ? true : !!token.isFlying;
  token.elevationFt = nextElev;
  token.isFlying = nextElev === 0 ? false : autoFly;
  socket.emit('token_update', { id: token.id, elevationFt: nextElev, isFlying: token.isFlying });
  const elevEl = document.getElementById('ctx-token-elev');
  if (elevEl) elevEl.textContent = `⛰️ ${nextElev > 0 ? '+' : ''}${nextElev} ft`;
  const flyEl = document.getElementById('ctx-toggle-flying');
  if (flyEl) flyEl.textContent = token.isFlying ? '🕊️ Полёт (парит в воздухе): ДА' : '🕊️ Полёт (парит в воздухе): НЕТ';
  renderTokens();
  if (window.VttLighting) window.VttLighting.requestRender();
  if (window.Vtt3D) window.Vtt3D.requestSync();
}

const ctxElevSub5 = document.getElementById('ctx-elev-sub5');
const ctxElevAdd5 = document.getElementById('ctx-elev-add5');
if (ctxElevSub5) ctxElevSub5.addEventListener('click', () => modifyTokenElevation(-5));
if (ctxElevAdd5) ctxElevAdd5.addEventListener('click', () => modifyTokenElevation(5));

const ctxToggleFlying = document.getElementById('ctx-toggle-flying');
if (ctxToggleFlying) {
  ctxToggleFlying.addEventListener('click', () => {
    if (!state.contextTokenId || state.userRole !== 'dm') return;
    const token = state.tokens.find((t) => t.id === state.contextTokenId);
    if (!token) return;
    const nextFly = !token.isFlying;
    token.isFlying = nextFly;
    if (!nextFly) {
      const gs = state.map.gridSize || 50;
      const sz = (token.size || 1) * gs;
      const support = findSupportSurfaceBelow(token.x + sz / 2, token.y + sz / 2, Number(token.elevationFt) || 0);
      if ((Number(token.elevationFt) || 0) > support + 1.5) {
        token.elevationFt = support;
      }
    }
    socket.emit('token_update', { id: token.id, isFlying: token.isFlying, elevationFt: token.elevationFt });
    ctxToggleFlying.textContent = token.isFlying ? '🕊️ Полёт (парит в воздухе): ДА' : '🕊️ Полёт (парит в воздухе): НЕТ';
    const elevEl = document.getElementById('ctx-token-elev');
    if (elevEl) {
      const ev = Number(token.elevationFt) || 0;
      elevEl.textContent = `⛰️ ${ev > 0 ? '+' : ''}${ev} ft`;
    }
    renderTokens();
    if (window.VttLighting) window.VttLighting.requestRender();
    if (window.Vtt3D) window.Vtt3D.requestSync();
  });
}

const ctxToggleHidden = document.getElementById('ctx-toggle-hidden');
if (ctxToggleHidden) {
  ctxToggleHidden.addEventListener('click', () => {
    if (!state.contextTokenId || state.userRole !== 'dm') return;
    const token = state.tokens.find((t) => t.id === state.contextTokenId);
    if (!token) return;
    const nextHidden = !token.hidden;
    token.hidden = nextHidden;
    socket.emit('token_update', { id: token.id, hidden: nextHidden });
    ctxToggleHidden.textContent = nextHidden ? '🥷 Скрыт от игроков (Засада): ДА' : '🥷 Скрыт от игроков (Засада): НЕТ';
    if (window.VttLighting) window.VttLighting.requestRender();
    if (window.Vtt3D) window.Vtt3D.requestSync();
  });
}

document.getElementById('ctx-target-from-here').addEventListener('click', () => {
  if (!state.contextTokenId) return;
  const token = state.tokens.find((t) => t.id === state.contextTokenId);
  if (token) {
    setTool('weapon');
    const sz = ((token.size || 1) * state.map.gridSize) / 2;
    state.coverRay.active = true;
    state.coverRay.startX = token.x + sz;
    state.coverRay.startY = token.y + sz;
    state.coverRay.currentX = token.x + sz;
    state.coverRay.currentY = token.y + sz;
    state.coverRay.attackerToken = token;
    state.coverRay.attackerName = token.name;
    state.coverRay.isCancelled = false;
  }
  hideContextMenus();
});

document.getElementById('ctx-delete-token').addEventListener('click', () => {
  if (state.contextTokenId) {
    socket.emit('token_delete', state.contextTokenId);
    hideContextMenus();
  }
});

// Действия с объектом
document.getElementById('ctx-obj-cover-half').addEventListener('click', () => {
  if (state.contextObjectId) {
    socket.emit('object_update', { id: state.contextObjectId, coverType: 'half' });
    hideContextMenus();
  }
});
document.getElementById('ctx-obj-cover-threeq').addEventListener('click', () => {
  if (state.contextObjectId) {
    socket.emit('object_update', { id: state.contextObjectId, coverType: 'three-quarters' });
    hideContextMenus();
  }
});
document.getElementById('ctx-obj-cover-total').addEventListener('click', () => {
  if (state.contextObjectId) {
    socket.emit('object_update', { id: state.contextObjectId, coverType: 'total' });
    hideContextMenus();
  }
});
document.getElementById('ctx-obj-rotate').addEventListener('click', () => {
  if (state.contextObjectId) {
    const obj = state.objects.find((o) => o.id === state.contextObjectId);
    if (obj) {
      const gs = state.map.gridSize || 50;
      const currentWCells = obj.wCells || Math.max(1, Math.round((obj.width || gs) / gs));
      const currentHCells = obj.hCells || Math.max(1, Math.round((obj.height || gs) / gs));
      const newWCells = currentHCells;
      const newHCells = currentWCells;
      obj.wCells = newWCells;
      obj.hCells = newHCells;
      obj.width = newWCells * gs;
      obj.height = newHCells * gs;
      socket.emit('object_update', {
        id: obj.id,
        wCells: newWCells,
        hCells: newHCells,
        width: newWCells * gs,
        height: newHCells * gs
      });
      renderObjects();
    }
    hideContextMenus();
  }
});
document.getElementById('ctx-obj-delete').addEventListener('click', () => {
  if (state.contextObjectId) {
    socket.emit('object_delete', state.contextObjectId);
    hideContextMenus();
  }
});

// Контекстное действие со стеной
if (ctxWallDelete) {
  ctxWallDelete.addEventListener('click', () => {
    if (state.contextWallId) {
      socket.emit('wall_delete', state.contextWallId);
      hideContextMenus();
      state.hoveredWallId = null;
    }
  });
}

// ---------------- Сайдбар Табы ----------------
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// Режим броска кубиков (Обычный / Преимущество / Помеха)
document.querySelectorAll('.roll-mode-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.roll-mode-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.diceRollMode = btn.dataset.mode;
  });
});

// Броски кубиков
document.querySelectorAll('.dice-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const sides = parseInt(btn.dataset.dice, 10);
    const count = parseInt(document.getElementById('dice-count').value, 10) || 1;
    const modifier = parseInt(document.getElementById('dice-mod').value, 10) || 0;
    const author = document.getElementById('player-name').value.trim() || 'Игрок';

    let notes = '';
    if (state.diceRollMode === 'adv') notes = 'С преимуществом';
    if (state.diceRollMode === 'dis') notes = 'С помехой';

    socket.emit('dice_roll', { sides, count, modifier, author, notes });
  });
});

socket.on('dice_rolled', (message) => {
  addMessageToUi(message);
  addRollCard(message);
});

function addRollCard(msg) {
  const list = document.getElementById('rolls-list');
  const card = document.createElement('div');
  card.className = 'roll-card';
  if (msg.isCritical) card.classList.add('crit');
  if (msg.isFumble) card.classList.add('fumble');

  card.innerHTML = `
    <div class="roll-header">
      <span>${msg.author}</span>
      <span>${msg.time}</span>
    </div>
    <div class="roll-result">${msg.text}</div>
  `;

  list.prepend(card);
  if (list.children.length > 30) list.lastElementChild.remove();
}

document.getElementById('btn-clear-rolls').addEventListener('click', () => {
  document.getElementById('rolls-list').innerHTML = '';
});

// ---------------- Чат ----------------
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const chatMessages = document.getElementById('chat-messages');

chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  const author = document.getElementById('player-name').value.trim() || 'Игрок';
  socket.emit('chat_send', { author, text });
  chatInput.value = '';
});

socket.on('chat_received', (msg) => {
  addMessageToUi(msg);
});

function addMessageToUi(msg) {
  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';
  if (msg.isSystem) bubble.classList.add('system');

  bubble.innerHTML = `
    <div class="chat-meta">
      <strong>${msg.author}</strong>
      <span>${msg.time}</span>
    </div>
    <div>${msg.text}</div>
  `;

  chatMessages.appendChild(bubble);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// ==========================================================================
// СИСТЕМА ЛОББИ КОМНАТ, РАЗДЕЛЕНИЯ DM/ИГРОК И ЛИСТА ПЕРСОНАЖА D&D 5e
// ==========================================================================

// DOM-элементы Лобби
const lobbyModal = document.getElementById('modal-lobby');
const lobbyRoomInput = document.getElementById('lobby-room-input');
const btnGenerateRoom = document.getElementById('btn-generate-room');
const lobbyFeedbackText = document.getElementById('lobby-feedback-text');
const lobbyFeedbackIcon = document.getElementById('lobby-feedback-icon');
const lobbyRoomFeedback = document.getElementById('lobby-room-feedback');
const lobbyUserName = document.getElementById('lobby-user-name');
const cardRoleDm = document.getElementById('card-role-dm');
const cardRolePlayer = document.getElementById('card-role-player');
const dmAvailabilityBadge = document.getElementById('dm-availability-badge');
const lobbyErrorBanner = document.getElementById('lobby-error-banner');
const btnLobbyProceed = document.getElementById('btn-lobby-proceed');
const lobbyProceedLabel = document.getElementById('lobby-proceed-label');

// DOM-элементы Шапки
const btnShareRoom = document.getElementById('btn-share-room');
const roomCodeDisplay = document.getElementById('room-code-display');
const userRoleBadge = document.getElementById('user-role-badge');
const btnOpenCharSheet = document.getElementById('btn-open-char-sheet');

// DOM-элементы Листа персонажа
const charModal = document.getElementById('modal-character');
const charModalTitle = document.getElementById('char-modal-title');
const charModalSubtitle = document.getElementById('char-modal-subtitle');
const btnCharImportFile = document.getElementById('btn-char-import-file');
const charFilePicker = document.getElementById('char-file-picker');
const btnCharLoadLocal = document.getElementById('btn-char-load-local');
const btnCharExportFile = document.getElementById('btn-char-export-file');
const btnCharSaveLocal = document.getElementById('btn-char-save-local');
const btnCharDownloadBottom = document.getElementById('btn-char-download-bottom');
const btnCharBackToLobby = document.getElementById('btn-char-back-to-lobby');
const btnCharConfirm = document.getElementById('btn-char-confirm');
const charNotification = document.getElementById('char-notification');

// Текущее состояние лобби
let currentSelectedRole = 'player';
let roomCheckTimeout = null;
const FANTASY_ROOM_CODES = [
  'tavern', 'dndrun', 'dragon', 'arcana', 'wizard',
  'goblin', 'kobold', 'temple', 'castle', 'knight',
  'heroes', 'matrix', 'shadow', 'portal', 'battle',
  'mystic', 'ranger', 'valley', 'cavern', 'forest'
];

// Инициализация системы лобби
function initLobbySystem() {
  // Проверяем URL параметр ?room=abcdef
  const urlParams = new URLSearchParams(window.location.search);
  const urlRoom = (urlParams.get('room') || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 6);

  if (urlRoom.length === 6) {
    lobbyRoomInput.value = urlRoom;
    checkRoomAvailability(urlRoom);
  } else {
    // Предлагаем случайное имя комнаты по умолчанию
    generateRandomRoomCode();
  }

  // Загружаем сохраненное имя игрока, если было
  const savedName = localStorage.getItem('vtt_player_name');
  if (savedName) {
    lobbyUserName.value = savedName;
  }

  // Привязка обработчиков
  setupLobbyEvents();
  setupCharacterSheetEvents();
}

// ---------------- Обработчики Лобби ----------------
function setupLobbyEvents() {
  // Строгий ввод кода комнаты: ровно 6 строчных английских букв
  lobbyRoomInput.addEventListener('input', (e) => {
    const rawVal = e.target.value;
    const cleanVal = rawVal.toLowerCase().replace(/[^a-z]/g, '').slice(0, 6);
    e.target.value = cleanVal;

    hideLobbyError();

    if (cleanVal.length < 6) {
      showRoomFeedback('normal', `Осталось символов: ${6 - cleanVal.length} (строчные английские a-z)`);
      cardRoleDm.classList.remove('disabled');
      dmAvailabilityBadge.className = 'role-status-badge badge-checking';
      dmAvailabilityBadge.textContent = 'Ожидание...';
    } else {
      clearTimeout(roomCheckTimeout);
      roomCheckTimeout = setTimeout(() => {
        checkRoomAvailability(cleanVal);
      }, 150);
    }
  });

  // Генерация случайного кода комнаты
  btnGenerateRoom.addEventListener('click', () => {
    generateRandomRoomCode();
  });

  // Выбор роли Мастера (DM)
  cardRoleDm.addEventListener('click', () => {
    if (cardRoleDm.classList.contains('disabled')) {
      showLobbyError('❌ Роль Мастера (DM) в этой комнате уже занята другим участником! В сессии может быть только один Мастер. Выберите роль Игрока.');
      return;
    }
    setLobbyRole('dm');
  });

  // Выбор роли Игрока (Player)
  cardRolePlayer.addEventListener('click', () => {
    setLobbyRole('player');
  });

  // Кнопка продолжить
  btnLobbyProceed.addEventListener('click', handleLobbyProceed);

  // Кнопка шаринга комнаты
  btnShareRoom.addEventListener('click', () => {
    const code = state.roomId || lobbyRoomInput.value.trim().toLowerCase();
    const shareUrl = `${window.location.origin}${window.location.pathname}?room=${code}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(shareUrl).then(() => {
        const oldText = roomCodeDisplay.textContent;
        roomCodeDisplay.textContent = 'Скопировано!';
        setTimeout(() => {
          roomCodeDisplay.textContent = code;
        }, 2000);
      });
    } else {
      prompt('Скопируйте ссылку на игровую комнату:', shareUrl);
    }
  });

  // Кнопка открытия листа персонажа в шапке
  btnOpenCharSheet.addEventListener('click', () => {
    openCharacterSheetModal('edit');
  });
}

function generateRandomRoomCode() {
  const randomWord = FANTASY_ROOM_CODES[Math.floor(Math.random() * FANTASY_ROOM_CODES.length)];
  lobbyRoomInput.value = randomWord;
  hideLobbyError();
  checkRoomAvailability(randomWord);
}

function setLobbyRole(role) {
  currentSelectedRole = role;
  hideLobbyError();

  if (role === 'dm') {
    cardRoleDm.classList.add('selected');
    cardRolePlayer.classList.remove('selected');
    lobbyProceedLabel.textContent = '👑 Войти как Мастер';
  } else {
    cardRolePlayer.classList.add('selected');
    cardRoleDm.classList.remove('selected');
    lobbyProceedLabel.textContent = '⚔️ Продолжить к созданию персонажа';
  }
}

function checkRoomAvailability(roomId) {
  if (!/^[a-z]{6}$/.test(roomId)) return;

  dmAvailabilityBadge.className = 'role-status-badge badge-checking';
  dmAvailabilityBadge.textContent = 'Проверка...';

  let resolved = false;
  const applyRoomStatus = (res) => {
    if (resolved) return;
    resolved = true;

    if (!res || !res.ok) {
      showRoomFeedback('error', res?.error || 'Некорректный код комнаты');
      return;
    }

    state.isDmOccupied = !!res.hasDm;

    if (res.hasDm) {
      cardRoleDm.classList.add('disabled');
      dmAvailabilityBadge.className = 'role-status-badge badge-occupied';
      dmAvailabilityBadge.textContent = `Занято (${res.dmName || 'DM'})`;

      if (currentSelectedRole === 'dm') {
        setLobbyRole('player');
        showLobbyError(`Мастер уже в игре (${res.dmName || 'DM'}). Роль переключена на "Игрок".`);
      }
      showRoomFeedback('warning', `Комната активна | Мастер: занят (${res.dmName || 'DM'}) | Игроков: ${res.playerCount || 0}`);
    } else {
      cardRoleDm.classList.remove('disabled');
      dmAvailabilityBadge.className = 'role-status-badge badge-free';
      dmAvailabilityBadge.textContent = 'Свободно';
      showRoomFeedback('success', `Комната готова к игре | Мастер: свободно | Игроков: ${res.playerCount || 0}`);
    }
  };

  // 1. Моментальный HTTP запрос (работает сразу без ожидания рукопожатия WebSocket)
  fetch(`/api/check-room?room=${encodeURIComponent(roomId)}`)
    .then((r) => r.json())
    .then((data) => {
      if (data && data.ok) applyRoomStatus(data);
    })
    .catch(() => {});

  // 2. WebSocket запрос
  socket.emit('check_room', { roomId }, (res) => {
    applyRoomStatus(res);
  });

  // 3. Таймаут-предохранитель (если сервер ещё не перезапущен или сокет занят)
  setTimeout(() => {
    if (!resolved) {
      applyRoomStatus({
        ok: true,
        roomId,
        hasDm: false,
        dmName: null,
        playerCount: 0
      });
    }
  }, 1200);
}

function showRoomFeedback(type, text) {
  lobbyRoomFeedback.className = `room-feedback-hint ${type}`;
  lobbyFeedbackText.textContent = text;
  if (type === 'success') lobbyFeedbackIcon.textContent = '🟢';
  else if (type === 'warning') lobbyFeedbackIcon.textContent = '🟡';
  else if (type === 'error') lobbyFeedbackIcon.textContent = '🔴';
  else lobbyFeedbackIcon.textContent = 'ℹ️';
}

function showLobbyError(msg) {
  lobbyErrorBanner.textContent = msg;
  lobbyErrorBanner.classList.remove('hidden');
}

function hideLobbyError() {
  lobbyErrorBanner.classList.add('hidden');
}

function handleLobbyProceed() {
  const roomId = lobbyRoomInput.value.trim().toLowerCase();
  if (!/^[a-z]{6}$/.test(roomId)) {
    showLobbyError('❌ Код комнаты должен состоять ровно из 6 строчных английских букв (a-z)!');
    return;
  }

  const enteredName = lobbyUserName.value.trim();
  const userName = enteredName || (currentSelectedRole === 'dm' ? 'Мастер' : 'Игрок');
  if (enteredName) {
    localStorage.setItem('vtt_player_name', enteredName);
  }

  // Вход для Мастера (DM)
  if (currentSelectedRole === 'dm') {
    let joined = false;
    const timeout = setTimeout(() => {
      if (!joined) {
        joined = true;
        socket.emit('join_room', roomId);
        finishJoiningSession({ ok: true, roomId, role: 'dm', playerName: userName });
      }
    }, 2000);

    socket.emit('join_session', { roomId, role: 'dm', playerName: userName }, (res) => {
      if (joined) return;
      joined = true;
      clearTimeout(timeout);

      if (!res || !res.ok) {
        showLobbyError(res?.error || 'Не удалось занять роль Мастера. Возможно, её только что занял другой игрок.');
        cardRoleDm.classList.add('disabled');
        dmAvailabilityBadge.className = 'role-status-badge badge-occupied';
        dmAvailabilityBadge.textContent = 'Занято';
        setLobbyRole('player');
        return;
      }
      finishJoiningSession(res);
    });
  } else {
    // Вход для Игрока: переход к шагу создания / загрузки персонажа
    state.roomId = roomId;
    state.userRole = 'player';
    state.playerName = userName;

    lobbyModal.classList.remove('open');
    openCharacterSheetModal('entry');

    // Если игрок указал имя в лобби, заполняем имя персонажа
    if (enteredName) {
      document.getElementById('cs-name').value = enteredName;
    }
  }
}

// ---------------- Система Листа Персонажа ----------------
function setupCharacterSheetEvents() {
  // Динамический пересчет модификаторов 6 характеристик D&D 5e
  ['str', 'dex', 'con', 'int', 'wis', 'cha'].forEach((stat) => {
    const input = document.getElementById(`cs-stat-${stat}`);
    const modEl = document.getElementById(`cs-mod-${stat}`);
    const updateMod = () => {
      const val = parseInt(input.value, 10) || 10;
      const mod = Math.floor((val - 10) / 2);
      modEl.textContent = mod >= 0 ? `+${mod}` : `${mod}`;
    };
    input.addEventListener('input', updateMod);
    updateMod();
  });

  // Быстрые пресеты фишек/аватаров
  document.querySelectorAll('.avatar-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (chip.dataset.color) {
        document.getElementById('cs-color').value = chip.dataset.color;
      }
      if (chip.dataset.icon) {
        const nameInput = document.getElementById('cs-name');
        if (!nameInput.value || nameInput.value === 'Кайле Ветрокрылый' || nameInput.value === 'Герой') {
          nameInput.value = chip.textContent.replace(/^[^\s]+\s*/, '');
        }
      }
    });
  });

  // Загрузка файла персонажа (.json) с компьютера
  btnCharImportFile.addEventListener('click', () => {
    charFilePicker.click();
  });

  charFilePicker.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const parsed = JSON.parse(evt.target.result);
        populateCharacterForm(parsed);
        showCharNotification('success', `📂 Персонаж "${parsed.name || 'Герой'}" успешно загружен из файла!`);
      } catch (err) {
        console.error('Ошибка загрузки .json файла:', err);
        showCharNotification('info', '❌ Ошибка чтения файла .json: некорректная структура данных.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  // Быстрая загрузка из памяти браузера
  btnCharLoadLocal.addEventListener('click', () => {
    const saved = localStorage.getItem('vtt_saved_character');
    if (!saved) {
      showCharNotification('info', 'ℹ️ В памяти этого браузера пока нет сохраненного персонажа. Вы можете загрузить файл (.json) или заполнить форму.');
      return;
    }
    try {
      const parsed = JSON.parse(saved);
      populateCharacterForm(parsed);
      showCharNotification('success', `⚡ Загружен сохраненный персонаж "${parsed.name || 'Герой'}"!`);
    } catch (err) {
      showCharNotification('info', '❌ Ошибка чтения данных из памяти браузера.');
    }
  });

  // Экспорт / Сохранение персонажа в файл (.json) для следующей игры
  btnCharExportFile.addEventListener('click', exportCharacterToJsonFile);
  btnCharDownloadBottom.addEventListener('click', exportCharacterToJsonFile);

  // Сохранение в память браузера
  btnCharSaveLocal.addEventListener('click', () => {
    const charData = getCharacterFormData();
    localStorage.setItem('vtt_saved_character', JSON.stringify(charData));
    showCharNotification('success', `💾 Персонаж "${charData.name}" сохранен в памяти браузера!`);
  });

  // Возврат в лобби
  btnCharBackToLobby.addEventListener('click', () => {
    charModal.classList.remove('open');
    lobbyModal.classList.add('open');
  });

  // Подтверждение и вход на карту / обновление параметров
  btnCharConfirm.addEventListener('click', handleCharacterConfirm);
}

function openCharacterSheetModal(mode = 'edit') {
  charModal.classList.add('open');
  hideCharNotification();

  if (mode === 'entry') {
    charModalTitle.textContent = '⚔️ Подготовка персонажа';
    charModalSubtitle.textContent = 'Заполните лист персонажа, загрузите скачанный файл (.json) или сохраненного героя';
    btnCharConfirm.textContent = '⚔️ Войти на карту с этим персонажем';
    btnCharBackToLobby.style.display = 'inline-flex';

    // Пытаемся автоматически подгрузить последнего персонажа, если есть
    const saved = localStorage.getItem('vtt_saved_character');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        populateCharacterForm(parsed);
        showCharNotification('info', `⚡ Автоматически подставлен ваш последний герой "${parsed.name}". Вы можете изменить его, загрузить другой файл или сразу войти.`);
      } catch (e) {}
    }
  } else {
    charModalTitle.textContent = '📜 Лист персонажа D&D 5e';
    charModalSubtitle.textContent = 'Просмотр, редактирование параметров и сохранение на следующий день';
    btnCharConfirm.textContent = '✅ Применить изменения к токену';
    btnCharBackToLobby.style.display = 'none';

    if (state.characterData) {
      populateCharacterForm(state.characterData);
    }
  }
}

function getCharacterFormData() {
  return {
    tokenId: state.characterData?.tokenId || null,
    name: document.getElementById('cs-name').value.trim() || 'Безымянный герой',
    classLevel: document.getElementById('cs-class').value.trim(),
    race: document.getElementById('cs-race').value.trim(),
    ac: parseInt(document.getElementById('cs-ac').value, 10) || 15,
    hp: parseInt(document.getElementById('cs-hp').value, 10) || 30,
    maxHp: parseInt(document.getElementById('cs-max-hp').value, 10) || 30,
    speed: parseInt(document.getElementById('cs-speed').value, 10) || 30,
    color: document.getElementById('cs-color').value || '#10b981',
    avatar: document.getElementById('cs-avatar').value.trim(),
    stats: {
      str: parseInt(document.getElementById('cs-stat-str').value, 10) || 10,
      dex: parseInt(document.getElementById('cs-stat-dex').value, 10) || 10,
      con: parseInt(document.getElementById('cs-stat-con').value, 10) || 10,
      int: parseInt(document.getElementById('cs-stat-int').value, 10) || 10,
      wis: parseInt(document.getElementById('cs-stat-wis').value, 10) || 10,
      cha: parseInt(document.getElementById('cs-stat-cha').value, 10) || 10
    },
    attacks: document.getElementById('cs-attacks').value.trim(),
    notes: document.getElementById('cs-notes').value.trim(),
    savedAt: new Date().toISOString()
  };
}

function populateCharacterForm(data) {
  if (!data) return;
  if (data.name) document.getElementById('cs-name').value = data.name;
  if (data.classLevel) document.getElementById('cs-class').value = data.classLevel;
  if (data.race) document.getElementById('cs-race').value = data.race;
  if (data.ac !== undefined) document.getElementById('cs-ac').value = data.ac;
  if (data.hp !== undefined) document.getElementById('cs-hp').value = data.hp;
  if (data.maxHp !== undefined) document.getElementById('cs-max-hp').value = data.maxHp;
  if (data.speed !== undefined) document.getElementById('cs-speed').value = data.speed;
  if (data.color) document.getElementById('cs-color').value = data.color;
  if (data.avatar !== undefined) document.getElementById('cs-avatar').value = data.avatar;

  if (data.stats) {
    ['str', 'dex', 'con', 'int', 'wis', 'cha'].forEach((stat) => {
      if (data.stats[stat] !== undefined) {
        const input = document.getElementById(`cs-stat-${stat}`);
        if (input) {
          input.value = data.stats[stat];
          input.dispatchEvent(new Event('input'));
        }
      }
    });
  }

  if (data.attacks !== undefined) document.getElementById('cs-attacks').value = data.attacks;
  if (data.notes !== undefined) document.getElementById('cs-notes').value = data.notes;
  if (window.VttPanels) window.VttPanels.renderInteractiveAttacks();
}

function exportCharacterToJsonFile() {
  const charData = getCharacterFormData();
  const jsonStr = JSON.stringify(charData, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = (charData.name || 'character').replace(/[^a-zA-Zа-яА-Я0-9_-]/g, '_');
  a.href = url;
  a.download = `${safeName}_dnd5e.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  showCharNotification('success', `💾 Файл "${safeName}_dnd5e.json" успешно скачан! Вы сможете загрузить его в следующей игре.`);
}

function showCharNotification(type, text) {
  charNotification.className = `char-status-note ${type}`;
  charNotification.textContent = text;
  charNotification.classList.remove('hidden');
}

function hideCharNotification() {
  charNotification.classList.add('hidden');
}

function handleCharacterConfirm() {
  const charData = getCharacterFormData();
  localStorage.setItem('vtt_saved_character', JSON.stringify(charData));
  state.characterData = charData;

  if (!state.joined) {
    // Первый вход на карту в качестве Игрока
    const roomId = state.roomId || lobbyRoomInput.value.trim().toLowerCase();

    let joined = false;
    const timeout = setTimeout(() => {
      if (!joined) {
        joined = true;
        socket.emit('join_room', roomId);
        charModal.classList.remove('open');
        finishJoiningSession({
          ok: true,
          roomId,
          role: 'player',
          playerName: charData.name,
          characterData: charData
        });
      }
    }, 2000);

    socket.emit('join_session', {
      roomId,
      role: 'player',
      playerName: charData.name,
      characterData: charData
    }, (res) => {
      if (joined) return;
      joined = true;
      clearTimeout(timeout);

      if (!res || !res.ok) {
        showCharNotification('info', `❌ Ошибка входа: ${res?.error || 'Не удалось присоединиться к комнате'}`);
        return;
      }
      charModal.classList.remove('open');
      finishJoiningSession(res);
    });
  } else {
    // Обновление персонажа прямо во время игры
    socket.emit('character_update', { characterData: charData });
    charModal.classList.remove('open');

    const updateMsg = {
      id: `msg-${Date.now()}`,
      author: 'Система',
      text: `📜 Игрок **${charData.name}** обновил лист персонажа (HP: ${charData.hp}/${charData.maxHp}, КД: ${charData.ac}).`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    addMessageToUi(updateMsg);
  }
}

// Завершение входа в сессию (для DM и Игрока)
function finishJoiningSession(res) {
  state.joined = true;
  state.room = res.roomId;
  state.roomId = res.roomId;
  state.userRole = res.role;
  state.playerName = res.role === 'dm'
    ? (res.roomState?.dmName || 'Мастер')
    : (res.characterData?.name || state.characterData?.name || 'Игрок');

  if (res.characterData) {
    state.characterData = res.characterData;
  }

  // Обновляем URL браузера для шеринга комнаты
  try {
    const newUrl = `${window.location.pathname}?room=${res.roomId}`;
    window.history.replaceState({ room: res.roomId }, '', newUrl);
  } catch (e) {}

  // Закрываем модалки
  lobbyModal.classList.remove('open');
  charModal.classList.remove('open');

  // Обновляем интерфейс шапки
  roomCodeDisplay.textContent = res.roomId;
  if (res.role === 'dm') {
    userRoleBadge.className = 'role-badge role-badge-dm';
    userRoleBadge.textContent = '👑 Мастер';
    document.body.classList.remove('role-is-player');
    const pNameInput = document.getElementById('player-name');
    if (pNameInput) pNameInput.value = state.playerName || 'Мастер';
  } else {
    userRoleBadge.className = 'role-badge role-badge-player';
    userRoleBadge.textContent = '⚔️ Игрок';
    document.body.classList.add('role-is-player');
    const pNameInput = document.getElementById('player-name');
    if (pNameInput) pNameInput.value = state.playerName || 'Игрок';
  }
  updateWallsSummaryList();
}

// При подключении к серверу обновляем статус комнаты
socket.on('connect', () => {
  const currentRoom = lobbyRoomInput?.value?.trim()?.toLowerCase();
  if (currentRoom && currentRoom.length === 6) {
    checkRoomAvailability(currentRoom);
  }
});

// Прослушивание событий обновления состава комнаты
socket.on('room_users_updated', (data) => {
  if (data.hasDm !== undefined) {
    state.isDmOccupied = data.hasDm;
  }
  // Если лобби открыто прямо сейчас, обновляем бейдж занятости DM
  if (lobbyModal.classList.contains('open') && lobbyRoomInput.value.trim().length === 6) {
    if (data.hasDm) {
      cardRoleDm.classList.add('disabled');
      dmAvailabilityBadge.className = 'role-status-badge badge-occupied';
      dmAvailabilityBadge.textContent = `Занято (${data.dmName || 'DM'})`;
      if (currentSelectedRole === 'dm') {
        setLobbyRole('player');
        showLobbyError(`Мастер (${data.dmName || 'DM'}) только что занял комнату. Роль переключена на "Игрок".`);
      }
    } else {
      cardRoleDm.classList.remove('disabled');
      dmAvailabilityBadge.className = 'role-status-badge badge-free';
      dmAvailabilityBadge.textContent = 'Свободно';
    }
  }
});

// Запуск инициализации лобби при загрузке документа
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initLobbySystem);
} else {
  initLobbySystem();
}

// =============================================================================
// СЕЛЕКТИВНАЯ ГЕНЕРАЦИЯ И ВСТРОЙКА ОБЛАСТИ КАРТЫ (BATTLEMAP SELECTIVE INPAINTING)
// =============================================================================

function drawInpaintSelectionPreview() {
  clearEffectsCanvas();
  const gs = state.map.gridSize || 50;
  const minX = Math.min(state.inpaintSelection.startX, state.inpaintSelection.currentX);
  const maxX = Math.max(state.inpaintSelection.startX, state.inpaintSelection.currentX);
  const minY = Math.min(state.inpaintSelection.startY, state.inpaintSelection.currentY);
  const maxY = Math.max(state.inpaintSelection.startY, state.inpaintSelection.currentY);

  let w = maxX - minX;
  let h = maxY - minY;
  if (w <= 0) w = gs * 5;
  if (h <= 0) h = gs * 6;

  const wCells = Math.max(1, Math.round(w / gs));
  const hCells = Math.max(1, Math.round(h / gs));

  effectsCtx.save();
  effectsCtx.fillStyle = 'rgba(99, 102, 241, 0.22)';
  effectsCtx.fillRect(minX, minY, w, h);

  effectsCtx.strokeStyle = '#6366f1';
  effectsCtx.lineWidth = 3;
  effectsCtx.setLineDash([8, 6]);
  effectsCtx.strokeRect(minX, minY, w, h);

  const fpc = state.map.feetPerCell || 5;
  const label = `🖌️ ${wCells} × ${hCells} клеток (${wCells * fpc} × ${hCells * fpc} ft)`;
  effectsCtx.setLineDash([]);
  effectsCtx.font = 'bold 13px "Segoe UI", sans-serif';
  const textW = effectsCtx.measureText(label).width;

  const badgeX = minX + 6;
  const badgeY = Math.max(22, minY - 8);

  effectsCtx.fillStyle = 'rgba(30, 27, 75, 0.9)';
  effectsCtx.fillRect(badgeX - 4, badgeY - 18, textW + 16, 24);
  effectsCtx.strokeStyle = '#a5b4fc';
  effectsCtx.lineWidth = 1.5;
  effectsCtx.strokeRect(badgeX - 4, badgeY - 18, textW + 16, 24);

  effectsCtx.fillStyle = '#ffffff';
  effectsCtx.fillText(label, badgeX + 4, badgeY);
  effectsCtx.restore();
}

function openInpaintModal(col, row, wCells, hCells) {
  const modal = document.getElementById('modal-inpaint');
  const infoEl = document.getElementById('inpaint-selection-info');
  const promptInput = document.getElementById('inpaint-prompt-input');

  const fpc = state.map.feetPerCell || 5;
  if (infoEl) {
    infoEl.textContent = `Выделена область: ${wCells} × ${hCells} клеток (${wCells * fpc} × ${hCells * fpc} ft) [Колонка: ${col}, Ряд: ${row}]`;
  }
  if (promptInput && !promptInput.value.trim()) {
    promptInput.value = 'добавь сюда комнату с сундуком мимиком и добавь путь от ближайшей комнаты';
  }
  if (modal) {
    modal.classList.add('open');
  }
}

function generateClientSideDndMapSelective(selectionBox, prompt, autoConnect) {
  const gs = state.map.gridSize || 50;
  const baseW = (mapImg.naturalWidth && mapImg.naturalWidth > 100) ? mapImg.naturalWidth : (gridCanvas.width || 2000);
  const baseH = (mapImg.naturalHeight && mapImg.naturalHeight > 100) ? mapImg.naturalHeight : (gridCanvas.height || 1500);
  const baseCols = Math.max(1, Math.floor(baseW / gs));
  const baseRows = Math.max(1, Math.floor(baseH / gs));

  const selC = selectionBox.col;
  const selR = selectionBox.row;
  const selW = Math.max(2, selectionBox.wCells);
  const selH = Math.max(2, selectionBox.hCells);

  const margin = 2;
  const minC = Math.min(0, selC - margin);
  const minR = Math.min(0, selR - margin);
  const maxC = Math.max(baseCols, selC + selW + margin);
  const maxR = Math.max(baseRows, selR + selH + margin);

  const shiftCol = minC < 0 ? -minC : 0;
  const shiftRow = minR < 0 ? -minR : 0;
  const shiftX = shiftCol * gs;
  const shiftY = shiftRow * gs;

  const totalCols = maxC - minC;
  const totalRows = maxR - minR;
  const newW = totalCols * gs;
  const newH = totalRows * gs;

  const canvas = document.createElement('canvas');
  canvas.width = newW;
  canvas.height = newH;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#181b22';
  ctx.fillRect(0, 0, newW, newH);

  try {
    if (mapImg && mapImg.complete && mapImg.naturalWidth > 0) {
      ctx.drawImage(mapImg, shiftX, shiftY);
    }
  } catch (drawErr) {
    console.warn('[Fallback Inpaint] Draw image error:', drawErr);
  }

  const roomC = selC + shiftCol;
  const roomR = selR + shiftRow;
  const roomW = selW;
  const roomH = selH;

  const pLower = (prompt || '').toLowerCase();
  const hasMimic = /мимик|mimic/i.test(pLower);
  const hasChest = /сундук|chest|ларчик|сокровищ|treasure/i.test(pLower) || hasMimic;
  const hasBoss = /босс|бос|главар|boss/i.test(pLower);
  const hasArena = /арен|arena|зал.*битв|зал.*боя|трон/i.test(pLower) || hasBoss;
  const hasPath = /путь|проход|коридор|соедин|дорог|двер|path|corridor|connect/i.test(pLower);
  const doConnect = autoConnect !== false || hasPath;

  const roomCells = new Set();
  for (let r = roomR; r < roomR + roomH; r++) {
    for (let c = roomC; c < roomC + roomW; c++) {
      if (hasArena && roomW >= 6 && roomH >= 6) {
        if ((r === roomR || r === roomR + roomH - 1) && (c === roomC || c === roomC + roomW - 1)) {
          continue;
        }
      }
      roomCells.add(`${c},${r}`);
    }
  }

  const corridorCells = new Set();
  if (doConnect) {
    const targetC = Math.max(0, Math.min(totalCols - 1, shiftCol + Math.floor(baseCols / 2)));
    const targetR = Math.max(0, Math.min(totalRows - 1, shiftRow + Math.floor(baseRows / 2)));
    const startC = roomC + Math.floor(roomW / 2);
    const startR = roomR + Math.floor(roomH / 2);

    const minX = Math.min(startC, targetC);
    const maxX = Math.max(startC, targetC);
    const minY = Math.min(startR, targetR);
    const maxY = Math.max(startR, targetR);

    for (let x = minX; x <= maxX; x++) {
      corridorCells.add(`${x},${startR}`);
      if (startR + 1 < totalRows) corridorCells.add(`${x},${startR + 1}`);
    }
    for (let y = minY; y <= maxY; y++) {
      corridorCells.add(`${targetC},${y}`);
      if (targetC + 1 < totalCols) corridorCells.add(`${targetC + 1},${y}`);
    }
  }

  const allNewCells = new Set([...roomCells, ...corridorCells]);

  allNewCells.forEach((key) => {
    const [c, r] = key.split(',').map(Number);
    const x = c * gs;
    const y = r * gs;
    ctx.fillStyle = '#948c82';
    ctx.fillRect(x, y, gs, gs);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.strokeRect(x, y, gs, gs);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.strokeRect(x + 1, y + 1, gs - 2, gs - 2);
  });

  const newWalls = [];
  const ts = Date.now();
  let wallIdx = 0;

  allNewCells.forEach((key) => {
    const [c, r] = key.split(',').map(Number);
    [[-1, 0], [1, 0], [0, -1], [0, 1]].forEach(([dc, dr]) => {
      const nc = c + dc;
      const nr = r + dr;
      if (!allNewCells.has(`${nc},${nr}`)) {
        ctx.fillStyle = '#30343e';
        ctx.fillRect(nc * gs, nr * gs, gs, gs);
        ctx.fillStyle = '#3a3f4b';
        ctx.fillRect(nc * gs + 3, nr * gs + 3, gs - 6, gs - 6);
      }
    });

    if (!allNewCells.has(`${c},${r - 1}`)) {
      newWalls.push({ id: `wall-inpaint-${ts}-${++wallIdx}`, x1: c * gs, y1: r * gs, x2: (c + 1) * gs, y2: r * gs, coverType: 'total' });
    }
    if (!allNewCells.has(`${c},${r + 1}`)) {
      newWalls.push({ id: `wall-inpaint-${ts}-${++wallIdx}`, x1: c * gs, y1: (r + 1) * gs, x2: (c + 1) * gs, y2: (r + 1) * gs, coverType: 'total' });
    }
    if (!allNewCells.has(`${c - 1},${r}`)) {
      newWalls.push({ id: `wall-inpaint-${ts}-${++wallIdx}`, x1: c * gs, y1: r * gs, x2: c * gs, y2: (r + 1) * gs, coverType: 'total' });
    }
    if (!allNewCells.has(`${c + 1},${r}`)) {
      newWalls.push({ id: `wall-inpaint-${ts}-${++wallIdx}`, x1: (c + 1) * gs, y1: r * gs, x2: (c + 1) * gs, y2: (r + 1) * gs, coverType: 'total' });
    }
  });

  const newObjects = [];

  if (hasChest) {
    const mcC = roomC + Math.floor(roomW / 2);
    const mcR = roomR + Math.floor(roomH / 2);
    const cx = mcC * gs + Math.floor(gs / 2);
    const cy = mcR * gs + Math.floor(gs / 2);

    ctx.fillStyle = '#824b1e';
    ctx.fillRect(cx - 16, cy - 10, 32, 20);
    ctx.strokeStyle = '#37200d';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - 16, cy - 10, 32, 20);

    if (hasMimic) {
      ctx.fillStyle = '#140a0f';
      ctx.fillRect(cx - 12, cy - 4, 24, 8);
      ctx.fillStyle = '#ffffff';
      for (let tx = cx - 10; tx <= cx + 8; tx += 4) {
        ctx.beginPath();
        ctx.moveTo(tx, cy - 4);
        ctx.lineTo(tx + 2, cy - 1);
        ctx.lineTo(tx + 4, cy - 4);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(tx, cy + 4);
        ctx.lineTo(tx + 2, cy + 1);
        ctx.lineTo(tx + 4, cy + 4);
        ctx.fill();
      }
      ctx.fillStyle = '#a855f7';
      ctx.beginPath();
      ctx.arc(cx, cy + 2, 4, 0, Math.PI * 2);
      ctx.fill();

      newObjects.push({
        id: `obj-mimic-${ts}`,
        name: 'Сундук-мимик',
        icon: '🦷',
        col: mcC,
        row: mcR,
        x: mcC * gs,
        y: mcR * gs,
        wCells: 1,
        hCells: 1,
        coverType: 'half',
        color: '#881337',
        description: 'Коварный сундук-мимик'
      });
    } else {
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(cx - 4, cy - 2, 8, 6);
      newObjects.push({
        id: `obj-chest-${ts}`,
        name: 'Сундук с сокровищами',
        icon: '📦',
        col: mcC,
        row: mcR,
        x: mcC * gs,
        y: mcR * gs,
        wCells: 1,
        hCells: 1,
        coverType: 'half',
        color: '#78350f',
        description: 'Сундук с ценной добычей'
      });
    }
  }

  if (hasBoss || hasArena) {
    const throneC = roomC + Math.floor(roomW / 2);
    const throneR = roomR + 1;
    const tx = throneC * gs;
    const ty = throneR * gs;

    ctx.fillStyle = '#323741';
    ctx.fillRect(tx - 20, ty - 6, 40, 32);
    ctx.fillStyle = '#7f1d1d';
    ctx.fillRect(tx - 14, ty, 28, 22);
    ctx.strokeStyle = '#eab308';
    ctx.strokeRect(tx - 14, ty, 28, 22);

    newObjects.push({
      id: `obj-throne-${ts}`,
      name: 'Трон босса',
      icon: '👑',
      col: throneC,
      row: throneR,
      x: (throneC - 1) * gs,
      y: throneR * gs,
      wCells: 2,
      hCells: 1,
      coverType: 'total',
      color: '#7f1d1d',
      description: 'Трон темного владыки'
    });

    [[2, 2], [roomW - 3, 2], [2, roomH - 3], [roomW - 3, roomH - 3]].forEach(([pDc, pDr], pIdx) => {
      const pc = roomC + pDc;
      const pr = roomR + pDr;
      if (allNewCells.has(`${pc},${pr}`)) {
        const px = pc * gs + Math.floor(gs / 2);
        const py = pr * gs + Math.floor(gs / 2);
        ctx.fillStyle = '#464b58';
        ctx.beginPath();
        ctx.arc(px, py, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#7d869b';
        ctx.stroke();

        newObjects.push({
          id: `obj-pillar-${ts}-${pIdx}`,
          name: 'Каменная колонна',
          icon: '🏛️',
          col: pc,
          row: pr,
          x: pc * gs,
          y: pr * gs,
          wCells: 1,
          hCells: 1,
          coverType: 'total',
          color: '#475569',
          description: 'Массивная каменная колонна (полное укрытие)'
        });
      }
    });

    const hc = roomC + 1;
    const hr = roomR + Math.floor(roomH / 2);
    if (allNewCells.has(`${hc},${hr}`)) {
      const hx = hc * gs;
      const hy = hr * gs;
      ctx.fillStyle = '#ea580c';
      ctx.fillRect(hx + 4, hy + 6, gs - 8, gs - 12);
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(hx + 8, hy + 10, gs - 16, gs - 20);

      newObjects.push({
        id: `obj-hazard-${ts}`,
        name: 'Лавовая расщелина',
        icon: '🔥',
        col: hc,
        row: hr,
        x: hc * gs,
        y: hr * gs,
        wCells: 1,
        hCells: 1,
        coverType: 'half',
        color: '#ea580c',
        description: 'Бурлящая магма (2d6 урона огнем)'
      });
    }
  }

  return {
    ok: true,
    url: canvas.toDataURL('image/png'),
    width: newW,
    height: newH,
    gridSize: gs,
    offset: { x: shiftX, y: shiftY },
    newWalls,
    newObjects,
    newRooms: [{ col: roomC, row: roomR, wCells: roomW, hCells: roomH }],
    title: 'Достроенная область карты'
  };
}

const btnConfirmInpaint = document.getElementById('btn-confirm-inpaint');
if (btnConfirmInpaint) {
  btnConfirmInpaint.addEventListener('click', async () => {
    const promptInput = document.getElementById('inpaint-prompt-input');
    const autoConnectCheck = document.getElementById('inpaint-autoconnect-check');
    const modalInpaint = document.getElementById('modal-inpaint');

    const promptText = promptInput ? promptInput.value.trim() : '';
    const autoConnect = autoConnectCheck ? autoConnectCheck.checked : true;
    const selectionBox = state.pendingInpaintBox || { col: 0, row: 0, wCells: 5, hCells: 6 };

    btnConfirmInpaint.disabled = true;
    btnConfirmInpaint.innerHTML = '<span class="btn-icon">⏳</span> Генерация...';

    let existingMapData = '';
    try {
      if (mapImg && mapImg.complete && mapImg.naturalWidth > 0) {
        const offscreen = document.createElement('canvas');
        offscreen.width = mapImg.naturalWidth;
        offscreen.height = mapImg.naturalHeight;
        const octx = offscreen.getContext('2d');
        octx.drawImage(mapImg, 0, 0);
        existingMapData = offscreen.toDataURL('image/png');
      }
    } catch (e) {
      console.warn('[Inpaint] Snapshot error:', e);
    }

    let resultData = null;

    try {
      const resp = await fetch('/api/generate-dnd-map-selective', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          existingMapUrl: state.map.url,
          existingMapData: existingMapData,
          selectionBox,
          prompt: promptText,
          autoConnect,
          gridSize: state.map.gridSize || 50
        })
      });

      if (resp.ok) {
        const json = await resp.json();
        if (json && json.ok) {
          resultData = json;
        }
      }
    } catch (fetchErr) {
      console.warn('[Inpaint] Backend fetch error, running Canvas fallback:', fetchErr);
    }

    if (!resultData || !resultData.ok) {
      resultData = generateClientSideDndMapSelective(selectionBox, promptText, autoConnect);
    }

    btnConfirmInpaint.disabled = false;
    btnConfirmInpaint.innerHTML = '<span class="btn-icon">⚡</span> Сгенерировать и достроить';

    if (resultData && resultData.ok) {
      if (modalInpaint) modalInpaint.classList.remove('open');

      const dx = resultData.offset?.x || 0;
      const dy = resultData.offset?.y || 0;
      const gs = state.map.gridSize || 50;

      if (dx !== 0 || dy !== 0) {
        state.tokens.forEach((t) => {
          t.x += dx;
          t.y += dy;
          t.col = Math.round(t.x / gs);
          t.row = Math.round(t.y / gs);
          updateTokenDomPosition(t);
        });

        state.objects.forEach((o) => {
          o.x += dx;
          o.y += dy;
          o.col = Math.round(o.x / gs);
          o.row = Math.round(o.y / gs);
          updateObjectDomPosition(o);
        });

        state.walls.forEach((w) => {
          w.x1 += dx;
          w.y1 += dy;
          w.x2 += dx;
          w.y2 += dy;
        });
        drawWalls();
      }

      if (resultData.newWalls && resultData.newWalls.length > 0) {
        resultData.newWalls.forEach((w) => {
          state.walls.push(w);
          socket.emit('wall_create', w);
        });
        drawWalls();
        updateWallsSummaryList();
      }

      if (resultData.newObjects && resultData.newObjects.length > 0) {
        resultData.newObjects.forEach((obj) => {
          state.objects.push(obj);
          socket.emit('object_create', obj);
        });
        renderObjects();
        updateObjectsSummaryList();
      }

      state.map.url = resultData.url;
      state.map.width = resultData.width;
      state.map.height = resultData.height;
      loadMapImage(resultData.url);

      socket.emit('map_update', {
        url: resultData.url,
        gridSize: state.map.gridSize,
        gridColor: state.map.gridColor,
        gridEnabled: state.map.gridEnabled,
        snapToGrid: state.map.snapToGrid,
        width: resultData.width,
        height: resultData.height
      });

      showCoverBanner({
        distance: 0,
        coverType: 'none',
        description: `✅ Область ${selectionBox.wCells}×${selectionBox.hCells} клеток успешно достроена и встроена в карту!`
      });
      setTool('select');
    }
  });
}

document.querySelectorAll('#inpaint-quick-tags .prompt-tag').forEach((tag) => {
  tag.addEventListener('click', () => {
    const promptInput = document.getElementById('inpaint-prompt-input');
    if (promptInput) {
      promptInput.value = tag.getAttribute('data-prompt') || tag.textContent;
    }
  });
});

