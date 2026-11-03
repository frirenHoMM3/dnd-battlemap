// Подключение к серверу через Socket.io
const socket = io();

// Глобальное состояние
const state = {
  room: 'default',
  map: {
    url: '',
    gridSize: 50,
    gridColor: 'rgba(255, 255, 255, 0.25)',
    gridEnabled: true,
    snapToGrid: true,
    feetPerCell: 5
  },
  tokens: [],
  tool: 'select', // 'select' | 'ruler' | 'ping'
  playerName: 'Мастер',
  playerColor: '#fbbf24',
  view: {
    x: 100,
    y: 100,
    scale: 1,
    minScale: 0.15,
    maxScale: 3.5
  },
  isPanning: false,
  panStart: { x: 0, y: 0 },
  draggingTokenId: null,
  dragOffset: { x: 0, y: 0 },
  ruler: {
    active: false,
    startX: 0,
    startY: 0,
    currentX: 0,
    currentY: 0
  },
  contextTokenId: null
};

// DOM Элементы
const viewport = document.getElementById('viewport');
const world = document.getElementById('world');
const mapImg = document.getElementById('map-image');
const gridCanvas = document.getElementById('grid-canvas');
const effectsCanvas = document.getElementById('effects-canvas');
const tokensLayer = document.getElementById('tokens-layer');
const zoomLevelText = document.getElementById('zoom-level');
const gridStatusText = document.getElementById('grid-status');

// Контексты Canvas
const gridCtx = gridCanvas.getContext('2d');
const fxCtx = effectsCanvas.getContext('2d');

// Инициализация при подключении
socket.emit('join_room', state.room);

socket.on('init_state', (roomData) => {
  state.map = { ...state.map, ...roomData.map };
  state.tokens = roomData.tokens || [];
  loadMapImage(state.map.url);
  renderTokens();
  updateHud();

  if (roomData.messages) {
    roomData.messages.forEach(addMessageToUi);
  }
});

// ---------------- Управление холстом (Pan & Zoom) ----------------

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

  // Центрирование масштаба относительно позиции курсора
  state.view.x = mouseX - (mouseX - state.view.x) * (newScale / state.view.scale);
  state.view.y = mouseY - (mouseY - state.view.y) * (newScale / state.view.scale);
  state.view.scale = newScale;

  updateTransform();
}, { passive: false });

// Мышь: Панорамирование и Инструменты
viewport.addEventListener('mousedown', (e) => {
  hideContextMenu();

  // Средняя кнопка мыши, правая кнопка или зажатый Пробел - панорамирование
  if (e.button === 1 || e.button === 2 || e.spaceKey) {
    e.preventDefault();
    startPan(e.clientX, e.clientY);
    return;
  }

  // Левая кнопка мыши
  if (e.button === 0) {
    const worldPos = screenToWorld(e.clientX, e.clientY);

    if (state.tool === 'ruler') {
      state.ruler.active = true;
      state.ruler.startX = worldPos.x;
      state.ruler.startY = worldPos.y;
      state.ruler.currentX = worldPos.x;
      state.ruler.currentY = worldPos.y;
      return;
    }

    if (state.tool === 'ping') {
      triggerPing(worldPos.x, worldPos.y, state.playerColor, true);
      return;
    }

    // Если клик на свободное поле в режиме 'select' — начинаем панорамирование
    if (e.target === viewport || e.target === mapImg || e.target === gridCanvas || e.target === effectsCanvas) {
      startPan(e.clientX, e.clientY);
    }
  }
});

window.addEventListener('mousemove', (e) => {
  if (state.isPanning) {
    state.view.x = e.clientX - state.panStart.x;
    state.view.y = e.clientY - state.panStart.y;
    updateTransform();
    return;
  }

  if (state.ruler.active) {
    const worldPos = screenToWorld(e.clientX, e.clientY);
    state.ruler.currentX = worldPos.x;
    state.ruler.currentY = worldPos.y;
    drawRuler();
    return;
  }

  if (state.draggingTokenId) {
    const worldPos = screenToWorld(e.clientX, e.clientY);
    let targetX = worldPos.x - state.dragOffset.x;
    let targetY = worldPos.y - state.dragOffset.y;

    if (state.map.snapToGrid) {
      const gs = state.map.gridSize;
      targetX = Math.round(targetX / gs) * gs;
      targetY = Math.round(targetY / gs) * gs;
    }

    const token = state.tokens.find((t) => t.id === state.draggingTokenId);
    if (token) {
      token.x = targetX;
      token.y = targetY;
      updateTokenDomPosition(token);
      socket.emit('token_move', { id: token.id, x: targetX, y: targetY });
    }
  }
});

