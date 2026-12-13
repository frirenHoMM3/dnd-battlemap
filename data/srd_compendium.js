// ==========================================================================
// D&D 5e SRD Compendium Data (Monsters, Spells, Items)
// ==========================================================================

export const SRD_COMPENDIUM = {
  monsters: [
    {
      id: 'srd-goblin',
      name: 'Гоблин',
      type: 'Гуманоид (CR 1/4)',
      ac: 15,
      hp: 7,
      speed: 30,
      dex: 14,
      size: 1,
      color: '#4d7c0f',
      darkvision: 60,
      attacks: 'Ятаган (+4, 1d6+2 руб.) | Короткий лук (+4, 1d6+2 кол.)',
      description: 'Маленький хитрый налётчик. Ловкий побег (бонусное действие: Засада/Отход).'
    },
    {
      id: 'srd-orc',
      name: 'Орк',
      type: 'Гуманоид (CR 1/2)',
      ac: 13,
      hp: 15,
      speed: 30,
      dex: 12,
      size: 1,
      color: '#15803d',
      darkvision: 60,
      attacks: 'Секира (+5, 1d12+3 руб.) | Метательное копьё (+5, 1d6+3)',
      description: 'Агрессивный воин. Способность «Агрессия» (рывок к врагу бонусным действием).'
    },
    {
      id: 'srd-skeleton',
      name: 'Скелет',
      type: 'Нежить (CR 1/4)',
      ac: 13,
      hp: 13,
      speed: 30,
      dex: 14,
      size: 1,
      color: '#94a3b8',
      darkvision: 60,
      attacks: 'Короткий меч (+4, 1d6+2) | Короткий лук (+4, 1d6+2)',
      description: 'Восставшие кости. Уязвимость к дробящему урону, иммунитет к яду.'
    },
    {
      id: 'srd-zombie',
      name: 'Зомби',
      type: 'Нежить (CR 1/4)',
      ac: 8,
      hp: 22,
      speed: 20,
      dex: 6,
      size: 1,
      color: '#65a30d',
      darkvision: 60,
      attacks: 'Размашистый удар (+3, 1d6+1 дроб.)',
      description: 'Стойкость нежити: спасбросок ТЕЛ (Сл 5 + урон), чтобы остаться в 1 HP.'
    },
    {
      id: 'srd-wolf',
      name: 'Волк',
      type: 'Зверь (CR 1/4)',
      ac: 13,
      hp: 11,
      speed: 40,
      dex: 15,
      size: 1,
      color: '#64748b',
      darkvision: 0,
      attacks: 'Укус (+4, 2d4+2 кол., спас. СИЛ 11 или сбит с ног)',
      description: 'Тактика стаи: преимущество на атаку, если союзник рядом с целью.'
    },
    {
      id: 'srd-dire-wolf',
      name: 'Лютоволк',
      type: 'Зверь (CR 1)',
      ac: 14,
      hp: 37,
      speed: 50,
      dex: 15,
      size: 2,
      color: '#475569',
      darkvision: 0,
      attacks: 'Укус (+5, 2d6+3 кол., спас. СИЛ 13 или сбит с ног)',
      description: 'Крупный хищник (2×2 клетки) с Тактикой стаи.'
    },
    {
      id: 'srd-bandit',
      name: 'Бандит',
      type: 'Гуманоид (CR 1/8)',
      ac: 12,
      hp: 11,
      speed: 30,
      dex: 12,
      size: 1,
      color: '#b45309',
      darkvision: 0,
      attacks: 'Ятаган (+3, 1d6+1) | Лёгкий арбалет (+3, 1d8+1)',
      description: 'Разбойник с большой дороги в кожаном доспехе.'
    },
    {
      id: 'srd-cultist',
      name: 'Культист',
      type: 'Гуманоид (CR 1/8)',
      ac: 12,
      hp: 9,
      speed: 30,
      dex: 12,
      size: 1,
      color: '#7c3aed',
      darkvision: 0,
      attacks: 'Ятаган (+3, 1d6+1)',
      description: 'Тёмный фанатик с преимуществом на спасброски от испуга и очарования.'
    },
    {
      id: 'srd-ogre',
      name: 'Огр',
      type: 'Великан (CR 2)',
      ac: 11,
      hp: 59,
      speed: 40,
      dex: 8,
      size: 2,
      color: '#9a3412',
      darkvision: 60,
      attacks: 'Палица (+6, 2d8+4 дроб.) | Метательное копьё (+6, 2d6+4)',
      description: 'Огромный и жестокий громила (2×2 клетки).'
    },
    {
      id: 'srd-mimic',
      name: 'Мимик',
      type: 'Монстр (CR 2)',
      ac: 12,
      hp: 58,
      speed: 15,
      dex: 12,
      size: 1,
      color: '#881337',
      darkvision: 60,
      attacks: 'Ложноножка (+5, 1d8+3 + захват) | Укус (+5, 1d8+3 + 1d8 ксл.)',
      description: 'Коварный перевёртыш. Выглядит как сундук или дверь до самой атаки.'
    },
    {
      id: 'srd-owlbear',
      name: 'Совомедведь',
      type: 'Монстр (CR 3)',
      ac: 13,
      hp: 59,
      speed: 40,
      dex: 12,
      size: 2,
      color: '#78350f',
      darkvision: 60,
      attacks: 'Мультиатака: Клюв (+7, 1d10+5) и Когти (+7, 2d8+5)',
      description: 'Свирепый лесной хищник (2×2 клетки) с острым зрением и слухом.'
    },
    {
      id: 'srd-troll',
      name: 'Тролль',
      type: 'Великан (CR 5)',
      ac: 15,
      hp: 84,
      speed: 30,
      dex: 13,
      size: 2,
      color: '#166534',
      darkvision: 60,
      attacks: 'Мультиатака: Укус (+7, 1d6+4) и 2× Когти (+7, 2d6+4)',
      description: 'Регенерация 10 HP в начале хода, если не получил урон огнём или кислотой.'
    },
    {
      id: 'srd-gargoyle',
      name: 'Горгулья',
      type: 'Элементаль (CR 2)',
      ac: 15,
      hp: 52,
      speed: 30,
      dex: 11,
      size: 1,
      color: '#52525b',
      darkvision: 60,
      attacks: 'Мультиатака: Укус (+4, 1d6+2) и Когти (+4, 1d6+2)',
      description: 'Каменный страж с полётом 60 ft и сопротивлением немагическому оружию.'
    },
    {
      id: 'srd-vampire-spawn',
      name: 'Вампир-отродье',
      type: 'Нежить (CR 5)',
      ac: 15,
      hp: 82,
      speed: 30,
      dex: 16,
      size: 1,
      color: '#991b1b',
      darkvision: 60,
      attacks: 'Когти (+6, 2d4+3) | Укус (+6, 1d6+3 + 2d6 некр., лечение)',
      description: 'Регенерация 10 HP/ход; паучье лазание; уязвимость к солнечному свету.'
    },
    {
      id: 'srd-young-red-dragon',
      name: 'Молодой красный дракон',
      type: 'Дракон (CR 10)',
      ac: 18,
      hp: 178,
      speed: 40,
      dex: 10,
      size: 2,
      color: '#dc2626',
      darkvision: 120,
      attacks: 'Укус (+10, 2d10+6 + 1d6 огня) | Когти (+10, 2d6+6) | Огненное дыхание (16d6, Сл 17 ЛОВ)',
      description: 'Полёт 80 ft, иммунитет к огню, конусное дыхание 30 ft.'
    }
  ],
  spells: [
    {
      id: 'spell-fire-bolt',
      name: 'Огненный снаряд (Fire Bolt)',
      level: 0,
      school: 'Воплощение',
      range: '120 ft',
      aoe: '1 цель',
      dice: '1d10',
      rollLabel: 'Урон огнём (1d10)',
      description: 'Дальнобойная атака заклинанием. Воспламеняет горючие предметы.'
    },
    {
      id: 'spell-eldritch-blast',
      name: 'Мистический заряд (Eldritch Blast)',
      level: 0,
      school: 'Воплощение',
      range: '120 ft',
      aoe: '1 цель',
      dice: '1d10',
      rollLabel: 'Урон силой (1d10)',
      description: 'Луч потрескивающей энергии силового поля устремляется к существу.'
    },
    {
      id: 'spell-magic-missile',
      name: 'Волшебная стрела (Magic Missile)',
      level: 1,
      school: 'Воплощение',
      range: '120 ft',
      aoe: '3 дротика',
      dice: '3d4+3',
      rollLabel: '3 дротика (3d4+3)',
      description: 'Три светящихся дротика попадают в цели автоматически (урон силой).'
    },
    {
      id: 'spell-healing-word',
      name: 'Лечащее слово (Healing Word)',
      level: 1,
      school: 'Воплощение',
      range: '60 ft',
      aoe: '1 союзник (бонус. д.)',
      dice: '1d4+3',
      rollLabel: 'Лечение (1d4+3)',
      description: 'Бонусным действием восстанавливает хиты союзнику на дистанции.'
    },
    {
      id: 'spell-shield',
      name: 'Щит (Shield)',
      level: 1,
      school: 'Ограждение',
      range: 'На себя (реакция)',
      aoe: '+5 КД до след. хода',
      dice: '',
      rollLabel: '',
      description: 'Реакцией даёт +5 к КД против атакующего удара и до начала вашего следующего хода.'
    },
    {
      id: 'spell-bless',
      name: 'Благословение (Bless)',
      level: 1,
      school: 'Очарование (Конц.)',
      range: '30 ft',
      aoe: 'До 3 существ (+1d4)',
      dice: '1d4',
      rollLabel: 'Бонус Bless (1d4)',
      description: 'Цели добавляют +1d4 к броскам атаки и спасброскам на время концентрации.'
    },
    {
      id: 'spell-burning-hands',
      name: 'Огненные руки (Burning Hands)',
      level: 1,
      school: 'Воплощение',
      range: 'На себя',
      aoe: 'Конус 15 ft',
      dice: '3d6',
      rollLabel: 'Урон огнём (3d6, спас. ЛОВ)',
      description: 'Веер пламени. Спасбросок Ловкости делит урон пополам.'
    },
    {
      id: 'spell-misty-step',
      name: 'Туманный шаг (Misty Step)',
      level: 2,
      school: 'Вызов',
      range: '30 ft (бонус. д.)',
      aoe: 'Телепортация',
      dice: '',
      rollLabel: '',
      description: 'Вас окружает серебристый туман и вы телепортируетесь на видимое место до 30 ft.'
    },
    {
      id: 'spell-web',
      name: 'Паутина (Web)',
      level: 2,
      school: 'Вызов (Конц.)',
      range: '60 ft',
      aoe: 'Куб 20 ft',
      dice: '',
      rollLabel: '',
      description: 'Труднопроходимая местность. Спасбросок ЛОВ или существо опутывается липкой паутиной.'
    },
    {
      id: 'spell-hold-person',
      name: 'Удержание личности (Hold Person)',
      level: 2,
      school: 'Очарование (Конц.)',
      range: '60 ft',
      aoe: '1 гуманоид',
      dice: '',
      rollLabel: '',
      description: 'Спасбросок Мудрости или цель парализована (ближние атаки критуют).'
    },
    {
      id: 'spell-fireball',
      name: 'Огненный шар (Fireball)',
      level: 3,
      school: 'Воплощение',
      range: '150 ft',
      aoe: 'Сфера радиусом 20 ft',
      dice: '8d6',
      rollLabel: 'Урон огнём (8d6, спас. ЛОВ)',
      description: 'Яркая вспышка взрывается в сфере 20 ft. Спасбросок Ловкости делит урон пополам.'
    },
    {
      id: 'spell-lightning-bolt',
      name: 'Молния (Lightning Bolt)',
      level: 3,
      school: 'Воплощение',
      range: 'На себя',
      aoe: 'Линия 100×5 ft',
      dice: '8d6',
      rollLabel: 'Урон электричеством (8d6)',
      description: 'Мощный разряд бьёт по прямой линии 100 футов. Спасбросок ЛОВ — половина урона.'
    },
    {
      id: 'spell-counterspell',
      name: 'Контрзаклинание (Counterspell)',
      level: 3,
      school: 'Ограждение',
      range: '60 ft (реакция)',
      aoe: 'Прерывание магии',
      dice: '1d20',
      rollLabel: 'Проверка характеристики',
      description: 'Прерывает сотворение заклинания 3 круга или ниже (выше — проверка Сл 10 + круг).'
    }
  ],
  items: [
    {
      id: 'item-healing-potion',
      name: 'Зелье лечения',
      category: 'Расходник (50 зм)',
      dice: '2d4+2',
      description: 'Действием восстанавливает 2d4+2 хита при выпивании.'
    },
    {
      id: 'item-greater-healing-potion',
      name: 'Зелье высшего лечения',
      category: 'Расходник (150 зм)',
      dice: '4d4+4',
      description: 'Действием восстанавливает 4d4+4 хита при выпивании.'
    },
    {
      id: 'item-torch',
      name: 'Факел',
      category: 'Снаряжение (1 мм)',
      dice: '1d4',
      description: 'Горит 1 час, давая яркий свет в радиусе 20 ft и тусклый ещё на 20 ft.'
    },
    {
      id: 'item-hooded-lantern',
      name: 'Закрытый фонарь',
      category: 'Снаряжение (5 зм)',
      dice: '',
      description: 'Яркий свет 30 ft и тусклый ещё 30 ft (масло горит 6 часов).'
    },
    {
      id: 'item-longsword',
      name: 'Длинный меч',
      category: 'Воинское оружие (15 зм)',
      dice: '1d8',
      description: '1d8 рубящего урона (Универсальное: 1d10 двумя руками).'
    },
    {
      id: 'item-longbow',
      name: 'Длинный лук',
      category: 'Дальнобойное оружие (50 зм)',
      dice: '1d8',
      description: '1d8 колющего урона, дистанция 150/600 ft, боеприпас: стрелы.'
    },
    {
      id: 'item-plate',
      name: 'Латы (Plate Armor)',
      category: 'Тяжёлый доспех (1500 зм)',
      dice: '',
      description: 'Базовый КД 18. Требует СИЛ 15, помеха на Скрытность.'
    },
    {
      id: 'item-shield',
      name: 'Щит',
      category: 'Защита (10 зм)',
      dice: '',
      description: 'Увеличивает КД на +2 пока удерживается в руке.'
    },
    {
      id: 'item-thieves-tools',
      name: 'Воровские инструменты',
      category: 'Инструменты (25 зм)',
      dice: '1d20',
      description: 'Отмычки и зеркальце для обезвреживания ловушек и взлома замков.'
    },
    {
      id: 'item-rope',
      name: 'Пеньковая верёвка (50 ft)',
      category: 'Снаряжение (1 зм)',
      dice: '',
      description: 'Прочная верёвка длиной 50 футов (10 клеток), 2 HP, рвётся при СИЛ Сл 17.'
    }
  ]
};
