// ==========================================================================
// D&D Battlemap VTT - Disk Persistence Manager for Rooms
// ==========================================================================

import fs from 'fs';
import path from 'path';

export class RoomPersistence {
  constructor(storageDir) {
    this.storageDir = storageDir;
    this.saveTimers = new Map();
    if (!fs.existsSync(this.storageDir)) {
      fs.mkdirSync(this.storageDir, { recursive: true });
    }
  }

  getFilePath(roomId) {
    const safeId = String(roomId || 'default').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'default';
    return path.join(this.storageDir, `${safeId}.json`);
  }

  sanitizeForDisk(room) {
    if (!room) return null;
    // Strip volatile live socket references so a server restart never leaves stale locks
    return {
      ...room,
      dmSocketId: null,
      players: [],
      combat: room.combat ? {
        ...room.combat,
        isPaused: false,
        pendingPlacement: null
      } : undefined
    };
  }

  loadAllIntoMap(roomsMap, normalizeRoomFn) {
    if (!fs.existsSync(this.storageDir)) return 0;
    const files = fs.readdirSync(this.storageDir).filter((f) => f.endsWith('.json'));
    let loadedCount = 0;

    for (const file of files) {
      const fullPath = path.join(this.storageDir, file);
      try {
        const raw = fs.readFileSync(fullPath, 'utf8');
        if (!raw.trim()) continue;
        const parsed = JSON.parse(raw);
        const roomId = (parsed.id || path.basename(file, '.json')).trim().toLowerCase();
        const hydrated = normalizeRoomFn ? normalizeRoomFn(roomId, parsed) : parsed;
        roomsMap.set(roomId, hydrated);
        loadedCount++;
      } catch (err) {
        console.warn(`[Persistence] Не удалось загрузить комнату из ${file}:`, err.message);
      }
    }
    return loadedCount;
  }

  scheduleSave(roomId, getRoomFn, delayMs = 350) {
    const cleanId = String(roomId || 'default').trim().toLowerCase();
    if (this.saveTimers.has(cleanId)) {
      clearTimeout(this.saveTimers.get(cleanId));
    }
    const timer = setTimeout(() => {
      this.saveTimers.delete(cleanId);
      const room = getRoomFn(cleanId);
      if (room) {
        this.saveNow(cleanId, room);
      }
    }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    this.saveTimers.set(cleanId, timer);
  }

  saveNow(roomId, room) {
    try {
      const filePath = this.getFilePath(roomId);
      const snapshot = this.sanitizeForDisk(room);
      fs.writeFileSync(filePath, JSON.stringify(snapshot, null, 2), 'utf8');
    } catch (err) {
      console.warn(`[Persistence] Ошибка сохранения комнаты ${roomId}:`, err.message);
    }
  }
}