window.addEventListener('mouseup', () => {
  if (state.isPanning) {
    state.isPanning = false;
    viewport.classList.remove('grabbing');
  }

  if (state.ruler.active) {
    state.ruler.active = false;
    clearEffectsCanvas();
  }

  if (state.draggingTokenId) {
    const tokenEl = document.querySelector(`[data-token-id="${state.draggingTokenId}"]`);
    if (tokenEl) tokenEl.classList.remove('dragging');
    state.draggingTokenId = null;
  }
});

viewport.addEventListener('contextmenu', (e) => {
  e.preventDefault(); // отключаем стандартное меню браузера на карте
});

function startPan(clientX, clientY) {
  state.isPanning = true;
  state.panStart.x = clientX - state.view.x;
  state.panStart.y = clientY - state.view.y;
  viewport.classList.add('grabbing');
}

function screenToWorld(clientX, clientY) {
  const rect = viewport.getBoundingClientRect();
  const screenX = clientX - rect.left;
  const screenY = clientY - rect.top;
  return {
    x: (screenX - state.view.x) / state.view.scale,
    y: (screenY - state.view.y) / state.view.scale
  };
}

// ---------------- Отрисовка Карты и Сетки ----------------

function loadMapImage(url) {
  if (!url) return;
  mapImg.src = url;
  mapImg.onload = () => {
    const w = mapImg.naturalWidth || 2000;
    const h = mapImg.naturalHeight || 1500;
    gridCanvas.width = w;
    gridCanvas.height = h;
    effectsCanvas.width = w;
    effectsCanvas.height = h;
    drawGrid();
  };
}

function drawGrid() {
  gridCtx.clearRect(0, 0, gridCanvas.width, gridCanvas.height);
  if (!state.map.gridEnabled) return;

  const gs = state.map.gridSize;
  const w = gridCanvas.width;
  const h = gridCanvas.height;

  gridCtx.beginPath();
  gridCtx.strokeStyle = state.map.gridColor;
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
}

function updateHud() {
  gridStatusText.textContent = `Сетка: ${state.map.gridSize}px (${state.map.snapToGrid ? 'Примагничивание вкл' : 'Свободно'})`;
}

// ---------------- Отрисовка Токенов ----------------

function renderTokens() {
  tokensLayer.innerHTML = '';
  state.tokens.forEach((token) => {
    createTokenElement(token);
  });
}

