import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { SRD_COMPENDIUM } from './data/srd_compendium.js';
import { RoomPersistence } from './lib/room_persistence.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 50 * 1024 * 1024 // поддержка передачи изображений до 50MB
});

const PORT = process.env.PORT || 3000;

// Увеличиваем лимиты для загрузки картинок
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Создаем папки для загрузок и карт, если их нет
const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
const mapsDir = path.join(__dirname, 'public', 'maps');
if (!fs.existsSync(mapsDir)) {
  fs.mkdirSync(mapsDir, { recursive: true });
}
const roomPersistence = new RoomPersistence(path.join(__dirname, 'data', 'rooms'));

// Раздача файлов сайта и локальных ES-модулей Three.js
app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/three', express.static(path.join(__dirname, 'node_modules', 'three')));

// API загрузки картинок (карт, токенов, мебели)
app.post('/api/upload', async (req, res) => {
  try {
    const { filename, data } = req.body;
    if (!data || !filename) {
      return res.status(400).json({ error: 'Требуется имя файла и данные' });
    }

    // Извлекаем base64
    const matches = data.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
    const base64Data = matches ? matches[2] : data;
    const cleanFilename = `${Date.now()}-${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const filePath = path.join(uploadsDir, cleanFilename);

    await fs.promises.writeFile(filePath, Buffer.from(base64Data, 'base64'));
    res.json({ url: `/uploads/${cleanFilename}` });
  } catch (err) {
    console.error('Ошибка загрузки файла:', err);
    res.status(500).json({ error: 'Не удалось сохранить файл' });
  }
});

// Helper: Интеллектуальный парсер промпта на сервере
function analyzeTacticalPrompt(promptStr) {
  const p = String(promptStr || '').toLowerCase();
  if (!p.trim()) return [];

  const requests = [];
  const seenTypes = new Set();
  const addReq = (type, shortName) => {
    if (!seenTypes.has(type)) {
      seenTypes.add(type);
      requests.push({ type, shortName });
    }
  };

  const mentionsUp = /(вверх|наверх|подъем|верхн|2\s*этаж|втор.*этаж|выход|up)/i.test(p);
  const mentionsDown = /(вниз|спуск|катакомб|подвал|глуб|down)/i.test(p);
  const mentionsStairs = /(лестниц|ступен|трап|stair|step)/i.test(p);

  if (mentionsStairs || mentionsUp || mentionsDown) {
    if (mentionsUp && mentionsDown) {
      addReq('stairs_up', 'Лестница вверх');
      addReq('stairs_down', 'Лестница вниз');
    } else if (mentionsUp) {
      addReq('stairs_up', 'Лестница вверх');
    } else if (mentionsDown) {
      addReq('stairs_down', 'Лестница вниз');
    } else if (mentionsStairs) {
      addReq('stairs_down', 'Лестница');
    }
  }

  if (/рун|магическ.*круг|круг.*призыв|rune|circle|sigil/i.test(p)) addReq('magic_runes', 'Руны');
  if (/алтар|жертвенник|altar|shrine/i.test(p)) addReq('altar', 'Алтарь');
  if (/тюрьм|клетк|решетк|камер|плен|кандал|prison|jail|cells|bars/i.test(p)) addReq('prison_block', 'Тюрьма');
  if (/трон|корол|цар|throne/i.test(p)) addReq('throne_room', 'Трон');
  if (/сокровищ|сундук|клад|золот|treasure|chest/i.test(p)) addReq('treasury', 'Сокровищница');
  if (/библиот|книг|архив|library|book/i.test(p)) addReq('library', 'Библиотека');
  if (/колодец|фонтан|бассейн|вод|well|fountain|pool/i.test(p)) addReq('well', 'Колодец');
  if (/склеп|саркофаг|гробниц|могил|crypt|tomb/i.test(p)) addReq('crypt', 'Склеп');
  if (/кузниц|наковальн|лав|forge|anvil|lava/i.test(p)) addReq('forge', 'Кузница');
  if (/оружейн|казарм|armory|barracks/i.test(p)) addReq('armory', 'Оружейная');

  return requests;
}

// Helper: Русское название для типа карты с учетом промпта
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

// API локальной нейрогенерации / процедурной генерации тактических карт D&D (на ресурсах ПК)
app.post('/api/generate-map', async (req, res) => {
  try {
    const { type = 'dungeon', width = 2000, height = 1500, detail = 'high', seed, gridSize = 50, prompt = '' } = req.body;

    // СТРОГОЕ ОГРАНИЧЕНИЕ: Разрешены ТОЛЬКО локации D&D (никаких цветов, джойстиков и посторонних картинок!)
    const ALLOWED_TYPES = ['dungeon', 'tavern', 'cave', 'temple', 'forest', 'village', 'house'];
    const safeType = ALLOWED_TYPES.includes(String(type).toLowerCase()) ? String(type).toLowerCase() : 'dungeon';
    const safeWidth = Math.max(800, Math.min(3000, parseInt(width, 10) || 2000));
    const safeHeight = Math.max(600, Math.min(2400, parseInt(height, 10) || 1500));
    const safeGridSize = Math.max(30, Math.min(120, parseInt(gridSize, 10) || 50));
    const safeSeed = seed !== undefined && seed !== null && seed !== '' ? parseInt(seed, 10) : Math.floor(Math.random() * 1000000);
    const safePrompt = String(prompt || '').trim();

    const scriptPath = path.join(__dirname, 'scripts', 'generate_dnd_map.py');
    const filename = `gen-map-${safeType}-${Date.now()}.png`;
    const filePath = path.join(uploadsDir, filename);

    const pyArgs = [
      '-B',
      scriptPath,
      '--type', safeType,
      '--width', String(safeWidth),
      '--height', String(safeHeight),
      '--detail', String(detail),
      '--seed', String(safeSeed),
      '--grid-size', String(safeGridSize),
      '--out', filePath,
      '--meta-json'
    ];

    if (safePrompt) {
      pyArgs.push('--prompt', safePrompt);
    }

    console.log(`[AI Map Gen] Запуск генерации тактической карты "${safeType}" (${safeWidth}x${safeHeight}px, prompt: "${safePrompt}") на ресурсах ПК...`);

    const py = spawn('python', pyArgs);
    let stdoutStr = '';
    let errOutput = '';

    py.stdout.on('data', (chunk) => { stdoutStr += chunk.toString(); });
    py.stderr.on('data', (data) => { errOutput += data.toString(); });

    py.on('close', async (code) => {
      if (code !== 0 || !fs.existsSync(filePath)) {
        console.error(`[AI Map Gen] Ошибка Python (код ${code}):`, errOutput);
        return res.status(500).json({
          ok: false,
          error: 'Ошибка генерации карты на ПК: ' + (errOutput || 'Процесс Python завершился с ошибкой')
        });
      }

      let meta = { walls: [], objects: [] };
      try {
        if (stdoutStr.trim()) {
          meta = JSON.parse(stdoutStr.trim());
        }
      } catch (e) {
        console.warn('[AI Map Gen] Не удалось распарсить метаданные стен:', e.message);
      }

      const savedUrl = `/uploads/${filename}`;
      console.log(`[AI Map Gen] Карта "${safeType}" успешно сгенерирована (${meta.walls?.length || 0} стен)!`);
      res.json({
        ok: true,
        url: savedUrl,
        type: safeType,
        width: safeWidth,
        height: safeHeight,
        walls: Array.isArray(meta.walls) ? meta.walls : [],
        objects: Array.isArray(meta.objects) ? meta.objects : [],
        title: getMapTitleByType(safeType, safePrompt)
      });
    });

    py.on('error', (err) => {
      console.error('[AI Map Gen] Не удалось запустить Python:', err);
      res.status(500).json({ ok: false, error: 'Не удалось запустить генератор карт Python: ' + err.message });
    });
  } catch (err) {
    console.error('Ошибка в /api/generate-map:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// API локальной процедурной селективной генерации / достройки области тактической карты D&D
app.post('/api/generate-dnd-map-selective', async (req, res) => {
  try {
    const { existingMapUrl, existingMapData, selectionBox, prompt = '', autoConnect = true, gridSize = 50 } = req.body;

    if (!selectionBox || typeof selectionBox.col !== 'number' || typeof selectionBox.row !== 'number') {
      return res.status(400).json({ ok: false, error: 'Требуются параметры selectionBox: { col, row, wCells, hCells }' });
    }

    const safeCol = parseInt(selectionBox.col, 10) || 0;
    const safeRow = parseInt(selectionBox.row, 10) || 0;
    const safeWCells = Math.max(2, parseInt(selectionBox.wCells, 10) || 5);
    const safeHCells = Math.max(2, parseInt(selectionBox.hCells, 10) || 6);
    const safeGridSize = Math.max(30, Math.min(120, parseInt(gridSize, 10) || 50));
    const safePrompt = String(prompt || '').trim();
    const safeAutoConnect = autoConnect !== false;

    // Путь к базовой карте
    let baseMapPath = null;
    let tempBaseFile = null;

    if (existingMapData && String(existingMapData).startsWith('data:image')) {
      const matches = existingMapData.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      if (matches && matches[2]) {
        tempBaseFile = path.join(uploadsDir, `temp-base-${Date.now()}-${Math.floor(Math.random() * 10000)}.png`);
        try {
          await fs.promises.writeFile(tempBaseFile, Buffer.from(matches[2], 'base64'));
          baseMapPath = tempBaseFile;
        } catch (writeErr) {
          console.warn('[AI Inpaint Gen] Не удалось записать temp base snapshot, передаем dataUrl напрямую');
          baseMapPath = existingMapData;
        }
      }
    } else if (existingMapUrl) {
      const cleanRel = String(existingMapUrl).replace(/^\//, '');
      const localCandidate = path.join(__dirname, 'public', cleanRel);
      if (fs.existsSync(localCandidate)) {
        baseMapPath = localCandidate;
      }
    }

    const scriptPath = path.join(__dirname, 'scripts', 'generate_dnd_map.py');
    const outFilename = `gen-map-selective-${Date.now()}.png`;
    const outFilePath = path.join(uploadsDir, outFilename);

    const pyArgs = [
      '-B',
      scriptPath,
      '--mode', 'selective',
      '--selection-col', String(safeCol),
      '--selection-row', String(safeRow),
      '--selection-w', String(safeWCells),
      '--selection-h', String(safeHCells),
      '--grid-size', String(safeGridSize),
      '--auto-connect', safeAutoConnect ? 'true' : 'false',
      '--out', outFilePath
    ];

    if (baseMapPath) {
      pyArgs.push('--base-map', baseMapPath);
    }
    if (safePrompt) {
      pyArgs.push('--prompt', safePrompt);
    }

    console.log(`[AI Inpaint Gen] Запуск селективной достройки (${safeWCells}x${safeHCells} cells at col=${safeCol}, row=${safeRow}, prompt: "${safePrompt}")...`);

    const py = spawn('python', pyArgs);
    let stdoutOutput = '';
    let stderrOutput = '';

    py.stdout.on('data', (chunk) => { stdoutOutput += chunk.toString(); });
    py.stderr.on('data', (data) => { stderrOutput += data.toString(); });

    py.on('close', async (code) => {
      if (tempBaseFile && fs.existsSync(tempBaseFile)) {
        fs.promises.unlink(tempBaseFile).catch(() => {});
      }

      if (code !== 0 || !stdoutOutput.trim()) {
        console.error(`[AI Inpaint Gen] Ошибка Python (код ${code}):`, stderrOutput);
        return res.status(500).json({
          ok: false,
          error: 'Ошибка селективной генерации карты: ' + (stderrOutput || 'Процесс Python завершился с ошибкой')
        });
      }

      let meta = {};
      try {
        meta = JSON.parse(stdoutOutput.trim());
      } catch (jsonErr) {
        console.error('[AI Inpaint Gen] Ошибка парсинга JSON ответа Python:', jsonErr.message, stdoutOutput);
        return res.status(500).json({ ok: false, error: 'Ошибка разбора ответа генератора' });
      }

      let savedUrl = `/uploads/${outFilename}`;
      if (!meta.savedFile || !fs.existsSync(outFilePath)) {
        if (meta.dataUrl) {
          try {
            const matches = meta.dataUrl.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
            if (matches && matches[2]) {
              await fs.promises.writeFile(outFilePath, Buffer.from(matches[2], 'base64'));
              savedUrl = `/uploads/${outFilename}`;
            } else {
              savedUrl = meta.dataUrl;
            }
          } catch (writeErr) {
            console.warn('[AI Inpaint Gen] Не удалось сохранить файл на диск, отдаем Data URL:', writeErr.message);
            savedUrl = meta.dataUrl;
          }
        }
      }

      console.log(`[AI Inpaint Gen] Селективная генерация успешно завершена! Размер: ${meta.width}x${meta.height}px`);

      res.json({
        ok: true,
        url: savedUrl,
        width: meta.width,
        height: meta.height,
        gridSize: safeGridSize,
        offset: meta.offset || { x: 0, y: 0 },
        newWalls: meta.newWalls || [],
        newObjects: meta.newObjects || [],
        newRooms: meta.newRooms || [],
        prompt: safePrompt,
        title: 'Достроенная область карты'
      });
    });

    py.on('error', (err) => {
      if (tempBaseFile && fs.existsSync(tempBaseFile)) {
        fs.promises.unlink(tempBaseFile).catch(() => {});
      }
      console.error('[AI Inpaint Gen] Не удалось запустить Python:', err);
      res.status(500).json({ ok: false, error: 'Не удалось запустить генератор карт Python: ' + err.message });
    });
  } catch (err) {
    console.error('Ошибка в /api/generate-dnd-map-selective:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ==========================================
// WORLD MAP ENGINE (КАРТА МИРА D&D)
// ==========================================

const DEFAULT_WORLD_ENCOUNTERS = [
  { id: 'enc-1', title: 'Засада гоблинов', text: 'Вы наткнулись на банду гоблинов в засаде у обочины!', icon: '👺' },
  { id: 'enc-2', title: 'Древний менгир', text: 'Среди холмов возвышается замшелый древний менгир, пульсирующий тайной магией.', icon: '🗿' },
  { id: 'enc-3', title: 'Караван торговцев', text: 'Навстречу вам движется караван странствующих торговцев из дальних земель.', icon: '🐪' },
  { id: 'enc-4', title: 'Бродячий бард', text: 'У костра вас встречает путник с лютней, готовый поделиться слухами о ближайших подземельях.', icon: '🪕' },
  { id: 'enc-5', title: 'Стая голодных волков', text: 'Из чащи леса доносится вой — серые хищники почуяли ваш след!', icon: '🐺' },
  { id: 'enc-6', title: 'Заброшенная телега', text: 'В траве покоится сломанная телега. Возможно, в обломках скрыты припасы?', icon: '📦' },
  { id: 'enc-7', title: 'Отшельник-друид', text: 'Под кроной векового дуба медитирует друид, готовый благословить ваш путь.', icon: '🧙' },
  { id: 'enc-8', title: 'Гнездо василиска', text: 'На каменистом склоне видны окаменевшие силуэты птиц и зверей... Будьте осторожны!', icon: '🦎' }
];

function getPoiIconByType(type) {
  switch (String(type || '').toLowerCase()) {
    case 'capital': case 'столица': return '👑';
    case 'city': case 'город': return '🏰';
    case 'village': case 'деревня': return '🏘️';
    case 'cave': case 'пещера': return '🕳️';
    case 'ruins': case 'руины': return '🏛️';
    case 'tavern': case 'таверна': return '🍺';
    case 'temple': case 'храм': return '⛩️';
    case 'shrine': case 'святилище': return '✨';
    case 'dungeon': case 'подземелье': return '🗝️';
    case 'port': case 'порт': return '⚓';
    case 'camp': case 'лагерь': return '⛺';
    case 'tower': case 'башня': return '🗼';
    default: return '📍';
  }
}

async function generateFallbackWorldMap(width = 2400, height = 1600, seed = 12345, theme = 'fantasy', mapId = '') {
  const safeId = mapId || ('wm_fb_' + seed + '_' + Math.floor(Math.random() * 1000));
  const fileName = 'world_map_' + safeId + '.svg';
  const filePath = path.join(mapsDir, fileName);
  const relUrl = '/maps/' + fileName;

  const svgLines = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '">',
    '  <defs>',
    '    <radialGradient id="oceanGrad" cx="50%" cy="50%" r="70%">',
    '      <stop offset="0%" stop-color="#24588e"/>',
    '      <stop offset="60%" stop-color="#1b4573"/>',
    '      <stop offset="100%" stop-color="#122f50"/>',
    '    </radialGradient>',
    '    <linearGradient id="landGrad1" x1="0%" y1="0%" x2="100%" y2="100%">',
    '      <stop offset="0%" stop-color="#559942"/>',
    '      <stop offset="40%" stop-color="#417c30"/>',
    '      <stop offset="70%" stop-color="#6e6b66"/>',
    '      <stop offset="100%" stop-color="#eef2f7"/>',
    '    </linearGradient>',
    '    <linearGradient id="landGrad2" x1="100%" y1="0%" x2="0%" y2="100%">',
    '      <stop offset="0%" stop-color="#4d8b33"/>',
    '      <stop offset="60%" stop-color="#dfc385"/>',
    '      <stop offset="100%" stop-color="#5e9e3e"/>',
    '    </linearGradient>',
    '  </defs>',
    '  <rect width="' + width + '" height="' + height + '" fill="url(#oceanGrad)" />',
    '  <g>',
    '    <path d="M ' + (width * 0.15) + ' ' + (height * 0.3) + ' Q ' + (width * 0.3) + ' ' + (height * 0.15) + ' ' + (width * 0.5) + ' ' + (height * 0.25) + ' T ' + (width * 0.65) + ' ' + (height * 0.55) + ' T ' + (width * 0.45) + ' ' + (height * 0.8) + ' T ' + (width * 0.2) + ' ' + (height * 0.7) + ' Z" fill="url(#landGrad1)" stroke="#e0cca0" stroke-width="4" opacity="0.95"/>',
    '    <path d="M ' + (width * 0.6) + ' ' + (height * 0.2) + ' Q ' + (width * 0.8) + ' ' + (height * 0.25) + ' ' + (width * 0.85) + ' ' + (height * 0.5) + ' T ' + (width * 0.7) + ' ' + (height * 0.75) + ' T ' + (width * 0.55) + ' ' + (height * 0.6) + ' Z" fill="url(#landGrad2)" stroke="#e0cca0" stroke-width="4" opacity="0.95"/>',
    '    <ellipse cx="' + (width * 0.28) + '" cy="' + (height * 0.82) + '" rx="' + (width * 0.08) + '" ry="' + (height * 0.06) + '" fill="#4d8b33" stroke="#e0cca0" stroke-width="2"/>',
    '    <ellipse cx="' + (width * 0.75) + '" cy="' + (height * 0.82) + '" rx="' + (width * 0.06) + '" ry="' + (height * 0.05) + '" fill="#dfc385" stroke="#e0cca0" stroke-width="2"/>',
    '  </g>',
    '  <path d="M ' + (width * 0.35) + ' ' + (height * 0.28) + ' Q ' + (width * 0.4) + ' ' + (height * 0.4) + ' ' + (width * 0.38) + ' ' + (height * 0.52) + ' T ' + (width * 0.3) + ' ' + (height * 0.65) + '" fill="none" stroke="#2c6f9e" stroke-width="4" stroke-linecap="round"/>',
    '  <path d="M ' + (width * 0.65) + ' ' + (height * 0.3) + ' Q ' + (width * 0.7) + ' ' + (height * 0.42) + ' ' + (width * 0.72) + ' ' + (height * 0.55) + '" fill="none" stroke="#2c6f9e" stroke-width="3" stroke-linecap="round"/>',
    '  <rect x="20" y="20" width="' + (width - 40) + '" height="' + (height - 40) + '" fill="none" stroke="#6e502c" stroke-width="4"/>',
    '  <rect x="28" y="28" width="' + (width - 56) + '" height="' + (height - 56) + '" fill="none" stroke="#d4af37" stroke-width="2" stroke-dasharray="10, 5"/>',
    '  <text x="' + (width / 2) + '" y="' + (height - 40) + '" fill="#e8d8b0" font-size="28" font-family="Georgia, serif" text-anchor="middle" letter-spacing="4">~ КАРТА МИРА: ' + theme.toUpperCase() + ' ~</text>',
    '</svg>'
  ];
  const svg = svgLines.join('\n');

  try {
    await fs.promises.writeFile(filePath, svg, 'utf-8');
  } catch (err) {
    console.warn('[Fallback World Map] Не удалось записать SVG файл:', err.message);
  }

  const pois = [
    { id: 'poi-fb-1-' + safeId, name: 'Столица Серебряного Престола', type: 'city', x: Math.round(width * 0.42), y: Math.round(height * 0.45), col: Math.round((width * 0.42)/50), row: Math.round((height * 0.45)/50), icon: '👑', description: 'Величественная столица королевства.', battlemapSeed: seed + 101, battlemapType: 'temple' },
    { id: 'poi-fb-2-' + safeId, name: 'Забытая Пещера', type: 'cave', x: Math.round(width * 0.62), y: Math.round(height * 0.38), col: Math.round((width * 0.62)/50), row: Math.round((height * 0.38)/50), icon: '🕳️', description: 'Мрачная расщелина в предгорьях.', battlemapSeed: seed + 202, battlemapType: 'cave' },
    { id: 'poi-fb-3-' + safeId, name: 'Деревня Озерный Край', type: 'village', x: Math.round(width * 0.32), y: Math.round(height * 0.62), col: Math.round((width * 0.32)/50), row: Math.round((height * 0.62)/50), icon: '🏘️', description: 'Мирное поселение охотников.', battlemapSeed: seed + 303, battlemapType: 'house' },
    { id: 'poi-fb-4-' + safeId, name: 'Руины Цитадели Дракона', type: 'ruins', x: Math.round(width * 0.72), y: Math.round(height * 0.58), col: Math.round((width * 0.72)/50), row: Math.round((height * 0.58)/50), icon: '🏰', description: 'Древняя крепость забытых времен.', battlemapSeed: seed + 404, battlemapType: 'dungeon' }
  ];

  return {
    ok: true,
    metadata: {
      id: safeId,
      url: relUrl,
      filePath,
      seed,
      theme,
      dimensions: { w: width, h: height },
      width,
      height,
      biomes: [
        { code: 'deep_ocean', name: 'Глубокий океан', color: '#16345c', percent: 35.0 },
        { code: 'shallow_water', name: 'Мелководье и заливы', color: '#3884b9', percent: 20.0 },
        { code: 'beach', name: 'Побережье и пляжи', color: '#e2cd9b', percent: 8.0 },
        { code: 'plains', name: 'Зеленые равнины', color: '#60a244', percent: 22.0 },
        { code: 'forest', name: 'Дремучие леса', color: '#184c24', percent: 10.0 },
        { code: 'mountains', name: 'Горные хребты', color: '#706c66', percent: 5.0 }
      ],
      riversCount: 2,
      pois,
      partyToken: { x: Math.round(width * 0.42) + 25, y: Math.round(height * 0.45) + 20 }
    }
  };
}

async function executeGenerateWorldMap({ width = 2400, height = 1600, seed, theme = 'fantasy', id } = {}) {
  const safeWidth = Math.max(800, Math.min(4800, parseInt(width, 10) || 2400));
  const safeHeight = Math.max(600, Math.min(3600, parseInt(height, 10) || 1600));
  const safeSeed = seed !== undefined && seed !== null && seed !== '' ? parseInt(seed, 10) : Math.floor(Math.random() * 1000000);
  const safeTheme = ['fantasy', 'continents', 'archipelago', 'pangea', 'desert_realms'].includes(String(theme).toLowerCase())
    ? String(theme).toLowerCase()
    : 'fantasy';
  const mapId = id || ('wm_' + safeSeed + '_' + Math.floor(Math.random() * 10000));

  const scriptPath = path.join(__dirname, 'scripts', 'generate_world_map.py');
  const targetPngName = 'world_map_' + mapId + '.png';
  const targetPngPath = path.join(mapsDir, targetPngName);

  return new Promise((resolve) => {
    const pyArgs = [
      '-B',
      scriptPath,
      '--width', String(safeWidth),
      '--height', String(safeHeight),
      '--seed', String(safeSeed),
      '--theme', safeTheme,
      '--id', mapId,
      '--out', targetPngPath
    ];

    console.log('[World Map Gen] Запуск генерации карты мира "' + safeTheme + '" (' + safeWidth + 'x' + safeHeight + 'px, seed: ' + safeSeed + ')...');

    const py = spawn('python', pyArgs);
    let stdoutData = '';
    let stderrData = '';

    py.stdout.on('data', (d) => { stdoutData += d.toString(); });
    py.stderr.on('data', (d) => { stderrData += d.toString(); });

    py.on('close', async (code) => {
      if (code === 0 && stdoutData.trim()) {
        try {
          const metadata = JSON.parse(stdoutData.trim());
          if (metadata.base64 && !fs.existsSync(targetPngPath)) {
            try {
              const buffer = Buffer.from(metadata.base64, 'base64');
              await fs.promises.writeFile(targetPngPath, buffer);
              metadata.url = '/maps/' + targetPngName;
            } catch (wErr) {
              console.warn('[World Map Gen] Не удалось записать файл на диск, используем Data URL:', wErr.message);
            }
          }
          if (!metadata.url) {
            metadata.url = '/maps/' + targetPngName;
          }
          console.log('[World Map Gen] Карта успешно создана: ' + metadata.url);
          return resolve({ ok: true, metadata });
        } catch (parseErr) {
          console.warn('[World Map Gen] Ошибка парсинга JSON ответа Python:', parseErr.message);
        }
      }

      console.warn('[World Map Gen] Python генератор завершился с кодом ' + code + ' или без JSON. Запуск fallback генератора... Stderr: ' + stderrData);
      const fallbackResult = await generateFallbackWorldMap(safeWidth, safeHeight, safeSeed, safeTheme, mapId);
      resolve(fallbackResult);
    });

    py.on('error', async (err) => {
      console.warn('[World Map Gen] Не удалось запустить Python: ' + err.message + '. Запуск fallback генератора...');
      const fallbackResult = await generateFallbackWorldMap(safeWidth, safeHeight, safeSeed, safeTheme, mapId);
      resolve(fallbackResult);
    });
  });
}

// HTTP API генерации карты мира
app.post('/api/generate-world-map', async (req, res) => {
  try {
    const { width = 2400, height = 1600, seed, theme = 'fantasy', roomId, title } = req.body;
    const result = await executeGenerateWorldMap({ width, height, seed, theme });
    if (!result.ok || !result.metadata) {
      return res.status(500).json({ ok: false, error: 'Ошибка генерации карты мира' });
    }

    const metadata = result.metadata;
    let updatedRoomMap = null;

    if (roomId) {
      const room = getRoom(roomId);
      if (room) {
        room.worldMap = {
          id: metadata.id,
          url: metadata.url,
          title: title || (theme === 'archipelago' ? 'Архипелаг Тысячи Островов' : theme === 'desert_realms' ? 'Пустынные Земли' : theme === 'pangea' ? 'Великая Пангея' : 'Карта Королевств'),
          dimensions: metadata.dimensions || { w: metadata.width, h: metadata.height },
          layers: {
            geologyUrl: metadata.url,
            politicalRegions: room.worldMap?.layers?.politicalRegions || [],
            religionRegions: room.worldMap?.layers?.religionRegions || []
          },
          pois: metadata.pois || room.worldMap?.pois || [],
          partyToken: metadata.partyToken || room.worldMap?.partyToken || { x: 1200, y: 800, active: true },
          encounters: room.worldMap?.encounters || DEFAULT_WORLD_ENCOUNTERS,
          viewMode: room.viewMode || 'battlemap'
        };
        updatedRoomMap = room.worldMap;
        io.in(String(roomId).trim().toLowerCase()).emit('world_map_updated', room.worldMap);
      }
    }

    res.json({
      ok: true,
      metadata,
      worldMap: updatedRoomMap
    });
  } catch (err) {
    console.error('Ошибка в /api/generate-world-map:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// HTTP API получения карты мира комнаты
app.get('/api/world-map', (req, res) => {
  const roomId = String(req.query.room || 'default').trim().toLowerCase();
  const room = getRoom(roomId);
  res.json({
    ok: true,
    roomId,
    viewMode: room ? (room.viewMode || 'battlemap') : 'battlemap',
    worldMap: room ? room.worldMap : null
  });
});

app.get('/api/world-map/:roomId', (req, res) => {
  const roomId = String(req.params.roomId || req.query.room || 'default').trim().toLowerCase();
  const room = getRoom(roomId);
  res.json({
    ok: true,
    roomId,
    viewMode: room ? (room.viewMode || 'battlemap') : 'battlemap',
    worldMap: room ? room.worldMap : null
  });
});

// HTTP API сохранения регионов (политических или религиозных)
app.post('/api/world-map/layer', (req, res) => {
  const { roomId = 'default', layerType, regions } = req.body;
  if (!['political', 'religion'].includes(layerType)) {
    return res.status(400).json({ ok: false, error: 'layerType должен быть "political" или "religion"' });
  }
  const cleanId = String(roomId).trim().toLowerCase();
  const room = getRoom(cleanId);
  if (!room.worldMap) {
    room.worldMap = getInitialRoomState(cleanId).worldMap;
  }
  if (!room.worldMap.layers) {
    room.worldMap.layers = { geologyUrl: room.worldMap.url, politicalRegions: [], religionRegions: [] };
  }
  if (layerType === 'political') {
    room.worldMap.layers.politicalRegions = Array.isArray(regions) ? regions : [];
  } else if (layerType === 'religion') {
    room.worldMap.layers.religionRegions = Array.isArray(regions) ? regions : [];
  }
  io.in(cleanId).emit('world_map_updated', room.worldMap);
  io.in(cleanId).emit('world_map_layer_saved', { layerType, regions });
  res.json({ ok: true, layerType, count: (regions || []).length });
});

// HTTP API создания/обновления POI
app.post('/api/world-map/poi', (req, res) => {
  const { roomId = 'default', poi } = req.body;
  if (!poi || typeof poi !== 'object') {
    return res.status(400).json({ ok: false, error: 'Требуется объект poi' });
  }
  const cleanId = String(roomId).trim().toLowerCase();
  const room = getRoom(cleanId);
  if (!room.worldMap) room.worldMap = getInitialRoomState(cleanId).worldMap;
  if (!room.worldMap.pois) room.worldMap.pois = [];

  const poiId = poi.id || ('poi-' + Date.now() + '-' + Math.floor(Math.random() * 1000));
  const existingIdx = room.worldMap.pois.findIndex(p => p.id === poiId);
  const normalizedPoi = {
    id: poiId,
    name: poi.name || 'Точка интереса',
    type: poi.type || 'ruins',
    x: parseInt(poi.x, 10) || 0,
    y: parseInt(poi.y, 10) || 0,
    col: poi.col !== undefined ? poi.col : Math.round((poi.x || 0) / 50),
    row: poi.row !== undefined ? poi.row : Math.round((poi.y || 0) / 50),
    icon: poi.icon || getPoiIconByType(poi.type),
    description: poi.description || '',
    battlemapUrl: poi.battlemapUrl || '',
    battlemapSeed: poi.battlemapSeed || Math.floor(Math.random() * 100000)
  };

  if (existingIdx !== -1) {
    room.worldMap.pois[existingIdx] = normalizedPoi;
  } else {
    room.worldMap.pois.push(normalizedPoi);
  }

  io.in(cleanId).emit('world_map_poi_created', normalizedPoi);
  io.in(cleanId).emit('world_map_updated', room.worldMap);
  res.json({ ok: true, poi: normalizedPoi });
});

// Хранилище игровых комнат в памяти
const rooms = new Map();

// Helper: Бросок инициативы по правилам D&D 5e (d20 + модификатор ЛОВ)
function rollInitiativeForToken(token) {
  const dex = parseInt(token.dex, 10) || 10;
  const dexMod = Math.floor((dex - 10) / 2);
  const d20 = Math.floor(Math.random() * 20) + 1;
  const total = d20 + dexMod;
  const spd = parseInt(token.speed, 10) || 30;
  return {
    tokenId: token.id,
    name: token.name || 'Существо',
    avatar: token.avatar || '',
    color: token.color || '#3b82f6',
    isPlayer: !!token.isPlayerToken,
    ownerSocketId: token.ownerSocketId || null,
    dex: dex,
    dexMod: dexMod,
    d20: d20,
    initiative: total,
    speed: spd,
    remainingSpeed: spd,
    hp: token.hp ?? 20,
    maxHp: token.maxHp ?? 20,
    notes: token.notes || ''
  };
}

// Helper: Сортировка инициативы по всем тонкостям правил D&D 5e:
// 1. Итоговая инициатива (d20 + dexMod) по убыванию
// 2. Модификатор Ловкости (DEX) по убыванию (тай-брейк)
// 3. Персонажи игроков ходят раньше монстров при равенстве
// 4. Случайный исход d20 броска
function sortInitiativeOrder(order) {
  return order.sort((a, b) => {
    if (b.initiative !== a.initiative) return b.initiative - a.initiative;
    if (b.dexMod !== a.dexMod) return b.dexMod - a.dexMod;
    if (a.isPlayer && !b.isPlayer) return -1;
    if (!a.isPlayer && b.isPlayer) return 1;
    return (b.d20 || 0) - (a.d20 || 0);
  });
}

function getInitialRoomState(roomId = 'default') {
  return {
    id: roomId,
    dmSocketId: null,
    dmName: null,
    players: [],
    // Состояние боя и трекера инициативы D&D 5e
    combat: {
      active: false,
      round: 1,
      turnIndex: 0,
      isPaused: false,
      pendingPlacement: null,
      order: []
    },
    map: {
      url: '/presets/dungeon.svg',
      title: 'Подземелье Древних',
      gridSize: 50,
      gridColor: 'rgba(255, 255, 255, 0.25)',
      gridEnabled: true,
      snapToGrid: true,
      feetPerCell: 5
    },
    tokens: [
      {
        id: 'token-hero-1',
        name: 'Паладин Варис',
        x: 350,
        y: 250,
        size: 1, // размер в клетках
        color: '#3b82f6',
        avatar: '',
        hp: 45,
        maxHp: 45,
        notes: 'AC 18',
        isLocked: false,
        speed: 30,
        remainingSpeed: 30,
        dex: 12,
        isPlayerToken: true
      },
      {
        id: 'token-hero-2',
        name: 'Лучник Кайле',
        x: 250,
        y: 400,
        size: 1,
        color: '#10b981',
        avatar: '',
        hp: 30,
        maxHp: 30,
        notes: 'AC 15',
        isLocked: false,
        speed: 35,
        remainingSpeed: 35,
        dex: 16,
        isPlayerToken: true
      },
      {
        id: 'token-monster-1',
        name: 'Гоблин за преградой',
        x: 650,
        y: 250,
        size: 1,
        color: '#ef4444',
        avatar: '',
        hp: 12,
        maxHp: 12,
        notes: 'AC 13',
        isLocked: false,
        speed: 30,
        remainingSpeed: 30,
        dex: 14,
        isPlayerToken: false
      }
    ],
    // Стены: отрезки, блокирующие движение и обзор (Total Cover)
    walls: [
      { id: 'wall-init-1', x1: 500, y1: 150, x2: 500, y2: 200, coverType: 'total' },
      { id: 'wall-init-2', x1: 500, y1: 300, x2: 500, y2: 450, coverType: 'total' }
    ],
    // Мебель и объекты: баррикады, столы, колонны со степенями укрытия
    objects: [
      {
        id: 'obj-init-1',
        name: 'Деревянная баррикада',
        x: 550,
        y: 200,
        wCells: 2,
        hCells: 1,
        width: 100,
        height: 50,
        coverType: 'half',
        color: '#854d0e',
        icon: '🛡️',
        imageUrl: ''
      },
      {
        id: 'obj-init-2',
        name: 'Каменная колонна',
        x: 400,
        y: 150,
        wCells: 1,
        hCells: 1,
        width: 50,
        height: 50,
        coverType: 'three-quarters',
        color: '#475569',
        icon: '🏛️',
        imageUrl: ''
      }
    ],
    messages: [
      {
        id: 'msg-init',
        author: 'Система',
        text: 'Добро пожаловать в D&D Battlemap! Сессия активна.',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isSystem: true
      }
    ],
    viewMode: 'battlemap',
    lighting: {
      enabled: false,
      ambientLight: 'bright',
      globalDarkness: 0.85,
      explorerMode: true,
      dmSeeAll: true
    },
    levels: [
      { id: 'lvl-0', name: 'Уровень 0 (0 ft)', elevationFt: 0, heightFt: 10, hasFloor: true }
    ],
    blocks3d: [],
    drawings: [],
    activeSceneId: 'scene-1',
    partySceneId: 'scene-1',
    dmPreviewSceneId: 'scene-1',
    scenes: [
      {
        id: 'scene-1',
        name: 'Подземелье Древних',
        map: {
          url: '/presets/dungeon.svg',
          title: 'Подземелье Древних',
          gridSize: 50,
          gridColor: 'rgba(255, 255, 255, 0.25)',
          gridEnabled: true,
          snapToGrid: true,
          feetPerCell: 5
        },
        tokens: [],
        walls: [],
        objects: [],
        drawings: [],
        levels: [
          { id: 'lvl-0', name: 'Уровень 0 (0 ft)', elevationFt: 0, heightFt: 10, hasFloor: true }
        ],
        blocks3d: [],
        lighting: {
          enabled: false,
          ambientLight: 'bright',
          globalDarkness: 0.85,
          explorerMode: true,
          dmSeeAll: true
        }
      }
    ],
    journal: [
      {
        id: 'handout-welcome',
        title: 'Свиток приключенцев',
        content: 'Добро пожаловать в таверну и подземелья! Мастер может создавать здесь заметки и раздавать их игрокам нажатием «Показать всем».',
        imageUrl: '',
        visibleToPlayers: true,
        author: 'Мастер',
        updatedAt: new Date().toISOString()
      }
    ],
    jukebox: {
      isPlaying: false,
      trackId: 'dungeon',
      trackTitle: '🏰 Подземелье',
      customUrl: '',
      volume: 0.45,
      loop: true
    },
    worldMap: {
      id: ('wm-' + roomId),
      url: '/maps/world_map_default.png',
      title: 'Карта Королевств',
      dimensions: { w: 2400, h: 1600 },
      layers: {
        geologyUrl: '/maps/world_map_default.png',
        politicalRegions: [],
        religionRegions: []
      },
      pois: [
        {
          id: ('poi-cap-' + roomId),
          name: 'Столица Серебряного Престола',
          type: 'city',
          x: 1762,
          y: 751,
          col: 35,
          row: 15,
          icon: '👑',
          description: 'Величественная столица срединного королевства, окруженная крепостными стенами.',
          battlemapUrl: '/presets/dungeon.svg',
          battlemapSeed: 10101
        },
        {
          id: ('poi-port-' + roomId),
          name: 'Портовый Город Морской Бриз',
          type: 'city',
          x: 2006,
          y: 1278,
          col: 40,
          row: 25,
          icon: '⚓',
          description: 'Шумная гавань с деревянными пирсами и тавернами.',
          battlemapUrl: '',
          battlemapSeed: 20202
        },
        {
          id: ('poi-cave-' + roomId),
          name: 'Забытая Пещера Гоблинов',
          type: 'cave',
          x: 2199,
          y: 1338,
          col: 44,
          row: 27,
          icon: '🕳️',
          description: 'Мрачная расщелина в предгорьях, кишащая гоблинами.',
          battlemapUrl: '',
          battlemapSeed: 30303
        },
        {
          id: ('poi-vil-' + roomId),
          name: 'Деревня Озерный Край',
          type: 'village',
          x: 1180,
          y: 1068,
          col: 23,
          row: 21,
          icon: '🏘️',
          description: 'Уютное поселение охотников и дровосеков на опушке леса.',
          battlemapUrl: '',
          battlemapSeed: 40404
        },
        {
          id: ('poi-ruin-' + roomId),
          name: 'Руины Цитадели Дракона',
          type: 'ruins',
          x: 1294,
          y: 402,
          col: 26,
          row: 8,
          icon: '🏰',
          description: 'Древняя полуразрушенная крепость забытых королей.',
          battlemapUrl: '',
          battlemapSeed: 50505
        }
      ],
      partyToken: {
        x: 1797,
        y: 781,
        active: true
      },
      encounters: DEFAULT_WORLD_ENCOUNTERS
    }
  };
}

function ensureSceneDefaults(scene, fallbackRoom) {
  if (!scene) return scene;
  if (!scene.map) scene.map = { ...(fallbackRoom?.map || {}) };
  if (!Array.isArray(scene.tokens)) scene.tokens = [];
  if (!Array.isArray(scene.walls)) scene.walls = [];
  if (!Array.isArray(scene.objects)) scene.objects = [];
  if (!Array.isArray(scene.drawings)) scene.drawings = [];
  if (!Array.isArray(scene.levels) || scene.levels.length === 0) {
    scene.levels = [{ id: 'lvl-0', name: 'Уровень 0 (0 ft)', elevationFt: 0, heightFt: 10, hasFloor: true }];
  } else {
    scene.levels = scene.levels.map((l) => ({
      ...l,
      hasFloor: l.elevationFt === 0 ? (l.hasFloor !== false) : !!l.hasFloor
    }));
  }
  if (!Array.isArray(scene.blocks3d)) scene.blocks3d = [];
  scene.lighting = {
    enabled: false,
    ambientLight: 'bright',
    globalDarkness: 0.85,
    explorerMode: true,
    dmSeeAll: true,
    ...(scene.lighting || {})
  };
  return scene;
}

function normalizeRoomState(roomId, parsed) {
  const base = getInitialRoomState(roomId);
  const merged = {
    ...base,
    ...parsed,
    id: roomId,
    dmSocketId: null,
    players: [],
    map: { ...base.map, ...(parsed?.map || {}) },
    lighting: { ...base.lighting, ...(parsed?.lighting || {}) },
    levels: Array.isArray(parsed?.levels) && parsed.levels.length > 0 ? parsed.levels : base.levels,
    blocks3d: Array.isArray(parsed?.blocks3d) ? parsed.blocks3d : [],
    drawings: Array.isArray(parsed?.drawings) ? parsed.drawings : [],
    journal: Array.isArray(parsed?.journal) ? parsed.journal : base.journal,
    jukebox: { ...base.jukebox, ...(parsed?.jukebox || {}) },
    combat: { ...base.combat, ...(parsed?.combat || {}), isPaused: false, pendingPlacement: null },
    worldMap: { ...base.worldMap, ...(parsed?.worldMap || {}) }
  };
  if (!Array.isArray(merged.scenes) || merged.scenes.length === 0) {
    merged.scenes = [{
      id: 'scene-1',
      name: merged.map?.title || 'Сцена 1',
      map: { ...merged.map },
      tokens: [...(merged.tokens || [])],
      walls: [...(merged.walls || [])],
      objects: [...(merged.objects || [])],
      drawings: [...(merged.drawings || [])],
      levels: [...(merged.levels || [])],
      blocks3d: [...(merged.blocks3d || [])],
      lighting: { ...merged.lighting }
    }];
    merged.activeSceneId = 'scene-1';
  }
  merged.scenes = merged.scenes.map((sc) => ensureSceneDefaults(sc, merged));
  merged.partySceneId = merged.partySceneId || merged.activeSceneId || merged.scenes[0].id;
  if (!merged.scenes.some((s) => s.id === merged.partySceneId)) {
    merged.partySceneId = merged.scenes[0].id;
  }
  merged.activeSceneId = merged.partySceneId;
  merged.dmPreviewSceneId = merged.dmPreviewSceneId && merged.scenes.some((s) => s.id === merged.dmPreviewSceneId)
    ? merged.dmPreviewSceneId
    : merged.partySceneId;
  return merged;
}

function syncActiveSceneSnapshot(room) {
  if (!room || !Array.isArray(room.scenes) || room.scenes.length === 0) return;
  const partyId = room.partySceneId || room.activeSceneId;
  const idx = room.scenes.findIndex((s) => s.id === partyId);
  if (idx === -1) return;
  room.scenes[idx] = {
    ...room.scenes[idx],
    map: { ...(room.map || {}) },
    tokens: JSON.parse(JSON.stringify(room.tokens || [])),
    walls: JSON.parse(JSON.stringify(room.walls || [])),
    objects: JSON.parse(JSON.stringify(room.objects || [])),
    drawings: JSON.parse(JSON.stringify(room.drawings || [])),
    levels: JSON.parse(JSON.stringify(room.levels || [{ id: 'lvl-0', name: 'Уровень 0 (0 ft)', elevationFt: 0, heightFt: 10 }])),
    blocks3d: JSON.parse(JSON.stringify(room.blocks3d || [])),
    lighting: { ...(room.lighting || {}) }
  };
}

function applySceneToRoomTopLevel(room, scene) {
  if (!room || !scene) return;
  ensureSceneDefaults(scene, room);
  room.partySceneId = scene.id;
  room.activeSceneId = scene.id;
  room.map = { ...(scene.map || room.map) };
  room.tokens = scene.tokens;
  room.walls = scene.walls;
  room.objects = scene.objects;
  room.drawings = scene.drawings;
  room.levels = scene.levels;
  room.blocks3d = scene.blocks3d;
  room.lighting = { ...(scene.lighting || room.lighting) };
}

function getSocketViewingScene(room, sock) {
  if (!room || !Array.isArray(room.scenes) || room.scenes.length === 0) return null;
  const partyId = room.partySceneId || room.activeSceneId || room.scenes[0].id;
  const isDm = (sock?.id && room.dmSocketId === sock.id) || sock?.data?.role === 'dm';
  const sceneId = isDm
    ? (sock?.data?.viewingSceneId || room.dmPreviewSceneId || partyId)
    : partyId;
  const found = room.scenes.find((s) => s.id === sceneId) || room.scenes.find((s) => s.id === partyId) || room.scenes[0];
  ensureSceneDefaults(found, room);
  // If viewing the party scene, sync references with top-level room state
  if (found.id === partyId) {
    found.map = room.map;
    found.tokens = room.tokens;
    found.walls = room.walls;
    found.objects = room.objects;
    found.drawings = room.drawings;
    found.levels = room.levels;
    found.blocks3d = room.blocks3d;
    found.lighting = room.lighting;
  }
  return found;
}

function buildSceneViewPayload(room, scene) {
  const sc = ensureSceneDefaults(scene, room);
  const partyId = room.partySceneId || room.activeSceneId;
  const isParty = sc.id === partyId;
  return {
    ...room,
    activeSceneId: sc.id,
    viewingSceneId: sc.id,
    partySceneId: partyId,
    dmPreviewSceneId: room.dmPreviewSceneId || partyId,
    map: isParty ? room.map : sc.map,
    tokens: isParty ? room.tokens : sc.tokens,
    walls: isParty ? room.walls : sc.walls,
    objects: isParty ? room.objects : sc.objects,
    drawings: isParty ? room.drawings : sc.drawings,
    levels: isParty ? room.levels : sc.levels,
    blocks3d: isParty ? room.blocks3d : sc.blocks3d,
    lighting: isParty ? room.lighting : sc.lighting
  };
}

function emitToScene(roomId, sceneId, event, payload, excludeSocketId = null) {
  const room = getRoom(roomId);
  const partyId = room.partySceneId || room.activeSceneId;
  const roomSockets = io.sockets.adapter.rooms.get(roomId);
  if (!roomSockets) return;
  for (const sid of roomSockets) {
    if (excludeSocketId && sid === excludeSocketId) continue;
    const s = io.sockets.sockets.get(sid);
    if (!s) continue;
    const sIsDm = (room.dmSocketId === sid) || s.data?.role === 'dm';
    const sViewing = sIsDm ? (s.data?.viewingSceneId || room.dmPreviewSceneId || partyId) : partyId;
    if (sViewing === sceneId) {
      s.emit(event, payload);
    }
  }
}

function getRoom(roomId = 'default') {
  const cleanId = String(roomId || 'default').trim().toLowerCase();
  if (!rooms.has(cleanId)) {
    const initial = getInitialRoomState(cleanId);
    syncActiveSceneSnapshot(initial);
    rooms.set(cleanId, initial);
  }
  return rooms.get(cleanId);
}

function saveRoom(roomId) {
  const cleanId = String(roomId || 'default').trim().toLowerCase();
  const room = rooms.get(cleanId);
  if (room) {
    syncActiveSceneSnapshot(room);
    roomPersistence.scheduleSave(cleanId, (id) => rooms.get(id));
  }
}

// Загружаем сохранённые на диск комнаты при старте сервера
const loadedRoomsCount = roomPersistence.loadAllIntoMap(rooms, normalizeRoomState);
if (loadedRoomsCount > 0) {
  console.log(`[Persistence] Восстановлено комнат с диска: ${loadedRoomsCount}`);
}

// API Компендиума D&D 5e SRD
app.get('/api/compendium', (req, res) => {
  res.json({ ok: true, compendium: SRD_COMPENDIUM });
});

// Список сохранённых комнат
app.get('/api/rooms/saved', (req, res) => {
  res.json({ ok: true, rooms: Array.from(rooms.keys()) });
});

// HTTP API быстрой проверки статуса комнаты (работает моментально даже до подключения WebSocket)
app.get('/api/check-room', (req, res) => {
  const roomId = String(req.query.room || '').trim().toLowerCase();
  if (!/^[a-z]{6}$/.test(roomId)) {
    return res.status(400).json({ ok: false, error: 'ID комнаты должен состоять ровно из 6 строчных английских букв' });
  }
  const room = getRoom(roomId);
  res.json({
    ok: true,
    roomId,
    hasDm: !!room.dmSocketId,
    dmName: room.dmName || null,
    playerCount: (room.players || []).length
  });
});

// WebSocket события
io.on('connection', (socket) => {
  let currentRoom = 'default';
  let userRole = 'player';
  let currentName = 'Игрок';

  // Проверка статуса комнаты (занят ли ДМ, количество игроков)
  socket.on('check_room', ({ roomId }, callback) => {
    const cleanId = String(roomId || '').trim().toLowerCase();
    const isValid = /^[a-z]{6}$/.test(cleanId);
    if (!isValid) {
      if (typeof callback === 'function') {
        callback({ ok: false, error: 'ID комнаты должен состоять ровно из 6 строчных английских букв (a-z)' });
      }
      return;
    }

    const room = getRoom(cleanId);
    if (typeof callback === 'function') {
      callback({
        ok: true,
        roomId: cleanId,
        hasDm: !!room.dmSocketId,
        dmName: room.dmName || null,
        playerCount: (room.players || []).length
      });
    }
  });

  // Вход в сессию с выбором роли (DM или Player)
  socket.on('join_session', ({ roomId, role, playerName, characterData }, callback) => {
    const cleanId = String(roomId || '').trim().toLowerCase();
    if (!/^[a-z]{6}$/.test(cleanId)) {
      if (typeof callback === 'function') {
        callback({ ok: false, error: 'ID комнаты должен состоять ровно из 6 строчных английских букв' });
      }
      return;
    }

    if (role !== 'dm' && role !== 'player') {
      if (typeof callback === 'function') {
        callback({ ok: false, error: 'Выберите роль: Мастер (DM) или Игрок' });
      }
      return;
    }

    const room = getRoom(cleanId);

    // ОГРАНИЧЕНИЕ: В комнате может быть только один Мастер (DM)!
    if (role === 'dm') {
      if (room.dmSocketId && room.dmSocketId !== socket.id) {
        if (typeof callback === 'function') {
          callback({
            ok: false,
            error: `Роль Мастера (DM) в комнате "${cleanId}" уже занята (${room.dmName || 'DM'})! В комнате может быть только один Мастер.`
          });
        }
        return;
      }
      room.dmSocketId = socket.id;
      room.dmName = playerName || 'Мастер';
      userRole = 'dm';
      currentName = room.dmName;
    } else {
      userRole = 'player';
      currentName = playerName || 'Игрок';
      if (!room.players) room.players = [];

      // Создаем или привязываем токен персонажа игрока на карте (без дубликатов!)
      if (characterData || currentName) {
        const tokenName = (characterData?.name || currentName || 'Герой').trim();
        const cleanName = tokenName.toLowerCase();
        const tokenHp = parseInt(characterData?.hp, 10) || 30;
        const tokenMaxHp = parseInt(characterData?.maxHp, 10) || tokenHp;
        const tokenAc = parseInt(characterData?.ac, 10) || 15;
        const tokenColor = characterData?.color || '#2563eb';
        const tokenAvatar = characterData?.avatar || '';

        // Ищем существующий токен этого персонажа по ID, сокету или имени
        let pToken = room.tokens.find((t) =>
          (characterData?.tokenId && t.id === characterData.tokenId) ||
          (t.ownerSocketId && t.ownerSocketId === socket.id) ||
          (t.isPlayerToken && t.name && t.name.trim().toLowerCase() === cleanName) ||
          (t.name && t.name.trim().toLowerCase() === cleanName && !t.isLocked)
        );

        // Если скопились другие старые токены-дубликаты с тем же именем — удаляем их
        const duplicates = room.tokens.filter((t) =>
          t !== pToken &&
          t.name &&
          t.name.trim().toLowerCase() === cleanName &&
          (t.isPlayerToken || !t.isLocked)
        );
        for (const dup of duplicates) {
          room.tokens = room.tokens.filter((t) => t.id !== dup.id);
          io.in(cleanId).emit('token_deleted', dup.id);
        }

        const charSpeed = parseInt(characterData?.speed, 10) || 30;
        const charDex = parseInt(characterData?.stats?.dex, 10) || 10;

        if (!pToken) {
          pToken = {
            id: characterData?.tokenId || `token-p-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            name: tokenName,
            x: 200 + Math.floor(Math.random() * 120),
            y: 200 + Math.floor(Math.random() * 120),
            size: 1,
            color: tokenColor,
            avatar: tokenAvatar,
            hp: tokenHp,
            maxHp: tokenMaxHp,
            notes: `AC ${tokenAc}`,
            ownerSocketId: socket.id,
            isPlayerToken: true,
            speed: charSpeed,
            remainingSpeed: charSpeed,
            dex: charDex
          };
          room.tokens.push(pToken);
          if (characterData) characterData.tokenId = pToken.id;
        } else {
          pToken.name = tokenName;
          pToken.hp = tokenHp;
          pToken.maxHp = tokenMaxHp;
          pToken.notes = `AC ${tokenAc}`;
          pToken.color = tokenColor;
          pToken.avatar = tokenAvatar;
          pToken.ownerSocketId = socket.id;
          pToken.isPlayerToken = true;
          pToken.speed = charSpeed;
          pToken.remainingSpeed = charSpeed;
          pToken.dex = charDex;
          if (characterData) characterData.tokenId = pToken.id;
        }

        // Если идет активный бой — ПРИОСТАНАВЛИВАЕМ бой, чтобы Мастер мог свободно разместить нового игрока!
        if (room.combat && room.combat.active) {
          room.combat.isPaused = true;
          room.combat.pendingPlacement = {
            socketId: socket.id,
            tokenId: pToken.id,
            playerName: currentName,
            characterName: pToken.name
          };

          const pauseMsg = {
            id: `msg-${Date.now()}`,
            author: 'Система',
            text: `⏸️ **Бой приостановлен!** Присоединился игрок **${pToken.name}**. Мастер расставляет персонажа на карте и подтверждает вступление в бой кубиком инициативы.`,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            isSystem: true
          };
          room.messages.push(pauseMsg);
          if (room.messages.length > 100) room.messages.shift();
          io.in(cleanId).emit('chat_received', pauseMsg);
          io.in(cleanId).emit('combat_updated', room.combat);
        }
      }

      const pIdx = room.players.findIndex((p) => p.socketId === socket.id);
      const playerData = {
        socketId: socket.id,
        name: currentName,
        role: 'player',
        character: characterData || null
      };
      if (pIdx !== -1) {
        room.players[pIdx] = playerData;
      } else {
        room.players.push(playerData);
      }
    }

    currentRoom = cleanId;
    socket.join(cleanId);
    socket.data.role = role;
    const partyId = room.partySceneId || room.activeSceneId || 'scene-1';
    const targetSceneId = role === 'dm' ? (room.dmPreviewSceneId || partyId) : partyId;
    socket.data.viewingSceneId = targetSceneId;
    const targetScene = room.scenes.find((s) => s.id === targetSceneId) || room.scenes[0];
    const viewPayload = buildSceneViewPayload(room, targetScene);

    // Системное сообщение о входе в чат
    const roleTitle = role === 'dm' ? '👑 Мастер (DM)' : '⚔️ Игрок';
    const joinMsg = {
      id: `msg-${Date.now()}`,
      author: 'Система',
      text: `${roleTitle} **${currentName}** присоединился к сессии!`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(joinMsg);
    if (room.messages.length > 100) room.messages.shift();
    io.in(cleanId).emit('chat_received', joinMsg);

    // Уведомление со списком участников
    io.in(cleanId).emit('room_users_updated', {
      hasDm: !!room.dmSocketId,
      dmName: room.dmName,
      players: room.players.map((p) => ({ name: p.name, characterName: p.character?.name }))
    });

    // Отправляем состояние целевой сцены только вошедшему участнику,
    // а уже подключённым зрителям сцены отряда — актуальные токены без сброса сцены ДМ-а
    socket.emit('init_state', viewPayload);
    if (role === 'player') {
      emitToScene(cleanId, partyId, 'tokens_sync', { tokens: room.tokens }, socket.id);
    }

    if (typeof callback === 'function') {
      callback({
        ok: true,
        roomId: cleanId,
        role,
        isDm: role === 'dm',
        roomState: viewPayload,
        characterData
      });
    }
  });

  // Обновление листа персонажа игроком
  socket.on('character_update', ({ characterData }) => {
    const room = getRoom(currentRoom);
    if (!room.players) room.players = [];
    const player = room.players.find((p) => p.socketId === socket.id);
    if (player) {
      player.character = characterData;
    }
    if (characterData && characterData.tokenId) {
      const token = room.tokens.find((t) => t.id === characterData.tokenId);
      if (token) {
        if (characterData.name) token.name = characterData.name;
        if (characterData.hp !== undefined) token.hp = parseInt(characterData.hp, 10);
        if (characterData.maxHp !== undefined) token.maxHp = parseInt(characterData.maxHp, 10);
        if (characterData.ac !== undefined) token.notes = `AC ${characterData.ac}`;
        if (characterData.color) token.color = characterData.color;
        if (characterData.avatar !== undefined) token.avatar = characterData.avatar;
        if (characterData.speed !== undefined) {
          token.speed = parseInt(characterData.speed, 10) || 30;
          token.remainingSpeed = token.speed;
        }
        if (characterData.stats?.dex !== undefined) {
          token.dex = parseInt(characterData.stats.dex, 10) || 10;
        }
        io.in(currentRoom).emit('token_updated', token);

        // Если токен есть в очереди боя — обновляем его параметры
        if (room.combat && room.combat.order) {
          const c = room.combat.order.find((it) => it.tokenId === token.id);
          if (c) {
            c.name = token.name;
            c.speed = token.speed || 30;
            c.dex = token.dex || 10;
            c.dexMod = Math.floor((c.dex - 10) / 2);
            c.hp = token.hp;
            c.maxHp = token.maxHp;
            c.notes = token.notes;
            io.in(currentRoom).emit('combat_updated', room.combat);
          }
        }
      }
    }
  });

  socket.on('join_room', (roomId = 'default') => {
    currentRoom = roomId;
    socket.join(roomId);
    const roomState = getRoom(roomId);
    const viewScene = getSocketViewingScene(roomState, socket);
    socket.emit('init_state', buildSceneViewPayload(roomState, viewScene));
  });

  // Перемещение токена с проверкой прав, скорости и очередности хода D&D 5e
  socket.on('token_move', ({ id, x, y, elevationFt, roomId }) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    currentRoom = targetRoomId;
    socket.join(targetRoomId);

    const room = getRoom(targetRoomId);
    const scene = getSocketViewingScene(room, socket);
    const tokensArr = scene ? scene.tokens : room.tokens;
    const token = tokensArr?.find((t) => t.id === id);
    if (!token) return;

    const isPartyScene = !scene || scene.id === (room.partySceneId || room.activeSceneId);

    // 1. ЕСЛИ БОЙ АКТИВЕН (на сцене отряда): строгое соблюдение правил очередей, скорости и ролей
    if (isPartyScene && room.combat && room.combat.active) {
      // А. Если бой приостановлен (подключился новый игрок)
      if (room.combat.isPaused) {
        const isPendingNewPlayer = room.combat.pendingPlacement && room.combat.pendingPlacement.tokenId === id;
        const isDm = room.dmSocketId === socket.id || userRole === 'dm';
        if (isDm && isPendingNewPlayer) {
          // Мастер расставляет нового игрока в любую точку карты без ограничений
          token.x = x;
          token.y = y;
          io.in(targetRoomId).emit('token_moved', { id, x, y });
        } else {
          socket.emit('move_rejected', {
            id,
            oldX: token.x,
            oldY: token.y,
            reason: 'Бой приостановлен! Мастер расставляет нового игрока на карте.'
          });
        }
        return;
      }

      // Б. Бой идет своим чередом: определяем активное существо
      const activeCombatant = room.combat.order[room.combat.turnIndex];
      if (!activeCombatant) return;

      const isTokenTurn = activeCombatant.tokenId === id;
      const isDm = room.dmSocketId === socket.id || userRole === 'dm';

      // Проверка принадлежности и очереди
      if (!isDm) {
        const isMyToken = (token.ownerSocketId === socket.id) ||
                          (token.isPlayerToken && token.name && token.name.trim().toLowerCase() === currentName.trim().toLowerCase());
        if (!isMyToken) {
          socket.emit('move_rejected', {
            id,
            oldX: token.x,
            oldY: token.y,
            reason: 'Вы можете перемещать только своего персонажа!'
          });
          return;
        }
        if (!isTokenTurn) {
          socket.emit('move_rejected', {
            id,
            oldX: token.x,
            oldY: token.y,
            reason: `Сейчас не ваш ход! Текущий ход: ${activeCombatant.name}.`
          });
          return;
        }
      } else {
        // Мастер перемещает NPC/монстров только в их ходы
        if (!isTokenTurn) {
          socket.emit('move_rejected', {
            id,
            oldX: token.x,
            oldY: token.y,
            reason: `В бою перемещение возможно только в свой ход! Сейчас ходит: ${activeCombatant.name}.`
          });
          return;
        }
      }

      // В. Расчет расстояния по сетке D&D 5e (Каждая клетка 5 ft, диагональ по правилам 5e = 5 ft)
      const gs = room.map?.gridSize || 50;
      const fpc = room.map?.feetPerCell || 5;
      const dxCells = Math.round(Math.abs(x - token.x) / gs);
      const dyCells = Math.round(Math.abs(y - token.y) / gs);
      const distCells = Math.max(dxCells, dyCells);
      const distFeet = distCells * fpc;

      const currentRemainingSpeed = activeCombatant.remainingSpeed !== undefined
        ? activeCombatant.remainingSpeed
        : (activeCombatant.speed || 30);

      if (distFeet > currentRemainingSpeed) {
        socket.emit('move_rejected', {
          id,
          oldX: token.x,
          oldY: token.y,
          reason: `Превышена скорость перемещения! Перемещение требует ${distFeet} ft, а осталось: ${currentRemainingSpeed} ft.`
        });
        return;
      }

      // Перемещение подтверждено: списываем скорость и обновляем позицию
      activeCombatant.remainingSpeed = Math.max(0, currentRemainingSpeed - distFeet);
      token.remainingSpeed = activeCombatant.remainingSpeed;
      token.x = x;
      token.y = y;
      if (elevationFt !== undefined && Number.isFinite(Number(elevationFt))) {
        token.elevationFt = Math.round(Number(elevationFt) * 10) / 10;
      }

      io.in(targetRoomId).emit('token_moved', { id, x, y, elevationFt: token.elevationFt });
      io.in(targetRoomId).emit('combat_updated', room.combat);
      saveRoom(targetRoomId);
      return;
    }

    // 2. ЕСЛИ БОЙ НЕ АКТИВЕН (Свободный режим / смена локаций / подготовка к бою)
    // Мастер может свободно расставлять и перемещать абсолютно ВСЕХ существ (героев и монстров) без ограничений!
    const isDm = room.dmSocketId === socket.id || userRole === 'dm';
    if (isDm) {
      token.x = x;
      token.y = y;
      if (elevationFt !== undefined && Number.isFinite(Number(elevationFt))) {
        token.elevationFt = Math.round(Number(elevationFt) * 10) / 10;
      }
      if (scene) {
        emitToScene(targetRoomId, scene.id, 'token_moved', { id, x, y, elevationFt: token.elevationFt }, socket.id);
      } else {
        socket.to(targetRoomId).emit('token_moved', { id, x, y, elevationFt: token.elevationFt });
      }
      saveRoom(targetRoomId);
      return;
    }

    // Игрок вне боя не может двигать чужие токены
    const isMyToken = (token.ownerSocketId === socket.id) ||
                      (token.isPlayerToken && token.name && token.name.trim().toLowerCase() === currentName.trim().toLowerCase());
    if (!isMyToken) {
      socket.emit('move_rejected', {
        id,
        oldX: token.x,
        oldY: token.y,
        reason: 'Вы можете перемещать только своего персонажа!'
      });
      return;
    }

    // Игрок перемещает своего героя
    token.x = x;
    token.y = y;
    if (elevationFt !== undefined && Number.isFinite(Number(elevationFt))) {
      token.elevationFt = Math.round(Number(elevationFt) * 10) / 10;
    }
    if (scene) {
      emitToScene(targetRoomId, scene.id, 'token_moved', { id, x, y, elevationFt: token.elevationFt }, socket.id);
    } else {
      socket.to(targetRoomId).emit('token_moved', { id, x, y, elevationFt: token.elevationFt });
    }
    saveRoom(targetRoomId);
  });

  // Трансляция пунктирного маршрута перемещения (ДМ видит всех, игроки — только своих)
  socket.on('token_drag_path', (dragData) => {
    const targetRoomId = (dragData?.roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    // ДМ всегда видит перемещение любых существ
    if (room.dmSocketId && room.dmSocketId !== socket.id) {
      io.to(room.dmSocketId).emit('token_drag_path', dragData);
    }
  });

  // Очистка пунктирного маршрута после подтверждения / сброса перемещения
  socket.on('token_drag_end', (data) => {
    const targetRoomId = (data?.roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (room.dmSocketId && room.dmSocketId !== socket.id) {
      io.to(room.dmSocketId).emit('token_drag_end', data);
    }
  });

  // Запуск боя и бросок инициативы по правилам D&D 5e
  socket.on('combat_start', (data = {}) => {
    const targetRoomId = (data?.roomId || currentRoom || 'default').trim().toLowerCase();
    currentRoom = targetRoomId;
    socket.join(targetRoomId);

    const room = getRoom(targetRoomId);
    if (!room) return;

    // Автоматическое подтверждение роли Мастера (DM):
    // Если DM еще не зарегистрирован в комнате или текущий пользователь — DM
    if (!room.dmSocketId) {
      room.dmSocketId = socket.id;
      room.dmName = currentName || 'Мастер';
      userRole = 'dm';
    } else if (data?.isDm || userRole === 'dm') {
      room.dmSocketId = socket.id;
      userRole = 'dm';
    } else if (room.dmSocketId !== socket.id) {
      socket.emit('chat_received', {
        id: `msg-${Date.now()}`,
        author: 'Система',
        text: '⚠️ Начать бой может только Мастер (DM)!',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isSystem: true
      });
      socket.emit('move_rejected', { reason: 'Начать бой может только Мастер (DM)!' });
      return;
    }

    if (!room.tokens || room.tokens.length === 0) {
      const emptyMsg = {
        id: `msg-${Date.now()}`,
        author: 'Система',
        text: '⚠️ На столе нет ни одного токена для начала боя! Добавьте героев или монстров.',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isSystem: true
      };
      socket.emit('chat_received', emptyMsg);
      socket.emit('move_rejected', { reason: 'На карте нет токенов для начала боя!' });
      return;
    }

    // Бросок инициативы для каждого существа
    const combatants = room.tokens.map((t) => rollInitiativeForToken(t));
    const sorted = sortInitiativeOrder(combatants);

    room.combat = {
      active: true,
      round: 1,
      turnIndex: 0,
      isPaused: false,
      pendingPlacement: null,
      order: sorted
    };

    // Сброс оставшейся скорости у всех токенов
    room.tokens.forEach((t) => {
      const spd = parseInt(t.speed, 10) || 30;
      t.remainingSpeed = spd;
    });

    const initLines = sorted.map((c, i) => {
      const sign = c.dexMod >= 0 ? `+${c.dexMod}` : `${c.dexMod}`;
      const badge = c.isPlayer ? '🛡️' : '👾';
      return `${i + 1}. ${badge} **${c.name}**: **${c.initiative}** (d20: ${c.d20} ${sign} ЛОВ)`;
    }).join('\n');

    const startMsg = {
      id: `msg-${Date.now()}`,
      author: 'Система',
      text: `⚔️ **БОЙ НАЧАТ! Автоматический бросок инициативы D&D 5e:**\n${initLines}\n\n👉 Первый ход делает: **${sorted[0].name}** (Скорость: ${sorted[0].speed} ft)`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(startMsg);
    if (room.messages.length > 100) room.messages.shift();

    io.in(targetRoomId).emit('chat_received', startMsg);
    io.in(targetRoomId).emit('combat_updated', room.combat);
    socket.emit('combat_updated', room.combat);
  });

  // Завершение хода / передача хода следующему
  socket.on('combat_next_turn', (data = {}) => {
    const targetRoomId = (data?.roomId || currentRoom || 'default').trim().toLowerCase();
    currentRoom = targetRoomId;
    socket.join(targetRoomId);

    const room = getRoom(targetRoomId);
    if (!room || !room.combat || !room.combat.active || room.combat.isPaused) return;

    const currentCombatant = room.combat.order[room.combat.turnIndex];
    if (!currentCombatant) return;

    const isDm = room.dmSocketId === socket.id || data?.isDm || userRole === 'dm';
    const isCurrentPlayer = currentCombatant.ownerSocketId === socket.id;

    if (!isDm && !isCurrentPlayer) {
      socket.emit('chat_received', {
        id: `msg-${Date.now()}`,
        author: 'Система',
        text: '⚠️ Завершить ход может только текущее существо или Мастер (DM)!',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isSystem: true
      });
      socket.emit('move_rejected', { reason: 'Завершить ход может только текущее существо или Мастер (DM)!' });
      return;
    }

    room.combat.turnIndex++;
    if (room.combat.turnIndex >= room.combat.order.length) {
      room.combat.turnIndex = 0;
      room.combat.round++;

      const roundMsg = {
        id: `msg-${Date.now()}`,
        author: 'Система',
        text: `🔔 **Раунд ${room.combat.round} начался!**`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isSystem: true
      };
      room.messages.push(roundMsg);
      if (room.messages.length > 100) room.messages.shift();
      io.in(targetRoomId).emit('chat_received', roundMsg);
    }

    const nextCombatant = room.combat.order[room.combat.turnIndex];
    if (nextCombatant) {
      nextCombatant.remainingSpeed = nextCombatant.speed || 30;
      const nextToken = room.tokens.find((t) => t.id === nextCombatant.tokenId);
      if (nextToken) nextToken.remainingSpeed = nextCombatant.remainingSpeed;

      const turnMsg = {
        id: `msg-${Date.now()}`,
        author: 'Система',
        text: `👉 Ход переходит к: **${nextCombatant.name}** (Скорость: ${nextCombatant.speed} ft)`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isSystem: true
      };
      room.messages.push(turnMsg);
      if (room.messages.length > 100) room.messages.shift();
      io.in(targetRoomId).emit('chat_received', turnMsg);
    }

    io.in(targetRoomId).emit('combat_updated', room.combat);
    socket.emit('combat_updated', room.combat);
  });

  // Завершение боя
  socket.on('combat_end', (data = {}) => {
    const targetRoomId = (data?.roomId || currentRoom || 'default').trim().toLowerCase();
    currentRoom = targetRoomId;
    socket.join(targetRoomId);

    const room = getRoom(targetRoomId);
    if (!room) return;

    const isDm = room.dmSocketId === socket.id || data?.isDm || userRole === 'dm';
    if (!isDm) {
      socket.emit('move_rejected', { reason: 'Завершить бой может только Мастер!' });
      return;
    }

    room.combat = {
      active: false,
      round: 1,
      turnIndex: 0,
      isPaused: false,
      pendingPlacement: null,
      order: []
    };

    room.tokens.forEach((t) => {
      t.remainingSpeed = t.speed || 30;
    });

    const endMsg = {
      id: `msg-${Date.now()}`,
      author: 'Система',
      text: '🏳️ **Бой завершен!** Игра перешла в свободный режим расстановки и перемещения.',
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(endMsg);
    if (room.messages.length > 100) room.messages.shift();

    io.in(targetRoomId).emit('chat_received', endMsg);
    io.in(targetRoomId).emit('combat_updated', room.combat);
    socket.emit('combat_updated', room.combat);
  });

  // Подтверждение Мастером расстановки нового игрока и бросок инициативы для него
  socket.on('combat_placement_confirm', (data = {}) => {
    const targetRoomId = (data?.roomId || currentRoom || 'default').trim().toLowerCase();
    currentRoom = targetRoomId;
    socket.join(targetRoomId);

    const room = getRoom(targetRoomId);
    if (!room || !room.combat || !room.combat.active || !room.combat.isPaused || !room.combat.pendingPlacement) return;

    const isDm = room.dmSocketId === socket.id || data?.isDm || userRole === 'dm';
    if (!isDm) {
      socket.emit('move_rejected', { reason: 'Подтвердить расстановку может только Мастер!' });
      return;
    }

    const pending = room.combat.pendingPlacement;
    const token = room.tokens.find((t) => t.id === pending.tokenId);
    if (!token) {
      room.combat.isPaused = false;
      room.combat.pendingPlacement = null;
      io.in(targetRoomId).emit('combat_updated', room.combat);
      socket.emit('combat_updated', room.combat);
      return;
    }

    // Бросок инициативы по правилам D&D 5e для нового игрока
    const newCombatant = rollInitiativeForToken(token);

    // Запоминаем ID текущего ходящего существа, чтобы не сбить чей сейчас ход
    const currentActiveId = room.combat.order[room.combat.turnIndex]?.tokenId;

    room.combat.order.push(newCombatant);
    room.combat.order = sortInitiativeOrder(room.combat.order);

    // Восстанавливаем индекс текущего хода на то же самое существо
    const newActiveIdx = room.combat.order.findIndex((c) => c.tokenId === currentActiveId);
    room.combat.turnIndex = newActiveIdx !== -1 ? newActiveIdx : 0;

    room.combat.isPaused = false;
    room.combat.pendingPlacement = null;

    const sign = newCombatant.dexMod >= 0 ? `+${newCombatant.dexMod}` : `${newCombatant.dexMod}`;
    const resumeMsg = {
      id: `msg-${Date.now()}`,
      author: 'Система',
      text: `🎲 **Игрок ${token.name} вступил в бой!** Инициатива: **${newCombatant.initiative}** (d20: ${newCombatant.d20} ${sign} ЛОВ). Бой возобновлен!`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(resumeMsg);
    if (room.messages.length > 100) room.messages.shift();

    io.in(targetRoomId).emit('chat_received', resumeMsg);
    io.in(targetRoomId).emit('combat_updated', room.combat);
    socket.emit('combat_updated', room.combat);
  });

  // Создание токена
  socket.on('token_create', (tokenData) => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    const tokensArr = scene ? scene.tokens : room.tokens;
    const spd = parseInt(tokenData.speed, 10) || 30;
    const rawElev = Number(tokenData.elevationFt);
    const newToken = {
      id: `token-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: tokenData.name || 'Безымянный',
      x: tokenData.x || 100,
      y: tokenData.y || 100,
      elevationFt: Number.isFinite(rawElev) ? Math.round(rawElev * 10) / 10 : 0,
      isFlying: !!tokenData.isFlying,
      size: tokenData.size || 1,
      color: tokenData.color || '#10b981',
      avatar: tokenData.avatar || '',
      hp: tokenData.hp ?? 20,
      maxHp: tokenData.maxHp ?? 20,
      notes: tokenData.notes || '',
      isLocked: false,
      hidden: !!tokenData.hidden,
      speed: spd,
      remainingSpeed: spd,
      dex: parseInt(tokenData.dex, 10) || 10,
      isPlayerToken: !!tokenData.isPlayerToken,
      conditions: Array.isArray(tokenData.conditions) ? tokenData.conditions : [],
      brightLight: parseInt(tokenData.brightLight, 10) || 0,
      dimLight: parseInt(tokenData.dimLight, 10) || 0,
      darkvision: tokenData.darkvision !== undefined ? (parseInt(tokenData.darkvision, 10) || 0) : 60,
      hasSight: tokenData.hasSight !== false
    };
    tokensArr.push(newToken);
    if (scene) {
      emitToScene(currentRoom, scene.id, 'token_created', newToken);
    } else {
      io.in(currentRoom).emit('token_created', newToken);
    }
    saveRoom(currentRoom);
  });

  // Обновление параметров токена
  socket.on('token_update', (tokenData) => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    const tokensArr = scene ? scene.tokens : room.tokens;
    const tokenIndex = tokensArr.findIndex((t) => t.id === tokenData.id);
    if (tokenIndex !== -1) {
      const nextPatch = { ...tokenData };
      if (nextPatch.elevationFt !== undefined) {
        const parsedElev = Number(nextPatch.elevationFt);
        nextPatch.elevationFt = Number.isFinite(parsedElev) ? Math.round(parsedElev * 10) / 10 : 0;
      }
      tokensArr[tokenIndex] = { ...tokensArr[tokenIndex], ...nextPatch };
      if (scene) {
        emitToScene(currentRoom, scene.id, 'token_updated', tokensArr[tokenIndex]);
      } else {
        io.in(currentRoom).emit('token_updated', tokensArr[tokenIndex]);
      }

      const isPartyScene = !scene || scene.id === (room.partySceneId || room.activeSceneId);
      if (isPartyScene && room.combat && room.combat.order) {
        const c = room.combat.order.find((it) => it.tokenId === tokenData.id);
        if (c) {
          if (tokenData.name) c.name = tokenData.name;
          if (tokenData.speed) c.speed = tokenData.speed;
          if (tokenData.hp !== undefined) c.hp = tokenData.hp;
          if (tokenData.maxHp !== undefined) c.maxHp = tokenData.maxHp;
          io.in(currentRoom).emit('combat_updated', room.combat);
        }
      }
      saveRoom(currentRoom);
    }
  });

  // Удаление токена
  socket.on('token_delete', (id) => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    if (scene) {
      scene.tokens = scene.tokens.filter((t) => t.id !== id);
      if (scene.id === (room.partySceneId || room.activeSceneId)) {
        room.tokens = scene.tokens;
      }
      emitToScene(currentRoom, scene.id, 'token_deleted', id);
    } else {
      room.tokens = room.tokens.filter((t) => t.id !== id);
      io.in(currentRoom).emit('token_deleted', id);
    }

    const isPartyScene = !scene || scene.id === (room.partySceneId || room.activeSceneId);
    if (isPartyScene && room.combat && room.combat.active && room.combat.order) {
      const idx = room.combat.order.findIndex((c) => c.tokenId === id);
      if (idx !== -1) {
        room.combat.order.splice(idx, 1);
        if (room.combat.order.length === 0) {
          room.combat.active = false;
        } else if (room.combat.turnIndex >= room.combat.order.length) {
          room.combat.turnIndex = 0;
        }
        io.in(currentRoom).emit('combat_updated', room.combat);
      }
    }
    saveRoom(currentRoom);
  });

  // ---------------- Стены (Walls — только Мастер) ----------------
  const requireDmForWalls = (room) => {
    const isDm = room.dmSocketId === socket.id || userRole === 'dm';
    if (!isDm) {
      socket.emit('move_rejected', { reason: '⛔ Изменять или разрушать стены может только Мастер!' });
      return false;
    }
    return true;
  };

  socket.on('wall_create', (wallData) => {
    const room = getRoom(currentRoom);
    if (!requireDmForWalls(room)) return;
    const scene = getSocketViewingScene(room, socket);
    const wallsArr = scene ? scene.walls : (room.walls || (room.walls = []));
    const newWall = {
      id: `wall-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      x1: wallData.x1,
      y1: wallData.y1,
      x2: wallData.x2,
      y2: wallData.y2,
      elevationFt: Number.isFinite(Number(wallData.elevationFt)) ? Math.round(Number(wallData.elevationFt) / 5) * 5 : 0,
      heightFt: Number.isFinite(Number(wallData.heightFt)) ? Math.max(5, Math.round(Number(wallData.heightFt) / 5) * 5) : 10,
      coverType: wallData.coverType || 'total'
    };
    wallsArr.push(newWall);
    if (scene) {
      emitToScene(currentRoom, scene.id, 'wall_created', newWall);
    } else {
      io.in(currentRoom).emit('wall_created', newWall);
    }
    saveRoom(currentRoom);
  });

  socket.on('wall_delete', (wallId) => {
    const room = getRoom(currentRoom);
    if (!requireDmForWalls(room)) return;
    const scene = getSocketViewingScene(room, socket);
    if (scene) {
      scene.walls = (scene.walls || []).filter((w) => w.id !== wallId);
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.walls = scene.walls;
      emitToScene(currentRoom, scene.id, 'wall_deleted', wallId);
    } else {
      if (room.walls) room.walls = room.walls.filter((w) => w.id !== wallId);
      io.in(currentRoom).emit('wall_deleted', wallId);
    }
    saveRoom(currentRoom);
  });

  socket.on('walls_clear', () => {
    const room = getRoom(currentRoom);
    if (!requireDmForWalls(room)) return;
    const scene = getSocketViewingScene(room, socket);
    if (scene) {
      scene.walls = [];
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.walls = scene.walls;
      emitToScene(currentRoom, scene.id, 'walls_cleared');
    } else {
      room.walls = [];
      io.in(currentRoom).emit('walls_cleared');
    }
    saveRoom(currentRoom);
  });

  socket.on('walls_batch_create', ({ walls = [], replace = true } = {}) => {
    const room = getRoom(currentRoom);
    if (!requireDmForWalls(room)) return;
    const scene = getSocketViewingScene(room, socket);
    if (scene) {
      if (!Array.isArray(scene.walls) || replace) scene.walls = [];
    } else if (!Array.isArray(room.walls) || replace) {
      room.walls = [];
    }
    const targetWalls = scene ? scene.walls : room.walls;
    const baseTs = Date.now();
    const created = (Array.isArray(walls) ? walls : []).map((w, idx) => ({
      id: w.id || `wall-${baseTs}-${idx}-${Math.floor(Math.random() * 1000)}`,
      x1: w.x1,
      y1: w.y1,
      x2: w.x2,
      y2: w.y2,
      elevationFt: Number.isFinite(Number(w.elevationFt)) ? Math.round(Number(w.elevationFt) / 5) * 5 : 0,
      heightFt: Number.isFinite(Number(w.heightFt)) ? Math.max(5, Math.round(Number(w.heightFt) / 5) * 5) : 10,
      coverType: w.coverType || 'total'
    }));
    targetWalls.push(...created);
    if (scene) {
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.walls = scene.walls;
      emitToScene(currentRoom, scene.id, 'walls_batch_created', { walls: scene.walls });
    } else {
      io.in(currentRoom).emit('walls_batch_created', { walls: room.walls });
    }
    saveRoom(currentRoom);
  });

  socket.on('walls_vertex_move', ({ updates = [], removeIds = [] } = {}) => {
    const room = getRoom(currentRoom);
    if (!requireDmForWalls(room)) return;
    const scene = getSocketViewingScene(room, socket);
    let targetWalls = scene ? scene.walls : room.walls;
    if (!Array.isArray(targetWalls)) targetWalls = [];

    const updateList = Array.isArray(updates) ? updates : [];
    const removeSet = new Set(Array.isArray(removeIds) ? removeIds : []);

    for (const u of updateList) {
      if (!u || !u.id || (u.end !== '1' && u.end !== '2')) continue;
      const nx = Number(u.x);
      const ny = Number(u.y);
      if (!Number.isFinite(nx) || !Number.isFinite(ny)) continue;
      const wall = targetWalls.find((w) => w.id === u.id);
      if (!wall) continue;
      if (u.end === '1') {
        wall.x1 = Math.round(nx);
        wall.y1 = Math.round(ny);
      } else {
        wall.x2 = Math.round(nx);
        wall.y2 = Math.round(ny);
      }
    }

    targetWalls = targetWalls.filter((w) => {
      if (removeSet.has(w.id)) return false;
      return Math.hypot(w.x2 - w.x1, w.y2 - w.y1) >= 3;
    });

    if (scene) {
      scene.walls = targetWalls;
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.walls = scene.walls;
      emitToScene(currentRoom, scene.id, 'walls_updated', { walls: scene.walls });
    } else {
      room.walls = targetWalls;
      io.in(currentRoom).emit('walls_updated', { walls: room.walls });
    }
    saveRoom(currentRoom);
  });

  // ---------------- Мебель и объекты (Objects / Furniture) ----------------
  socket.on('object_create', (objData) => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    const targetObjects = scene ? scene.objects : (room.objects || (room.objects = []));
    const gs = (scene ? scene.map?.gridSize : room.map?.gridSize) || 50;
    const wCells = objData.wCells || Math.max(1, Math.round((objData.width || gs) / gs));
    const hCells = objData.hCells || Math.max(1, Math.round((objData.height || gs) / gs));
    const col = objData.col !== undefined ? objData.col : Math.round((objData.x || 100) / gs);
    const row = objData.row !== undefined ? objData.row : Math.round((objData.y || 100) / gs);
    const newObj = {
      id: `obj-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: objData.name || 'Объект',
      col,
      row,
      x: col * gs,
      y: row * gs,
      wCells,
      hCells,
      width: wCells * gs,
      height: hCells * gs,
      elevationFt: Number.isFinite(Number(objData.elevationFt)) ? Math.round(Number(objData.elevationFt) / 5) * 5 : 0,
      heightFt: Number.isFinite(Number(objData.heightFt)) ? Math.max(5, Math.round(Number(objData.heightFt) / 5) * 5) : 5,
      coverType: objData.coverType || 'half', // 'half' | 'three-quarters' | 'total'
      color: objData.color || '#854d0e',
      icon: objData.icon || '📦',
      imageUrl: objData.imageUrl || ''
    };
    targetObjects.push(newObj);
    if (scene) {
      emitToScene(currentRoom, scene.id, 'object_created', newObj);
    } else {
      io.in(currentRoom).emit('object_created', newObj);
    }
    saveRoom(currentRoom);
  });

  socket.on('object_move', ({ id, x, y, col, row }) => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    const targetObjects = scene ? scene.objects : (room.objects || (room.objects = []));
    const obj = targetObjects.find((o) => o.id === id);
    if (obj) {
      const gs = (scene ? scene.map?.gridSize : room.map?.gridSize) || 50;
      obj.col = col !== undefined ? col : Math.round(x / gs);
      obj.row = row !== undefined ? row : Math.round(y / gs);
      obj.x = obj.col * gs;
      obj.y = obj.row * gs;
      if (scene) {
        emitToScene(currentRoom, scene.id, 'object_moved', { id, x: obj.x, y: obj.y, col: obj.col, row: obj.row }, socket.id);
      } else {
        socket.to(currentRoom).emit('object_moved', { id, x: obj.x, y: obj.y, col: obj.col, row: obj.row });
      }
      saveRoom(currentRoom);
    }
  });

  socket.on('object_update', (objData) => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    const targetObjects = scene ? scene.objects : (room.objects || (room.objects = []));
    const idx = targetObjects.findIndex((o) => o.id === objData.id);
    if (idx !== -1) {
      const gs = (scene ? scene.map?.gridSize : room.map?.gridSize) || 50;
      const updated = { ...targetObjects[idx], ...objData };
      if (objData.wCells !== undefined) updated.width = objData.wCells * gs;
      if (objData.hCells !== undefined) updated.height = objData.hCells * gs;
      targetObjects[idx] = updated;
      if (scene) {
        emitToScene(currentRoom, scene.id, 'object_updated', targetObjects[idx]);
      } else {
        io.in(currentRoom).emit('object_updated', targetObjects[idx]);
      }
      saveRoom(currentRoom);
    }
  });

  socket.on('object_delete', (id) => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    if (scene) {
      scene.objects = (scene.objects || []).filter((o) => o.id !== id);
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.objects = scene.objects;
      emitToScene(currentRoom, scene.id, 'object_deleted', id);
    } else {
      if (room.objects) room.objects = room.objects.filter((o) => o.id !== id);
      io.in(currentRoom).emit('object_deleted', id);
    }
    saveRoom(currentRoom);
  });

  socket.on('objects_clear', () => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    if (scene) {
      scene.objects = [];
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.objects = scene.objects;
      emitToScene(currentRoom, scene.id, 'objects_cleared');
    } else {
      room.objects = [];
      io.in(currentRoom).emit('objects_cleared');
    }
    saveRoom(currentRoom);
  });

  socket.on('objects_batch_create', ({ objects = [], replace = true } = {}) => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    if (scene) {
      if (!Array.isArray(scene.objects) || replace) scene.objects = [];
    } else if (!Array.isArray(room.objects) || replace) {
      room.objects = [];
    }
    const targetObjects = scene ? scene.objects : room.objects;
    const gs = (scene ? scene.map?.gridSize : room.map?.gridSize) || 50;
    const baseTs = Date.now();
    const created = (Array.isArray(objects) ? objects : []).map((objData, idx) => {
      const wCells = objData.wCells || Math.max(1, Math.round((objData.width || gs) / gs));
      const hCells = objData.hCells || Math.max(1, Math.round((objData.height || gs) / gs));
      const col = objData.col !== undefined ? objData.col : Math.round((objData.x || 100) / gs);
      const row = objData.row !== undefined ? objData.row : Math.round((objData.y || 100) / gs);
      return {
        id: objData.id || `obj-${baseTs}-${idx}-${Math.floor(Math.random() * 1000)}`,
        name: objData.name || 'Объект',
        col,
        row,
        x: col * gs,
        y: row * gs,
        wCells,
        hCells,
        width: wCells * gs,
        height: hCells * gs,
        elevationFt: Number.isFinite(Number(objData.elevationFt)) ? Math.round(Number(objData.elevationFt) / 5) * 5 : 0,
        heightFt: Number.isFinite(Number(objData.heightFt)) ? Math.max(5, Math.round(Number(objData.heightFt) / 5) * 5) : 5,
        coverType: objData.coverType || 'half',
        color: objData.color || '#854d0e',
        icon: objData.icon || '📦',
        imageUrl: objData.imageUrl || ''
      };
    });
    targetObjects.push(...created);
    if (scene) {
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.objects = scene.objects;
      emitToScene(currentRoom, scene.id, 'objects_batch_created', { objects: scene.objects });
    } else {
      io.in(currentRoom).emit('objects_batch_created', { objects: room.objects });
    }
    saveRoom(currentRoom);
  });

  // ---------------- Карта и Сетка ----------------
  socket.on('map_update', (mapData) => {
    const room = getRoom(currentRoom);
    const scene = getSocketViewingScene(room, socket);
    const targetMap = scene ? scene.map : room.map;
    const oldGs = targetMap?.gridSize || 50;
    const nextMap = { ...targetMap, ...mapData };
    if (scene) {
      scene.map = nextMap;
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.map = nextMap;
    } else {
      room.map = nextMap;
    }
    const newGs = nextMap?.gridSize || 50;

    const targetObjects = scene ? scene.objects : room.objects;
    const targetTokens = scene ? scene.tokens : room.tokens;

    // Автоматическое пропорциональное масштабирование всех препятствий и токенов под новый размер сетки
    if (oldGs !== newGs && oldGs > 0 && newGs > 0) {
      if (targetObjects) {
        targetObjects.forEach((obj) => {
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
      if (targetTokens) {
        targetTokens.forEach((t) => {
          const col = Math.round(t.x / oldGs);
          const row = Math.round(t.y / oldGs);
          t.x = col * newGs;
          t.y = row * newGs;
        });
      }
    }

    if (scene) {
      emitToScene(currentRoom, scene.id, 'map_updated', nextMap);
      emitToScene(currentRoom, scene.id, 'init_state', buildSceneViewPayload(room, scene));
    } else {
      io.in(currentRoom).emit('map_updated', room.map);
      io.in(currentRoom).emit('init_state', room);
    }
    saveRoom(currentRoom);
  });

  // Лазерная указка / пинг по карте
  socket.on('ping_map', ({ x, y, color }) => {
    socket.to(currentRoom).emit('ping_received', { x, y, color: color || '#f59e0b' });
  });

  // Бросок дайсов (поддерживает и count/sides/modifier, и текстовую формулу вида 2d6+3)
  socket.on('dice_roll', ({ sides = 20, count = 1, modifier = 0, formula: rawFormula = '', author = 'Игрок', notes = '' }) => {
    let useCount = parseInt(count, 10) || 1;
    let useSides = parseInt(sides, 10) || 20;
    let useMod = parseInt(modifier, 10) || 0;

    if (rawFormula) {
      const m = String(rawFormula).replace(/\s+/g, '').match(/^(\d*)d(\d+)([+-]\d+)?$/i);
      if (m) {
        useCount = Math.max(1, Math.min(50, parseInt(m[1], 10) || 1));
        useSides = Math.max(2, Math.min(1000, parseInt(m[2], 10) || 20));
        useMod = m[3] ? parseInt(m[3], 10) : 0;
      }
    }

    const rolls = [];
    let sum = 0;
    for (let i = 0; i < useCount; i++) {
      const roll = Math.floor(Math.random() * useSides) + 1;
      rolls.push(roll);
      sum += roll;
    }
    const total = sum + useMod;

    const modSign = useMod > 0 ? ` + ${useMod}` : useMod < 0 ? ` - ${Math.abs(useMod)}` : '';
    const rollDetail = useCount > 1 ? ` (${rolls.join(' + ')})${modSign}` : useMod !== 0 ? `${modSign}` : '';
    const formula = `${useCount}d${useSides}${rollDetail}`;

    const noteText = notes ? ` [${notes}]` : '';

    const message = {
      id: `roll-${Date.now()}`,
      author,
      text: `🎲 Бросок ${formula}: **${total}**${noteText}`,
      isCritical: useSides === 20 && rolls.includes(20),
      isFumble: useSides === 20 && rolls.includes(1),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    const room = getRoom(currentRoom);
    room.messages.push(message);
    if (room.messages.length > 100) room.messages.shift();

    io.in(currentRoom).emit('dice_rolled', message);
    saveRoom(currentRoom);
  });

  // Сообщение в чат
  socket.on('chat_send', ({ author = 'Игрок', text }) => {
    if (!text || !text.trim()) return;
    const message = {
      id: `msg-${Date.now()}`,
      author,
      text: text.trim(),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    const room = getRoom(currentRoom);
    room.messages.push(message);
    if (room.messages.length > 100) room.messages.shift();
    io.in(currentRoom).emit('chat_received', message);
    saveRoom(currentRoom);
  });

  // ==========================================
  // КАРТА МИРА: СОБЫТИЯ SOCKET.IO
  // ==========================================

  // 1. Генерация новой карты мира
  socket.on('world_map_generate', async ({ roomId, width, height, seed, theme, title }, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);

    try {
      const result = await executeGenerateWorldMap({ width, height, seed, theme });
      if (!result.ok || !result.metadata) {
        if (typeof callback === 'function') callback({ ok: false, error: 'Не удалось сгенерировать карту мира' });
        return;
      }
      const meta = result.metadata;
      room.worldMap = {
        id: meta.id,
        url: meta.url,
        title: title || (theme === 'archipelago' ? 'Архипелаг Тысячи Островов' : theme === 'desert_realms' ? 'Пустынные Земли' : theme === 'pangea' ? 'Великая Пангея' : 'Карта Королевств'),
        dimensions: meta.dimensions || { w: meta.width || 2400, h: meta.height || 1600 },
        layers: {
          geologyUrl: meta.url,
          politicalRegions: room.worldMap?.layers?.politicalRegions || [],
          religionRegions: room.worldMap?.layers?.religionRegions || []
        },
        pois: meta.pois || room.worldMap?.pois || [],
        partyToken: meta.partyToken || room.worldMap?.partyToken || { x: 1200, y: 800, active: true },
        encounters: room.worldMap?.encounters || DEFAULT_WORLD_ENCOUNTERS,
        viewMode: room.viewMode || 'worldmap'
      };

      const sysMsg = {
        id: ('msg-' + Date.now()),
        author: 'Карта Мира',
        text: '🗺️ **Создана новая геологическая карта мира** (' + room.worldMap.title + ', зерно: ' + meta.seed + ')!',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isSystem: true
      };
      room.messages.push(sysMsg);
      if (room.messages.length > 100) room.messages.shift();
      io.in(targetRoomId).emit('chat_received', sysMsg);

      io.in(targetRoomId).emit('world_map_updated', room.worldMap);
      saveRoom(targetRoomId);
      if (typeof callback === 'function') {
        callback({ ok: true, worldMap: room.worldMap });
      }
    } catch (e) {
      console.error('[Socket] Ошибка world_map_generate:', e);
      if (typeof callback === 'function') callback({ ok: false, error: e.message });
    }
  });

  // 2. Сохранение регионов слоя (политика / религия)
  socket.on('world_map_layer_save', ({ roomId, layerType, regions }, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!room.worldMap) room.worldMap = getInitialRoomState(targetRoomId).worldMap;
    if (!room.worldMap.layers) {
      room.worldMap.layers = { geologyUrl: room.worldMap.url, politicalRegions: [], religionRegions: [] };
    }

    const safeRegions = Array.isArray(regions) ? regions : [];
    if (layerType === 'political') {
      room.worldMap.layers.politicalRegions = safeRegions;
    } else if (layerType === 'religion') {
      room.worldMap.layers.religionRegions = safeRegions;
    } else {
      if (typeof callback === 'function') callback({ ok: false, error: 'Неизвестный layerType' });
      return;
    }

    const layerName = layerType === 'political' ? 'политических границ' : 'религиозных верований';
    const sysMsg = {
      id: ('msg-' + Date.now()),
      author: 'Карта Мира',
      text: '📐 Сохранены регионы слоя ' + layerName + ' (всего: ' + safeRegions.length + ').',
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(sysMsg);
    if (room.messages.length > 100) room.messages.shift();
    io.in(targetRoomId).emit('chat_received', sysMsg);

    io.in(targetRoomId).emit('world_map_updated', room.worldMap);
    io.in(targetRoomId).emit('world_map_layer_saved', { layerType, regions: safeRegions });
    saveRoom(targetRoomId);

    if (typeof callback === 'function') {
      callback({ ok: true, layerType, count: safeRegions.length });
    }
  });

  // 3. Создание POI (точки интереса)
  socket.on('world_map_poi_create', ({ roomId, poi }, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!room.worldMap) room.worldMap = getInitialRoomState(targetRoomId).worldMap;
    if (!room.worldMap.pois) room.worldMap.pois = [];

    const poiData = poi || {};
    const newPoi = {
      id: poiData.id || ('poi-' + Date.now() + '-' + Math.floor(Math.random() * 1000)),
      name: poiData.name || 'Новая локация',
      type: poiData.type || 'ruins',
      x: parseInt(poiData.x, 10) || 0,
      y: parseInt(poiData.y, 10) || 0,
      col: poiData.col !== undefined ? poiData.col : Math.round((poiData.x || 0) / 50),
      row: poiData.row !== undefined ? poiData.row : Math.round((poiData.y || 0) / 50),
      icon: poiData.icon || getPoiIconByType(poiData.type),
      description: poiData.description || '',
      battlemapUrl: poiData.battlemapUrl || '',
      battlemapSeed: poiData.battlemapSeed || Math.floor(Math.random() * 100000)
    };

    room.worldMap.pois.push(newPoi);

    const sysMsg = {
      id: ('msg-' + Date.now()),
      author: 'Карта Мира',
      text: '📍 На карту нанесена новая точка интереса: **' + newPoi.name + '** (' + newPoi.icon + ').',
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(sysMsg);
    if (room.messages.length > 100) room.messages.shift();
    io.in(targetRoomId).emit('chat_received', sysMsg);

    io.in(targetRoomId).emit('world_map_poi_created', newPoi);
    io.in(targetRoomId).emit('world_map_updated', room.worldMap);
    saveRoom(targetRoomId);

    if (typeof callback === 'function') {
      callback({ ok: true, poi: newPoi });
    }
  });

  // 4. Обновление POI
  socket.on('world_map_poi_update', ({ roomId, poi }, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!room.worldMap || !room.worldMap.pois) return;

    const idx = room.worldMap.pois.findIndex(p => p.id === poi?.id);
    if (idx !== -1) {
      room.worldMap.pois[idx] = { ...room.worldMap.pois[idx], ...poi };
      io.in(targetRoomId).emit('world_map_updated', room.worldMap);
      if (typeof callback === 'function') callback({ ok: true, poi: room.worldMap.pois[idx] });
    } else {
      if (typeof callback === 'function') callback({ ok: false, error: 'POI не найден' });
    }
  });

  // 5. Удаление POI
  socket.on('world_map_poi_delete', ({ roomId, poiId }, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!room.worldMap || !room.worldMap.pois) return;

    room.worldMap.pois = room.worldMap.pois.filter(p => p.id !== poiId);
    io.in(targetRoomId).emit('world_map_poi_deleted', { poiId });
    io.in(targetRoomId).emit('world_map_updated', room.worldMap);
    if (typeof callback === 'function') callback({ ok: true });
  });

  // 6. Перемещение токена отряда (Spore-style)
  socket.on('world_map_party_move', ({ roomId, x, y, targetX, targetY, arrived = false }, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!room.worldMap) room.worldMap = getInitialRoomState(targetRoomId).worldMap;
    if (!room.worldMap.partyToken) {
      room.worldMap.partyToken = { x: 1200, y: 800, active: true };
    }

    const rawX = x !== undefined ? x : targetX;
    const rawY = y !== undefined ? y : targetY;
    const curX = Number.isFinite(Number(rawX)) ? Math.round(Number(rawX)) : room.worldMap.partyToken.x;
    const curY = Number.isFinite(Number(rawY)) ? Math.round(Number(rawY)) : room.worldMap.partyToken.y;

    room.worldMap.partyToken.x = curX;
    room.worldMap.partyToken.y = curY;
    room.worldMap.partyToken.active = true;

    // Оповещаем остальных клиентов о движении/позиции отряда (без эха инициатору)
    socket.to(targetRoomId).emit('world_map_party_moved', {
      x: curX,
      y: curY,
      targetX: arrived ? null : (targetX !== undefined ? targetX : null),
      targetY: arrived ? null : (targetY !== undefined ? targetY : null)
    });

    if (typeof callback === 'function') {
      callback({
        ok: true,
        partyToken: room.worldMap.partyToken
      });
    }
  });

  // 6a. Вход отряда в точку интереса (POI) и уведомление комнаты
  socket.on('world_map_enter_poi', ({ roomId, poiId, poi }, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!room.worldMap) room.worldMap = getInitialRoomState(targetRoomId).worldMap;

    const existingPoi = (room.worldMap.pois || []).find(p => p.id === (poiId || poi?.id));
    const targetPoi = existingPoi || poi;
    if (!targetPoi) {
      if (typeof callback === 'function') callback({ ok: false, error: 'POI не найден' });
      return;
    }

    if (!room.worldMap.partyToken) {
      room.worldMap.partyToken = { x: targetPoi.x, y: targetPoi.y, active: true };
    } else {
      room.worldMap.partyToken.x = Math.round(targetPoi.x);
      room.worldMap.partyToken.y = Math.round(targetPoi.y);
      room.worldMap.partyToken.active = true;
    }

    const poiMsg = {
      id: ('msg-' + Date.now()),
      author: 'Карта Мира',
      text: '🚩 **Отряд достиг локации:** ' + (targetPoi.icon || '📍') + ' **' + targetPoi.name + '**! ' + (targetPoi.description || ''),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(poiMsg);
    if (room.messages.length > 100) room.messages.shift();
    io.in(targetRoomId).emit('chat_received', poiMsg);

    socket.to(targetRoomId).emit('world_map_enter_poi', {
      poi: targetPoi,
      message: 'Отряд прибыл в локацию: "' + targetPoi.name + '"!',
      shouldTransition: true,
      battlemapUrl: targetPoi.battlemapUrl || '',
      battlemapSeed: targetPoi.battlemapSeed || null,
      battlemapType: targetPoi.battlemapType || targetPoi.type
    });

    if (typeof callback === 'function') {
      callback({ ok: true, poi: targetPoi });
    }
  });

  // 6b. Случайная встреча в пути (Random Encounter Sync)
  socket.on('world_map_random_encounter', ({ roomId, encounter, coords }, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!room.worldMap) room.worldMap = getInitialRoomState(targetRoomId).worldMap;

    const rawEnc = encounter || {};
    const normalizedEnc = {
      id: rawEnc.id || ('enc-' + Date.now()),
      title: rawEnc.title || 'Случайная встреча',
      text: rawEnc.text || rawEnc.desc || 'В пути произошло неожиданное событие!',
      desc: rawEnc.desc || rawEnc.text || 'В пути произошло неожиданное событие!',
      icon: rawEnc.icon || '🎲',
      badge: rawEnc.badge || (rawEnc.icon ? `${rawEnc.icon} ВСТРЕЧА В ПУТИ!` : '⚔️ ВНЕЗАПНАЯ ВСТРЕЧА В ПУТИ!'),
      type: rawEnc.type || 'forest'
    };

    if (coords && Number.isFinite(Number(coords.x)) && Number.isFinite(Number(coords.y))) {
      if (!room.worldMap.partyToken) room.worldMap.partyToken = { x: 1200, y: 800, active: true };
      room.worldMap.partyToken.x = Math.round(Number(coords.x));
      room.worldMap.partyToken.y = Math.round(Number(coords.y));
    }

    const encMsg = {
      id: ('msg-' + Date.now()),
      author: 'Событие мира',
      text: '⚡ **Событие в пути:** ' + normalizedEnc.icon + ' **' + normalizedEnc.title + '**! ' + normalizedEnc.text,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(encMsg);
    if (room.messages.length > 100) room.messages.shift();
    io.in(targetRoomId).emit('chat_received', encMsg);

    socket.to(targetRoomId).emit('world_map_random_encounter', {
      encounter: normalizedEnc,
      coords: coords || room.worldMap.partyToken
    });

    if (typeof callback === 'function') {
      callback({ ok: true, encounter: normalizedEnc });
    }
  });

  // 7. Переключение режима отображения (боевая тактическая карта / карта мира)
  socket.on('view_mode_toggle', ({ roomId, mode }, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);

    let nextMode = mode;
    if (!nextMode || (nextMode !== 'battlemap' && nextMode !== 'worldmap')) {
      nextMode = room.viewMode === 'worldmap' ? 'battlemap' : 'worldmap';
    }

    room.viewMode = nextMode;
    if (room.worldMap) room.worldMap.viewMode = nextMode;

    const modeName = nextMode === 'worldmap' ? '🗺️ Карта Мира' : '⚔️ Тактический Бой';
    const sysMsg = {
      id: ('msg-' + Date.now()),
      author: 'Режим',
      text: '🔄 Режим отображения переключен: **' + modeName + '**.',
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(sysMsg);
    if (room.messages.length > 100) room.messages.shift();
    io.in(targetRoomId).emit('chat_received', sysMsg);

    io.in(targetRoomId).emit('view_mode_changed', { mode: nextMode, roomId: targetRoomId });
    io.in(targetRoomId).emit('room_state_updated', { viewMode: nextMode });
    saveRoom(targetRoomId);

    if (typeof callback === 'function') {
      callback({ ok: true, mode: nextMode });
    }
  });

  // ==========================================
  // ДИНАМИЧЕСКОЕ ОСВЕЩЕНИЕ, РИСОВАНИЕ, FX, СЦЕНЫ, ЖУРНАЛ И МУЗЫКА
  // ==========================================

  // 8. Динамическое освещение и зрение
  socket.on('lighting_update', (data = {}) => {
    const targetRoomId = (data.roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    const scene = getSocketViewingScene(room, socket);
    const targetLighting = scene ? scene.lighting : (room.lighting || (room.lighting = {}));
    if (targetLighting.enabled === undefined) targetLighting.enabled = false;
    if (!targetLighting.ambientLight) targetLighting.ambientLight = 'bright';
    if (targetLighting.globalDarkness === undefined) targetLighting.globalDarkness = 0.85;
    if (targetLighting.explorerMode === undefined) targetLighting.explorerMode = true;
    if (targetLighting.dmSeeAll === undefined) targetLighting.dmSeeAll = true;

    if (data.enabled !== undefined) targetLighting.enabled = !!data.enabled;
    if (data.ambientLight !== undefined && ['bright', 'dim', 'dark'].includes(data.ambientLight)) {
      targetLighting.ambientLight = data.ambientLight;
    }
    if (data.globalDarkness !== undefined) targetLighting.globalDarkness = Math.max(0.1, Math.min(0.98, Number(data.globalDarkness) || 0.85));
    if (data.explorerMode !== undefined) targetLighting.explorerMode = !!data.explorerMode;
    if (data.dmSeeAll !== undefined) targetLighting.dmSeeAll = !!data.dmSeeAll;

    if (scene) {
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.lighting = targetLighting;
      emitToScene(targetRoomId, scene.id, 'lighting_updated', targetLighting);
    } else {
      io.in(targetRoomId).emit('lighting_updated', room.lighting);
    }
    saveRoom(targetRoomId);
  });

  // 9. Рисование, AoE фигуры и текстовые заметки на карте
  socket.on('drawing_create', (drawingData = {}) => {
    const targetRoomId = (drawingData.roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    const scene = getSocketViewingScene(room, socket);
    const targetDrawings = scene ? scene.drawings : (room.drawings || (room.drawings = []));
    const newDrawing = {
      ...drawingData,
      id: drawingData.id || `draw-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      author: drawingData.author || currentName || 'Игрок'
    };
    targetDrawings.push(newDrawing);
    if (targetDrawings.length > 250) targetDrawings.shift();
    if (scene) {
      emitToScene(targetRoomId, scene.id, 'drawing_created', newDrawing);
    } else {
      io.in(targetRoomId).emit('drawing_created', newDrawing);
    }
    saveRoom(targetRoomId);
  });

  socket.on('drawing_delete', ({ id, roomId } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    const scene = getSocketViewingScene(room, socket);
    if (scene) {
      scene.drawings = (scene.drawings || []).filter((d) => d.id !== id);
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.drawings = scene.drawings;
      emitToScene(targetRoomId, scene.id, 'drawing_deleted', { id });
    } else {
      if (Array.isArray(room.drawings)) room.drawings = room.drawings.filter((d) => d.id !== id);
      io.in(targetRoomId).emit('drawing_deleted', { id });
    }
    saveRoom(targetRoomId);
  });

  socket.on('drawings_clear', ({ roomId } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    const scene = getSocketViewingScene(room, socket);
    if (scene) {
      scene.drawings = [];
      if (scene.id === (room.partySceneId || room.activeSceneId)) room.drawings = scene.drawings;
      emitToScene(targetRoomId, scene.id, 'drawings_cleared');
    } else {
      room.drawings = [];
      io.in(targetRoomId).emit('drawings_cleared');
    }
    saveRoom(targetRoomId);
  });

  // 10b. 3D Ярусы (Levels по 5 ft) и 3D-блоки (Blender-редактор Мастера)
  socket.on('levels_update', ({ roomId, levels } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!requireDmForWalls(room)) return;
    const scene = getSocketViewingScene(room, socket);
    if (!scene || !Array.isArray(levels) || levels.length === 0) return;

    const normalized = levels.map((lvl, idx) => {
      const elev = Math.round((Number(lvl.elevationFt) || 0) / 5) * 5;
      const h = Math.max(5, Math.round((Number(lvl.heightFt) || 5) / 5) * 5);
      const hasFloor = elev === 0 ? (lvl.hasFloor !== false) : !!lvl.hasFloor;
      return {
        id: String(lvl.id || `lvl-${elev}-${idx}`),
        name: String(lvl.name || (elev === 0 ? 'Земля (0 ft)' : `Ярус ${elev > 0 ? '+' : ''}${elev} ft`)).trim(),
        elevationFt: elev,
        heightFt: h,
        hasFloor
      };
    }).sort((a, b) => a.elevationFt - b.elevationFt);

    scene.levels = normalized;
    if (scene.id === (room.partySceneId || room.activeSceneId)) room.levels = scene.levels;
    emitToScene(targetRoomId, scene.id, 'levels_updated', { levels: scene.levels });
    saveRoom(targetRoomId);
  });

  socket.on('block3d_create', ({ roomId, block } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!requireDmForWalls(room)) return;
    const scene = getSocketViewingScene(room, socket);
    if (!scene || !block) return;
    if (!Array.isArray(scene.blocks3d)) scene.blocks3d = [];

    const newBlock = {
      id: block.id || `b3d-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: block.type || 'box', // 'box' | 'platform' | 'pillar' | 'stairs' | 'ramp'
      name: String(block.name || '3D Блок').trim(),
      x: Math.round(Number(block.x) || 200),
      y: Math.round(Number(block.y) || 200),
      zFt: Math.round((Number(block.zFt) || 0) / 5) * 5,
      wPx: Math.max(25, Math.round(Number(block.wPx) || 100)),
      dPx: Math.max(25, Math.round(Number(block.dPx) || 100)),
      hFt: Math.max(5, Math.round((Number(block.hFt) || 10) / 5) * 5),
      rotY: Number(block.rotY) || 0,
      color: block.color || '#64748b',
      opacity: block.opacity !== undefined ? Math.max(0.15, Math.min(1, Number(block.opacity))) : 0.92,
      blocksVision: block.blocksVision !== false
    };
    scene.blocks3d.push(newBlock);
    if (scene.id === (room.partySceneId || room.activeSceneId)) room.blocks3d = scene.blocks3d;
    emitToScene(targetRoomId, scene.id, 'block3d_created', newBlock);
    saveRoom(targetRoomId);
  });

  socket.on('block3d_update', ({ roomId, block } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!requireDmForWalls(room)) return;
    const scene = getSocketViewingScene(room, socket);
    if (!scene || !block || !block.id) return;
    if (!Array.isArray(scene.blocks3d)) scene.blocks3d = [];

    const idx = scene.blocks3d.findIndex((b) => b.id === block.id);
    if (idx === -1) return;
    const prev = scene.blocks3d[idx];
    const updated = {
      ...prev,
      ...block,
      x: block.x !== undefined ? Math.round(Number(block.x) || 0) : prev.x,
      y: block.y !== undefined ? Math.round(Number(block.y) || 0) : prev.y,
      zFt: block.zFt !== undefined ? Math.round((Number(block.zFt) || 0) / 5) * 5 : prev.zFt,
      wPx: block.wPx !== undefined ? Math.max(20, Math.round(Number(block.wPx) || 50)) : prev.wPx,
      dPx: block.dPx !== undefined ? Math.max(20, Math.round(Number(block.dPx) || 50)) : prev.dPx,
      hFt: block.hFt !== undefined ? Math.max(5, Math.round((Number(block.hFt) || 5) / 5) * 5) : prev.hFt,
      rotY: block.rotY !== undefined ? (Number(block.rotY) || 0) : (prev.rotY || 0)
    };
    scene.blocks3d[idx] = updated;
    if (scene.id === (room.partySceneId || room.activeSceneId)) room.blocks3d = scene.blocks3d;
    emitToScene(targetRoomId, scene.id, 'block3d_updated', updated);
    saveRoom(targetRoomId);
  });

  socket.on('block3d_delete', ({ roomId, id } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!requireDmForWalls(room)) return;
    const scene = getSocketViewingScene(room, socket);
    if (!scene || !id) return;
    scene.blocks3d = (scene.blocks3d || []).filter((b) => b.id !== id);
    if (scene.id === (room.partySceneId || room.activeSceneId)) room.blocks3d = scene.blocks3d;
    emitToScene(targetRoomId, scene.id, 'block3d_deleted', { id });
    saveRoom(targetRoomId);
  });

  // 10. FX Эффекты заклинаний (частицы на карте)
  socket.on('fx_trigger', (fxData = {}) => {
    const targetRoomId = (fxData.roomId || currentRoom || 'default').trim().toLowerCase();
    io.in(targetRoomId).emit('fx_triggered', {
      type: fxData.type || 'fire',
      x: Number(fxData.x) || 0,
      y: Number(fxData.y) || 0,
      color: fxData.color || '#f97316',
      author: fxData.author || currentName || 'Игрок'
    });
  });

  // 11. Менеджер сцен / страниц (Page Toolbar)
  socket.on('scene_create', ({ roomId, name, mapUrl, title, gridSize, cloneCurrent } = {}, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    syncActiveSceneSnapshot(room);
    const curScene = getSocketViewingScene(room, socket) || room.scenes[0];

    const newId = `scene-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const sceneName = String(name || `Сцена ${(room.scenes?.length || 1) + 1}`).trim();
    const gs = parseInt(gridSize, 10) || curScene?.map?.gridSize || room.map?.gridSize || 50;

    const newScene = cloneCurrent ? {
      id: newId,
      name: sceneName,
      map: { ...(curScene.map || {}), title: sceneName },
      tokens: JSON.parse(JSON.stringify(curScene.tokens || [])),
      walls: JSON.parse(JSON.stringify(curScene.walls || [])),
      objects: JSON.parse(JSON.stringify(curScene.objects || [])),
      drawings: JSON.parse(JSON.stringify(curScene.drawings || [])),
      levels: JSON.parse(JSON.stringify(curScene.levels || [{ id: 'lvl-0', name: 'Земля (0 ft)', elevationFt: 0, heightFt: 10 }])),
      blocks3d: JSON.parse(JSON.stringify(curScene.blocks3d || [])),
      lighting: { ...(curScene.lighting || {}) }
    } : {
      id: newId,
      name: sceneName,
      map: {
        url: mapUrl || '/presets/dungeon.svg',
        title: title || sceneName,
        gridSize: gs,
        gridColor: room.map?.gridColor || 'rgba(255, 255, 255, 0.25)',
        gridEnabled: true,
        snapToGrid: true,
        feetPerCell: 5
      },
      tokens: (room.tokens || []).filter((t) => t.isPlayerToken).map((t) => ({ ...t })),
      walls: [],
      objects: [],
      drawings: [],
      levels: [{ id: 'lvl-0', name: 'Земля (0 ft)', elevationFt: 0, heightFt: 10 }],
      blocks3d: [],
      lighting: { enabled: false, ambientLight: 'bright', globalDarkness: 0.85, explorerMode: true, dmSeeAll: true }
    };

    if (!Array.isArray(room.scenes)) room.scenes = [];
    room.scenes.push(newScene);
    io.in(targetRoomId).emit('scene_list_updated', {
      scenes: room.scenes,
      activeSceneId: room.partySceneId || room.activeSceneId,
      partySceneId: room.partySceneId || room.activeSceneId,
      dmPreviewSceneId: room.dmPreviewSceneId
    });
    saveRoom(targetRoomId);
    if (typeof callback === 'function') callback({ ok: true, scene: newScene, scenes: room.scenes });
  });

  function deployPartyToScene(targetRoomId, room, target) {
    syncActiveSceneSnapshot(room);
    const playerTokens = (room.tokens || []).filter((t) => t.isPlayerToken);
    ensureSceneDefaults(target, room);
    // Переносим токены игроков на целевую сцену, если их там ещё нет, либо обновляем HP/цвет/имя
    playerTokens.forEach((pt) => {
      const existing = target.tokens.find((t) => t.id === pt.id || (t.isPlayerToken && t.name && pt.name && t.name.toLowerCase() === pt.name.toLowerCase()));
      if (!existing) {
        target.tokens.push(JSON.parse(JSON.stringify(pt)));
      } else {
        existing.hp = pt.hp;
        existing.maxHp = pt.maxHp;
        existing.notes = pt.notes;
        existing.color = pt.color;
        existing.avatar = pt.avatar;
        existing.ownerSocketId = pt.ownerSocketId;
      }
    });

    applySceneToRoomTopLevel(room, target);
    room.dmPreviewSceneId = target.id;

    const roomSockets = io.sockets.adapter.rooms.get(targetRoomId);
    if (roomSockets) {
      for (const sid of roomSockets) {
        const s = io.sockets.sockets.get(sid);
        if (s) s.data.viewingSceneId = target.id;
      }
    }

    const sysMsg = {
      id: `msg-${Date.now()}`,
      author: 'Сцена',
      text: `🚀 Отряд перенесён на сцену: **${target.name}**.`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isSystem: true
    };
    room.messages.push(sysMsg);
    if (room.messages.length > 100) room.messages.shift();

    const payload = buildSceneViewPayload(room, target);
    io.in(targetRoomId).emit('chat_received', sysMsg);
    io.in(targetRoomId).emit('scene_switched', {
      activeSceneId: target.id,
      viewingSceneId: target.id,
      partySceneId: room.partySceneId,
      dmPreviewSceneId: room.dmPreviewSceneId,
      scenes: room.scenes
    });
    io.in(targetRoomId).emit('init_state', payload);
    saveRoom(targetRoomId);
  }

  // Переключение сцены: по умолчанию ДМ переключается только у себя (для тихой настройки),
  // не телепортируя игроков. Чтобы перенести игроков — deployParty: true или scene_deploy_party.
  socket.on('scene_switch', ({ roomId, sceneId, deployParty = false } = {}, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!requireDmForWalls(room)) {
      if (typeof callback === 'function') callback({ ok: false, error: 'Только Мастер может переключать сцены' });
      return;
    }
    if (!Array.isArray(room.scenes)) return;
    const target = room.scenes.find((s) => s.id === sceneId);
    if (!target) {
      if (typeof callback === 'function') callback({ ok: false, error: 'Сцена не найдена' });
      return;
    }

    if (deployParty) {
      deployPartyToScene(targetRoomId, room, target);
      if (typeof callback === 'function') callback({ ok: true, activeSceneId: target.id, partySceneId: room.partySceneId, dmPreviewSceneId: room.dmPreviewSceneId });
      return;
    }

    syncActiveSceneSnapshot(room);
    ensureSceneDefaults(target, room);
    room.dmPreviewSceneId = target.id;
    socket.data.viewingSceneId = target.id;

    const payload = buildSceneViewPayload(room, target);
    socket.emit('scene_switched', {
      activeSceneId: target.id,
      viewingSceneId: target.id,
      partySceneId: room.partySceneId || room.activeSceneId,
      dmPreviewSceneId: room.dmPreviewSceneId,
      scenes: room.scenes,
      dmOnly: true
    });
    socket.emit('init_state', payload);
    io.in(targetRoomId).emit('scene_list_updated', {
      scenes: room.scenes,
      activeSceneId: room.partySceneId || room.activeSceneId,
      partySceneId: room.partySceneId || room.activeSceneId,
      dmPreviewSceneId: room.dmPreviewSceneId
    });
    saveRoom(targetRoomId);
    if (typeof callback === 'function') {
      callback({ ok: true, activeSceneId: target.id, partySceneId: room.partySceneId, dmPreviewSceneId: room.dmPreviewSceneId, dmOnly: true });
    }
  });

  socket.on('scene_deploy_party', ({ roomId, sceneId } = {}, callback) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!requireDmForWalls(room)) {
      if (typeof callback === 'function') callback({ ok: false, error: 'Только Мастер может переносить игроков' });
      return;
    }
    if (!Array.isArray(room.scenes)) return;
    const useSceneId = sceneId || room.dmPreviewSceneId || room.partySceneId || room.activeSceneId;
    const target = room.scenes.find((s) => s.id === useSceneId);
    if (!target) {
      if (typeof callback === 'function') callback({ ok: false, error: 'Сцена не найдена' });
      return;
    }
    deployPartyToScene(targetRoomId, room, target);
    if (typeof callback === 'function') {
      callback({ ok: true, activeSceneId: target.id, partySceneId: room.partySceneId, dmPreviewSceneId: room.dmPreviewSceneId });
    }
  });

  socket.on('scene_rename', ({ roomId, sceneId, name } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    const target = (room.scenes || []).find((s) => s.id === sceneId);
    if (target && name && String(name).trim()) {
      target.name = String(name).trim();
      if (target.map) target.map.title = target.name;
      if ((room.partySceneId || room.activeSceneId) === sceneId && room.map) {
        room.map.title = target.name;
      }
      io.in(targetRoomId).emit('scene_list_updated', {
        scenes: room.scenes,
        activeSceneId: room.partySceneId || room.activeSceneId,
        partySceneId: room.partySceneId || room.activeSceneId,
        dmPreviewSceneId: room.dmPreviewSceneId
      });
      saveRoom(targetRoomId);
    }
  });

  socket.on('scene_delete', ({ roomId, sceneId } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!Array.isArray(room.scenes) || room.scenes.length <= 1) return;
    if ((room.partySceneId || room.activeSceneId) === sceneId) return;
    room.scenes = room.scenes.filter((s) => s.id !== sceneId);
    if (room.dmPreviewSceneId === sceneId) {
      room.dmPreviewSceneId = room.partySceneId || room.scenes[0].id;
    }
    io.in(targetRoomId).emit('scene_list_updated', {
      scenes: room.scenes,
      activeSceneId: room.partySceneId || room.activeSceneId,
      partySceneId: room.partySceneId || room.activeSceneId,
      dmPreviewSceneId: room.dmPreviewSceneId
    });
    saveRoom(targetRoomId);
  });

  // 12. Журнал и Раздаточные материалы (Journal & Handouts)
  socket.on('journal_save', (entry = {}, callback) => {
    const targetRoomId = (entry.roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!Array.isArray(room.journal)) room.journal = [];

    const existingIdx = entry.id ? room.journal.findIndex((j) => j.id === entry.id) : -1;
    const item = {
      id: existingIdx !== -1 ? entry.id : `handout-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      title: String(entry.title || 'Без названия').trim(),
      content: String(entry.content || '').trim(),
      imageUrl: String(entry.imageUrl || '').trim(),
      visibleToPlayers: !!entry.visibleToPlayers,
      author: entry.author || currentName || 'Мастер',
      updatedAt: new Date().toISOString()
    };

    if (existingIdx !== -1) {
      room.journal[existingIdx] = item;
    } else {
      room.journal.unshift(item);
    }

    io.in(targetRoomId).emit('journal_updated', room.journal);
    saveRoom(targetRoomId);
    if (typeof callback === 'function') callback({ ok: true, entry: item });
  });

  socket.on('journal_delete', ({ roomId, id } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (Array.isArray(room.journal)) {
      room.journal = room.journal.filter((j) => j.id !== id);
    }
    io.in(targetRoomId).emit('journal_updated', room.journal || []);
    saveRoom(targetRoomId);
  });

  socket.on('journal_show_handout', ({ roomId, id } = {}) => {
    const targetRoomId = (roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    const entry = (room.journal || []).find((j) => j.id === id);
    if (!entry) return;
    if (!entry.visibleToPlayers) {
      entry.visibleToPlayers = true;
      io.in(targetRoomId).emit('journal_updated', room.journal);
    }
    io.in(targetRoomId).emit('journal_handout_shown', entry);
    saveRoom(targetRoomId);
  });

  // 13. Музыкальный проигрыватель (Jukebox Sync)
  socket.on('jukebox_update', (data = {}) => {
    const targetRoomId = (data.roomId || currentRoom || 'default').trim().toLowerCase();
    const room = getRoom(targetRoomId);
    if (!room.jukebox) {
      room.jukebox = { isPlaying: false, trackId: 'dungeon', trackTitle: '🏰 Подземелье', customUrl: '', volume: 0.45, loop: true };
    }
    if (data.isPlaying !== undefined) room.jukebox.isPlaying = !!data.isPlaying;
    if (data.trackId !== undefined) room.jukebox.trackId = String(data.trackId || 'dungeon');
    if (data.trackTitle !== undefined) room.jukebox.trackTitle = String(data.trackTitle || '');
    if (data.customUrl !== undefined) room.jukebox.customUrl = String(data.customUrl || '').trim();
    if (data.volume !== undefined) room.jukebox.volume = Math.max(0, Math.min(1, Number(data.volume)));
    if (data.loop !== undefined) room.jukebox.loop = !!data.loop;

    io.in(targetRoomId).emit('jukebox_updated', room.jukebox);
    saveRoom(targetRoomId);
  });

  // Отключение игрока / Мастера
  socket.on('disconnect', () => {
    const room = rooms.get(currentRoom);
    if (!room) return;

    if (room.dmSocketId === socket.id) {
      const oldDmName = room.dmName || 'Мастер';
      room.dmSocketId = null;
      room.dmName = null;
      io.in(currentRoom).emit('room_users_updated', {
        hasDm: false,
        dmName: null,
        players: (room.players || []).map((p) => ({ name: p.name, characterName: p.character?.name }))
      });
      const leaveMsg = {
        id: `msg-${Date.now()}`,
        author: 'Система',
        text: `👑 Мастер **${oldDmName}** отключился. Роль Мастера (DM) свободна.`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isSystem: true
      };
      room.messages.push(leaveMsg);
      if (room.messages.length > 100) room.messages.shift();
      io.in(currentRoom).emit('chat_received', leaveMsg);
    } else if (room.players) {
      const idx = room.players.findIndex((p) => p.socketId === socket.id);
      if (idx !== -1) {
        const p = room.players[idx];
        const leavingPlayerName = p.name || 'Игрок';
        const characterName = p.character?.name || leavingPlayerName;
        room.players.splice(idx, 1);

        // ВАЖНО: Удаляем персонажа ушедшего игрока с карты и уведомляем всех клиентов!
        const removedTokenIds = [];
        room.tokens = (room.tokens || []).filter((t) => {
          const isOwner = t.ownerSocketId === socket.id;
          const isSameChar = p.character && p.character.tokenId && t.id === p.character.tokenId;
          const isSameName = t.isPlayerToken && (
            (t.name && characterName && t.name.trim().toLowerCase() === characterName.trim().toLowerCase()) ||
            (t.name && leavingPlayerName && t.name.trim().toLowerCase() === leavingPlayerName.trim().toLowerCase())
          );
          if (isOwner || isSameChar || isSameName) {
            removedTokenIds.push(t.id);
            return false;
          }
          return true;
        });

        // Отправляем событие token_deleted для каждого удаленного токена
        for (const tid of removedTokenIds) {
          io.in(currentRoom).emit('token_deleted', tid);
        }

        // Если бой активен — удаляем персонажа ушедшего игрока из очереди инициативы
        if (room.combat && room.combat.active && room.combat.order) {
          const removedIdx = room.combat.order.findIndex((c) => removedTokenIds.includes(c.tokenId));
          if (removedIdx !== -1) {
            const wasActiveTurn = removedIdx === room.combat.turnIndex;
            room.combat.order.splice(removedIdx, 1);

            if (room.combat.pendingPlacement && removedTokenIds.includes(room.combat.pendingPlacement.tokenId)) {
              room.combat.pendingPlacement = null;
              room.combat.isPaused = false;
            }

            if (room.combat.order.length === 0) {
              room.combat.active = false;
              room.combat.isPaused = false;
              room.combat.turnIndex = 0;
            } else {
              if (room.combat.turnIndex >= room.combat.order.length) {
                room.combat.turnIndex = 0;
                room.combat.round++;
              }
              if (wasActiveTurn && room.combat.order[room.combat.turnIndex]) {
                const nextActive = room.combat.order[room.combat.turnIndex];
                nextActive.remainingSpeed = nextActive.speed || 30;
                const nextToken = room.tokens.find((t) => t.id === nextActive.tokenId);
                if (nextToken) nextToken.remainingSpeed = nextActive.remainingSpeed;
              }
            }
            io.in(currentRoom).emit('combat_updated', room.combat);
          }
        }

        io.in(currentRoom).emit('room_users_updated', {
          hasDm: !!room.dmSocketId,
          dmName: room.dmName,
          players: room.players.map((pl) => ({ name: pl.name, characterName: pl.character?.name }))
        });

        const leaveMsg = {
          id: `msg-${Date.now()}`,
          author: 'Система',
          text: `⚔️ Игрок **${leavingPlayerName}** покинул игру. Персонаж удален с карты.`,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          isSystem: true
        };
        room.messages.push(leaveMsg);
        if (room.messages.length > 100) room.messages.shift();
        io.in(currentRoom).emit('chat_received', leaveMsg);
      }
    }
  });
});

let currentPort = Number(PORT);

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.warn(`⚠️  Порт ${currentPort} уже занят (возможно, сервер уже запущен в другом окне)!`);
    if (currentPort < Number(PORT) + 10) {
      currentPort++;
      console.log(`🔄 Автоматически пробую резервный порт ${currentPort}...`);
      setTimeout(() => {
        server.listen(currentPort, () => {
          console.log(`===============================================`);
          console.log(`⚔️  D&D Battlemap VTT Server запущен!`);
          console.log(`🌐 Ссылка: http://localhost:${currentPort}`);
          console.log(`===============================================`);
        });
      }, 200);
    } else {
      console.error(`❌ Порты 3000-3010 заняты. Чтобы закрыть зависший процесс, выполните в PowerShell: Stop-Process -Name node -Force`);
    }
  } else {
    console.error('Ошибка сервера:', err);
  }
});

server.listen(currentPort, () => {
  console.log(`===============================================`);
  console.log(`⚔️  D&D Battlemap VTT Server запущен!`);
  console.log(`🌐 Ссылка: http://localhost:${currentPort}`);
  console.log(`===============================================`);
});
