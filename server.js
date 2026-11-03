import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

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

// Создаем папки для загрузок, если их нет
const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Раздача файлов сайта
app.use(express.static(path.join(__dirname, 'public')));

// API загрузки картинок (карт и токенов)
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

// Хранилище игровых комнат в памяти
const rooms = new Map();

function getInitialRoomState() {
  return {
    map: {
      url: 'https://images.unsplash.com/photo-1579783900882-c0d3dad7b119?auto=format&fit=crop&w=2000&q=80',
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
        isLocked: false
      },
      {
        id: 'token-hero-2',
        name: 'Маг Элион',
        x: 400,
        y: 300,
        size: 1,
        color: '#8b5cf6',
        avatar: '',
        hp: 28,
        maxHp: 28,
        notes: 'AC 13',
        isLocked: false
      },
      {
        id: 'token-monster-1',
        name: 'Гоблин-разведчик',
        x: 650,
        y: 250,
        size: 1,
        color: '#ef4444',
        avatar: '',
        hp: 12,
        maxHp: 12,
        notes: 'AC 15',
        isLocked: false
      }
    ],
    messages: [
      {
        id: 'msg-init',
        author: 'Система',
        text: 'Добро пожаловать в D&D Battlemap! Передвигайте фишки, бросайте кубики и управляйте картой.',
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        isSystem: true
      }
    ]
  };
}

function getRoom(roomId = 'default') {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, getInitialRoomState());
  }
  return rooms.get(roomId);
}

// WebSocket события
io.on('connection', (socket) => {
  let currentRoom = 'default';

  socket.on('join_room', (roomId = 'default') => {
    currentRoom = roomId;
    socket.join(roomId);
    const roomState = getRoom(roomId);
    socket.emit('init_state', roomState);
  });

  // Перемещение токена
  socket.on('token_move', ({ id, x, y }) => {
    const room = getRoom(currentRoom);
    const token = room.tokens.find((t) => t.id === id);
    if (token) {
      token.x = x;
      token.y = y;
      socket.to(currentRoom).emit('token_moved', { id, x, y });
    }
  });

  // Создание токена
  socket.on('token_create', (tokenData) => {
    const room = getRoom(currentRoom);
    const newToken = {
      id: `token-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: tokenData.name || 'Безымянный',
      x: tokenData.x || 100,
      y: tokenData.y || 100,
      size: tokenData.size || 1,
      color: tokenData.color || '#10b981',
      avatar: tokenData.avatar || '',
      hp: tokenData.hp ?? 20,
      maxHp: tokenData.maxHp ?? 20,
      notes: tokenData.notes || '',
      isLocked: false
    };
    room.tokens.push(newToken);
    io.in(currentRoom).emit('token_created', newToken);
  });

  // Обновление параметров токена (HP, имя, цвет, размер)
  socket.on('token_update', (tokenData) => {
    const room = getRoom(currentRoom);
    const tokenIndex = room.tokens.findIndex((t) => t.id === tokenData.id);
    if (tokenIndex !== -1) {
      room.tokens[tokenIndex] = { ...room.tokens[tokenIndex], ...tokenData };
      io.in(currentRoom).emit('token_updated', room.tokens[tokenIndex]);
    }
  });

  // Удаление токена
  socket.on('token_delete', (id) => {
    const room = getRoom(currentRoom);
    room.tokens = room.tokens.filter((t) => t.id !== id);
    io.in(currentRoom).emit('token_deleted', id);
  });

  // Обновление карты или сетки
  socket.on('map_update', (mapData) => {
    const room = getRoom(currentRoom);
    room.map = { ...room.map, ...mapData };
    io.in(currentRoom).emit('map_updated', room.map);
  });

  // Лазерная указка / пинг по карте ("посмотрите сюда")
  socket.on('ping_map', ({ x, y, color }) => {
    socket.to(currentRoom).emit('ping_received', { x, y, color: color || '#f59e0b' });
  });

  // Бросок дайсов (d4, d6, d8, d10, d12, d20, d100)
  socket.on('dice_roll', ({ sides = 20, count = 1, modifier = 0, author = 'Игрок' }) => {
    const rolls = [];
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const roll = Math.floor(Math.random() * sides) + 1;
      rolls.push(roll);
      sum += roll;
    }
    const total = sum + modifier;

    const modSign = modifier > 0 ? ` + ${modifier}` : modifier < 0 ? ` - ${Math.abs(modifier)}` : '';
    const rollDetail = count > 1 ? ` (${rolls.join(' + ')})${modSign}` : modifier !== 0 ? `${modSign}` : '';
    const formula = `${count}d${sides}${rollDetail}`;

    const message = {
      id: `roll-${Date.now()}`,
      author,
      text: `🎲 Бросок ${formula}: **${total}**`,
      isCritical: sides === 20 && rolls.includes(20),
      isFumble: sides === 20 && rolls.includes(1),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    const room = getRoom(currentRoom);
    room.messages.push(message);
    if (room.messages.length > 100) room.messages.shift();

    io.in(currentRoom).emit('dice_rolled', message);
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
  });

  // Очистка стола (удаление всех токенов)
  socket.on('tokens_clear', () => {
    const room = getRoom(currentRoom);
    room.tokens = [];
    io.in(currentRoom).emit('tokens_cleared');
  });
});

server.listen(PORT, () => {
  console.log(`===============================================`);
  console.log(`⚔️  D&D Battlemap VTT Server запущен!`);
  console.log(`🌐 Ссылка: http://localhost:${PORT}`);
  console.log(`===============================================`);
});