function createTokenElement(token) {
  const sizePx = token.size * state.map.gridSize;
  const el = document.createElement('div');
  el.className = 'token';
  el.dataset.tokenId = token.id;
  el.style.width = `${sizePx}px`;
  el.style.height = `${sizePx}px`;
  el.style.backgroundColor = token.color || '#3b82f6';
  el.style.border = `2px solid ${token.color || '#fff'}`;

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

  // Подпись имени
  const label = document.createElement('span');
  label.className = 'token-label';
  label.textContent = token.name;
  el.appendChild(label);

  // Drag токена
  el.addEventListener('mousedown', (e) => {
    if (e.button === 0 && state.tool === 'select') {
      e.stopPropagation();
      state.draggingTokenId = token.id;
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
    showContextMenu(e.clientX, e.clientY, token.id);
  });

  tokensLayer.appendChild(el);
  updateTokenDomPosition(token);
}

function updateTokenDomPosition(token) {
  const el = document.querySelector(`[data-token-id="${token.id}"]`);
  if (!el) return;
  el.style.left = `${token.x}px`;
  el.style.top = `${token.y}px`;
}

// Socket: Прием движения токенов другими игроками
socket.on('token_moved', ({ id, x, y }) => {
  const token = state.tokens.find((t) => t.id === id);
  if (token) {
    token.x = x;
    token.y = y;
    updateTokenDomPosition(token);
  }
});

socket.on('token_created', (token) => {
  state.tokens.push(token);
  createTokenElement(token);
});

socket.on('token_updated', (token) => {
  const idx = state.tokens.findIndex((t) => t.id === token.id);
  if (idx !== -1) {
    state.tokens[idx] = token;
    renderTokens();
  }
});

socket.on('token_deleted', (id) => {
  state.tokens = state.tokens.filter((t) => t.id !== id);
  const el = document.querySelector(`[data-token-id="${id}"]`);
  if (el) el.remove();
});

socket.on('tokens_cleared', () => {
  state.tokens = [];
  renderTokens();
});

// Socket: Обновление параметров карты
socket.on('map_updated', (mapData) => {
  const oldUrl = state.map.url;
  state.map = { ...state.map, ...mapData };
  if (oldUrl !== state.map.url) {
    loadMapImage(state.map.url);
  } else {
    drawGrid();
  }
  updateHud();
});

// ---------------- Линейка (Ruler) и Пинг ----------------

function drawRuler() {
  clearEffectsCanvas();
  const { startX, startY, currentX, currentY } = state.ruler;

  fxCtx.beginPath();
  fxCtx.strokeStyle = '#fbbf24';
  fxCtx.lineWidth = 3;
  fxCtx.setLineDash([8, 6]);
  fxCtx.moveTo(startX, startY);
  fxCtx.lineTo(currentX, currentY);
  fxCtx.stroke();
  fxCtx.setLineDash([]);

  // Расчет расстояния
  const dx = currentX - startX;
  const dy = currentY - startY;
  const distancePx = Math.sqrt(dx * dx + dy * dy);
  const cells = (distancePx / state.map.gridSize).toFixed(1);
  const feet = Math.round(cells * state.map.feetPerCell);

  // Плашка с текстом
  const midX = (startX + currentX) / 2;
  const midY = (startY + currentY) / 2;

  fxCtx.font = 'bold 16px Inter, sans-serif';
  const text = `${feet} ft (${cells} кл.)`;
  const textWidth = fxCtx.measureText(text).width;

  fxCtx.fillStyle = 'rgba(15, 17, 23, 0.9)';
  fxCtx.fillRect(midX - textWidth / 2 - 8, midY - 14, textWidth + 16, 26);
  fxCtx.strokeStyle = '#fbbf24';
  fxCtx.lineWidth = 1;
  fxCtx.strokeRect(midX - textWidth / 2 - 8, midY - 14, textWidth + 16, 26);

  fxCtx.fillStyle = '#fff';
  fxCtx.textAlign = 'center';
  fxCtx.textBaseline = 'middle';
  fxCtx.fillText(text, midX, midY);
}

function clearEffectsCanvas() {
  fxCtx.clearRect(0, 0, effectsCanvas.width, effectsCanvas.height);
}

function triggerPing(x, y, color = '#fbbf24', emit = false) {
  if (emit) {
    socket.emit('ping_map', { x, y, color });
  }

  let radius = 5;
  const maxRadius = 60;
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
    fxCtx.globalAlpha = alpha * 0.5;
    fxCtx.fill();

    fxCtx.globalAlpha = 1;

    radius += 2.5;
    alpha -= 0.035;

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

// ---------------- Тулбар и Инструменты ----------------

document.querySelectorAll('.tool-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tool-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.tool = btn.dataset.tool;

    viewport.className = '';
    if (state.tool === 'ruler') viewport.classList.add('tool-ruler');
    if (state.tool === 'ping') viewport.classList.add('tool-ping');
  });
});

// Сброс вида к центру
document.getElementById('btn-reset-view').addEventListener('click', () => {
  state.view.x = 100;
  state.view.y = 100;
  state.view.scale = 1;
  updateTransform();
});

// ---------------- Модальное окно: Добавление токена ----------------

const modalToken = document.getElementById('modal-token');
document.getElementById('btn-add-token').addEventListener('click', () => {
  modalToken.classList.add('open');
});

// Пресеты токенов
document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById('token-name-input').value = btn.dataset.name;
    document.getElementById('token-color-input').value = btn.dataset.color;
    document.getElementById('token-hp-input').value = btn.dataset.hp;
    if (btn.dataset.size) {
      document.getElementById('token-size-input').value = btn.dataset.size;
    }
  });
});

document.getElementById('btn-confirm-add-token').addEventListener('click', () => {
  const name = document.getElementById('token-name-input').value.trim() || 'Герой';
  const hp = parseInt(document.getElementById('token-hp-input').value, 10) || 20;
  const size = parseInt(document.getElementById('token-size-input').value, 10) || 1;
  const color = document.getElementById('token-color-input').value;
  const notes = document.getElementById('token-notes-input').value.trim();
  const avatar = document.getElementById('token-avatar-input').value.trim();

  // Спавним в текущей видимой области
  const worldCenter = screenToWorld(viewport.clientWidth / 2, viewport.clientHeight / 2);

  socket.emit('token_create', {
    name,
    hp,
    maxHp: hp,
    size,
    color,
    notes,
    avatar,
    x: Math.round(worldCenter.x / state.map.gridSize) * state.map.gridSize,
    y: Math.round(worldCenter.y / state.map.gridSize) * state.map.gridSize
  });

  modalToken.classList.remove('open');
});

