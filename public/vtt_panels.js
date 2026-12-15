// ==========================================================================
// D&D Battlemap VTT - Scenes, Interactive Sheet Rolls, Journal, SRD & Jukebox
// ==========================================================================

(function (window) {
  'use strict';

  const panelState = {
    scenes: [],
    activeSceneId: 'scene-1',
    partySceneId: 'scene-1',
    dmPreviewSceneId: 'scene-1',
    journal: [],
    compendium: { monsters: [], spells: [], items: [] },
    compCategory: 'monsters',
    compQuery: '',
    jukebox: {
      isPlaying: false,
      trackId: 'dungeon',
      trackTitle: '🏰 Подземелье',
      customUrl: '',
      volume: 0.45,
      loop: true
    },
    localVolume: 0.45,
    localMuted: false
  };

  function getRoomId() {
    return (typeof state !== 'undefined' && (state.roomId || state.room)) || 'default';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ==========================================================================
  // 1. Менеджер Сцен / Страниц (Page Toolbar)
  // ==========================================================================

  function renderScenes() {
    const list = document.getElementById('scenes-list');
    if (!list) return;
    list.innerHTML = '';

    const isDm = typeof state === 'undefined' || state.userRole === 'dm';
    const currentViewId = isDm
      ? (panelState.dmPreviewSceneId || panelState.activeSceneId)
      : (panelState.partySceneId || panelState.activeSceneId);

    (panelState.scenes || []).forEach((sc) => {
      const isViewing = sc.id === currentViewId;
      const isPartyHere = sc.id === (panelState.partySceneId || panelState.activeSceneId);
      const card = document.createElement('div');
      card.className = `scene-card ${isViewing ? 'active' : ''}`;
      card.innerHTML = `
        <div class="scene-card-top">
          <span class="scene-card-name" title="${escapeHtml(sc.name)}">${escapeHtml(sc.name)}</span>
        </div>
        <div class="scene-badges-row">
          ${isViewing ? '<span class="scene-ribbon">👁️ Вы здесь</span>' : ''}
          ${isPartyHere ? '<span class="scene-ribbon scene-ribbon-party">⚔️ Игроки здесь</span>' : ''}
          ${!isViewing && !isPartyHere ? '<span class="journal-item-meta">Клик — открыть только для DM</span>' : ''}
        </div>
        ${isDm ? `
          <div class="scene-card-actions">
            ${!isPartyHere ? '<button type="button" class="scene-mini-btn scene-deploy-btn" data-action="deploy" title="Перенести игроков на эту сцену">🚀</button>' : ''}
            <button type="button" class="scene-mini-btn" data-action="rename" title="Переименовать">✏️</button>
            ${!isPartyHere && panelState.scenes.length > 1 ? '<button type="button" class="scene-mini-btn" data-action="delete" title="Удалить">🗑️</button>' : ''}
          </div>
        ` : ''}
      `;

      card.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('[data-action]');
        if (actionBtn) {
          e.stopPropagation();
          const act = actionBtn.dataset.action;
          if (act === 'deploy') {
            if (window.socket) {
              window.socket.emit('scene_deploy_party', { roomId: getRoomId(), sceneId: sc.id });
            }
          } else if (act === 'rename') {
            const nextName = window.prompt('Новое название сцены:', sc.name);
            if (nextName && nextName.trim() && window.socket) {
              window.socket.emit('scene_rename', { roomId: getRoomId(), sceneId: sc.id, name: nextName.trim() });
            }
          } else if (act === 'delete') {
            if (window.socket) {
              window.socket.emit('scene_delete', { roomId: getRoomId(), sceneId: sc.id });
            }
          }
          return;
        }

        if (!isDm) {
          if (typeof showToast === 'function') showToast('Переключать сцены может только Мастер!', 'warning');
          return;
        }
        if (!isViewing && window.socket) {
          window.socket.emit('scene_switch', { roomId: getRoomId(), sceneId: sc.id });
        }
      });

      list.appendChild(card);
    });
  }

  function setupScenesControls() {
    const drawer = document.getElementById('scenes-drawer');
    const btnToggle = document.getElementById('btn-scenes-drawer');
    const btnClose = document.getElementById('btn-scenes-close');
    const btnNew = document.getElementById('btn-scene-new');
    const btnClone = document.getElementById('btn-scene-clone');

    if (btnToggle && drawer) {
      btnToggle.addEventListener('click', () => {
        drawer.classList.toggle('hidden');
        renderScenes();
      });
    }
    if (btnClose && drawer) {
      btnClose.addEventListener('click', () => drawer.classList.add('hidden'));
    }
    if (btnNew) {
      btnNew.addEventListener('click', () => {
        const defaultName = `Сцена ${(panelState.scenes?.length || 1) + 1}`;
        const name = window.prompt('Название новой сцены:', defaultName);
        if (!name || !name.trim()) return;
        if (window.socket) {
          window.socket.emit('scene_create', {
            roomId: getRoomId(),
            name: name.trim(),
            cloneCurrent: false
          });
        }
      });
    }
    if (btnClone) {
      btnClone.addEventListener('click', () => {
        const active = panelState.scenes.find((s) => s.id === panelState.activeSceneId);
        const name = `${active?.name || 'Сцена'} (копия)`;
        if (window.socket) {
          window.socket.emit('scene_create', {
            roomId: getRoomId(),
            name,
            cloneCurrent: true
          });
        }
      });
    }
  }

  // ==========================================================================
  // 2. Интерактивные Броски из Листа Персонажа
  // ==========================================================================

  const STAT_LABELS = {
    str: 'Сила (СИЛ)',
    dex: 'Ловкость (ЛОВ)',
    con: 'Телосложение (ТЕЛ)',
    int: 'Интеллект (ИНТ)',
    wis: 'Мудрость (МДР)',
    cha: 'Харизма (ХАР)'
  };

  function renderInteractiveAttacks() {
    const container = document.getElementById('cs-interactive-attacks');
    const textarea = document.getElementById('cs-attacks');
    if (!container || !textarea) return;

    const lines = textarea.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    container.innerHTML = '';

    lines.forEach((line) => {
      const row = document.createElement('div');
      row.className = 'cs-attack-row';

      const namePart = line.split('(')[0].trim() || line.slice(0, 28);
      const atkMatch = line.match(/([+-]\d+)\s*(?:к атаке|атак|hit|to hit)/i) || line.match(/\(([+-]\d+)/);
      const dmgMatch = line.match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)/i);

      const title = document.createElement('span');
      title.className = 'cs-attack-name';
      title.textContent = namePart;
      title.title = line;
      row.appendChild(title);

      const btns = document.createElement('div');
      btns.className = 'cs-attack-btns';

      if (atkMatch) {
        const atkMod = parseInt(atkMatch[1], 10) || 0;
        const atkBtn = document.createElement('button');
        atkBtn.type = 'button';
        atkBtn.className = 'btn-primary-sm';
        atkBtn.textContent = `🎯 Атака ${atkMod >= 0 ? '+' : ''}${atkMod}`;
        atkBtn.addEventListener('click', () => {
          const author = document.getElementById('cs-name')?.value.trim() || state?.playerName || 'Герой';
          if (window.socket) {
            window.socket.emit('dice_roll', {
              sides: 20,
              count: 1,
              modifier: atkMod,
              author,
              notes: `Атака: ${namePart}`
            });
            if (typeof showCharNotification === 'function') {
              showCharNotification('success', `🎲 Бросок атаки "${namePart}" отправлен в чат!`);
            }
          }
        });
        btns.appendChild(atkBtn);
      }

      if (dmgMatch) {
        const formula = dmgMatch[1].replace(/\s+/g, '');
        const dmgBtn = document.createElement('button');
        dmgBtn.type = 'button';
        dmgBtn.className = 'btn-secondary-sm';
        dmgBtn.textContent = `💥 ${formula}`;
        dmgBtn.addEventListener('click', () => {
          const author = document.getElementById('cs-name')?.value.trim() || state?.playerName || 'Герой';
          if (window.socket) {
            window.socket.emit('dice_roll', {
              formula,
              author,
              notes: `Урон: ${namePart}`
            });
            if (typeof showCharNotification === 'function') {
              showCharNotification('success', `💥 Бросок урона (${formula}) отправлен в чат!`);
            }
          }
        });
        btns.appendChild(dmgBtn);
      }

      row.appendChild(btns);
      container.appendChild(row);
    });
  }

  function setupInteractiveCharacterRolls() {
    document.querySelectorAll('.stat-roll-btn[data-roll-stat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const statKey = btn.dataset.rollStat;
        const input = document.getElementById(`cs-stat-${statKey}`);
        const score = parseInt(input?.value, 10) || 10;
        const mod = Math.floor((score - 10) / 2);
        const author = document.getElementById('cs-name')?.value.trim() || state?.playerName || 'Герой';
        if (window.socket) {
          window.socket.emit('dice_roll', {
            sides: 20,
            count: 1,
            modifier: mod,
            author,
            notes: `Проверка: ${STAT_LABELS[statKey] || statKey.toUpperCase()}`
          });
          if (typeof showCharNotification === 'function') {
            showCharNotification('success', `🎲 Бросок "${STAT_LABELS[statKey]}" отправлен в чат!`);
          }
        }
      });
    });

    const initBtn = document.getElementById('btn-cs-roll-init');
    if (initBtn) {
      initBtn.addEventListener('click', () => {
        const dex = parseInt(document.getElementById('cs-stat-dex')?.value, 10) || 10;
        const mod = Math.floor((dex - 10) / 2);
        const author = document.getElementById('cs-name')?.value.trim() || state?.playerName || 'Герой';
        if (window.socket) {
          window.socket.emit('dice_roll', {
            sides: 20,
            count: 1,
            modifier: mod,
            author,
            notes: 'Инициатива'
          });
          if (typeof showCharNotification === 'function') {
            showCharNotification('success', '⚡ Бросок инициативы отправлен в чат!');
          }
        }
      });
    }

    const attacksTextarea = document.getElementById('cs-attacks');
    if (attacksTextarea) {
      attacksTextarea.addEventListener('input', renderInteractiveAttacks);
    }
    renderInteractiveAttacks();
  }

  // ==========================================================================
  // 3. Журнал и Раздаточные Материалы (Journal & Handouts)
  // ==========================================================================

  function openHandoutViewer(entry) {
    const modal = document.getElementById('modal-handout-viewer');
    const titleEl = document.getElementById('handout-viewer-title');
    const imgEl = document.getElementById('handout-viewer-img');
    const contentEl = document.getElementById('handout-viewer-content');
    if (!modal || !entry) return;

    if (titleEl) titleEl.textContent = `📜 ${entry.title || 'Раздаточный материал'}`;
    if (contentEl) contentEl.textContent = entry.content || '';
    if (imgEl) {
      if (entry.imageUrl) {
        imgEl.src = entry.imageUrl;
        imgEl.classList.remove('hidden');
      } else {
        imgEl.src = '';
        imgEl.classList.add('hidden');
      }
    }
    modal.classList.add('open');
  }

  function renderJournal() {
    const list = document.getElementById('journal-list');
    if (!list) return;
    list.innerHTML = '';

    const isDm = typeof state === 'undefined' || state.userRole === 'dm';
    const items = (panelState.journal || []).filter((j) => isDm || j.visibleToPlayers);

    if (items.length === 0) {
      list.innerHTML = '<div class="journal-item-meta">Заметок пока нет.</div>';
      return;
    }

    items.forEach((entry) => {
      const card = document.createElement('div');
      card.className = 'journal-item';
      card.innerHTML = `
        <div class="journal-item-head">
          <span class="journal-item-title">${escapeHtml(entry.title)}</span>
          <span class="badge-count">${entry.visibleToPlayers ? '👁️ Видно' : '🔒 Скрыто'}</span>
        </div>
        <div class="journal-item-meta">${escapeHtml((entry.content || '').slice(0, 90))}${(entry.content || '').length > 90 ? '…' : ''}</div>
        <div class="journal-item-actions">
          <button type="button" class="btn-secondary-sm" data-j-act="view">📖 Открыть</button>
          ${isDm ? '<button type="button" class="btn-primary-sm" data-j-act="show">📢 Показать всем</button>' : ''}
          ${isDm ? '<button type="button" class="btn-secondary-sm" data-j-act="edit">✏️</button>' : ''}
          ${isDm ? '<button type="button" class="btn-secondary-sm danger-text" data-j-act="del">🗑️</button>' : ''}
        </div>
      `;

      card.querySelectorAll('[data-j-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.jAct;
          if (act === 'view') {
            openHandoutViewer(entry);
          } else if (act === 'show' && window.socket) {
            window.socket.emit('journal_show_handout', { roomId: getRoomId(), id: entry.id });
          } else if (act === 'edit') {
            document.getElementById('journal-edit-id').value = entry.id;
            document.getElementById('journal-title-input').value = entry.title || '';
            document.getElementById('journal-content-input').value = entry.content || '';
            document.getElementById('journal-img-input').value = entry.imageUrl || '';
            document.getElementById('journal-visible-check').checked = !!entry.visibleToPlayers;
            document.getElementById('journal-editor-heading').textContent = 'Редактировать заметку';
            document.getElementById('journal-editor-card').classList.remove('hidden');
          } else if (act === 'del' && window.socket) {
            window.socket.emit('journal_delete', { roomId: getRoomId(), id: entry.id });
          }
        });
      });

      list.appendChild(card);
    });
  }

  function setupJournalControls() {
    const btnNew = document.getElementById('btn-journal-new');
    const btnCancel = document.getElementById('btn-journal-cancel');
    const btnSave = document.getElementById('btn-journal-save');
    const editor = document.getElementById('journal-editor-card');

    if (btnNew && editor) {
      btnNew.addEventListener('click', () => {
        document.getElementById('journal-edit-id').value = '';
        document.getElementById('journal-title-input').value = '';
        document.getElementById('journal-content-input').value = '';
        document.getElementById('journal-img-input').value = '';
        document.getElementById('journal-visible-check').checked = true;
        document.getElementById('journal-editor-heading').textContent = 'Новая заметка';
        editor.classList.remove('hidden');
      });
    }
    if (btnCancel && editor) {
      btnCancel.addEventListener('click', () => editor.classList.add('hidden'));
    }
    if (btnSave && editor) {
      btnSave.addEventListener('click', () => {
        const id = document.getElementById('journal-edit-id').value.trim();
        const title = document.getElementById('journal-title-input').value.trim() || 'Заметка';
        const content = document.getElementById('journal-content-input').value.trim();
        const imageUrl = document.getElementById('journal-img-input').value.trim();
        const visibleToPlayers = document.getElementById('journal-visible-check').checked;
        if (window.socket) {
          window.socket.emit('journal_save', {
            roomId: getRoomId(),
            id: id || undefined,
            title,
            content,
            imageUrl,
            visibleToPlayers,
            author: state?.playerName || 'Мастер'
          });
        }
        editor.classList.add('hidden');
      });
    }
  }

  // ==========================================================================
  // 4. Компендиум D&D 5e SRD (Монстры, Заклинания, Предметы)
  // ==========================================================================

  function renderCompendium() {
    const list = document.getElementById('compendium-list');
    if (!list) return;
    list.innerHTML = '';

    const q = panelState.compQuery.trim().toLowerCase();
    const items = panelState.compendium[panelState.compCategory] || [];
    const filtered = items.filter((it) => {
      if (!q) return true;
      return `${it.name} ${it.type || ''} ${it.school || ''} ${it.category || ''} ${it.description || ''}`
        .toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      list.innerHTML = '<div class="comp-card-desc">Ничего не найдено по запросу.</div>';
      return;
    }

    const isDm = typeof state === 'undefined' || state.userRole === 'dm';
    filtered.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'compendium-card';

      if (panelState.compCategory === 'monsters') {
        card.innerHTML = `
          <div class="comp-card-head">
            <span class="comp-card-title">${escapeHtml(item.name)}</span>
            <span class="badge-count">AC ${item.ac} • ${item.hp} HP</span>
          </div>
          <div class="comp-card-sub">${escapeHtml(item.type)} • Скор. ${item.speed} ft • Размер ${item.size}×${item.size}</div>
          <div class="comp-card-desc">${escapeHtml(item.attacks)}</div>
          <div class="comp-card-actions">
            ${isDm ? '<button type="button" class="btn-primary-sm" data-comp-act="spawn">➕ На карту</button>' : ''}
            <button type="button" class="btn-secondary-sm" data-comp-act="chat">💬 В чат</button>
          </div>
        `;
      } else if (panelState.compCategory === 'spells') {
        card.innerHTML = `
          <div class="comp-card-head">
            <span class="comp-card-title">${escapeHtml(item.name)}</span>
            <span class="badge-count">${item.level === 0 ? 'Заговор' : `${item.level} кр.`}</span>
          </div>
          <div class="comp-card-sub">${escapeHtml(item.school)} • ${escapeHtml(item.range)} • ${escapeHtml(item.aoe)}</div>
          <div class="comp-card-desc">${escapeHtml(item.description)}</div>
          <div class="comp-card-actions">
            ${item.dice ? `<button type="button" class="btn-primary-sm" data-comp-act="roll">🎲 ${escapeHtml(item.dice)}</button>` : ''}
            <button type="button" class="btn-secondary-sm" data-comp-act="chat">💬 В чат</button>
          </div>
        `;
      } else {
        card.innerHTML = `
          <div class="comp-card-head">
            <span class="comp-card-title">${escapeHtml(item.name)}</span>
            <span class="badge-count">${escapeHtml(item.category)}</span>
          </div>
          <div class="comp-card-desc">${escapeHtml(item.description)}</div>
          <div class="comp-card-actions">
            ${item.dice ? `<button type="button" class="btn-primary-sm" data-comp-act="roll">🎲 ${escapeHtml(item.dice)}</button>` : ''}
            <button type="button" class="btn-secondary-sm" data-comp-act="chat">💬 В чат</button>
          </div>
        `;
      }

      card.querySelectorAll('[data-comp-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const act = btn.dataset.compAct;
          const author = state?.playerName || 'Игрок';
          if (act === 'spawn' && window.socket) {
            const vp = document.getElementById('viewport');
            const gs = state?.map?.gridSize || 50;
            let cx = 300;
            let cy = 300;
            if (vp && typeof screenToWorld === 'function' && typeof snapToGridPoint === 'function') {
              const wc = screenToWorld(vp.clientWidth / 2, vp.clientHeight / 2);
              const sn = snapToGridPoint(wc.x, wc.y);
              cx = sn.x;
              cy = sn.y;
            } else {
              cx = Math.round(cx / gs) * gs;
              cy = Math.round(cy / gs) * gs;
            }
            window.socket.emit('token_create', {
              name: item.name,
              hp: item.hp,
              maxHp: item.hp,
              size: item.size || 1,
              color: item.color || '#dc2626',
              notes: `AC ${item.ac}`,
              speed: item.speed || 30,
              dex: item.dex || 10,
              darkvision: item.darkvision !== undefined ? item.darkvision : 60,
              isPlayerToken: false,
              x: cx,
              y: cy
            });
            if (typeof showToast === 'function') showToast(`👾 ${item.name} добавлен на карту!`, 'success');
          } else if (act === 'roll' && item.dice && window.socket) {
            window.socket.emit('dice_roll', {
              formula: item.dice,
              author,
              notes: item.name
            });
          } else if (act === 'chat' && window.socket) {
            const detail = item.attacks || item.description || '';
            window.socket.emit('chat_send', {
              author,
              text: `📖 **${item.name}** — ${detail}`
            });
          }
        });
      });

      list.appendChild(card);
    });
  }

  function setupCompendiumControls() {
    const searchInput = document.getElementById('compendium-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        panelState.compQuery = e.target.value;
        renderCompendium();
      });
    }

    document.querySelectorAll('.comp-filter-btn[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        panelState.compCategory = btn.dataset.cat;
        document.querySelectorAll('.comp-filter-btn[data-cat]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderCompendium();
      });
    });

    fetch('/api/compendium')
      .then((r) => r.json())
      .then((res) => {
        if (res && res.ok && res.compendium) {
          panelState.compendium = res.compendium;
          renderCompendium();
        }
      })
      .catch(() => {});
  }

  // ==========================================================================
  // 5. Музыкальный Проигрыватель (Jukebox: Web Audio Synthesizer + Custom URL)
  // ==========================================================================

  const BUILTIN_TRACKS = [
    { id: 'dungeon', title: '🏰 Подземелье (Мрачный эмбиент)', desc: 'Глубокий гул и эхо каменных сводов' },
    { id: 'combat', title: '⚔️ Эпический бой', desc: 'Напряжённый боевой ритм и барабаны' },
    { id: 'tavern', title: '🍺 Таверна «У очага»', desc: 'Тёплая лютня и уютная атмосфера' },
    { id: 'forest', title: '🌲 Ночной лес', desc: 'Мягкий ветер и таинственные переливы' },
    { id: 'storm', title: '⛈️ Гроза в пустошах', desc: 'Шум дождя и далёкие раскаты грома' }
  ];

  const audioEngine = {
    ctx: null,
    masterGain: null,
    timer: null,
    nodes: [],
    htmlAudio: null,
    activeTrackId: null
  };

  function ensureAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioEngine.ctx) {
      audioEngine.ctx = new AudioCtx();
      audioEngine.masterGain = audioEngine.ctx.createGain();
      audioEngine.masterGain.connect(audioEngine.ctx.destination);
    }
    if (audioEngine.ctx.state === 'suspended') {
      audioEngine.ctx.resume().catch(() => {});
    }
    applyEffectiveVolume();
    return audioEngine.ctx;
  }

  function applyEffectiveVolume() {
    const vol = panelState.localMuted ? 0 : Math.max(0, Math.min(1, panelState.localVolume * (panelState.jukebox.volume ?? 0.5) * 1.6));
    if (audioEngine.masterGain && audioEngine.ctx) {
      audioEngine.masterGain.gain.setTargetAtTime(vol * 0.28, audioEngine.ctx.currentTime, 0.05);
    }
    if (audioEngine.htmlAudio) {
      audioEngine.htmlAudio.volume = Math.min(1, vol);
    }
  }

  function stopAudioPlayback() {
    if (audioEngine.timer) {
      clearInterval(audioEngine.timer);
      audioEngine.timer = null;
    }
    audioEngine.nodes.forEach((n) => {
      try { n.stop?.(); } catch (e) {}
      try { n.disconnect?.(); } catch (e) {}
    });
    audioEngine.nodes = [];
    if (audioEngine.htmlAudio) {
      try {
        audioEngine.htmlAudio.pause();
        audioEngine.htmlAudio.src = '';
      } catch (e) {}
    }
    audioEngine.activeTrackId = null;
  }

  function startProceduralTrack(trackId) {
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const addOsc = (freq, type, gainVal) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.value = gainVal;
      osc.connect(g);
      g.connect(audioEngine.masterGain);
      osc.start();
      audioEngine.nodes.push(osc, g);
      return { osc, g };
    };

    const playNote = (freq, duration, type = 'triangle', vol = 0.25) => {
      if (!audioEngine.ctx || audioEngine.ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.001, now);
      g.gain.exponentialRampToValueAtTime(vol, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(g);
      g.connect(audioEngine.masterGain);
      osc.start(now);
      osc.stop(now + duration + 0.05);
    };

    if (trackId === 'dungeon') {
      addOsc(55, 'sine', 0.5);
      addOsc(82.41, 'triangle', 0.18);
      const notes = [110, 130.81, 146.83, 164.81, 123.47];
      audioEngine.timer = setInterval(() => {
        const f = notes[Math.floor(Math.random() * notes.length)];
        playNote(f, 2.4, 'sine', 0.22);
      }, 2600);
    } else if (trackId === 'combat') {
      addOsc(73.42, 'sawtooth', 0.14);
      let beat = 0;
      const scale = [146.83, 174.61, 196.0, 220.0, 233.08, 293.66];
      audioEngine.timer = setInterval(() => {
        playNote(beat % 2 === 0 ? 65 : 85, 0.22, 'triangle', 0.45);
        if (beat % 2 === 0) {
          playNote(scale[beat % scale.length], 0.35, 'sawtooth', 0.18);
        }
        beat++;
      }, 360);
    } else if (trackId === 'tavern') {
      const chords = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
      let step = 0;
      audioEngine.timer = setInterval(() => {
        playNote(chords[step % chords.length], 0.55, 'triangle', 0.26);
        if (step % 4 === 0) playNote(130.81, 1.2, 'sine', 0.28);
        step++;
      }, 480);
    } else if (trackId === 'forest') {
      addOsc(98, 'sine', 0.22);
      const chimes = [392, 440, 523.25, 587.33, 659.25];
      audioEngine.timer = setInterval(() => {
        const f = chimes[Math.floor(Math.random() * chimes.length)];
        playNote(f, 1.8, 'sine', 0.16);
      }, 1900);
    } else if (trackId === 'storm') {
      // Filtered noise rain
      const bufferSize = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 650;
      const g = ctx.createGain();
      g.gain.value = 0.28;
      noise.connect(filter);
      filter.connect(g);
      g.connect(audioEngine.masterGain);
      noise.start();
      audioEngine.nodes.push(noise, filter, g);
      audioEngine.timer = setInterval(() => {
        if (Math.random() < 0.35) playNote(45, 2.2, 'triangle', 0.45);
      }, 3500);
    }
  }

  function applyJukeboxState(jb) {
    if (!jb) return;
    panelState.jukebox = { ...panelState.jukebox, ...jb };

    const badge = document.getElementById('jukebox-status-badge');
    if (badge) {
      badge.textContent = panelState.jukebox.isPlaying ? `▶ ${panelState.jukebox.trackTitle || 'Играет'}` : 'Пауза';
    }

    if (!panelState.jukebox.isPlaying) {
      stopAudioPlayback();
    } else {
      const targetKey = panelState.jukebox.trackId === 'custom'
        ? `custom:${panelState.jukebox.customUrl}`
        : panelState.jukebox.trackId;
      if (audioEngine.activeTrackId !== targetKey) {
        stopAudioPlayback();
        audioEngine.activeTrackId = targetKey;
        if (panelState.jukebox.trackId === 'custom' && panelState.jukebox.customUrl) {
          if (!audioEngine.htmlAudio) audioEngine.htmlAudio = new Audio();
          audioEngine.htmlAudio.src = panelState.jukebox.customUrl;
          audioEngine.htmlAudio.loop = panelState.jukebox.loop !== false;
          applyEffectiveVolume();
          audioEngine.htmlAudio.play().catch(() => {});
        } else {
          startProceduralTrack(panelState.jukebox.trackId);
        }
      } else {
        applyEffectiveVolume();
      }
    }

    renderJukeboxTracks();
  }

  function renderJukeboxTracks() {
    const list = document.getElementById('jukebox-tracks-list');
    if (!list) return;
    list.innerHTML = '';

    const isDm = typeof state === 'undefined' || state.userRole === 'dm';
    BUILTIN_TRACKS.forEach((tr) => {
      const isPlayingThis = panelState.jukebox.isPlaying && panelState.jukebox.trackId === tr.id;
      const card = document.createElement('div');
      card.className = `jukebox-track-card ${isPlayingThis ? 'playing' : ''}`;
      card.innerHTML = `
        <div class="jukebox-track-row">
          <div>
            <div class="journal-item-title">${escapeHtml(tr.title)}</div>
            <div class="journal-item-meta">${escapeHtml(tr.desc)}</div>
          </div>
          ${isDm ? `<button type="button" class="${isPlayingThis ? 'btn-secondary-sm' : 'btn-primary-sm'}">${isPlayingThis ? '⏸' : '▶'}</button>` : ''}
        </div>
      `;

      const btn = card.querySelector('button');
      if (btn) {
        btn.addEventListener('click', () => {
          ensureAudioContext();
          if (window.socket) {
            window.socket.emit('jukebox_update', {
              roomId: getRoomId(),
              isPlaying: !isPlayingThis,
              trackId: tr.id,
              trackTitle: tr.title,
              customUrl: ''
            });
          }
        });
      }
      list.appendChild(card);
    });
  }

  function setupJukeboxControls() {
    const btnPlayUrl = document.getElementById('btn-jukebox-play-url');
    const btnStop = document.getElementById('btn-jukebox-stop');
    const btnMute = document.getElementById('btn-jukebox-mute');
    const volSlider = document.getElementById('jukebox-local-volume');

    if (btnPlayUrl) {
      btnPlayUrl.addEventListener('click', () => {
        const url = document.getElementById('jukebox-custom-url')?.value.trim();
        if (!url) return;
        ensureAudioContext();
        if (window.socket) {
          window.socket.emit('jukebox_update', {
            roomId: getRoomId(),
            isPlaying: true,
            trackId: 'custom',
            trackTitle: 'Свой трек',
            customUrl: url
          });
        }
      });
    }

    if (btnStop) {
      btnStop.addEventListener('click', () => {
        if (window.socket) {
          window.socket.emit('jukebox_update', {
            roomId: getRoomId(),
            isPlaying: false
          });
        }
      });
    }

    if (btnMute) {
      btnMute.addEventListener('click', () => {
        panelState.localMuted = !panelState.localMuted;
        btnMute.textContent = panelState.localMuted ? '🔊 Включить у себя' : '🔇 Заглушить у себя';
        applyEffectiveVolume();
      });
    }

    if (volSlider) {
      volSlider.addEventListener('input', (e) => {
        panelState.localVolume = (parseInt(e.target.value, 10) || 0) / 100;
        applyEffectiveVolume();
      });
    }

    // Resume AudioContext on first user interaction if track is already playing
    window.addEventListener('pointerdown', () => {
      if (panelState.jukebox.isPlaying && panelState.jukebox.trackId !== 'custom') {
        ensureAudioContext();
      }
    }, { once: true });

    renderJukeboxTracks();
  }

  // ==========================================================================
  // Инициализация и Socket-синхронизация
  // ==========================================================================

  function syncFromState(roomData) {
    if (!roomData) return;
    if (Array.isArray(roomData.scenes)) {
      panelState.scenes = roomData.scenes;
      if (roomData.viewingSceneId || roomData.activeSceneId) {
        panelState.activeSceneId = roomData.viewingSceneId || roomData.activeSceneId;
      }
      if (roomData.partySceneId) panelState.partySceneId = roomData.partySceneId;
      if (roomData.dmPreviewSceneId) panelState.dmPreviewSceneId = roomData.dmPreviewSceneId;
      renderScenes();
    }
    if (Array.isArray(roomData.journal)) {
      panelState.journal = roomData.journal;
      renderJournal();
    }
    if (roomData.jukebox) {
      applyJukeboxState(roomData.jukebox);
    }
  }

  function init() {
    setupScenesControls();
    setupInteractiveCharacterRolls();
    setupJournalControls();
    setupCompendiumControls();
    setupJukeboxControls();

    const btnDeployParty = document.getElementById('btn-scene-deploy-party');
    if (btnDeployParty) {
      btnDeployParty.addEventListener('click', () => {
        if (!window.socket) return;
        const targetId = panelState.dmPreviewSceneId || panelState.activeSceneId;
        window.socket.emit('scene_deploy_party', { roomId: getRoomId(), sceneId: targetId });
      });
    }

    if (window.socket) {
      window.socket.on('init_state', syncFromState);
      window.socket.on('scene_list_updated', ({ scenes, activeSceneId, partySceneId, dmPreviewSceneId }) => {
        if (Array.isArray(scenes)) panelState.scenes = scenes;
        if (activeSceneId) panelState.activeSceneId = activeSceneId;
        if (partySceneId) panelState.partySceneId = partySceneId;
        if (dmPreviewSceneId) panelState.dmPreviewSceneId = dmPreviewSceneId;
        renderScenes();
      });
      window.socket.on('scene_switched', ({ activeSceneId, viewingSceneId, partySceneId, dmPreviewSceneId, scenes }) => {
        if (Array.isArray(scenes)) panelState.scenes = scenes;
        if (viewingSceneId || activeSceneId) panelState.activeSceneId = viewingSceneId || activeSceneId;
        if (partySceneId) panelState.partySceneId = partySceneId;
        if (dmPreviewSceneId) panelState.dmPreviewSceneId = dmPreviewSceneId;
        if (window.VttLighting) window.VttLighting.resetExploredMemory();
        renderScenes();
      });
      window.socket.on('journal_updated', (journal) => {
        panelState.journal = Array.isArray(journal) ? journal : [];
        renderJournal();
      });
      window.socket.on('journal_handout_shown', (entry) => {
        openHandoutViewer(entry);
      });
      window.socket.on('jukebox_updated', applyJukeboxState);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.VttPanels = {
    state: panelState,
    syncFromState,
    renderScenes,
    renderJournal,
    renderCompendium,
    renderInteractiveAttacks
  };
})(window);