// ---------------- Модальное окно: Карта и Сетка ----------------

const modalMap = document.getElementById('modal-map');
document.getElementById('btn-map-settings').addEventListener('click', () => {
  document.getElementById('grid-size-slider').value = state.map.gridSize;
  document.getElementById('grid-size-val').textContent = `${state.map.gridSize} px`;
  document.getElementById('grid-enabled-check').checked = state.map.gridEnabled;
  document.getElementById('snap-to-grid-check').checked = state.map.snapToGrid;
  document.getElementById('map-url-input').value = state.map.url;
  modalMap.classList.add('open');
});

document.getElementById('grid-size-slider').addEventListener('input', (e) => {
  document.getElementById('grid-size-val').textContent = `${e.target.value} px`;
});

// Пресеты карт
document.querySelectorAll('.map-card').forEach((card) => {
  card.addEventListener('click', () => {
    document.querySelectorAll('.map-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    document.getElementById('map-url-input').value = card.dataset.url;
  });
});

// Загрузка своего файла карты
document.getElementById('map-file-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (ev) => {
    try {
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name, data: ev.target.result })
      });
      const data = await response.json();
      if (data.url) {
        document.getElementById('map-url-input').value = data.url;
      }
    } catch (err) {
      console.error('Ошибка загрузки карты:', err);
      // Fallback на локальный dataURL
      document.getElementById('map-url-input').value = ev.target.result;
    }
  };
  reader.readAsDataURL(file);
});

// Применение настроек карты
document.getElementById('btn-save-map').addEventListener('click', () => {
  const newUrl = document.getElementById('map-url-input').value.trim() || state.map.url;
  const gridSize = parseInt(document.getElementById('grid-size-slider').value, 10);
  const gridColor = document.getElementById('grid-color-select').value;
  const gridEnabled = document.getElementById('grid-enabled-check').checked;
  const snapToGrid = document.getElementById('snap-to-grid-check').checked;

  socket.emit('map_update', {
    url: newUrl,
    gridSize,
    gridColor,
    gridEnabled,
    snapToGrid
  });

  modalMap.classList.remove('open');
});

// Закрытие модальных окон
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const modalId = btn.dataset.close;
    document.getElementById(modalId).classList.remove('open');
  });
});

// ---------------- Контекстное меню токена ----------------

const ctxMenu = document.getElementById('token-context-menu');
function showContextMenu(clientX, clientY, tokenId) {
  state.contextTokenId = tokenId;
  const token = state.tokens.find((t) => t.id === tokenId);
  if (!token) return;

  document.getElementById('ctx-token-name').textContent = token.name;
  document.getElementById('ctx-token-hp').textContent = `${token.hp} / ${token.maxHp || token.hp} HP`;

  ctxMenu.style.left = `${clientX + 5}px`;
  ctxMenu.style.top = `${clientY + 5}px`;
  ctxMenu.classList.add('open');
}

function hideContextMenu() {
  ctxMenu.classList.remove('open');
  state.contextTokenId = null;
}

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

document.getElementById('ctx-delete-token').addEventListener('click', () => {
  if (state.contextTokenId) {
    socket.emit('token_delete', state.contextTokenId);
    hideContextMenu();
  }
});

document.getElementById('ctx-edit-token').addEventListener('click', () => {
  if (!state.contextTokenId) return;
  const token = state.tokens.find((t) => t.id === state.contextTokenId);
  if (token) {
    const newName = prompt('Новое имя персонажа:', token.name);
    if (newName && newName.trim()) {
      socket.emit('token_update', { id: token.id, name: newName.trim() });
    }
  }
  hideContextMenu();
});

// ---------------- Боковая панель: Табы ----------------

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// ---------------- Броски Дайсов (Dice Tab) ----------------

document.querySelectorAll('.dice-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const sides = parseInt(btn.dataset.dice, 10);
    const count = parseInt(document.getElementById('dice-count').value, 10) || 1;
    const modifier = parseInt(document.getElementById('dice-mod').value, 10) || 0;
    const author = document.getElementById('player-name').value.trim() || 'Игрок';

    socket.emit('dice_roll', { sides, count, modifier, author });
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
