(function () {
  "use strict";

  const D = window.GAME_DATA;
  // รหัสลับผู้พัฒนา (สามารถเปลี่ยนได้ตรงนี้ — ในเกมออนไลน์จริงต้องตรวจสอบสิทธิ์และคำนวณรางวัลผ่าน Backend API / Database เสมอ)
  const DEV_PASSCODE = "DEV2026";

  const EQUIP_SLOTS = ["weapon", "armor", "boots", "ring", "ring2"];
  const STAT_KEYS = ["str", "agi", "dex", "int", "luk"];

  // =========================================================================
  // 1. Web Audio Synthesizer (Zero External Assets)
  // =========================================================================
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.enabled = true;
    }
    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }
    tone(freq, dur, type, vol, slideTo) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || "triangle";
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + dur);
      gain.gain.setValueAtTime(Math.max(0.001, vol || 0.08), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
    play(kind) {
      if (!this.enabled) return;
      if (kind === "hit") this.tone(240, 0.07, "triangle", 0.06, 110);
      else if (kind === "crit") {
        this.tone(540, 0.09, "sawtooth", 0.08, 220);
        setTimeout(() => this.tone(860, 0.11, "sine", 0.07, 420), 25);
      } else if (kind === "miss") this.tone(170, 0.08, "sine", 0.04, 120);
      else if (kind === "skill") {
        this.tone(420, 0.14, "sawtooth", 0.07, 760);
        setTimeout(() => this.tone(660, 0.16, "triangle", 0.06, 320), 40);
      } else if (kind === "potion") {
        this.tone(520, 0.12, "sine", 0.07, 880);
      } else if (kind === "coin") {
        this.tone(980, 0.06, "sine", 0.05, 1320);
      } else if (kind === "loot") {
        this.tone(660, 0.09, "triangle", 0.07, 990);
        setTimeout(() => this.tone(1120, 0.14, "sine", 0.06, 1380), 60);
      } else if (kind === "levelUp") {
        [523, 659, 784, 1046].forEach((f, idx) => {
          setTimeout(() => this.tone(f, 0.16, "triangle", 0.08), idx * 75);
        });
      } else if (kind === "refineSuccess") {
        [440, 660, 880, 1175].forEach((f, idx) => {
          setTimeout(() => this.tone(f, 0.14, "sine", 0.08), idx * 55);
        });
      } else if (kind === "refineFail") {
        this.tone(240, 0.22, "sawtooth", 0.08, 120);
      } else if (kind === "refineBreak") {
        this.tone(160, 0.35, "sawtooth", 0.11, 55);
      } else if (kind === "boss") {
        this.tone(110, 0.32, "sawtooth", 0.09, 72);
      }
    }
  }

  const audio = new SoundEngine();

  // =========================================================================
  // 2. State Creation & Persistence
  // =========================================================================
  function uid() {
    return "eq_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function createEquipmentItem(templateId, rarityId, refineLevel) {
    const tpl = D.EQUIPMENT_TEMPLATES[templateId] || D.EQUIPMENT_TEMPLATES.dusk_shortsword;
    const rarity = D.RARITY_META[rarityId] || D.RARITY_META.common;
    const scale = rarity.statScale || 1;
    const stats = {};
    Object.keys(tpl.baseStats || {}).forEach((k) => {
      const baseVal = tpl.baseStats[k];
      if (k === "critRate" || k === "evasion") {
        stats[k] = Math.max(1, Math.round(baseVal * (0.7 + scale * 0.35)));
      } else {
        stats[k] = Math.max(1, Math.round(baseVal * scale));
      }
    });

    const bonusPool = ["str", "agi", "dex", "int", "luk", "critRate", "critDmg", "maxHp", "maxMp"];
    const bonusCount = Math.max(0, (rarity.substatCount || 1) - 1);
    for (let i = 0; i < bonusCount; i++) {
      const pick = bonusPool[Math.floor(Math.random() * bonusPool.length)];
      const val =
        pick === "maxHp"
          ? Math.round(35 * scale)
          : pick === "maxMp"
          ? Math.round(18 * scale)
          : pick === "critDmg"
          ? Math.round(6 * scale)
          : pick === "critRate"
          ? Math.max(1, Math.round(2 * scale))
          : Math.max(2, Math.round(3 * scale));
      stats[pick] = (stats[pick] || 0) + val;
    }

    return {
      uid: uid(),
      templateId: tpl.id,
      slot: tpl.slot,
      name: tpl.name,
      rarity: rarity.id,
      refine: Math.max(0, Math.min(12, refineLevel || 0)),
      stats,
      maxSockets: tpl.slot === "weapon" || tpl.slot === "armor" ? 0 : 0,
      socketedCards: [],
      sellValue: Math.round((tpl.sellValue || 30) * scale),
      salvageStones: Math.max(1, Math.round((tpl.salvageStones || 1) * (0.7 + scale * 0.45)))
    };
  }

  function createDefaultTalents() {
    const obj = {};
    D.TALENT_BASIC_NODES.forEach((n) => {
      obj[n.id] = 0;
    });
    D.TALENT_KEYSTONES.forEach((k) => {
      obj[k.id] = false;
    });
    return obj;
  }

  function createDefaultState() {
    const starterWeapon = createEquipmentItem("dusk_shortsword", "common", 0);
    return {
      version: 4,
      gender: "male",
      genderChosen: false,
      customSpriteDataUrl: null,
      level: 1,
      exp: 0,
      hp: 170,
      mp: 80,
      statPoints: 0,
      talentPoints: 0,
      classId: "novice",
      stats: { str: 6, agi: 6, dex: 6, int: 5, luk: 5 },
      unlockedSkills: ["soul_slash", "soul_mend"],
      skillDeck: ["soul_slash", "soul_mend", null, null],
      skillRunes: ["none", "none", "none", "none"],
      autoPotion: { hpPct: 50, mpPct: 25 },
      talents: createDefaultTalents(),
      zoneProgress: {
        currentZoneId: "misty_vale",
        currentStage: 1,
        maxUnlockedZoneIndex: 0,
        maxStagePerZone: {
          misty_vale: 1,
          cursed_ruins: 1,
          venomous_swamp: 1,
          moonlit_eldergrove: 1,
          obsidian_caldera: 1,
          abyssal_citadel: 1
        },
        milestoneClaims: {},
        autoPush: true
      },
      currencies: { coins: 250, crystals: 120, stones: 5, punches: 1, shards: 0 },
      ores: { iron: 0, mithril: 0, orichalcum: 0 },
      mining: { active: false, level: 1, exp: 0, progressMs: 0, intervalMs: 2800 },
      tower: { inTower: false, currentFloor: 1, maxFloor: 1, activeRuleId: null },
      rebirth: {
        count: 0,
        upgrades: { exp_mult: 0, atk_legacy: 0, mining_speed: 0, start_sp: 0, second_ring: 0 }
      },
      bestiary: {},
      equipped: { weapon: starterWeapon, armor: null, boots: null, ring: null, ring2: null },
      equipmentBag: [],
      forgeSlot: "weapon",
      autoSell: { common: "keep", rare: "keep", epic: "keep" },
      consumables: { crimson_vial: 5, mana_vial: 4, soul_elixir: 1, aether_charm: 1, grimoire_exp: 0 },
      cards: {},
      equippedCards: [],
      pity: { cardMisses: 0, stoneMisses: 0 },
      buffs: { blessingUntil: 0, overdriveUntil: 0, atkUntil: 0, luckUntil: 0, combatSkillUntil: 0 },
      quest: { index: 0, progress: 0, totalKills: 0, totalRefines: 0, totalAdvancements: 0 },
      settings: { autoHunt: true, autoSkill: true, soundEnabled: true, shakePct: 50, activeTab: "tabStatus" },
      isAdmin: false,
      lastSavedAt: Date.now()
    };
  }

  let state = createDefaultState();

  function loadState() {
    try {
      const raw = localStorage.getItem(D.SAVE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;
      const def = createDefaultState();

      state = {
        ...def,
        ...parsed,
        stats: { ...def.stats, ...(parsed.stats || {}) },
        autoPotion: { ...def.autoPotion, ...(parsed.autoPotion || {}) },
        talents: { ...def.talents, ...(parsed.talents || {}) },
        zoneProgress: {
          ...def.zoneProgress,
          ...(parsed.zoneProgress || {}),
          maxStagePerZone: { ...def.zoneProgress.maxStagePerZone, ...((parsed.zoneProgress && parsed.zoneProgress.maxStagePerZone) || {}) },
          milestoneClaims: { ...((parsed.zoneProgress && parsed.zoneProgress.milestoneClaims) || {}) }
        },
        currencies: { ...def.currencies, ...(parsed.currencies || {}) },
        ores: { ...def.ores, ...(parsed.ores || {}) },
        mining: { ...def.mining, ...(parsed.mining || {}) },
        tower: { ...def.tower, ...(parsed.tower || {}) },
        rebirth: {
          ...def.rebirth,
          ...(parsed.rebirth || {}),
          upgrades: { ...def.rebirth.upgrades, ...((parsed.rebirth && parsed.rebirth.upgrades) || {}) }
        },
        equipped: { ...def.equipped, ...(parsed.equipped || {}) },
        autoSell: { ...def.autoSell, ...(parsed.autoSell || {}) },
        consumables: { ...def.consumables, ...(parsed.consumables || {}) },
        pity: { ...def.pity, ...(parsed.pity || {}) },
        buffs: { ...def.buffs, ...(parsed.buffs || {}) },
        quest: { ...def.quest, ...(parsed.quest || {}) },
        settings: { ...def.settings, ...(parsed.settings || {}) }
      };

      if (!Array.isArray(state.unlockedSkills) || state.unlockedSkills.length === 0) {
        state.unlockedSkills = ["soul_slash", "soul_mend"];
      }
      if (!Array.isArray(state.skillDeck) || state.skillDeck.length !== 4) {
        state.skillDeck = ["soul_slash", "soul_mend", null, null];
      }
      if (!Array.isArray(state.skillRunes) || state.skillRunes.length !== 4) {
        state.skillRunes = ["none", "none", "none", "none"];
      }
      if (!Array.isArray(state.equipmentBag)) state.equipmentBag = [];
      if (!Array.isArray(state.equippedCards)) state.equippedCards = [];
      if (!D.CLASSES[state.classId]) state.classId = "novice";
      if (!getZoneById(state.zoneProgress.currentZoneId)) {
        state.zoneProgress.currentZoneId = "misty_vale";
        state.zoneProgress.currentStage = 1;
      }
      if (state.gender !== "male" && state.gender !== "female") state.gender = "male";
      if (![0, 25, 50, 100].includes(Number(state.settings.shakePct))) {
        state.settings.shakePct = 50;
      } else {
        state.settings.shakePct = Number(state.settings.shakePct);
      }
      if (!isZoneUnlocked(getZoneById(state.zoneProgress.currentZoneId))) {
        const unlockedList = D.ZONES.filter((z) => isZoneUnlocked(z));
        const fallbackZone = unlockedList[unlockedList.length - 1] || D.ZONES[0];
        state.zoneProgress.currentZoneId = fallbackZone.id;
        state.zoneProgress.currentStage = state.zoneProgress.maxStagePerZone[fallbackZone.id] || 1;
      }
    } catch (e) {
      console.warn("Save load failed, using fresh save:", e);
      state = createDefaultState();
    }
  }

  function saveState() {
    try {
      state.lastSavedAt = Date.now();
      localStorage.setItem(D.SAVE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn("Save failed:", e);
    }
  }

  // =========================================================================
  // 3. Runtime World & Helper Utilities
  // =========================================================================
  const runtime = {
    canvas: null,
    ctx: null,
    lastFrameTime: 0,
    camera: { x: 0, y: 0 },
    hero: {
      x: 240,
      y: 540,
      facing: 1,
      moveTarget: null,
      attackCdMs: 0,
      swingAnimMs: 0,
      lungeMs: 0,
      lungeMaxMs: 200,
      lungeDist: 16,
      hitFlashMs: 0,
      hitFlashColor: "#ffffff",
      squashMs: 0,
      knockbackVx: 0,
      knockbackVy: 0,
      walkPhase: 0,
      isMoving: false,
      afterimageCdMs: 0
    },
    keys: {},
    enemies: [],
    projectiles: [],
    slashes: [],
    vfx: [],
    particles: [],
    afterimages: [],
    summons: [],
    floatingTexts: [],
    ambientParticles: [],
    screenShakeMs: 0,
    screenShakePower: 0,
    skillCooldowns: [0, 0, 0, 0],
    autoHpCooldownMs: 0,
    autoMpCooldownMs: 0,
    stageKills: 0,
    stageTargetKills: 3,
    isBossWave: false,
    stageDeaths: 0,
    lastDeathStageKey: "",
    regenAccMs: 0,
    socketPickerContext: null,
    bagFilter: "all",
    bagSort: "rarity_desc",
    customSpriteImg: null,
    assetSprites: {},
    availableSpriteFiles: [],
    adminClassSelected: "swordsman",
    adminZoneSelected: "misty_vale",
    adminEquipTemplateSelected: "orichalcum_soulbreaker",
    adminEquipRaritySelected: "legendary",
    adminCardSelected: "card_aethelgard_overlord",
    uiDirty: true,
    uiThrottleMs: 0
  };

  function chromaKeyCanvasFromImage(img, maxDim) {
    const dim = maxDim || 320;
    const scale = Math.min(1, dim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round((img.width || 64) * scale));
    const h = Math.max(1, Math.round((img.height || 64) * scale));
    const off = document.createElement("canvas");
    off.width = w;
    off.height = h;
    const octx = off.getContext("2d");
    octx.drawImage(img, 0, 0, w, h);
    const imgData = octx.getImageData(0, 0, w, h);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (g > 155 && g - r > 52 && g - b > 52) {
        data[i + 3] = 0;
      } else if (g > 130 && g - r > 32 && g - b > 32) {
        data[i + 3] = Math.round(data[i + 3] * 0.35);
      }
    }
    octx.putImageData(imgData, 0, 0);
    return off;
  }

  function preloadAssetSprites() {
    const loadList = (files) => {
      if (!Array.isArray(files)) return;
      runtime.availableSpriteFiles = files;
      files.forEach((file) => {
        if (!file || runtime.assetSprites[file]) return;
        const img = new Image();
        img.onload = () => {
          try {
            runtime.assetSprites[file] = chromaKeyCanvasFromImage(img, 360);
          } catch (_err) {
            runtime.assetSprites[file] = img;
          }
        };
        img.onerror = () => {
          // Graceful fallback: keep built-in vector art if an asset fails to decode
        };
        img.src = `assets/${file}`;
      });
    };

    if (typeof fetch === "function" && window.location.protocol !== "file:") {
      fetch("assets/sprites.json")
        .then((res) => (res.ok ? res.json() : []))
        .then(loadList)
        .catch(() => {});
    }
  }

  function getHeroAssetSprite() {
    const clsMap = D.CLASS_SPRITE_MAP && D.CLASS_SPRITE_MAP[state.classId];
    if (!clsMap) return null;
    const file = clsMap[state.gender] || clsMap.male;
    return file && runtime.assetSprites[file] ? runtime.assetSprites[file] : null;
  }

  function getMonsterAssetSprite(templateId) {
    const file = D.MONSTER_SPRITE_MAP && D.MONSTER_SPRITE_MAP[templateId];
    return file && runtime.assetSprites[file] ? runtime.assetSprites[file] : null;
  }

  function getZoneById(zoneId) {
    return D.ZONES.find((z) => z.id === zoneId) || D.ZONES[0];
  }

  function getCurrentZone() {
    return getZoneById(state.zoneProgress.currentZoneId);
  }

  function isZoneUnlocked(zone) {
    if (!zone) return false;
    if (zone.index === 0) return true;
    const prevZone = D.ZONES.find((z) => z.index === zone.index - 1);
    if (!prevZone) return false;
    return (
      Boolean(state.zoneProgress.milestoneClaims[`${prevZone.id}_${D.STAGES_PER_ZONE}`]) ||
      (state.zoneProgress.maxUnlockedZoneIndex >= zone.index &&
        (state.zoneProgress.maxStagePerZone[prevZone.id] || 1) >= D.STAGES_PER_ZONE)
    );
  }

  function getStageScale(zone, stage) {
    const s = Math.max(1, Math.min(D.STAGES_PER_ZONE, stage || 1));
    return {
      combat: zone.powerBase * Math.pow(1.048, s - 1),
      reward: zone.powerBase * Math.pow(1.042, s - 1)
    };
  }

  function expForNextLevel(lvl) {
    return Math.round(90 * Math.pow(1.18, Math.max(0, lvl - 1)) + lvl * 22);
  }

  function expForMiningNextLevel(lvl) {
    return Math.round(50 * Math.pow(1.25, Math.max(0, lvl - 1)));
  }

  function fmt(num) {
    return Math.floor(num || 0).toLocaleString("en-US");
  }

  function loadCustomSpriteFromState() {
    if (!state.customSpriteDataUrl) {
      runtime.customSpriteImg = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      runtime.customSpriteImg = img;
    };
    img.onerror = () => {
      runtime.customSpriteImg = null;
    };
    img.src = state.customSpriteDataUrl;
  }

  function addLog(msg, type) {
    const feed = document.getElementById("combatLog");
    if (!feed) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");
    const entry = document.createElement("div");
    entry.className = "log-entry " + (type ? "log-" + type : "");
    const tSpan = document.createElement("span");
    tSpan.className = "log-time tabular-nums";
    tSpan.textContent = `[${hh}:${mm}:${ss}]`;
    const mSpan = document.createElement("span");
    mSpan.textContent = msg;
    entry.appendChild(tSpan);
    entry.appendChild(mSpan);
    feed.prepend(entry);
    while (feed.children.length > 80) {
      feed.removeChild(feed.lastChild);
    }
  }

  // =========================================================================
  // 4. Stat Computation (13 Classes, DEX, Runes, Talents, Gear, Rebirth)
  // =========================================================================
  function getBestiaryBonuses() {
    const sum = { str: 0, agi: 0, dex: 0, int: 0, luk: 0, atk: 0, matk: 0, def: 0, maxHp: 0, critRate: 0, critDmg: 0 };
    Object.keys(D.MONSTERS).forEach((mId) => {
      const m = D.MONSTERS[mId];
      const kills = state.bestiary[mId] || 0;
      let mult = 0;
      if (kills >= 1000) mult = 4;
      else if (kills >= 250) mult = 2;
      else if (kills >= 50) mult = 1;
      if (mult > 0 && m.masteryStat) {
        sum[m.masteryStat.key] = (sum[m.masteryStat.key] || 0) + m.masteryStat.perTier * mult;
      }
    });
    return sum;
  }

  function getSpentTalentPoints() {
    let spent = 0;
    D.TALENT_BASIC_NODES.forEach((n) => {
      spent += state.talents[n.id] || 0;
    });
    return spent;
  }

  function computeActiveSets() {
    const counts = {};
    const allowRing2 = (state.rebirth.upgrades.second_ring || 0) >= 1;
    EQUIP_SLOTS.forEach((slot) => {
      if (slot === "ring2" && !allowRing2) return;
      const eq = state.equipped[slot];
      if (!eq) return;
      const tpl = D.EQUIPMENT_TEMPLATES[eq.templateId];
      if (tpl && tpl.setId && D.EQUIPMENT_SETS && D.EQUIPMENT_SETS[tpl.setId]) {
        counts[tpl.setId] = (counts[tpl.setId] || 0) + 1;
      }
    });
    return Object.keys(counts).map((setId) => {
      const set = D.EQUIPMENT_SETS[setId];
      const count = counts[setId];
      return { set, count, has2: count >= 2, has4: count >= 4 };
    });
  }

  function makeBreakdownBucket() {
    return {
      str: 0, agi: 0, dex: 0, int: 0, luk: 0,
      atk: 0, matk: 0, def: 0, maxHp: 0, maxMp: 0,
      atkPct: 0, matkPct: 0, defPct: 0, hpPct: 0, mpPct: 0,
      critRate: 0, critDmg: 0, evasion: 0, moveSpeed: 0,
      aspd: 0, lifesteal: 0, reflectPct: 0,
      expPct: 0, coinPct: 0, dropPct: 0,
      skillDmgPct: 0, skillCdPct: 0
    };
  }

  function computeStats() {
    const cls = D.CLASSES[state.classId] || D.CLASSES.novice;
    const cb = cls.bonuses || {};
    const bestiary = getBestiaryBonuses();

    const bd = {
      base: makeBreakdownBucket(),
      cls: makeBreakdownBucket(),
      equip: makeBreakdownBucket(),
      sets: makeBreakdownBucket(),
      cards: makeBreakdownBucket(),
      talent: makeBreakdownBucket(),
      rebirth: makeBreakdownBucket(),
      buffs: makeBreakdownBucket()
    };

    bd.base.str = state.stats.str;
    bd.base.agi = state.stats.agi;
    bd.base.dex = state.stats.dex;
    bd.base.int = state.stats.int;
    bd.base.luk = state.stats.luk;
    bd.base.atk = 14 + state.level * 3;
    bd.base.matk = 12 + state.level * 3;
    bd.base.def = 4 + Math.floor(state.level * 1.1);
    bd.base.maxHp = 110 + state.level * 22;
    bd.base.maxMp = 55 + state.level * 7;
    bd.base.critRate = 5;
    bd.base.critDmg = 150;
    bd.base.evasion = 3;
    bd.base.moveSpeed = 148;
    bd.base.aspd = 96;

    bd.cls.str = (cb.str || 0) + (bestiary.str || 0);
    bd.cls.agi = (cb.agi || 0) + (bestiary.agi || 0);
    bd.cls.dex = (cb.dex || 0) + (bestiary.dex || 0);
    bd.cls.int = (cb.int || 0) + (bestiary.int || 0);
    bd.cls.luk = (cb.luk || 0) + (bestiary.luk || 0);
    bd.cls.atk = bestiary.atk || 0;
    bd.cls.matk = bestiary.matk || 0;
    bd.cls.def = bestiary.def || 0;
    bd.cls.maxHp = (cb.maxHp || 0) + (bestiary.maxHp || 0);
    bd.cls.maxMp = cb.maxMp || 0;
    bd.cls.atkPct = cb.atkPct || 0;
    bd.cls.matkPct = cb.matkPct || 0;
    bd.cls.defPct = cb.defPct || 0;
    bd.cls.critRate = (cb.critRate || 0) + (bestiary.critRate || 0);
    bd.cls.critDmg = (cb.critDmg || 0) + (bestiary.critDmg || 0);
    bd.cls.lifesteal = cb.lifesteal || 0;
    bd.cls.reflectPct = cb.reflectPct || 0;

    let str = bd.base.str + bd.cls.str;
    let agi = bd.base.agi + bd.cls.agi;
    let dex = bd.base.dex + bd.cls.dex;
    let int = bd.base.int + bd.cls.int;
    let luk = bd.base.luk + bd.cls.luk;

    let flatAtk = bd.base.atk + bd.cls.atk;
    let flatMatk = bd.base.matk + bd.cls.matk;
    let flatDef = bd.base.def + bd.cls.def;
    let flatHp = bd.base.maxHp + bd.cls.maxHp;
    let flatMp = bd.base.maxMp + bd.cls.maxMp;

    let atkPct = bd.cls.atkPct;
    let matkPct = bd.cls.matkPct;
    let defPct = bd.cls.defPct;
    let hpPct = 0;
    let mpPct = 0;
    let critRate = bd.base.critRate + bd.cls.critRate;
    let critDmg = bd.base.critDmg + bd.cls.critDmg;
    let evasion = bd.base.evasion;
    let moveSpeed = bd.base.moveSpeed;
    let aspd = bd.base.aspd;
    let lifesteal = bd.cls.lifesteal;
    let reflectPct = bd.cls.reflectPct;
    let expMult = 1;
    let coinMult = 1;
    let dropMult = 1;
    let skillDmgMult = 1;
    let skillCdMult = 1;
    let skillMpMult = 1;

    // Equipment + Refine + Socketed Cards
    const allowRing2 = (state.rebirth.upgrades.second_ring || 0) >= 1;
    EQUIP_SLOTS.forEach((slot) => {
      if (slot === "ring2" && !allowRing2) return;
      const eq = state.equipped[slot];
      if (!eq) return;
      const es = eq.stats || {};
      str += es.str || 0; bd.equip.str += es.str || 0;
      agi += es.agi || 0; bd.equip.agi += es.agi || 0;
      dex += es.dex || 0; bd.equip.dex += es.dex || 0;
      int += es.int || 0; bd.equip.int += es.int || 0;
      luk += es.luk || 0; bd.equip.luk += es.luk || 0;
      flatAtk += es.atk || 0; bd.equip.atk += es.atk || 0;
      flatMatk += es.matk || 0; bd.equip.matk += es.matk || 0;
      flatDef += es.def || 0; bd.equip.def += es.def || 0;
      flatHp += es.maxHp || 0; bd.equip.maxHp += es.maxHp || 0;
      flatMp += es.maxMp || 0; bd.equip.maxMp += es.maxMp || 0;
      critRate += es.critRate || 0; bd.equip.critRate += es.critRate || 0;
      critDmg += es.critDmg || 0; bd.equip.critDmg += es.critDmg || 0;
      evasion += es.evasion || 0; bd.equip.evasion += es.evasion || 0;
      moveSpeed += es.moveSpeed || 0; bd.equip.moveSpeed += es.moveSpeed || 0;

      const ref = D.REFINE_TABLE[eq.refine || 0] || D.REFINE_TABLE[0];
      if (slot === "weapon") {
        const rMatk = Math.round(ref.flatBonus * 0.85);
        flatAtk += ref.flatBonus; bd.equip.atk += ref.flatBonus;
        flatMatk += rMatk; bd.equip.matk += rMatk;
        atkPct += ref.pctBonus; bd.equip.atkPct += ref.pctBonus;
        matkPct += ref.pctBonus * 0.85; bd.equip.matkPct += ref.pctBonus * 0.85;
      } else if (slot === "armor") {
        const rDef = Math.round(ref.flatBonus * 0.38);
        const rHp = Math.round(ref.flatBonus * 5.2);
        flatDef += rDef; bd.equip.def += rDef;
        flatHp += rHp; bd.equip.maxHp += rHp;
      } else if (slot === "boots") {
        const rAgi = Math.round(ref.flatBonus * 0.14);
        const rEva = Math.round((eq.refine || 0) * 1.1);
        agi += rAgi; bd.equip.agi += rAgi;
        evasion += rEva; bd.equip.evasion += rEva;
      } else {
        const rAtk = Math.round(ref.flatBonus * 0.45);
        const rMatk = Math.round(ref.flatBonus * 0.55);
        flatAtk += rAtk; bd.equip.atk += rAtk;
        flatMatk += rMatk; bd.equip.matk += rMatk;
      }
      critRate += ref.perkCritRate || 0; bd.equip.critRate += ref.perkCritRate || 0;
      critDmg += ref.perkCritDmg || 0; bd.equip.critDmg += ref.perkCritDmg || 0;
      aspd += ref.perkAspd || 0; bd.equip.aspd += ref.perkAspd || 0;

      (eq.socketedCards || []).forEach((cId) => {
        const card = D.CARDS[cId];
        if (!card || !card.bonuses) return;
        const b = card.bonuses;
        str += b.str || 0; bd.cards.str += b.str || 0;
        agi += b.agi || 0; bd.cards.agi += b.agi || 0;
        dex += b.dex || 0; bd.cards.dex += b.dex || 0;
        int += b.int || 0; bd.cards.int += b.int || 0;
        luk += b.luk || 0; bd.cards.luk += b.luk || 0;
        flatAtk += b.atk || 0; bd.cards.atk += b.atk || 0;
        flatMatk += b.matk || 0; bd.cards.matk += b.matk || 0;
        flatDef += b.def || 0; bd.cards.def += b.def || 0;
        flatHp += b.maxHp || 0; bd.cards.maxHp += b.maxHp || 0;
        flatMp += b.maxMp || 0; bd.cards.maxMp += b.maxMp || 0;
        atkPct += b.atkPct || 0; bd.cards.atkPct += b.atkPct || 0;
        matkPct += b.matkPct || 0; bd.cards.matkPct += b.matkPct || 0;
        critRate += b.critRate || 0; bd.cards.critRate += b.critRate || 0;
        critDmg += b.critDmg || 0; bd.cards.critDmg += b.critDmg || 0;
        evasion += b.evasion || 0; bd.cards.evasion += b.evasion || 0;
        expMult += b.expPct || 0; bd.cards.expPct += b.expPct || 0;
        coinMult += b.coinPct || 0; bd.cards.coinPct += b.coinPct || 0;
      });
    });

    // Equipment Set Bonuses (2-Piece / 4-Piece)
    const activeSets = computeActiveSets();
    const applySetBonus = (b) => {
      if (!b) return;
      str += b.str || 0; bd.sets.str += b.str || 0;
      agi += b.agi || 0; bd.sets.agi += b.agi || 0;
      dex += b.dex || 0; bd.sets.dex += b.dex || 0;
      int += b.int || 0; bd.sets.int += b.int || 0;
      luk += b.luk || 0; bd.sets.luk += b.luk || 0;
      flatAtk += b.atk || 0; bd.sets.atk += b.atk || 0;
      flatMatk += b.matk || 0; bd.sets.matk += b.matk || 0;
      flatDef += b.def || 0; bd.sets.def += b.def || 0;
      flatHp += b.maxHp || 0; bd.sets.maxHp += b.maxHp || 0;
      flatMp += b.maxMp || 0; bd.sets.maxMp += b.maxMp || 0;
      atkPct += b.atkPct || 0; bd.sets.atkPct += b.atkPct || 0;
      matkPct += b.matkPct || 0; bd.sets.matkPct += b.matkPct || 0;
      critRate += b.critRate || 0; bd.sets.critRate += b.critRate || 0;
      critDmg += b.critDmg || 0; bd.sets.critDmg += b.critDmg || 0;
      evasion += b.evasion || 0; bd.sets.evasion += b.evasion || 0;
      moveSpeed += b.moveSpeed || 0; bd.sets.moveSpeed += b.moveSpeed || 0;
      lifesteal += b.lifesteal || 0; bd.sets.lifesteal += b.lifesteal || 0;
      if (b.skillDmgPct) {
        skillDmgMult += b.skillDmgPct;
        bd.sets.skillDmgPct += b.skillDmgPct;
      }
      if (b.skillCdPct) {
        skillCdMult *= Math.max(0.5, 1 - b.skillCdPct);
        bd.sets.skillCdPct += b.skillCdPct;
      }
    };
    activeSets.forEach((as) => {
      if (as.has2) applySetBonus(as.set.bonus2);
      if (as.has4) applySetBonus(as.set.bonus4);
    });

    // Equipped Cards (3 main slots)
    (state.equippedCards || []).forEach((cId) => {
      const card = D.CARDS[cId];
      if (!card || !card.bonuses) return;
      const b = card.bonuses;
      str += b.str || 0; bd.cards.str += b.str || 0;
      agi += b.agi || 0; bd.cards.agi += b.agi || 0;
      dex += b.dex || 0; bd.cards.dex += b.dex || 0;
      int += b.int || 0; bd.cards.int += b.int || 0;
      luk += b.luk || 0; bd.cards.luk += b.luk || 0;
      flatAtk += b.atk || 0; bd.cards.atk += b.atk || 0;
      flatMatk += b.matk || 0; bd.cards.matk += b.matk || 0;
      flatDef += b.def || 0; bd.cards.def += b.def || 0;
      flatHp += b.maxHp || 0; bd.cards.maxHp += b.maxHp || 0;
      flatMp += b.maxMp || 0; bd.cards.maxMp += b.maxMp || 0;
      atkPct += b.atkPct || 0; bd.cards.atkPct += b.atkPct || 0;
      matkPct += b.matkPct || 0; bd.cards.matkPct += b.matkPct || 0;
      critRate += b.critRate || 0; bd.cards.critRate += b.critRate || 0;
      critDmg += b.critDmg || 0; bd.cards.critDmg += b.critDmg || 0;
      evasion += b.evasion || 0; bd.cards.evasion += b.evasion || 0;
      expMult += b.expPct || 0; bd.cards.expPct += b.expPct || 0;
      coinMult += b.coinPct || 0; bd.cards.coinPct += b.coinPct || 0;
    });

    // Deep Talents (Basic Max Lv.50)
    const t = state.talents;
    bd.talent.atkPct += (t.brutal_might || 0) * 0.035;
    bd.talent.matkPct += (t.arcane_conduit || 0) * 0.035;
    bd.talent.mpPct += (t.arcane_conduit || 0) * 0.03;
    bd.talent.hpPct += (t.iron_bastion || 0) * 0.04;
    bd.talent.defPct += (t.iron_bastion || 0) * 0.03;
    bd.talent.aspd += (t.phantom_reflex || 0) * 1.5;
    bd.talent.critRate += (t.phantom_reflex || 0) * 0.4;
    bd.talent.evasion += (t.phantom_reflex || 0) * 0.3;
    bd.talent.critDmg += (t.deadly_precision || 0) * 5;
    bd.talent.lifesteal += (t.deadly_precision || 0) * 0.3;
    bd.talent.expPct += (t.fortune_seeker || 0) * 0.04;
    bd.talent.coinPct += (t.fortune_seeker || 0) * 0.04;
    bd.talent.dropPct += (t.fortune_seeker || 0) * 0.03;

    // Keystone Talents
    if (t.ks_blood_pact) {
      bd.talent.lifesteal += 8;
      bd.talent.atkPct += 0.28;
      bd.talent.matkPct += 0.28;
      bd.talent.hpPct -= 0.15;
    }
    if (t.ks_arcane_overload) {
      skillDmgMult += 0.35;
      bd.talent.skillDmgPct += 0.35;
      skillCdMult *= 0.88;
      bd.talent.skillCdPct += 0.12;
      skillMpMult += 0.2;
    }
    if (t.ks_glass_cannon) {
      bd.talent.critDmg += 90;
      bd.talent.critRate += 14;
      bd.talent.defPct -= 0.35;
    }
    if (t.ks_eternal_bulwark) {
      bd.talent.reflectPct += 25;
      bd.talent.hpPct += 0.3;
    }

    atkPct += bd.talent.atkPct;
    matkPct += bd.talent.matkPct;
    defPct += bd.talent.defPct;
    hpPct += bd.talent.hpPct;
    mpPct += bd.talent.mpPct;
    aspd += bd.talent.aspd;
    critRate += bd.talent.critRate;
    evasion += bd.talent.evasion;
    critDmg += bd.talent.critDmg;
    lifesteal += bd.talent.lifesteal;
    reflectPct += bd.talent.reflectPct;
    expMult += bd.talent.expPct;
    coinMult += bd.talent.coinPct;
    dropMult += bd.talent.dropPct;

    // Rebirth & Tower Permanent Bonuses
    const rExp = (state.rebirth.upgrades.exp_mult || 0) * 0.25;
    const legacyAtk = (state.rebirth.upgrades.atk_legacy || 0) * 0.15;
    const towerBonus = Math.max(0, (state.tower.maxFloor || 1) - 1) * 0.04;
    bd.rebirth.expPct += rExp;
    bd.rebirth.atkPct += legacyAtk + towerBonus;
    bd.rebirth.matkPct += legacyAtk + towerBonus;
    expMult += rExp;
    atkPct += legacyAtk + towerBonus;
    matkPct += legacyAtk + towerBonus;

    // Active Timed Buffs
    const now = Date.now();
    if (state.buffs.blessingUntil > now) {
      bd.buffs.expPct += 0.5;
      bd.buffs.coinPct += 0.5;
    }
    if (state.buffs.overdriveUntil > now) {
      bd.buffs.atkPct += 0.35;
      bd.buffs.matkPct += 0.35;
      bd.buffs.aspd += 20;
    }
    if (state.buffs.atkUntil > now) {
      bd.buffs.atkPct += 0.25;
      bd.buffs.matkPct += 0.25;
      bd.buffs.aspd += 15;
    }
    if (state.buffs.luckUntil > now) {
      bd.buffs.expPct += 0.35;
      bd.buffs.coinPct += 0.35;
      bd.buffs.critRate += 10;
    }
    if (state.buffs.combatSkillUntil > now) {
      bd.buffs.atkPct += 0.25;
      bd.buffs.matkPct += 0.25;
      bd.buffs.aspd += 20;
    }
    expMult += bd.buffs.expPct;
    coinMult += bd.buffs.coinPct;
    atkPct += bd.buffs.atkPct;
    matkPct += bd.buffs.matkPct;
    aspd += bd.buffs.aspd;
    critRate += bd.buffs.critRate;

    // Primary Stat Contributions (with DEX!)
    const dmgStat = cls.dmgStat || "atk";
    const basePhysFromStats =
      dmgStat === "ranged" ? dex * 2.4 + str * 0.9 + agi * 0.5 : str * 2.35 + dex * 0.75;
    const baseMagicFromStats = int * 2.55 + dex * 0.45;

    const atk = Math.max(10, Math.round((flatAtk + basePhysFromStats) * Math.max(0.4, 1 + atkPct)));
    const matk = Math.max(10, Math.round((flatMatk + baseMagicFromStats) * Math.max(0.4, 1 + matkPct)));
    const def = Math.max(1, Math.round((flatDef + str * 0.45 + dex * 0.25) * Math.max(0.25, 1 + defPct)));
    const maxHp = Math.max(60, Math.round((flatHp + str * 8 + dex * 3) * Math.max(0.4, 1 + hpPct)));
    const maxMp = Math.max(30, Math.round((flatMp + int * 10 + dex * 2) * Math.max(0.4, 1 + mpPct)));

    aspd = Math.min(D.MAX_ASPD, Math.round(aspd + agi * 1.45 + dex * 0.65));
    const attackIntervalMs = Math.max(D.MIN_ATTACK_INTERVAL_MS, Math.round(1320 - aspd * 4.9));
    critRate = Math.min(95, Math.max(2, Number((critRate + luk * 0.36 + dex * 0.16).toFixed(1))));
    critDmg = Math.round(critDmg + luk * 0.65);
    evasion = Math.min(72, Math.round(evasion + agi * 0.45 + luk * 0.2));
    const hitRate = Math.round(100 + dex * 2.3 + agi * 0.65 + state.level * 1.1);
    moveSpeed = Math.min(420, Math.round(moveSpeed + agi * 1.1));

    return {
      str,
      agi,
      dex,
      int,
      luk,
      atk,
      matk,
      def,
      maxHp,
      maxMp,
      aspd,
      attackIntervalMs,
      critRate,
      critDmg,
      evasion,
      hitRate,
      moveSpeed,
      lifesteal: Math.min(60, Number(lifesteal.toFixed(1))),
      reflectPct: Math.min(80, Math.round(reflectPct)),
      skillDmgMult,
      skillCdMult,
      skillMpMult,
      expMult,
      coinMult,
      dropMult,
      range: cls.range || 76,
      dmgStat,
      weaponStyle: cls.weaponStyle || "shortsword",
      towerBonusPct: Math.round(towerBonus * 100),
      activeSets,
      breakdown: bd
    };
  }

  // =========================================================================
  // 5. Monster Spawning, 600 Stages & Abyss Tower Wave Manager
  // =========================================================================
  function getActiveTowerRule() {
    if (!state.tower.inTower || state.tower.currentFloor % 5 !== 0) return null;
    const idx = (Math.floor(state.tower.currentFloor / 5) - 1) % D.TOWER_RULES.length;
    return D.TOWER_RULES[idx];
  }

  function spawnEnemy(templateId, overrideScale, isBossFlag, spawnOpts) {
    const tpl = D.MONSTERS[templateId] || D.MONSTERS.soul_slime;
    const zone = getCurrentZone();
    const stage = state.zoneProgress.currentStage;
    const scaleObj = overrideScale || getStageScale(zone, stage);
    const towerRule = getActiveTowerRule();
    const opts = spawnOpts || {};

    const combatMult = typeof scaleObj === "number" ? scaleObj : scaleObj.combat;
    const rewardMult = typeof scaleObj === "number" ? scaleObj : scaleObj.reward;

    let hp = Math.max(25, Math.round(tpl.hp * combatMult));
    let atk = Math.max(3, Math.round(tpl.atk * combatMult * (towerRule ? towerRule.enemyAtkMult : 1)));
    let def = Math.max(1, Math.round(tpl.def * Math.pow(combatMult, 0.72) * (towerRule ? towerRule.enemyDefMult : 1)));
    const attackIntervalMs = Math.max(
      650,
      Math.round(tpl.attackIntervalMs / (towerRule ? towerRule.enemyAspdMult : 1))
    );

    const b = D.ARENA_BOUNDS;
    const rawX = opts.x !== undefined ? opts.x : 520 + Math.random() * (b.maxX - 580);
    const rawY = opts.y !== undefined ? opts.y : b.minY + 24 + Math.random() * (b.maxY - b.minY - 48);
    const spawnX = Math.max(b.minX + 20, Math.min(b.maxX - 20, rawX));
    const spawnY = Math.max(b.minY + 14, Math.min(b.maxY - 14, rawY));

    return {
      uid: "m_" + Math.random().toString(36).slice(2, 9),
      templateId: tpl.id,
      name: tpl.name,
      level: state.tower.inTower ? state.tower.currentFloor * 2 : tpl.level + Math.floor((stage - 1) / 3),
      isBoss: Boolean(isBossFlag || tpl.isBoss),
      hp,
      maxHp: hp,
      atk,
      def,
      flee: tpl.flee + Math.floor(stage * 0.25),
      speed: tpl.speed,
      attackIntervalMs,
      attackCdMs: 650 + Math.random() * 600,
      exp: Math.max(10, Math.round(tpl.exp * rewardMult)),
      coinMin: Math.max(5, Math.round(tpl.coinMin * rewardMult)),
      coinMax: Math.max(10, Math.round(tpl.coinMax * rewardMult)),
      shape: tpl.shape,
      bodyColor: tpl.bodyColor,
      highlightColor: tpl.highlightColor,
      eyeColor: tpl.eyeColor,
      sizeScale: (tpl.sizeScale || 1) * (isBossFlag ? 1.15 : 1),
      cardId: tpl.cardId,
      x: spawnX,
      y: spawnY,
      homeX: spawnX,
      homeY: spawnY,
      clusterId: opts.clusterId !== undefined ? opts.clusterId : 0,
      aggro: opts.aggro !== undefined ? Boolean(opts.aggro) : true,
      aggroRadius: opts.aggroRadius || 270,
      wanderTargetX: spawnX,
      wanderTargetY: spawnY,
      wanderCdMs: 700 + Math.random() * 1400,
      facing: -1,
      hitFlashMs: 0,
      hitFlashColor: "#ffffff",
      lungeMs: 0,
      lungeMaxMs: 220,
      squashMs: 0,
      knockbackVx: 0,
      knockbackVy: 0,
      bobPhase: Math.random() * Math.PI * 2
    };
  }

  function wakeCluster(clusterId) {
    let wokenCount = 0;
    runtime.enemies.forEach((m) => {
      if (m.clusterId === clusterId && !m.aggro) {
        m.aggro = true;
        wokenCount += 1;
        spawnFloatingText(m.x, m.y - 46 * m.sizeScale, "!", "#fb7185", 16);
      }
    });
    return wokenCount;
  }

  function setupCurrentWave(forceBoss) {
    runtime.enemies = [];
    runtime.projectiles = [];
    runtime.slashes = [];
    runtime.hero.moveTarget = null;

    const b = D.ARENA_BOUNDS;
    runtime.hero.x = Math.max(b.minX, Math.min(b.maxX, runtime.hero.x));
    runtime.hero.y = Math.max(b.minY, Math.min(b.maxY, runtime.hero.y));

    if (state.tower.inTower) {
      const floor = state.tower.currentFloor;
      const allIds = Object.keys(D.MONSTERS);
      const bossIds = allIds.filter((id) => D.MONSTERS[id].isBoss);
      const mobIds = allIds.filter((id) => !D.MONSTERS[id].isBoss);
      const scale = Math.pow(1.2, floor - 1) * 1.45;
      runtime.stageKills = 0;
      const dir = runtime.hero.x > (D.WORLD_WIDTH || 2400) - 420 ? -1 : 1;
      if (floor % 5 === 0) {
        const bId = bossIds[(Math.floor(floor / 5) - 1) % bossIds.length];
        runtime.isBossWave = true;
        runtime.stageTargetKills = 1;
        runtime.enemies.push(
          spawnEnemy(bId, scale * 1.35, true, {
            x: runtime.hero.x + dir * 240,
            y: runtime.hero.y,
            clusterId: 0,
            aggro: true
          })
        );
        audio.play("boss");
        addLog(`เข้าสู่ Abyss Tower ชั้น ${floor} — เผชิญหน้าบอส ${D.MONSTERS[bId].name}!`, "danger");
      } else {
        runtime.isBossWave = false;
        runtime.stageTargetKills = 2;
        const m1 = mobIds[(floor - 1) % mobIds.length];
        const m2 = mobIds[floor % mobIds.length];
        runtime.enemies.push(
          spawnEnemy(m1, scale, false, {
            x: runtime.hero.x + dir * 210,
            y: runtime.hero.y - 38,
            clusterId: 0,
            aggro: true
          })
        );
        runtime.enemies.push(
          spawnEnemy(m2, scale, false, {
            x: runtime.hero.x + dir * 270,
            y: runtime.hero.y + 42,
            clusterId: 0,
            aggro: true
          })
        );
      }
      runtime.uiDirty = true;
      return;
    }

    const zone = getCurrentZone();
    const stage = state.zoneProgress.currentStage;
    const isBossStage = forceBoss || stage % 10 === 0;
    runtime.stageKills = 0;

    if (isBossStage) {
      runtime.isBossWave = true;
      runtime.stageTargetKills = 1;
      const dir = runtime.hero.x > (D.WORLD_WIDTH || 2400) - 420 ? -1 : 1;
      runtime.enemies.push(
        spawnEnemy(zone.bossId, null, true, {
          x: runtime.hero.x + dir * 250,
          y: runtime.hero.y,
          clusterId: 0,
          aggro: true
        })
      );
      audio.play("boss");
      addLog(`บอสประจำด่าน ${stage}/100 (${D.MONSTERS[zone.bossId].name}) ปรากฏตัวแล้ว!`, "danger");
    } else {
      runtime.isBossWave = false;
      const clusterCenters = [
        { x: 430 + Math.random() * 210, y: 340 + Math.random() * 380 },
        { x: 1080 + Math.random() * 260, y: 310 + Math.random() * 440 },
        { x: 1760 + Math.random() * 300, y: 330 + Math.random() * 400 }
      ];
      for (let c = 0; c < clusterCenters.length; c++) {
        const center = clusterCenters[c];
        const count = 4 + Math.floor(Math.random() * 2); // 4-5 per cluster (~12-15 total)
        for (let i = 0; i < count; i++) {
          const mId = zone.monsters[Math.floor(Math.random() * zone.monsters.length)];
          const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
          const rad = 28 + Math.random() * 58;
          runtime.enemies.push(
            spawnEnemy(mId, null, false, {
              x: center.x + Math.cos(angle) * rad,
              y: center.y + Math.sin(angle) * rad * 0.72,
              clusterId: c,
              aggro: false,
              aggroRadius: 270
            })
          );
        }
      }
      runtime.stageTargetKills = runtime.enemies.length;
    }
    runtime.uiDirty = true;
  }

  function advanceAfterEnemyKilled(killedEnemy) {
    runtime.stageKills += 1;
    if (state.tower.inTower) {
      if (runtime.enemies.length === 0) {
        const clearedFloor = state.tower.currentFloor;
        if (clearedFloor >= state.tower.maxFloor) {
          state.tower.maxFloor = clearedFloor + 1;
          addLog(`พิชิต Abyss Tower ชั้น ${clearedFloor} สำเร็จ! ปลดล็อกโบนัส ATK/MATK ถาวร +${(state.tower.maxFloor - 1) * 4}%`, "level");
        }
        if (clearedFloor % 5 === 0) {
          state.talentPoints += 2;
          state.currencies.shards += 3;
          addLog(`โบนัสผู้พิชิตชั้น ${clearedFloor}: +2 Talent Points และ +3 Astral Shards!`, "pity");
        }
        updateQuestProgress("tower_floor", state.tower.maxFloor - 1, true);
        state.tower.currentFloor += 1;
        setupCurrentWave(false);
      }
      return;
    }

    const zone = getCurrentZone();
    const stage = state.zoneProgress.currentStage;

    // Check stage completion
    if (
      runtime.stageKills >= runtime.stageTargetKills ||
      runtime.enemies.length === 0 ||
      (killedEnemy.isBoss && runtime.enemies.length === 0)
    ) {
      runtime.stageDeaths = 0;
      runtime.lastDeathStageKey = "";

      const maxPrev = state.zoneProgress.maxStagePerZone[zone.id] || 1;
      if (stage >= maxPrev && stage < D.STAGES_PER_ZONE) {
        state.zoneProgress.maxStagePerZone[zone.id] = stage + 1;
      }

      // First-clear milestone Talent rewards at stage 50 & 100
      if ((stage === 50 || stage === 100) && !state.zoneProgress.milestoneClaims[`${zone.id}_${stage}`]) {
        state.zoneProgress.milestoneClaims[`${zone.id}_${stage}`] = true;
        state.talentPoints += 2;
        addLog(`เคลียร์บอสใหญ่ด่าน ${stage} ครั้งแรก! รับ +2 Talent Points!`, "pity");
      }

      updateQuestProgress("stage", stage, true);

      if (stage === D.STAGES_PER_ZONE && zone.index + 1 < D.ZONES.length) {
        if (state.zoneProgress.maxUnlockedZoneIndex < zone.index + 1) {
          state.zoneProgress.maxUnlockedZoneIndex = zone.index + 1;
          const nextZone = D.ZONES[zone.index + 1];
          addLog(`ปลดล็อกโซนใหม่: ${nextZone.name}!`, "level");
        }
      }

      if (state.zoneProgress.autoPush) {
        if (stage < D.STAGES_PER_ZONE) {
          state.zoneProgress.currentStage = stage + 1;
        } else if (zone.index + 1 < D.ZONES.length && isZoneUnlocked(D.ZONES[zone.index + 1])) {
          state.zoneProgress.currentZoneId = D.ZONES[zone.index + 1].id;
          state.zoneProgress.currentStage = 1;
          addLog(`ไต่ด่านอัตโนมัติเข้าสู่ ${D.ZONES[zone.index + 1].name} ด่าน 1/100!`, "level");
        }
      }
      setupCurrentWave(false);
    }
  }

  // =========================================================================
  // 6. Progression, Quests, Skills & Auto-Potion
  // =========================================================================
  function checkAutoUnlockSkills() {
    let addedAny = false;
    Object.keys(D.SKILLS).forEach((sId) => {
      const sk = D.SKILLS[sId];
      if (!sk) return;
      // Generic level-based skills (like battle_surge Lv.5, spirit_wisp Lv.18)
      const isGeneric = sId === "soul_slash" || sId === "soul_mend" || sId === "battle_surge" || sId === "spirit_wisp";
      if (isGeneric && state.level >= (sk.unlockLevel || 1) && !state.unlockedSkills.includes(sId)) {
        state.unlockedSkills.push(sId);
        const emptySlot = state.skillDeck.findIndex((x) => !x);
        if (emptySlot !== -1) state.skillDeck[emptySlot] = sId;
        addLog(`ปลดล็อกสกิลใหม่: ${sk.name}!`, "level");
        addedAny = true;
      }
    });
    return addedAny;
  }

  function gainExp(amount) {
    state.exp += Math.max(1, Math.round(amount));
    let leveledUp = false;
    let guard = 0;
    while (state.exp >= expForNextLevel(state.level) && guard < 100) {
      state.exp -= expForNextLevel(state.level);
      state.level += 1;
      state.statPoints += 5;
      leveledUp = true;
      if (state.level % 5 === 0) {
        state.talentPoints += 1;
        addLog(`โบนัส Lv.${state.level}: ได้รับ +1 Talent Point!`, "pity");
      }
      guard++;
    }
    if (leveledUp) {
      const cs = computeStats();
      state.hp = cs.maxHp;
      state.mp = cs.maxMp;
      audio.play("levelUp");
      addLog(`เลเวลอัป! ตอนนี้คุณอยู่ที่ Lv.${state.level} (+5 Stat Points)`, "level");
      spawnFloatingText(runtime.hero.x, runtime.hero.y - 68, `LEVEL UP! Lv.${state.level}`, "#fde047", 17);
      checkAutoUnlockSkills();
      updateQuestProgress("level", state.level, true);
    }
  }

  function updateQuestProgress(type, amountOrVal, isAbsolute) {
    const q = D.QUESTS[state.quest.index];
    if (!q || q.type !== type) return;
    if (isAbsolute) {
      state.quest.progress = Math.max(state.quest.progress, amountOrVal);
    } else {
      state.quest.progress += amountOrVal;
    }
    runtime.uiDirty = true;
  }

  function claimQuestReward() {
    const q = D.QUESTS[state.quest.index];
    if (!q || state.quest.progress < q.target) return;
    state.currencies.coins += q.rewardCoins;
    state.currencies.stones += q.rewardStones;
    state.currencies.crystals += q.rewardCrystals;
    audio.play("loot");
    addLog(
      `สำเร็จภารกิจ "${q.title}"! รับ ${fmt(q.rewardCoins)} Coins, ${q.rewardStones} Stones, ${q.rewardCrystals} Crystals`,
      "success"
    );
    state.quest.index = (state.quest.index + 1) % D.QUESTS.length;
    const nextQ = D.QUESTS[state.quest.index];
    if (nextQ.type === "level") state.quest.progress = state.level;
    else if (nextQ.type === "stage") state.quest.progress = state.zoneProgress.maxStagePerZone[state.zoneProgress.currentZoneId] || 1;
    else if (nextQ.type === "tower_floor") state.quest.progress = Math.max(0, state.tower.maxFloor - 1);
    else if (nextQ.type === "advance") state.quest.progress = state.classId === "novice" ? 0 : 1;
    else state.quest.progress = 0;
    runtime.uiDirty = true;
    saveState();
  }

  function spawnFloatingText(x, y, text, color, size) {
    runtime.floatingTexts.push({
      x: x + (Math.random() * 20 - 10),
      y,
      text,
      color: color || "#f8fafc",
      size: size || 14,
      lifeMs: 900,
      maxLifeMs: 900,
      vy: -36
    });
  }

  function triggerScreenShake(ms, power) {
    const pct = state.settings.shakePct !== undefined ? Number(state.settings.shakePct) : 50;
    if (!Number.isFinite(pct) || pct <= 0) {
      runtime.screenShakeMs = 0;
      runtime.screenShakePower = 0;
      return;
    }
    const scaledPower = (power || 4.5) * (pct / 100);
    runtime.screenShakeMs = Math.max(runtime.screenShakeMs, ms || 130);
    runtime.screenShakePower = Math.max(runtime.screenShakePower, scaledPower);
  }

  function spawnBurstParticles(x, y, color, count, opts) {
    const o = opts || {};
    const speedMin = o.speedMin !== undefined ? o.speedMin : 45;
    const speedMax = o.speedMax !== undefined ? o.speedMax : 185;
    const lifeMs = o.lifeMs || 380;
    const sizeMin = o.sizeMin || 2;
    const sizeMax = o.sizeMax || 4.8;
    const gravity = o.gravity !== undefined ? o.gravity : 140;
    const vyBias = o.vyBias !== undefined ? o.vyBias : -40;
    const shape = o.shape || "spark";
    const angleCenter = o.angleCenter !== undefined ? o.angleCenter : null;
    const angleSpread = o.angleSpread !== undefined ? o.angleSpread : Math.PI * 2;

    for (let i = 0; i < count; i++) {
      if (runtime.particles.length >= 240) runtime.particles.shift();
      const ang =
        angleCenter !== null
          ? angleCenter + (Math.random() - 0.5) * angleSpread
          : Math.random() * Math.PI * 2;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      runtime.particles.push({
        x: x + (Math.random() - 0.5) * (o.jitterX || 10),
        y: y + (Math.random() - 0.5) * (o.jitterY || 10),
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + vyBias,
        gravity,
        size: sizeMin + Math.random() * (sizeMax - sizeMin),
        color: color || "#38bdf8",
        shape,
        lifeMs: lifeMs * (0.75 + Math.random() * 0.45),
        maxLifeMs: lifeMs
      });
    }
  }

  function spawnVfx(v) {
    if (runtime.vfx.length >= 160) runtime.vfx.shift();
    runtime.vfx.push({
      delayMs: 0,
      ...v
    });
  }

  function spawnHeroAfterimage(color) {
    const h = runtime.hero;
    if (runtime.afterimages.length >= 26) runtime.afterimages.shift();
    const cls = D.CLASSES[state.classId] || D.CLASSES.novice;
    runtime.afterimages.push({
      x: h.x,
      y: h.y,
      facing: h.facing,
      color: color || cls.accentColor || "#38bdf8",
      sprite: runtime.customSpriteImg || getHeroAssetSprite(),
      gender: state.gender,
      cls,
      lifeMs: 210,
      maxLifeMs: 210
    });
  }

  function handleEnemyDefeated(enemy, cs) {
    const idx = runtime.enemies.indexOf(enemy);
    if (idx !== -1) runtime.enemies.splice(idx, 1);

    state.bestiary[enemy.templateId] = (state.bestiary[enemy.templateId] || 0) + 1;
    state.quest.totalKills = (state.quest.totalKills || 0) + 1;
    updateQuestProgress("kill", 1, false);

    const expGain = Math.round(enemy.exp * cs.expMult);
    const baseCoin = enemy.coinMin + Math.floor(Math.random() * Math.max(1, enemy.coinMax - enemy.coinMin + 1));
    const coinGain = Math.round(baseCoin * cs.coinMult);
    state.currencies.coins += coinGain;
    state.mp = Math.min(cs.maxMp, state.mp + 3);
    gainExp(expGain);

    const zone = getCurrentZone();
    const dropScale = cs.dropMult;

    // Soul Stone drop + Pity
    const stoneChance = Math.min(0.65, zone.stoneDropChance * dropScale * (enemy.isBoss ? 2.2 : 1));
    if (Math.random() < stoneChance || state.pity.stoneMisses + 1 >= D.PITY_STONE_THRESHOLD) {
      const guaranteed = state.pity.stoneMisses + 1 >= D.PITY_STONE_THRESHOLD;
      state.pity.stoneMisses = 0;
      const amt = enemy.isBoss ? 3 : 1;
      state.currencies.stones += amt;
      if (guaranteed) addLog(`การันตี Stone Pity ทำงาน! ได้รับ Soul Stone +${amt}`, "pity");
    } else {
      state.pity.stoneMisses += 1;
    }

    // Card drop + Pity
    const cardChance = Math.min(0.35, zone.cardDropChance * dropScale * (enemy.isBoss ? 2.5 : 1));
    if (enemy.cardId && D.CARDS[enemy.cardId] && (Math.random() < cardChance || state.pity.cardMisses + 1 >= D.PITY_CARD_THRESHOLD)) {
      const guaranteed = state.pity.cardMisses + 1 >= D.PITY_CARD_THRESHOLD;
      state.pity.cardMisses = 0;
      state.cards[enemy.cardId] = (state.cards[enemy.cardId] || 0) + 1;
      audio.play("loot");
      addLog(`${guaranteed ? "[Card Pity!] " : ""}ดรอปการ์ด: ${D.CARDS[enemy.cardId].name}!`, guaranteed ? "pity" : "rare");
    } else {
      state.pity.cardMisses += 1;
    }

    // Consumable drop
    if (Math.random() < zone.consumableDropChance * dropScale) {
      const keys = Object.keys(D.CONSUMABLES);
      const pick = keys[Math.floor(Math.random() * keys.length)];
      state.consumables[pick] = (state.consumables[pick] || 0) + 1;
    }

    // Equipment drop + Auto-Sell
    const eqChance = Math.min(0.6, zone.equipDropChance * dropScale * (enemy.isBoss ? 2.4 : 1));
    if (Math.random() < eqChance) {
      const pool = zone.equipPool || ["dusk_shortsword", "mist_mail"];
      const tplId = pool[Math.floor(Math.random() * pool.length)];
      const roll = Math.random();
      let rarity = "common";
      if (roll < (enemy.isBoss ? 0.14 : 0.03) * Math.min(2, dropScale)) rarity = "legendary";
      else if (roll < (enemy.isBoss ? 0.34 : 0.12) * Math.min(2, dropScale)) rarity = "epic";
      else if (roll < (enemy.isBoss ? 0.65 : 0.34) * Math.min(2, dropScale)) rarity = "rare";

      const item = createEquipmentItem(tplId, rarity, 0);
      const autoMode = state.autoSell[rarity] || "keep";
      if (autoMode === "sell") {
        state.currencies.coins += item.sellValue;
        addLog(`Auto-Sell: ขาย ${item.name} (${D.RARITY_META[rarity].shortLabel}) ได้ +${item.sellValue} Coins`, "rare");
      } else if (autoMode === "salvage") {
        state.currencies.stones += item.salvageStones;
        addLog(`Auto-Salvage: ย่อย ${item.name} ได้ +${item.salvageStones} Stones`, "rare");
      } else {
        if (state.equipmentBag.length < 60) {
          state.equipmentBag.push(item);
          if (rarity === "epic" || rarity === "legendary") {
            audio.play("loot");
            addLog(`ดรอปอุปกรณ์ ${D.RARITY_META[rarity].shortLabel}: ${item.name}!`, "rare");
          }
        } else {
          state.currencies.coins += item.sellValue;
        }
      }
    }

    advanceAfterEnemyKilled(enemy);
    runtime.uiDirty = true;
  }

  function applyDamageToEnemy(enemy, rawPower, isCrit, dmgColor, cs, drainRatioOverride, bypassDef) {
    if (!enemy || enemy.hp <= 0) return 0;
    if (!enemy.aggro) wakeCluster(enemy.clusterId);
    const defMitigation = bypassDef ? 0 : enemy.def * 0.65;
    let dmg = Math.max(2, Math.round(rawPower - defMitigation));
    if (isCrit) dmg = Math.round(dmg * (cs.critDmg / 100));
    enemy.hp = Math.max(0, enemy.hp - dmg);
    enemy.hitFlashMs = 150;
    enemy.hitFlashColor = isCrit ? "#ffffff" : "#fca5a5";
    enemy.squashMs = 170;

    // Knockback away from hero
    const kDir = enemy.x >= runtime.hero.x ? 1 : -1;
    const kbForce = enemy.isBoss ? (isCrit ? 95 : 55) : isCrit ? 190 : 120;
    enemy.knockbackVx = kDir * kbForce;
    enemy.knockbackVy = (Math.random() - 0.5) * 28;

    if (isCrit) {
      spawnBurstParticles(enemy.x, enemy.y - 26 * enemy.sizeScale, "#fde047", 10, {
        speedMin: 80,
        speedMax: 240,
        lifeMs: 320,
        sizeMin: 2.2,
        sizeMax: 4.5,
        gravity: 110
      });
    } else {
      spawnBurstParticles(enemy.x, enemy.y - 22 * enemy.sizeScale, dmgColor || "#f8fafc", 4, {
        speedMin: 40,
        speedMax: 120,
        lifeMs: 240,
        sizeMin: 1.6,
        sizeMax: 3.2
      });
    }

    spawnFloatingText(
      enemy.x,
      enemy.y - 38 * enemy.sizeScale,
      isCrit ? `${fmt(dmg)} CRIT!` : fmt(dmg),
      isCrit ? "#facc15" : dmgColor || "#f8fafc",
      isCrit ? 17 : 13
    );

    // Lifesteal
    const totalDrain = (cs.lifesteal || 0) / 100 + (drainRatioOverride || 0);
    if (totalDrain > 0) {
      const towerRule = getActiveTowerRule();
      const healMult = towerRule ? towerRule.healMult : 1;
      const healAmt = Math.max(1, Math.round(dmg * totalDrain * healMult));
      state.hp = Math.min(cs.maxHp, state.hp + healAmt);
    }

    if (enemy.hp <= 0) {
      spawnBurstParticles(enemy.x, enemy.y - 24 * enemy.sizeScale, enemy.highlightColor || "#38bdf8", 16, {
        speedMin: 60,
        speedMax: 220,
        lifeMs: 460,
        sizeMin: 2.5,
        sizeMax: 5.5,
        gravity: -40
      });
      handleEnemyDefeated(enemy, cs);
    }
    return dmg;
  }

  function performBasicAttack(cs) {
    if (runtime.enemies.length === 0) return;
    let nearest = null;
    let nearestDist = Infinity;
    runtime.enemies.forEach((e) => {
      const d = Math.hypot(e.x - runtime.hero.x, e.y - runtime.hero.y);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = e;
      }
    });
    if (!nearest || nearestDist > cs.range + 26) return;

    runtime.hero.facing = nearest.x >= runtime.hero.x ? 1 : -1;
    runtime.hero.attackCdMs = cs.attackIntervalMs;
    runtime.hero.swingAnimMs = 220;
    runtime.hero.lungeMs = 190;
    runtime.hero.lungeMaxMs = 190;
    runtime.hero.lungeDist = cs.dmgStat === "atk" ? 16 : 8;

    const hitChance = Math.min(98, Math.max(55, 88 + (cs.hitRate - nearest.flee) * 0.45));
    if (Math.random() * 100 > hitChance) {
      audio.play("miss");
      spawnFloatingText(nearest.x, nearest.y - 36, "MISS", "#94a3b8", 13);
      return;
    }

    const useMatk = cs.dmgStat === "matk";
    const baseStat = useMatk ? cs.matk : cs.atk;
    const variance = 0.92 + Math.random() * 0.16;
    const isCrit = Math.random() * 100 < cs.critRate;
    const color = useMatk ? "#60a5fa" : cs.dmgStat === "ranged" ? "#4ade80" : "#f8fafc";
    const clsAccent = D.CLASSES[state.classId].accentColor || color;

    if (cs.dmgStat === "ranged" || cs.dmgStat === "matk") {
      runtime.projectiles.push({
        x: runtime.hero.x + runtime.hero.facing * 18,
        y: runtime.hero.y - 24,
        target: nearest,
        speed: 700,
        kind: cs.dmgStat === "ranged" ? "arrow" : "orb",
        color: clsAccent,
        rawPower: baseStat * variance,
        isCrit,
        dmgColor: color,
        bypassDef: false,
        trail: []
      });
      audio.play(isCrit ? "crit" : "hit");
    } else {
      spawnVfx({
        kind: "crescent_wave",
        x: (runtime.hero.x + nearest.x) * 0.5,
        y: nearest.y - 24,
        facing: runtime.hero.facing,
        color: clsAccent,
        lifeMs: 200,
        maxLifeMs: 200,
        radius: 40,
        travel: 28,
        doubleLayer: false
      });
      audio.play(isCrit ? "crit" : "hit");
      applyDamageToEnemy(nearest, baseStat * variance, isCrit, color, cs, 0, false);
    }
  }

  function triggerSkill(slotIdx) {
    const skillId = state.skillDeck[slotIdx];
    if (!skillId) return false;
    const sk = D.SKILLS[skillId];
    if (!sk) return false;
    if (!state.unlockedSkills.includes(skillId)) return false;
    if (runtime.skillCooldowns[slotIdx] > 0) return false;

    const runeId = state.skillRunes[slotIdx] || "none";
    const rune = D.SKILL_RUNES[runeId] || D.SKILL_RUNES.none;
    const cs = computeStats();

    const mpCost = Math.max(1, Math.round(sk.mpCost * rune.mpMult * cs.skillMpMult));
    if (state.mp < mpCost) return false;

    // Require enemy for offensive skills
    const needsTarget = sk.type !== "heal" && sk.type !== "buff_combat" && sk.type !== "summon";
    if (needsTarget && runtime.enemies.length === 0) return false;

    state.mp -= mpCost;
    const finalCdMs = Math.max(900, Math.round(sk.cooldownSec * 1000 * rune.cdMult * cs.skillCdMult));
    runtime.skillCooldowns[slotIdx] = finalCdMs;
    runtime.hero.swingAnimMs = 280;
    runtime.hero.lungeMs = 240;
    runtime.hero.lungeMaxMs = 240;
    runtime.hero.lungeDist = sk.type === "multi_hit" || sk.type === "aoe_front" ? 24 : 12;
    audio.play("skill");

    const skColor = sk.color || "#38bdf8";
    const towerRule = getActiveTowerRule();
    const healMult = towerRule ? towerRule.healMult : 1;

    if (sk.healPct) {
      const healVal = Math.max(10, Math.round(cs.maxHp * sk.healPct * healMult));
      state.hp = Math.min(cs.maxHp, state.hp + healVal);
      spawnFloatingText(runtime.hero.x, runtime.hero.y - 52, `+${fmt(healVal)} HP`, "#34d399", 15);
    }

    // Heal & Combat Buff VFX (Magic rune circle underfoot + swirling aura motes)
    if (sk.type === "heal" || sk.type === "buff_combat") {
      if (sk.type === "buff_combat") {
        state.buffs.combatSkillUntil = Date.now() + (sk.durationSec || 10) * 1000;
        spawnFloatingText(runtime.hero.x, runtime.hero.y - 60, `${sk.name}!`, skColor, 14);
      }
      spawnVfx({
        kind: "aura_circle",
        x: runtime.hero.x,
        y: runtime.hero.y,
        color: skColor,
        healTint: sk.type === "heal" || Boolean(sk.healPct),
        lifeMs: 650,
        maxLifeMs: 650,
        radius: 44
      });
      spawnBurstParticles(runtime.hero.x, runtime.hero.y - 24, sk.type === "heal" ? "#34d399" : skColor, 18, {
        speedMin: 24,
        speedMax: 85,
        lifeMs: 560,
        sizeMin: 2.2,
        sizeMax: 4.5,
        gravity: -120,
        vyBias: -55,
        jitterX: 28,
        jitterY: 16
      });
      runtime.uiDirty = true;
      return true;
    }

    // Summon VFX (Summoning magic circle + Spirit Orbs with light trail)
    if (sk.type === "summon") {
      const count = sk.summonCount || 2;
      for (let i = 0; i < count; i++) {
        runtime.summons.push({
          angle: (Math.PI * 2 * i) / count,
          lifeMs: (sk.durationSec || 14) * 1000,
          fireCdMs: 360 + i * 240,
          powerMult: (sk.powerMult || 1.0) * rune.dmgMult * cs.skillDmgMult,
          color: skColor,
          trail: []
        });
      }
      spawnVfx({
        kind: "summon_circle",
        x: runtime.hero.x,
        y: runtime.hero.y,
        color: skColor,
        lifeMs: 680,
        maxLifeMs: 680,
        radius: 48
      });
      spawnBurstParticles(runtime.hero.x, runtime.hero.y - 28, skColor, 20, {
        speedMin: 35,
        speedMax: 115,
        lifeMs: 540,
        sizeMin: 2.5,
        sizeMax: 5,
        gravity: -110,
        vyBias: -45,
        jitterX: 30
      });
      spawnFloatingText(runtime.hero.x, runtime.hero.y - 58, `อัญเชิญ x${count}!`, skColor, 14);
      runtime.uiDirty = true;
      return true;
    }

    const baseStat =
      sk.damageType === "magic"
        ? cs.matk
        : sk.damageType === "hybrid"
        ? (cs.atk + cs.matk) * 0.72
        : cs.atk;
    const totalMult = (sk.powerMult || 2) * rune.dmgMult * cs.skillDmgMult;

    let totalDmgDealt = 0;
    const sortedEnemies = [...runtime.enemies].sort(
      (a, b) =>
        Math.hypot(a.x - runtime.hero.x, a.y - runtime.hero.y) -
        Math.hypot(b.x - runtime.hero.x, b.y - runtime.hero.y)
    );
    const leadTarget = sortedEnemies[0];
    if (leadTarget) {
      runtime.hero.facing = leadTarget.x >= runtime.hero.x ? 1 : -1;
    }
    const localTargets = sortedEnemies.filter(
      (e) => Math.hypot(e.x - runtime.hero.x, e.y - runtime.hero.y) <= Math.max(260, cs.range + 90)
    );
    const targets = localTargets.length > 0 ? localTargets : leadTarget ? [leadTarget] : [];

    if (sk.type === "aoe_front") {
      // Double-layered pointed crescent sword wave sweeping forward + light sparks
      triggerScreenShake(180, 5.5);
      spawnHeroAfterimage(skColor);
      spawnVfx({
        kind: "crescent_wave",
        x: runtime.hero.x + runtime.hero.facing * 26,
        y: runtime.hero.y - 26,
        facing: runtime.hero.facing,
        color: skColor,
        lifeMs: 320,
        maxLifeMs: 320,
        radius: 68,
        travel: 150,
        doubleLayer: true
      });
      spawnBurstParticles(
        runtime.hero.x + runtime.hero.facing * 72,
        runtime.hero.y - 26,
        skColor,
        18,
        {
          speedMin: 90,
          speedMax: 260,
          lifeMs: 360,
          sizeMin: 2,
          sizeMax: 4.8,
          angleCenter: runtime.hero.facing > 0 ? 0 : Math.PI,
          angleSpread: Math.PI * 0.75
        }
      );
      targets.forEach((e) => {
        const isCrit = Math.random() * 100 < cs.critRate + (sk.bonusCrit || 0);
        totalDmgDealt += applyDamageToEnemy(
          e,
          baseStat * totalMult,
          isCrit,
          skColor,
          cs,
          sk.drainRatio || 0,
          false
        );
      });
    } else if (sk.type === "nova_heal") {
      // Expanding Shockwave Ring + Radiant Pillar + Rising Emerald Heal Motes
      triggerScreenShake(200, 6.2);
      spawnVfx({
        kind: "nova_pillar",
        x: runtime.hero.x,
        y: runtime.hero.y,
        color: skColor,
        lifeMs: 460,
        maxLifeMs: 460,
        radius: 135
      });
      spawnBurstParticles(runtime.hero.x, runtime.hero.y - 18, skColor, 20, {
        speedMin: 110,
        speedMax: 280,
        lifeMs: 420,
        sizeMin: 2.2,
        sizeMax: 4.8,
        gravity: 40
      });
      spawnBurstParticles(runtime.hero.x, runtime.hero.y - 24, "#34d399", 14, {
        speedMin: 24,
        speedMax: 75,
        lifeMs: 560,
        sizeMin: 2.2,
        sizeMax: 4.2,
        gravity: -130,
        vyBias: -55,
        jitterX: 28
      });
      targets.forEach((e) => {
        const isCrit = Math.random() * 100 < cs.critRate + (sk.bonusCrit || 0);
        totalDmgDealt += applyDamageToEnemy(
          e,
          baseStat * totalMult,
          isCrit,
          skColor,
          cs,
          sk.drainRatio || 0,
          false
        );
      });
    } else if (sk.type === "meteor_aoe") {
      // Glowing ground magic circle -> Meteors / Starfalls / Abyssal Scythe plunging diagonally -> Wide Explosion
      const tx = leadTarget ? leadTarget.x : runtime.hero.x + runtime.hero.facing * 140;
      const ty = leadTarget ? leadTarget.y : runtime.hero.y;
      const subtype = sk.id === "abyssal_reap" ? "scythe" : sk.id === "starfall_cataclysm" ? "starfall" : "meteor";
      triggerScreenShake(250, 7.8);

      spawnVfx({
        kind: "magic_circle",
        x: tx,
        y: ty,
        color: skColor,
        lifeMs: 540,
        maxLifeMs: 540,
        radius: 86
      });

      const dropCount = subtype === "starfall" ? 3 : 1;
      for (let m = 0; m < dropCount; m++) {
        const ox = dropCount > 1 ? (m - 1) * 44 : 0;
        const oy = dropCount > 1 ? (m % 2 === 0 ? -10 : 12) : 0;
        spawnVfx({
          kind: "meteor_drop",
          subtype,
          delayMs: m * 70,
          x: tx + ox,
          y: ty + oy,
          startX: tx + ox - 140 * runtime.hero.facing,
          startY: ty + oy - 250,
          color: skColor,
          lifeMs: 260,
          maxLifeMs: 260,
          radius: subtype === "starfall" ? 68 : 95
        });
      }

      spawnBurstParticles(tx, ty - 14, skColor, 24, {
        speedMin: 100,
        speedMax: 310,
        lifeMs: 480,
        sizeMin: 2.5,
        sizeMax: 5.5,
        gravity: 90,
        jitterX: 28,
        jitterY: 16
      });

      const clusterTargets = sortedEnemies.filter(
        (e) => Math.hypot(e.x - tx, e.y - ty) <= 240
      );
      (clusterTargets.length > 0 ? clusterTargets : targets).forEach((e) => {
        const isCrit = Math.random() * 100 < cs.critRate + (sk.bonusCrit || 0);
        totalDmgDealt += applyDamageToEnemy(
          e,
          baseStat * totalMult,
          isCrit,
          skColor,
          cs,
          sk.drainRatio || 0,
          false
        );
      });
    } else if (sk.type === "arrow_rain") {
      // Waves of glowing arrows plunging diagonally from the sky across the targeted cluster
      const rainCenter = leadTarget || { x: runtime.hero.x + runtime.hero.facing * 160, y: runtime.hero.y };
      const rainTargets = sortedEnemies.filter(
        (e) => Math.hypot(e.x - rainCenter.x, e.y - rainCenter.y) <= 240
      );
      const activeRainTargets = rainTargets.length > 0 ? rainTargets : targets;
      const cx =
        activeRainTargets.length > 0
          ? activeRainTargets.reduce((acc, t) => acc + t.x, 0) / activeRainTargets.length
          : runtime.hero.x + runtime.hero.facing * 160;
      const cy =
        activeRainTargets.length > 0
          ? activeRainTargets.reduce((acc, t) => acc + t.y, 0) / activeRainTargets.length
          : runtime.hero.y;
      triggerScreenShake(190, 5.5);

      for (let a = 0; a < 15; a++) {
        const targetPick = activeRainTargets[a % Math.max(1, activeRainTargets.length)];
        const ax = (targetPick ? targetPick.x : cx) + (Math.random() - 0.5) * 140;
        const ay = (targetPick ? targetPick.y : cy) + (Math.random() - 0.5) * 70;
        spawnVfx({
          kind: "rain_arrow",
          delayMs: Math.floor(a / 5) * 85 + Math.random() * 45,
          x: ax,
          y: ay,
          startX: ax - 95 * runtime.hero.facing,
          startY: ay - 220,
          color: skColor,
          lifeMs: 230,
          maxLifeMs: 230
        });
      }

      activeRainTargets.forEach((e) => {
        const isCrit = Math.random() * 100 < cs.critRate + (sk.bonusCrit || 0);
        totalDmgDealt += applyDamageToEnemy(
          e,
          baseStat * totalMult,
          isCrit,
          skColor,
          cs,
          sk.drainRatio || 0,
          false
        );
        spawnBurstParticles(e.x, e.y - 18, skColor, 8, {
          speedMin: 60,
          speedMax: 180,
          lifeMs: 320,
          sizeMin: 2,
          sizeMax: 3.8
        });
      });
    } else if (sk.type === "multi_hit") {
      const target = leadTarget;
      const hits = sk.hits || 3;
      triggerScreenShake(170, 5.8);
      spawnHeroAfterimage(skColor);
      if (target) {
        const angles = [-0.78, 0.78, -0.22, 1.18, 0.18];
        for (let s = 0; s < hits; s++) {
          spawnVfx({
            kind: "slash_cut",
            delayMs: s * 55,
            x: target.x + (Math.random() - 0.5) * 18,
            y: target.y - 24 * target.sizeScale + (Math.random() - 0.5) * 18,
            angle: angles[s % angles.length],
            length: 78 + (s === hits - 1 ? 22 : 0),
            color: skColor,
            lifeMs: 210,
            maxLifeMs: 210
          });
        }
        spawnBurstParticles(target.x, target.y - 24, skColor, 16, {
          speedMin: 110,
          speedMax: 290,
          lifeMs: 340,
          sizeMin: 2,
          sizeMax: 4.2
        });
      }
      for (let h = 0; h < hits; h++) {
        if (!target || target.hp <= 0) break;
        const isCrit = Math.random() * 100 < cs.critRate + (sk.bonusCrit || 0);
        totalDmgDealt += applyDamageToEnemy(target, baseStat * totalMult, isCrit, skColor, cs, 0, false);
      }
    } else if (sk.type === "snipe_pierce") {
      const target = leadTarget;
      if (target) {
        triggerScreenShake(185, 6.0);
        const startX = runtime.hero.x + runtime.hero.facing * 20;
        const startY = runtime.hero.y - 26;
        const ang = Math.atan2(target.y - 22 - startY, target.x - startX);
        const endX = startX + Math.cos(ang) * 900;
        const endY = startY + Math.sin(ang) * 900;

        // Full-screen laser trail + fast piercing arrow projectile
        spawnVfx({
          kind: "laser_beam",
          x1: startX,
          y1: startY,
          x2: endX,
          y2: endY,
          color: skColor,
          lifeMs: 280,
          maxLifeMs: 280
        });

        const isCrit = Math.random() * 100 < cs.critRate + (sk.bonusCrit || 0);
        runtime.projectiles.push({
          x: startX,
          y: startY,
          target,
          speed: 1120,
          kind: "snipe_arrow",
          angle: ang,
          color: skColor,
          rawPower: baseStat * totalMult,
          isCrit,
          dmgColor: skColor,
          bypassDef: true,
          trail: []
        });
      }
    }

    if (rune.drainPct > 0 && totalDmgDealt > 0) {
      const drainHeal = Math.max(1, Math.round(totalDmgDealt * rune.drainPct * healMult));
      state.hp = Math.min(cs.maxHp, state.hp + drainHeal);
    }
    if (rune.mpRefund > 0) {
      state.mp = Math.min(cs.maxMp, state.mp + rune.mpRefund);
    }

    runtime.uiDirty = true;
    return true;
  }

  function useConsumable(itemId, isAuto) {
    const item = D.CONSUMABLES[itemId];
    if (!item) return false;
    if ((state.consumables[itemId] || 0) <= 0) return false;

    const cs = computeStats();
    const towerRule = getActiveTowerRule();
    const healMult = towerRule ? towerRule.healMult : 1;

    if (item.effectType === "heal") {
      if (state.hp >= cs.maxHp) return false;
      state.consumables[itemId] -= 1;
      const val = Math.max(25, Math.round(cs.maxHp * item.value * healMult));
      state.hp = Math.min(cs.maxHp, state.hp + val);
      audio.play("potion");
      spawnFloatingText(runtime.hero.x, runtime.hero.y - 46, `+${fmt(val)} HP`, "#34d399", 14);
      if (!isAuto) addLog(`ดื่ม ${item.name} ฟื้นฟู +${fmt(val)} HP`, "success");
    } else if (item.effectType === "heal_mp") {
      if (state.mp >= cs.maxMp) return false;
      state.consumables[itemId] -= 1;
      const val = Math.max(15, Math.round(cs.maxMp * item.value));
      state.mp = Math.min(cs.maxMp, state.mp + val);
      audio.play("potion");
      spawnFloatingText(runtime.hero.x, runtime.hero.y - 46, `+${fmt(val)} MP`, "#60a5fa", 14);
      if (!isAuto) addLog(`ดื่ม ${item.name} ฟื้นฟู +${fmt(val)} MP`, "success");
    } else if (item.effectType === "buff_atk") {
      state.consumables[itemId] -= 1;
      state.buffs.atkUntil = Date.now() + item.durationSec * 1000;
      audio.play("potion");
      addLog(`ใช้ ${item.name} (+25% ATK/MATK นาน ${item.durationSec} วิ)`, "rare");
    } else if (item.effectType === "buff_luck") {
      state.consumables[itemId] -= 1;
      state.buffs.luckUntil = Date.now() + item.durationSec * 1000;
      audio.play("potion");
      addLog(`ใช้ ${item.name} (+35% Coins/EXP นาน ${item.durationSec} วิ)`, "rare");
    } else if (item.effectType === "grant_exp") {
      state.consumables[itemId] -= 1;
      const expGain = Math.round(expForNextLevel(state.level) * item.value);
      gainExp(expGain);
      addLog(`อ่าน ${item.name} ได้รับ +${fmt(expGain)} EXP!`, "level");
    }
    runtime.uiDirty = true;
    return true;
  }

  // =========================================================================
  // 7. Mining Parallel Loop & Game Tick (NO Telegraph / NO Dash)
  // =========================================================================
  function updateMining(dtMs) {
    if (!state.mining.active) return;
    const speedBonus = 1 + (state.rebirth.upgrades.mining_speed || 0) * 0.25 + (state.mining.level - 1) * 0.04;
    state.mining.progressMs += dtMs * speedBonus;
    if (state.mining.progressMs < state.mining.intervalMs) return;

    state.mining.progressMs -= state.mining.intervalMs;
    const mLv = state.mining.level;
    const rebirthBonus = (state.rebirth.upgrades.mining_speed || 0) * 0.03;

    let oreId = "iron";
    const roll = Math.random();
    if (mLv >= D.ORES.orichalcum.minLevel && roll < 0.14 + rebirthBonus) {
      oreId = "orichalcum";
    } else if (mLv >= D.ORES.mithril.minLevel && roll < 0.42 + rebirthBonus) {
      oreId = "mithril";
    }

    const qty = Math.random() < 0.22 ? 2 : 1;
    state.ores[oreId] = (state.ores[oreId] || 0) + qty;
    state.mining.exp += oreId === "orichalcum" ? 26 : oreId === "mithril" ? 14 : 8;

    while (state.mining.exp >= expForMiningNextLevel(state.mining.level)) {
      state.mining.exp -= expForMiningNextLevel(state.mining.level);
      state.mining.level += 1;
      addLog(`Mining Level อัปเป็น Lv.${state.mining.level}!`, "success");
    }
    runtime.uiDirty = true;
  }

  function updateGame(dtMs) {
    const dtSec = dtMs / 1000;
    const cs = computeStats();
    const now = Date.now();
    state.hp = Math.min(cs.maxHp, state.hp);
    state.mp = Math.min(cs.maxMp, state.mp);

    // Cooldowns, Timers & Natural Regen
    runtime.hero.attackCdMs = Math.max(0, runtime.hero.attackCdMs - dtMs);
    runtime.hero.swingAnimMs = Math.max(0, runtime.hero.swingAnimMs - dtMs);
    runtime.hero.lungeMs = Math.max(0, runtime.hero.lungeMs - dtMs);
    runtime.hero.hitFlashMs = Math.max(0, runtime.hero.hitFlashMs - dtMs);
    runtime.hero.squashMs = Math.max(0, runtime.hero.squashMs - dtMs);
    runtime.hero.afterimageCdMs = Math.max(0, runtime.hero.afterimageCdMs - dtMs);
    runtime.screenShakeMs = Math.max(0, runtime.screenShakeMs - dtMs);
    runtime.autoHpCooldownMs = Math.max(0, runtime.autoHpCooldownMs - dtMs);
    runtime.autoMpCooldownMs = Math.max(0, runtime.autoMpCooldownMs - dtMs);

    for (let i = 0; i < 4; i++) {
      runtime.skillCooldowns[i] = Math.max(0, runtime.skillCooldowns[i] - dtMs);
    }

    runtime.regenAccMs += dtMs;
    if (runtime.regenAccMs >= 1000) {
      runtime.regenAccMs -= 1000;
      const towerRule = getActiveTowerRule();
      const healMult = towerRule ? towerRule.healMult : 1;
      state.hp = Math.min(cs.maxHp, state.hp + Math.max(2, Math.round(cs.maxHp * 0.015 * healMult)));
      state.mp = Math.min(cs.maxMp, state.mp + Math.max(2, Math.round(cs.maxMp * 0.03 + cs.int * 0.2)));
    }

    // Auto-Potion Check
    if (state.autoPotion.hpPct > 0 && runtime.autoHpCooldownMs <= 0) {
      if ((state.hp / cs.maxHp) * 100 <= state.autoPotion.hpPct && (state.consumables.crimson_vial || 0) > 0) {
        if (useConsumable("crimson_vial", true)) runtime.autoHpCooldownMs = 1200;
      }
    }
    if (state.autoPotion.mpPct > 0 && runtime.autoMpCooldownMs <= 0) {
      if ((state.mp / cs.maxMp) * 100 <= state.autoPotion.mpPct && (state.consumables.mana_vial || 0) > 0) {
        if (useConsumable("mana_vial", true)) runtime.autoMpCooldownMs = 1200;
      }
    }

    // Parallel Mining
    updateMining(dtMs);

    // Apply Hero Knockback
    if (Math.abs(runtime.hero.knockbackVx) > 0.5 || Math.abs(runtime.hero.knockbackVy) > 0.5) {
      runtime.hero.x += runtime.hero.knockbackVx * dtSec;
      runtime.hero.y += runtime.hero.knockbackVy * dtSec;
      const damp = Math.pow(0.0008, dtSec);
      runtime.hero.knockbackVx *= damp;
      runtime.hero.knockbackVy *= damp;
    } else {
      runtime.hero.knockbackVx = 0;
      runtime.hero.knockbackVy = 0;
    }

    // Hero Movement (WASD / Arrows / Click-to-Move / Auto-Hunt)
    let moveX = 0;
    let moveY = 0;
    if (runtime.keys.KeyW || runtime.keys.ArrowUp) moveY -= 1;
    if (runtime.keys.KeyS || runtime.keys.ArrowDown) moveY += 1;
    if (runtime.keys.KeyA || runtime.keys.ArrowLeft) moveX -= 1;
    if (runtime.keys.KeyD || runtime.keys.ArrowRight) moveX += 1;

    runtime.hero.isMoving = false;
    if (moveX !== 0 || moveY !== 0) {
      runtime.hero.moveTarget = null;
      const len = Math.hypot(moveX, moveY) || 1;
      runtime.hero.x += (moveX / len) * cs.moveSpeed * dtSec;
      runtime.hero.y += (moveY / len) * cs.moveSpeed * dtSec;
      if (moveX !== 0) runtime.hero.facing = moveX > 0 ? 1 : -1;
      runtime.hero.walkPhase += dtSec * 12;
      runtime.hero.isMoving = true;
    } else if (runtime.hero.moveTarget) {
      const dx = runtime.hero.moveTarget.x - runtime.hero.x;
      const dy = runtime.hero.moveTarget.y - runtime.hero.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= 6) {
        runtime.hero.moveTarget = null;
      } else {
        runtime.hero.x += (dx / dist) * cs.moveSpeed * dtSec;
        runtime.hero.y += (dy / dist) * cs.moveSpeed * dtSec;
        if (Math.abs(dx) > 2) runtime.hero.facing = dx > 0 ? 1 : -1;
        runtime.hero.walkPhase += dtSec * 12;
        runtime.hero.isMoving = true;
      }
    } else if (state.settings.autoHunt && runtime.enemies.length > 0) {
      let nearest = runtime.enemies[0];
      let minD = Math.hypot(nearest.x - runtime.hero.x, nearest.y - runtime.hero.y);
      for (let i = 1; i < runtime.enemies.length; i++) {
        const d = Math.hypot(runtime.enemies[i].x - runtime.hero.x, runtime.enemies[i].y - runtime.hero.y);
        if (d < minD) {
          minD = d;
          nearest = runtime.enemies[i];
        }
      }
      const stopDist = Math.max(46, cs.range - 18);
      if (minD > stopDist) {
        const dx = nearest.x - runtime.hero.x;
        const dy = nearest.y - runtime.hero.y;
        runtime.hero.x += (dx / minD) * cs.moveSpeed * dtSec;
        runtime.hero.y += (dy / minD) * cs.moveSpeed * dtSec;
        if (Math.abs(dx) > 2) runtime.hero.facing = dx > 0 ? 1 : -1;
        runtime.hero.walkPhase += dtSec * 11;
        runtime.hero.isMoving = true;
      } else {
        runtime.hero.facing = nearest.x >= runtime.hero.x ? 1 : -1;
        if (runtime.hero.attackCdMs <= 0) {
          performBasicAttack(cs);
        }
      }
    }

    // Clamp Hero inside Arena Bounds
    const b = D.ARENA_BOUNDS;
    runtime.hero.x = Math.max(b.minX, Math.min(b.maxX, runtime.hero.x));
    runtime.hero.y = Math.max(b.minY, Math.min(b.maxY, runtime.hero.y));

    // Smooth Camera Follow in 2400x900 World
    const worldW = D.WORLD_WIDTH || 2400;
    const worldH = D.WORLD_HEIGHT || 900;
    const camTargetX = Math.max(0, Math.min(worldW - 800, runtime.hero.x - 400));
    const camTargetY = Math.max(0, Math.min(worldH - 440, runtime.hero.y - 230));
    const camLerp = 1 - Math.pow(0.001, dtSec);
    runtime.camera.x += (camTargetX - runtime.camera.x) * camLerp;
    runtime.camera.y += (camTargetY - runtime.camera.y) * camLerp;

    // Afterimage Trail for agile classes or active speed/combat buffs
    const hasCombatBuff =
      state.buffs.overdriveUntil > now ||
      state.buffs.atkUntil > now ||
      state.buffs.combatSkillUntil > now ||
      state.buffs.blessingUntil > now ||
      state.buffs.luckUntil > now;
    const isAgileClass =
      state.classId === "assassin" ||
      state.classId === "shadow_lord" ||
      state.classId === "blade_dancer" ||
      state.classId === "archer" ||
      state.classId === "sniper" ||
      state.classId === "arcane_ranger";
    const showAfterimage =
      (runtime.hero.isMoving && (hasCombatBuff || isAgileClass || cs.moveSpeed >= 180)) ||
      (runtime.hero.lungeMs > 90 && (hasCombatBuff || isAgileClass));
    if (showAfterimage && runtime.hero.afterimageCdMs <= 0) {
      runtime.hero.afterimageCdMs = hasCombatBuff ? 42 : 58;
      spawnHeroAfterimage(hasCombatBuff ? "#fbbf24" : (D.CLASSES[state.classId] && D.CLASSES[state.classId].accentColor));
    }

    // Auto-Skill Execution (only when at least 1 enemy is aggro or within engagement range)
    if (state.settings.autoSkill && runtime.enemies.length > 0) {
      const hasEngageTarget = runtime.enemies.some(
        (e) => e.aggro || Math.hypot(e.x - runtime.hero.x, e.y - runtime.hero.y) <= Math.max(280, cs.range + 60)
      );
      if (hasEngageTarget) {
        for (let i = 0; i < 4; i++) {
          const skId = state.skillDeck[i];
          if (!skId || runtime.skillCooldowns[i] > 0) continue;
          const sk = D.SKILLS[skId];
          if (!sk) continue;
          if (sk.type === "heal" && state.hp > cs.maxHp * 0.72) continue;
          if (triggerSkill(i)) break;
        }
      }
    }

    // Update Summons (Autonomous Spirit Wisps / Soul Legion / Windrunner Spirit with Trails)
    for (let i = runtime.summons.length - 1; i >= 0; i--) {
      const sm = runtime.summons[i];
      sm.lifeMs -= dtMs;
      if (sm.lifeMs <= 0) {
        runtime.summons.splice(i, 1);
        continue;
      }
      sm.angle += dtSec * 2.8;
      const sx = runtime.hero.x + Math.cos(sm.angle) * 46;
      const sy = runtime.hero.y - 46 + Math.sin(sm.angle) * 16;
      if (!Array.isArray(sm.trail)) sm.trail = [];
      sm.trail.push({ x: sx, y: sy });
      if (sm.trail.length > 8) sm.trail.shift();

      sm.fireCdMs -= dtMs;
      if (sm.fireCdMs <= 0 && runtime.enemies.length > 0) {
        let nearestSm = null;
        let minSmD = Infinity;
        runtime.enemies.forEach((m) => {
          const d = Math.hypot(m.x - runtime.hero.x, m.y - runtime.hero.y);
          if (d < minSmD) {
            minSmD = d;
            nearestSm = m;
          }
        });
        if (nearestSm && minSmD <= 420) {
          sm.fireCdMs = 1050;
          const isCrit = Math.random() * 100 < cs.critRate;
          runtime.projectiles.push({
            x: sx,
            y: sy,
            target: nearestSm,
            speed: 620,
            kind: "wisp_orb",
            color: sm.color,
            rawPower: (cs.matk * 0.75 + cs.atk * 0.35) * sm.powerMult,
            isCrit,
            dmgColor: sm.color,
            bypassDef: false,
            trail: [{ x: sx, y: sy }]
          });
        }
      }
    }

    // Update Projectiles & Motion Trails
    for (let i = runtime.projectiles.length - 1; i >= 0; i--) {
      const p = runtime.projectiles[i];
      if (!p.target || p.target.hp <= 0) {
        runtime.projectiles.splice(i, 1);
        continue;
      }
      if (!Array.isArray(p.trail)) p.trail = [];
      p.trail.push({ x: p.x, y: p.y });
      if (p.trail.length > (p.kind === "snipe_arrow" ? 12 : 8)) p.trail.shift();

      const dx = p.target.x - p.x;
      const dy = p.target.y - 22 - p.y;
      const dist = Math.hypot(dx, dy);
      const step = p.speed * dtSec;
      if (dist <= step + 14) {
        const hitX = p.target.x;
        const hitY = p.target.y - 22;
        if (p.kind === "snipe_arrow") {
          const ang = Math.atan2(dy, dx);
          spawnVfx({
            kind: "pierce_ring",
            x: hitX + Math.cos(ang) * 24,
            y: hitY + Math.sin(ang) * 24,
            angle: ang,
            color: p.color,
            lifeMs: 280,
            maxLifeMs: 280,
            radius: 42
          });
          spawnBurstParticles(hitX + Math.cos(ang) * 18, hitY + Math.sin(ang) * 18, p.color, 16, {
            speedMin: 120,
            speedMax: 320,
            lifeMs: 320,
            sizeMin: 2,
            sizeMax: 4.2,
            angleCenter: ang,
            angleSpread: Math.PI * 0.55
          });
        } else {
          spawnBurstParticles(hitX, hitY, p.color, 7, {
            speedMin: 40,
            speedMax: 130,
            lifeMs: 230,
            sizeMin: 1.8,
            sizeMax: 3.4
          });
        }
        applyDamageToEnemy(p.target, p.rawPower, p.isCrit, p.dmgColor, cs, 0, p.bypassDef);
        runtime.projectiles.splice(i, 1);
      } else {
        p.x += (dx / dist) * step;
        p.y += (dy / dist) * step;
      }
    }

    // Update Monsters AI (Cluster Pack Aggro, Idle Wander, Procedural Lunge, Knockback, Attack VFX)
    for (let i = 0; i < runtime.enemies.length; i++) {
      const e = runtime.enemies[i];
      e.bobPhase += dtSec * 4;
      e.hitFlashMs = Math.max(0, e.hitFlashMs - dtMs);
      e.lungeMs = Math.max(0, (e.lungeMs || 0) - dtMs);
      e.squashMs = Math.max(0, (e.squashMs || 0) - dtMs);
      e.attackCdMs = Math.max(0, e.attackCdMs - dtMs);

      if (Math.abs(e.knockbackVx || 0) > 0.5 || Math.abs(e.knockbackVy || 0) > 0.5) {
        e.x += e.knockbackVx * dtSec;
        e.y += e.knockbackVy * dtSec;
        const damp = Math.pow(0.0005, dtSec);
        e.knockbackVx *= damp;
        e.knockbackVy *= damp;
        e.x = Math.max(b.minX, Math.min(b.maxX, e.x));
        e.y = Math.max(b.minY, Math.min(b.maxY, e.y));
      }

      const dx = runtime.hero.x - e.x;
      const dy = runtime.hero.y - e.y;
      const dist = Math.hypot(dx, dy);

      if (!e.aggro && dist <= (e.aggroRadius || 270)) {
        wakeCluster(e.clusterId);
      }

      if (!e.aggro) {
        e.wanderCdMs = (e.wanderCdMs || 0) - dtMs;
        if (e.wanderCdMs <= 0) {
          e.wanderCdMs = 1300 + Math.random() * 1600;
          const ang = Math.random() * Math.PI * 2;
          const r = 16 + Math.random() * 28;
          e.wanderTargetX = Math.max(b.minX + 18, Math.min(b.maxX - 18, (e.homeX || e.x) + Math.cos(ang) * r));
          e.wanderTargetY = Math.max(b.minY + 14, Math.min(b.maxY - 14, (e.homeY || e.y) + Math.sin(ang) * r));
        }
        const wdx = (e.wanderTargetX || e.x) - e.x;
        const wdy = (e.wanderTargetY || e.y) - e.y;
        const wdist = Math.hypot(wdx, wdy);
        if (wdist > 4) {
          const wSpd = Math.min(34, e.speed * 0.35);
          e.x += (wdx / wdist) * wSpd * dtSec;
          e.y += (wdy / wdist) * wSpd * dtSec;
          if (Math.abs(wdx) > 1.5) e.facing = wdx > 0 ? 1 : -1;
        }
        continue;
      }

      e.facing = dx >= 0 ? 1 : -1;
      const reach = 52 * Math.min(1.3, e.sizeScale);
      if (dist > reach) {
        e.x += (dx / dist) * e.speed * dtSec;
        e.y += (dy / dist) * e.speed * dtSec;
        e.x = Math.max(b.minX, Math.min(b.maxX, e.x));
        e.y = Math.max(b.minY, Math.min(b.maxY, e.y));
      } else if (e.attackCdMs <= 0) {
        e.attackCdMs = e.attackIntervalMs;
        e.lungeMs = 220;
        e.lungeMaxMs = 220;

        // Spawn Monster / Boss Signature Attack VFX
        if (e.shape === "beast") {
          spawnVfx({
            kind: "claw_slash",
            x: runtime.hero.x,
            y: runtime.hero.y - 24,
            facing: e.facing,
            color: "#ef4444",
            accent: "#c084fc",
            lifeMs: 240,
            maxLifeMs: 240,
            radius: 36
          });
          spawnBurstParticles(runtime.hero.x, runtime.hero.y - 24, "#f43f5e", 10, {
            speedMin: 70,
            speedMax: 190,
            lifeMs: 260,
            sizeMin: 2,
            sizeMax: 3.8
          });
        } else if (e.shape === "skeleton" || e.shape === "warrior") {
          spawnVfx({
            kind: "enemy_slash",
            x: runtime.hero.x,
            y: runtime.hero.y - 26,
            facing: e.facing,
            color: e.shape === "warrior" ? "#f43f5e" : "#a855f7",
            lifeMs: 240,
            maxLifeMs: 240,
            radius: 42
          });
          spawnBurstParticles(runtime.hero.x, runtime.hero.y - 24, "#c084fc", 9, {
            speedMin: 60,
            speedMax: 180,
            lifeMs: 260,
            sizeMin: 2,
            sizeMax: 3.6
          });
        } else if (e.shape === "slime" || e.shape === "golem") {
          const impactColor = e.shape === "golem" ? (e.highlightColor || "#fb923c") : (e.highlightColor || "#4ade80");
          spawnVfx({
            kind: "ground_impact",
            x: runtime.hero.x,
            y: runtime.hero.y,
            color: impactColor,
            lifeMs: 320,
            maxLifeMs: 320,
            radius: e.isBoss ? 74 : 52
          });
          spawnBurstParticles(runtime.hero.x, runtime.hero.y - 6, impactColor, e.isBoss ? 18 : 12, {
            speedMin: 60,
            speedMax: 210,
            lifeMs: 360,
            sizeMin: 2.2,
            sizeMax: 4.5,
            gravity: 210,
            vyBias: -80
          });
        }

        if (e.shape === "winged" || e.shape === "dragon" || e.isBoss) {
          const waveColor = e.isBoss ? (e.highlightColor || "#fb7185") : (e.bodyColor || "#a855f7");
          spawnVfx({
            kind: "dark_wave",
            x1: e.x + e.facing * 18,
            y1: e.y - 30 * e.sizeScale,
            x2: runtime.hero.x,
            y2: runtime.hero.y - 24,
            color: waveColor,
            isBoss: e.isBoss,
            lifeMs: 280,
            maxLifeMs: 280
          });
          spawnBurstParticles(runtime.hero.x, runtime.hero.y - 24, waveColor, e.isBoss ? 18 : 12, {
            speedMin: 80,
            speedMax: 240,
            lifeMs: 340,
            sizeMin: 2.4,
            sizeMax: 4.8
          });
          if (e.isBoss) {
            triggerScreenShake(220, 7.2);
          }
        }

        // Player Evasion check
        if (Math.random() * 100 < cs.evasion) {
          spawnFloatingText(runtime.hero.x, runtime.hero.y - 54, "DODGE", "#38bdf8", 12);
        } else {
          const dmg = Math.max(1, Math.round(e.atk - cs.def * 0.72));
          state.hp = Math.max(0, state.hp - dmg);
          runtime.hero.hitFlashMs = 160;
          runtime.hero.hitFlashColor = e.isBoss ? "#ef4444" : "#fca5a5";
          runtime.hero.squashMs = 160;
          runtime.hero.knockbackVx = e.facing * (e.isBoss ? 180 : 105);
          if (e.isBoss) triggerScreenShake(230, 7.5);
          spawnFloatingText(runtime.hero.x, runtime.hero.y - 48, `-${fmt(dmg)}`, "#fca5a5", 13);

          // Damage Reflection (Paladin / Eternal Bulwark)
          if (cs.reflectPct > 0 && e.hp > 0) {
            const refDmg = Math.max(1, Math.round(dmg * (cs.reflectPct / 100)));
            e.hp = Math.max(0, e.hp - refDmg);
            e.hitFlashMs = 110;
            e.hitFlashColor = "#c084fc";
            spawnFloatingText(e.x, e.y - 44, `สะท้อน ${fmt(refDmg)}`, "#c084fc", 12);
            if (e.hp <= 0) {
              handleEnemyDefeated(e, cs);
              i--;
              continue;
            }
          }

          // Hero Defeat Recovery + Smart AFK Safety
          if (state.hp <= 0) {
            state.hp = Math.round(cs.maxHp * 0.65);
            state.mp = Math.round(cs.maxMp * 0.5);
            if (state.tower.inTower) {
              state.tower.inTower = false;
              runtime.stageDeaths = 0;
              runtime.lastDeathStageKey = "";
              addLog(`คุณพ่ายแพ้ใน Abyss Tower ชั้น ${state.tower.currentFloor} และถูกส่งกลับโซนฟาร์ม`, "danger");
              setupCurrentWave(false);
            } else {
              const stageKey = `${state.zoneProgress.currentZoneId}:${state.zoneProgress.currentStage}`;
              if (runtime.lastDeathStageKey === stageKey) {
                runtime.stageDeaths += 1;
              } else {
                runtime.lastDeathStageKey = stageKey;
                runtime.stageDeaths = 1;
              }

              if (runtime.stageDeaths >= 2) {
                state.zoneProgress.autoPush = false;
                if (state.zoneProgress.currentStage > 1) {
                  state.zoneProgress.currentStage = Math.max(1, state.zoneProgress.currentStage - 1);
                }
                runtime.stageDeaths = 0;
                runtime.lastDeathStageKey = "";
                addLog(
                  `[Smart AFK Safety] พ่ายแพ้ติดต่อกัน 2 ครั้งที่ด่านเดิม! ปิดไต่ด่านอัตโนมัติชั่วคราวและถอยกลับด่าน ${state.zoneProgress.currentStage}`,
                  "danger"
                );
                saveState();
              } else {
                addLog(
                  `HP หมด! ฟื้นตัวที่ด่าน ${state.zoneProgress.currentStage} (1/2 — หากแพ้อีกครั้งจะถอยด่านอัตโนมัติ)`,
                  "danger"
                );
              }
              setupCurrentWave(false);
            }
            break;
          }
        }
      }
    }

    // Update Visual FX (Slashes, All Skill VFX, Particles, Afterimages, Floating Numbers)
    for (let i = runtime.slashes.length - 1; i >= 0; i--) {
      runtime.slashes[i].lifeMs -= dtMs;
      if (runtime.slashes[i].lifeMs <= 0) runtime.slashes.splice(i, 1);
    }
    for (let i = runtime.vfx.length - 1; i >= 0; i--) {
      const v = runtime.vfx[i];
      if (v.delayMs > 0) {
        v.delayMs -= dtMs;
        continue;
      }
      v.lifeMs -= dtMs;
      if (v.lifeMs <= 0) runtime.vfx.splice(i, 1);
    }
    for (let i = runtime.particles.length - 1; i >= 0; i--) {
      const pt = runtime.particles[i];
      pt.lifeMs -= dtMs;
      if (pt.lifeMs <= 0) {
        runtime.particles.splice(i, 1);
        continue;
      }
      pt.vy += (pt.gravity || 0) * dtSec;
      pt.x += pt.vx * dtSec;
      pt.y += pt.vy * dtSec;
      pt.vx *= Math.pow(0.25, dtSec);
    }
    for (let i = runtime.afterimages.length - 1; i >= 0; i--) {
      runtime.afterimages[i].lifeMs -= dtMs;
      if (runtime.afterimages[i].lifeMs <= 0) runtime.afterimages.splice(i, 1);
    }
    for (let i = runtime.floatingTexts.length - 1; i >= 0; i--) {
      const ft = runtime.floatingTexts[i];
      ft.lifeMs -= dtMs;
      ft.y += ft.vy * dtSec;
      if (ft.lifeMs <= 0) runtime.floatingTexts.splice(i, 1);
    }

    // Throttled UI sync
    runtime.uiThrottleMs += dtMs;
    if (runtime.uiDirty || runtime.uiThrottleMs >= 160) {
      runtime.uiThrottleMs = 0;
      runtime.uiDirty = false;
      updateLiveHudAndBars();
    }
  }

  // =========================================================================
  // 8. Canvas 2.5D Anime Stylized Rendering & Custom PNG Chroma-Key
  // =========================================================================
  function initAmbientParticles() {
    const worldW = D.WORLD_WIDTH || 2400;
    const worldH = D.WORLD_HEIGHT || 900;
    runtime.ambientParticles = [];
    for (let i = 0; i < 90; i++) {
      runtime.ambientParticles.push({
        x: Math.random() * worldW,
        y: Math.random() * worldH,
        r: 1.4 + Math.random() * 2.8,
        vx: -10 - Math.random() * 18,
        vy: -4 + Math.random() * 8
      });
    }
  }

  function drawSceneBackground(ctx, zone, nowSec) {
    const worldW = D.WORLD_WIDTH || 2400;
    const worldH = D.WORLD_HEIGHT || 900;
    const camX = runtime.camera.x;
    const pal = state.tower.inTower
      ? {
          skyTop: "#120612",
          skyBottom: "#2b0d24",
          sunColor: "#e879f9",
          hillFar: "#1e091b",
          hillNear: "#2c0d26",
          groundTop: "#291024",
          groundBottom: "#120612",
          particleColor: "rgba(232, 121, 249, 0.55)"
        }
      : zone.palette;

    // Sky Backdrop (visible when near northern horizon)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, 240);
    skyGrad.addColorStop(0, pal.skyTop);
    skyGrad.addColorStop(1, pal.skyBottom);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, worldW, 240);

    // Parallax Moon / Celestial Glow
    ctx.save();
    ctx.fillStyle = pal.sunColor;
    ctx.shadowColor = pal.sunColor;
    ctx.shadowBlur = 28;
    ctx.beginPath();
    ctx.arc(camX * 0.78 + 670, 74, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Parallax Far & Near Hills spanning 2400px
    ctx.fillStyle = pal.hillFar;
    ctx.beginPath();
    ctx.moveTo(0, 225);
    for (let x = 0; x < worldW; x += 400) {
      ctx.quadraticCurveTo(x + 140, 130, x + 260, 195);
      ctx.quadraticCurveTo(x + 340, 145, x + 400, 200);
    }
    ctx.lineTo(worldW, 225);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = pal.hillNear;
    ctx.beginPath();
    ctx.moveTo(0, 225);
    for (let x = 0; x < worldW; x += 480) {
      ctx.quadraticCurveTo(x + 180, 165, x + 320, 212);
      ctx.quadraticCurveTo(x + 410, 168, x + 480, 215);
    }
    ctx.lineTo(worldW, 225);
    ctx.closePath();
    ctx.fill();

    // Wide 2400x900 Ground Stage
    const groundGrad = ctx.createLinearGradient(0, 215, 0, worldH);
    groundGrad.addColorStop(0, pal.groundTop);
    groundGrad.addColorStop(1, pal.groundBottom);
    ctx.fillStyle = groundGrad;
    ctx.fillRect(0, 215, worldW, worldH - 215);

    // Subtle World Grid Lines (2.5D depth)
    ctx.strokeStyle = "rgba(255,255,255,0.035)";
    ctx.lineWidth = 1;
    for (let y = 240; y < worldH; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(worldW, y);
      ctx.stroke();
    }
    for (let x = 160; x < worldW; x += 160) {
      ctx.beginPath();
      ctx.moveTo(x, 225);
      ctx.lineTo(x, worldH);
      ctx.stroke();
    }

    // Deterministic Scenic Landmarks across 2400x900 so exploration feels vivid
    const b = D.ARENA_BOUNDS;
    ctx.strokeStyle = "rgba(255,255,255,0.07)";
    ctx.lineWidth = 2;
    ctx.strokeRect(b.minX - 18, b.minY - 12, b.maxX - b.minX + 36, b.maxY - b.minY + 28);

    const landmarkCoords = [
      [220, 330], [560, 740], [820, 410], [1040, 680],
      [1320, 320], [1540, 770], [1820, 430], [2120, 660], [2240, 340]
    ];
    landmarkCoords.forEach(([lx, ly], idx) => {
      ctx.save();
      ctx.translate(lx, ly);
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.beginPath();
      ctx.ellipse(0, 4, 22, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      if (idx % 2 === 0) {
        // Ancient Rune Pillar
        ctx.fillStyle = pal.hillNear;
        ctx.fillRect(-7, -36, 14, 38);
        ctx.fillStyle = pal.sunColor;
        ctx.globalAlpha = 0.35 + Math.sin(nowSec * 2.4 + idx) * 0.15;
        ctx.fillRect(-3, -28, 6, 14);
      } else {
        // Boulder / Crystal Cluster
        ctx.fillStyle = pal.hillFar;
        ctx.beginPath();
        ctx.moveTo(-16, 2);
        ctx.lineTo(-8, -16);
        ctx.lineTo(6, -20);
        ctx.lineTo(16, 2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    });

    // Floating Atmospheric Particles across 2400x900
    ctx.fillStyle = pal.particleColor;
    runtime.ambientParticles.forEach((p) => {
      p.x += p.vx * 0.016;
      p.y += Math.sin(nowSec + p.x * 0.02) * 0.25 + p.vy * 0.016;
      if (p.x < -10) p.x = worldW + 10;
      if (p.y < 10) p.y = worldH - 10;
      if (p.y > worldH - 5) p.y = 15;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawAnimeHeroWeapon(ctx, style, trimColor, accentColor, swingRatio) {
    ctx.save();
    ctx.translate(15, -30);
    const swingAngle = swingRatio > 0 ? -0.9 + (1 - swingRatio) * 1.9 : -0.35;
    ctx.rotate(swingAngle);

    if (style === "bow" || style === "greatbow" || style === "arcane_bow") {
      ctx.strokeStyle = style === "arcane_bow" ? "#5eead4" : style === "greatbow" ? "#fde047" : "#a16207";
      ctx.lineWidth = style === "greatbow" ? 4.2 : 3.2;
      ctx.beginPath();
      ctx.arc(0, 0, 22, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255,255,255,0.65)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(4, -20);
      ctx.lineTo(4, 20);
      ctx.stroke();
      if (style === "arcane_bow") {
        ctx.fillStyle = "#2dd4bf";
        ctx.beginPath();
        ctx.arc(14, 0, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (style === "staff" || style === "arch_staff" || style === "scythe") {
      ctx.strokeStyle = "#78350f";
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(0, 18);
      ctx.lineTo(0, -34);
      ctx.stroke();
      if (style === "scythe") {
        ctx.fillStyle = "#10b981";
        ctx.beginPath();
        ctx.moveTo(0, -34);
        ctx.quadraticCurveTo(22, -40, 26, -18);
        ctx.quadraticCurveTo(14, -26, 0, -24);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = accentColor;
        ctx.shadowColor = accentColor;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(0, -36, style === "arch_staff" ? 7 : 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    } else if (style === "daggers" || style === "shadow_blades" || style === "twin_sabers") {
      ctx.fillStyle = accentColor;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(20, -14);
      ctx.lineTo(6, -2);
      ctx.closePath();
      ctx.fill();
    } else {
      // Swords: shortsword, broadsword, paladin_sword, greatsword
      const len = style === "greatsword" ? 44 : style === "paladin_sword" ? 38 : style === "broadsword" ? 34 : 28;
      const w = style === "greatsword" ? 7 : 5;
      ctx.fillStyle = "#475569";
      ctx.fillRect(-3, -2, 6, 10);
      ctx.fillStyle = trimColor;
      ctx.fillRect(-7, -3, 14, 3);
      ctx.fillStyle = style === "paladin_sword" ? "#fef08a" : style === "greatsword" ? "#fca5a5" : "#e2e8f0";
      ctx.beginPath();
      ctx.moveTo(-w / 2, -3);
      ctx.lineTo(-w / 2, -len);
      ctx.lineTo(0, -len - 8);
      ctx.lineTo(w / 2, -len);
      ctx.lineTo(w / 2, -3);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawAfterimages(ctx) {
    runtime.afterimages.forEach((ai) => {
      const alpha = Math.max(0, ai.lifeMs / ai.maxLifeMs) * 0.38;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha;
      ctx.translate(ai.x, ai.y);
      ctx.scale(ai.facing, 1);
      if (ai.sprite) {
        const targetH = 88;
        const w = ai.sprite.width || 64;
        const hImg = ai.sprite.height || 64;
        const targetW = targetH * (w / hImg);
        ctx.shadowColor = ai.color;
        ctx.shadowBlur = 14;
        ctx.drawImage(ai.sprite, -targetW / 2, -targetH + 6, targetW, targetH);
      } else {
        ctx.fillStyle = ai.color;
        ctx.beginPath();
        ctx.ellipse(0, -34, 15, 28, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    });
  }

  function drawHero(ctx, nowSec) {
    const h = runtime.hero;
    const cls = D.CLASSES[state.classId] || D.CLASSES.novice;
    const weapon = state.equipped.weapon;
    const refLv = weapon ? weapon.refine || 0 : 0;
    const refMeta = D.REFINE_TABLE[refLv] || D.REFINE_TABLE[0];
    const swingRatio = h.swingAnimMs > 0 ? h.swingAnimMs / 280 : 0;

    // Feet-pivoted procedural Squash & Stretch + Lunge + Knockback
    const breath = Math.sin(nowSec * 4.2);
    let scaleY = 1 + breath * 0.032;
    let scaleX = 1 - breath * 0.024;
    let hopY = 0;
    let lungeX = 0;
    let tilt = 0;

    if (h.isMoving) {
      hopY = -Math.abs(Math.sin(h.walkPhase)) * 5.5;
      const bounce = Math.cos(h.walkPhase * 2);
      scaleY *= 1 + bounce * 0.045;
      scaleX *= 1 - bounce * 0.032;
    }
    if (h.lungeMs > 0) {
      const lp = h.lungeMs / Math.max(1, h.lungeMaxMs);
      const lungeArc = Math.sin(lp * Math.PI);
      lungeX = lungeArc * (h.lungeDist || 16) * h.facing;
      tilt += 0.16 * lungeArc;
      scaleX *= 1 + 0.1 * lungeArc;
      scaleY *= 1 - 0.07 * lungeArc;
    }
    if (h.squashMs > 0) {
      const sp = h.squashMs / 160;
      scaleX *= 1 + 0.16 * sp;
      scaleY *= 1 - 0.15 * sp;
      tilt -= 0.14 * sp;
    }

    ctx.save();
    ctx.translate(h.x + lungeX, h.y);

    // Ground Shadow (anchored on floor)
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.ellipse(0, 4, 22 * (1 - Math.abs(hopY) * 0.025), 7, 0, 0, Math.PI * 2);
    ctx.fill();

    // Refine Aura (+1 .. +12)
    if (refMeta.auraColor) {
      ctx.save();
      ctx.strokeStyle = refMeta.auraColor;
      ctx.lineWidth = 1.8 + refLv * 0.14;
      ctx.globalAlpha = 0.5 + Math.sin(nowSec * 5) * 0.2;
      ctx.beginPath();
      ctx.ellipse(0, 2, 26 + refLv * 0.7, 9 + refLv * 0.25, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Pivot at feet (0, 0) + Hop + Tilt + Facing + Squash&Stretch
    ctx.translate(0, hopY);
    ctx.rotate(tilt * h.facing);
    ctx.scale(h.facing * scaleX, scaleY);

    // Priority 1: Admin uploaded custom .png Sprite; Priority 2: assets/ class sprite
    const heroSprite = runtime.customSpriteImg || getHeroAssetSprite();
    if (heroSprite) {
      const targetH = 88;
      const w = heroSprite.width || 64;
      const hImg = heroSprite.height || 64;
      const targetW = targetH * (w / hImg);
      ctx.save();
      if (swingRatio > 0) ctx.rotate(0.1 * swingRatio);
      if (h.hitFlashMs > 0) {
        ctx.filter = "brightness(2.2) saturate(1.4)";
        ctx.shadowColor = h.hitFlashColor || "#ef4444";
        ctx.shadowBlur = 14;
      }
      ctx.drawImage(heroSprite, -targetW / 2, -targetH + 6, targetW, targetH);
      ctx.restore();
      ctx.restore();
      return;
    }

    // --- Built-in Anime 2D Stylized Hero (Gender + 13 Class Outfits) ---
    const isFemale = state.gender === "female";
    const capeWave = Math.sin(nowSec * 5.2 + h.walkPhase) * 4;
    const hairColor = isFemale ? "#3b235a" : "#1e293b";
    const skinColor = "#fde4cf";
    const flashCol = h.hitFlashMs > 0 ? (h.hitFlashColor || "#ffffff") : null;

    // Flowing Cape
    ctx.fillStyle = cls.capeColor || "#64748b";
    ctx.beginPath();
    ctx.moveTo(-6, -42);
    ctx.quadraticCurveTo(-24, -22 + capeWave, -22, -2 + capeWave);
    ctx.lineTo(-4, -8);
    ctx.closePath();
    ctx.fill();

    // Female Back Twin-Tails
    if (isFemale) {
      ctx.fillStyle = hairColor;
      ctx.beginPath();
      ctx.moveTo(-8, -56);
      ctx.quadraticCurveTo(-24, -40 + capeWave * 0.7, -18, -22);
      ctx.quadraticCurveTo(-11, -32, -6, -48);
      ctx.closePath();
      ctx.fill();
    }

    // Legs & Boots
    const stride = h.isMoving ? Math.sin(h.walkPhase) * 4.5 : 0;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-8 + stride * 0.5, -18, 6, 18);
    ctx.fillRect(2 - stride * 0.5, -18, 6, 18);
    ctx.fillStyle = cls.trimColor || "#94a3b8";
    ctx.fillRect(-9 + stride * 0.5, -6, 7, 6);
    ctx.fillRect(2 - stride * 0.5, -6, 7, 6);

    // Body / Armor
    ctx.fillStyle = flashCol || cls.armorColor || "#334155";
    ctx.beginPath();
    if (isFemale) {
      ctx.moveTo(-9, -43);
      ctx.lineTo(9, -43);
      ctx.lineTo(14, -14);
      ctx.lineTo(-14, -14);
      ctx.closePath();
    } else {
      ctx.roundRect(-11, -44, 22, 28, 4);
    }
    ctx.fill();

    // Class Trim & Accent Core
    ctx.strokeStyle = cls.trimColor || "#e2e8f0";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = cls.accentColor || "#38bdf8";
    ctx.beginPath();
    ctx.arc(0, -32, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Shoulder Pauldrons
    if (!isFemale || cls.tier >= 2) {
      ctx.fillStyle = cls.trimColor || "#cbd5e1";
      ctx.beginPath();
      ctx.ellipse(-11, -40, 5, 3.5, -0.3, 0, Math.PI * 2);
      ctx.ellipse(11, -40, 5, 3.5, 0.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Head & Anime Face
    ctx.fillStyle = flashCol || skinColor;
    ctx.beginPath();
    ctx.arc(0, -54, 11.5, 0, Math.PI * 2);
    ctx.fill();

    // Anime Eyes
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(2, -56, 4.2, 4.8);
    ctx.fillStyle = cls.accentColor || "#38bdf8";
    ctx.fillRect(3, -55, 2.8, 3);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(4.2, -55.5, 1.4, 1.4);

    // Hair Bangs & Crown/Ribbon
    ctx.fillStyle = hairColor;
    ctx.beginPath();
    if (isFemale) {
      ctx.arc(0, -57, 12.2, Math.PI * 0.9, Math.PI * 2.1);
      ctx.lineTo(10, -51);
      ctx.lineTo(2, -57);
      ctx.lineTo(-4, -52);
      ctx.lineTo(-12, -51);
    } else {
      ctx.moveTo(-13, -54);
      ctx.lineTo(-14, -66);
      ctx.lineTo(-6, -63);
      ctx.lineTo(-2, -71);
      ctx.lineTo(4, -64);
      ctx.lineTo(12, -68);
      ctx.lineTo(11, -55);
      ctx.lineTo(3, -59);
      ctx.lineTo(-5, -56);
    }
    ctx.closePath();
    ctx.fill();

    if (isFemale) {
      ctx.fillStyle = cls.accentColor || "#f472b6";
      ctx.beginPath();
      ctx.arc(-8, -64, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Weapon
    drawAnimeHeroWeapon(ctx, cls.weaponStyle, cls.trimColor || "#e2e8f0", cls.accentColor || "#38bdf8", swingRatio);

    ctx.restore();
  }

  function drawMonster(ctx, e, nowSec) {
    const sc = e.sizeScale || 1;
    const breath = Math.sin(e.bobPhase + nowSec * 3.6);
    let scaleY = 1 + breath * 0.048;
    let scaleX = 1 - breath * 0.036;
    let hopY = e.shape === "winged" ? Math.sin(e.bobPhase + nowSec * 4.5) * 4 - 4 : 0;
    let lungeX = 0;
    let tilt = 0;

    if (e.lungeMs > 0) {
      const lp = e.lungeMs / Math.max(1, e.lungeMaxMs || 220);
      const lungeArc = Math.sin(lp * Math.PI);
      lungeX = lungeArc * (e.isBoss ? 20 : 14) * e.facing;
      tilt += 0.15 * lungeArc;
      scaleX *= 1 + 0.12 * lungeArc;
      scaleY *= 1 - 0.09 * lungeArc;
    }
    if (e.squashMs > 0) {
      const sp = e.squashMs / 170;
      scaleX *= 1 + 0.18 * sp;
      scaleY *= 1 - 0.16 * sp;
      tilt -= 0.13 * sp;
    }

    ctx.save();
    ctx.translate(e.x + lungeX, e.y);

    // Ground shadow
    ctx.fillStyle = "rgba(0,0,0,0.42)";
    ctx.beginPath();
    ctx.ellipse(0, 4, 20 * sc, 6.5 * sc, 0, 0, Math.PI * 2);
    ctx.fill();

    // Boss Aura Ring
    if (e.isBoss) {
      ctx.strokeStyle = "rgba(244, 63, 94, 0.75)";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(0, 2, (28 + Math.sin(nowSec * 5) * 2) * sc, 9 * sc, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Pivot at feet (0, 0) for Sprite & Vector
    const monSprite = getMonsterAssetSprite(e.templateId);
    ctx.save();
    ctx.translate(0, hopY);
    ctx.rotate(tilt * e.facing);
    if (monSprite) {
      // Monster PNG assets face left by default (facing === -1)
      ctx.scale(-e.facing * sc * scaleX, sc * scaleY);
      const targetH = e.isBoss ? 78 : 60;
      const w = monSprite.width || 64;
      const hImg = monSprite.height || 64;
      const targetW = targetH * (w / hImg);
      if (e.hitFlashMs > 0) {
        ctx.filter = "brightness(2.3) saturate(1.3)";
        ctx.shadowColor = e.hitFlashColor || "#ffffff";
        ctx.shadowBlur = 12;
      }
      ctx.drawImage(monSprite, -targetW / 2, -targetH + 6, targetW, targetH);
    } else {
      ctx.scale(e.facing * sc * scaleX, sc * scaleY);
      const bodyCol = e.hitFlashMs > 0 ? (e.hitFlashColor || "#ffffff") : e.bodyColor;
      ctx.fillStyle = bodyCol;

      if (e.shape === "slime") {
        ctx.beginPath();
        ctx.ellipse(0, -14, 18, 15, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = e.highlightColor;
        ctx.beginPath();
        ctx.ellipse(-5, -19, 5, 3, -0.4, 0, Math.PI * 2);
        ctx.fill();
      } else if (e.shape === "winged" || e.shape === "dragon") {
        ctx.fillStyle = e.highlightColor;
        ctx.beginPath();
        ctx.moveTo(-4, -28);
        ctx.lineTo(-26, -46);
        ctx.lineTo(-14, -20);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = bodyCol;
        ctx.beginPath();
        ctx.roundRect(-12, -38, 24, 34, 8);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.roundRect(-13, -40, 26, 36, 7);
        ctx.fill();
        ctx.fillStyle = e.highlightColor;
        ctx.fillRect(-10, -35, 20, 6);
      }

      ctx.fillStyle = e.eyeColor || "#fde047";
      ctx.fillRect(3, -28, 4, 4);
      ctx.fillRect(10, -28, 4, 4);
    }
    ctx.restore();

    // Name + HP Bar above Monster (upright, never squashed or flipped)
    const barW = Math.round(54 * Math.min(1.5, sc));
    const topY = -48 * sc - 8;
    ctx.fillStyle = "rgba(7, 9, 15, 0.85)";
    ctx.fillRect(-barW / 2 - 1, topY - 1, barW + 2, 7);
    ctx.fillStyle = e.isBoss ? "#f43f5e" : "#ef4444";
    ctx.fillRect(-barW / 2, topY, barW * Math.max(0, e.hp / e.maxHp), 5);

    ctx.font = "600 11px 'Noto Sans Thai', sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = e.isBoss ? "#fde047" : "#f1f5f9";
    ctx.fillText((e.isBoss ? "★ " : "") + e.name, 0, topY - 5);

    ctx.restore();
  }

  function drawVfxAndParticles(ctx, nowSec) {
    // 1. Additive VFX Layer
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    runtime.vfx.forEach((v) => {
      if (v.delayMs > 0) return;
      const p = 1 - Math.max(0, v.lifeMs / v.maxLifeMs); // 0 -> 1
      const alpha = Math.max(0, v.lifeMs / v.maxLifeMs);

      if (v.kind === "crescent_wave") {
        const travelX = (v.travel || 40) * p * v.facing;
        const r = (v.radius || 52) * (0.75 + p * 0.45);
        ctx.save();
        ctx.translate(v.x + travelX, v.y);
        ctx.scale(v.facing, 1);
        ctx.globalAlpha = alpha;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = v.doubleLayer ? 18 : 10;

        // Outer colored crescent (razor-sharp pointed tips)
        ctx.fillStyle = v.color;
        ctx.beginPath();
        ctx.moveTo(-r * 0.25, -r);
        ctx.quadraticCurveTo(r * 0.92, 0, -r * 0.25, r);
        ctx.quadraticCurveTo(r * 0.32, 0, -r * 0.25, -r);
        ctx.closePath();
        ctx.fill();

        // Inner bright white core crescent
        if (v.doubleLayer) {
          ctx.fillStyle = "#ffffff";
          ctx.globalAlpha = alpha * 0.94;
          ctx.beginPath();
          ctx.moveTo(-r * 0.14, -r * 0.84);
          ctx.quadraticCurveTo(r * 0.78, 0, -r * 0.14, r * 0.84);
          ctx.quadraticCurveTo(r * 0.38, 0, -r * 0.14, -r * 0.84);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      } else if (v.kind === "slash_cut") {
        // High-speed X-slash / combo cuts
        const len = v.length || 80;
        const thick = (1 - p * 0.6) * 8;
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.rotate(v.angle);
        ctx.globalAlpha = alpha;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 14;

        ctx.fillStyle = v.color;
        ctx.beginPath();
        ctx.moveTo(-len * 0.55, 0);
        ctx.quadraticCurveTo(0, -thick, len * 0.55, 0);
        ctx.quadraticCurveTo(0, thick, -len * 0.55, 0);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.moveTo(-len * 0.48, 0);
        ctx.quadraticCurveTo(0, -thick * 0.42, len * 0.48, 0);
        ctx.quadraticCurveTo(0, thick * 0.42, -len * 0.48, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (v.kind === "nova_pillar") {
        const ringR = (v.radius || 130) * (0.2 + p * 0.9);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 18;

        // Vertical Pillar of Light
        const pillarW = 46 * (1 - p * 0.55);
        const grad = ctx.createLinearGradient(v.x - pillarW, 0, v.x + pillarW, 0);
        grad.addColorStop(0, "rgba(0,0,0,0)");
        grad.addColorStop(0.35, v.color);
        grad.addColorStop(0.5, "#ffffff");
        grad.addColorStop(0.65, v.color);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(v.x - pillarW, v.y - 230, pillarW * 2, 236);

        // Expanding 2.5D Shockwave Rings
        ctx.strokeStyle = v.color;
        ctx.lineWidth = 4.5 * alpha + 1;
        ctx.beginPath();
        ctx.ellipse(v.x, v.y, ringR, ringR * 0.34, 0, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(v.x, v.y, ringR * 0.72, ringR * 0.24, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (v.kind === "magic_circle" || v.kind === "summon_circle" || v.kind === "aura_circle") {
        const r = (v.radius || 70) * (0.85 + Math.sin(p * Math.PI) * 0.18);
        const spin = nowSec * 4.5;
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.scale(1, 0.38);
        ctx.globalAlpha = alpha * 0.9;
        ctx.strokeStyle = v.color;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 14;
        ctx.lineWidth = 2.8;

        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
        ctx.stroke();

        // Rotating Rune Polygon
        ctx.rotate(spin);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a1 = (Math.PI * 2 * k) / 6;
          const a2 = (Math.PI * 2 * ((k + 2) % 6)) / 6;
          ctx.moveTo(Math.cos(a1) * r * 0.92, Math.sin(a1) * r * 0.92);
          ctx.lineTo(Math.cos(a2) * r * 0.92, Math.sin(a2) * r * 0.92);
        }
        ctx.stroke();
        ctx.restore();

        // Rising aura pillar/ribbons for heal/buff/summon
        if (v.kind === "aura_circle" || v.kind === "summon_circle") {
          ctx.save();
          ctx.globalAlpha = alpha * 0.45;
          const beamW = v.radius * 0.52;
          const beamGrad = ctx.createLinearGradient(v.x, v.y - 110, v.x, v.y);
          beamGrad.addColorStop(0, "rgba(0,0,0,0)");
          beamGrad.addColorStop(1, v.healTint ? "#34d399" : v.color);
          ctx.fillStyle = beamGrad;
          ctx.fillRect(v.x - beamW, v.y - 110, beamW * 2, 110);
          ctx.restore();
        }
      } else if (v.kind === "meteor_drop") {
        ctx.save();
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 18;
        if (p < 0.55) {
          // Falling phase
          const fp = p / 0.55;
          const cx = v.startX + (v.x - v.startX) * fp;
          const cy = v.startY + (v.y - v.startY) * fp;
          ctx.globalAlpha = 0.95;

          // Sky trail
          ctx.strokeStyle = v.color;
          ctx.lineWidth = v.subtype === "starfall" ? 6 : 11;
          ctx.beginPath();
          ctx.moveTo(cx - (v.x - v.startX) * 0.28, cy - (v.y - v.startY) * 0.28);
          ctx.lineTo(cx, cy);
          ctx.stroke();

          if (v.subtype === "scythe") {
            // Abyssal Scythe Blade plunging down
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(Math.atan2(v.y - v.startY, v.x - v.startX) + fp * 1.4);
            ctx.fillStyle = v.color;
            ctx.beginPath();
            ctx.moveTo(-12, -40);
            ctx.quadraticCurveTo(38, 0, -12, 40);
            ctx.quadraticCurveTo(14, 0, -12, -40);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            ctx.moveTo(-6, -32);
            ctx.quadraticCurveTo(30, 0, -6, 32);
            ctx.quadraticCurveTo(16, 0, -6, -32);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          } else {
            // Meteor / Star core
            ctx.fillStyle = v.color;
            ctx.beginPath();
            ctx.arc(cx, cy, v.subtype === "starfall" ? 13 : 20, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "#ffffff";
            ctx.beginPath();
            ctx.arc(cx, cy, v.subtype === "starfall" ? 7 : 11, 0, Math.PI * 2);
            ctx.fill();
          }
        } else {
          // Impact explosion phase
          const ep = (p - 0.55) / 0.45;
          const eAlpha = 1 - ep;
          const expR = (v.radius || 90) * (0.25 + ep * 0.85);
          ctx.globalAlpha = eAlpha;
          ctx.fillStyle = v.color;
          ctx.beginPath();
          ctx.arc(v.x, v.y - 10, expR * 0.48, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 4 * eAlpha;
          ctx.beginPath();
          ctx.ellipse(v.x, v.y, expR, expR * 0.36, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      } else if (v.kind === "laser_beam") {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 16;
        ctx.strokeStyle = v.color;
        ctx.lineWidth = 9 * alpha;
        ctx.beginPath();
        ctx.moveTo(v.x1, v.y1);
        ctx.lineTo(v.x2, v.y2);
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3 * alpha;
        ctx.beginPath();
        ctx.moveTo(v.x1, v.y1);
        ctx.lineTo(v.x2, v.y2);
        ctx.stroke();
        ctx.restore();
      } else if (v.kind === "pierce_ring") {
        const r = (v.radius || 42) * (0.35 + p * 0.9);
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.rotate(v.angle);
        ctx.scale(0.45, 1);
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = v.color;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 14;
        ctx.lineWidth = 4 * alpha + 1;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.65, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (v.kind === "rain_arrow") {
        ctx.save();
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 10;
        if (p < 0.62) {
          const fp = p / 0.62;
          const ax = v.startX + (v.x - v.startX) * fp;
          const ay = v.startY + (v.y - v.startY) * fp;
          const ang = Math.atan2(v.y - v.startY, v.x - v.startX);
          ctx.translate(ax, ay);
          ctx.rotate(ang);
          ctx.globalAlpha = 0.95;
          ctx.strokeStyle = v.color;
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(-26, 0);
          ctx.lineTo(6, 0);
          ctx.stroke();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(-16, 0);
          ctx.lineTo(8, 0);
          ctx.stroke();
        } else {
          const ep = (p - 0.62) / 0.38;
          ctx.globalAlpha = 1 - ep;
          ctx.strokeStyle = v.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.ellipse(v.x, v.y, 18 * (0.4 + ep), 6 * (0.4 + ep), 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      } else if (v.kind === "claw_slash") {
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.scale(v.facing, 1);
        ctx.globalAlpha = alpha;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 12;
        [-10, 0, 10].forEach((oy, idx) => {
          ctx.strokeStyle = idx === 1 ? (v.accent || "#c084fc") : v.color;
          ctx.lineWidth = 3.2 * alpha + 0.8;
          ctx.beginPath();
          ctx.moveTo(-22, -16 + oy);
          ctx.quadraticCurveTo(4, -4 + oy, 24, 18 + oy);
          ctx.stroke();
        });
        ctx.restore();
      } else if (v.kind === "enemy_slash") {
        ctx.save();
        ctx.translate(v.x, v.y);
        ctx.scale(v.facing, 1);
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = v.color;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 12;
        ctx.lineWidth = 5 * alpha + 1;
        ctx.beginPath();
        ctx.arc(-8, 0, v.radius || 40, -1.0, 1.0);
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2 * alpha;
        ctx.beginPath();
        ctx.arc(-6, 0, (v.radius || 40) * 0.9, -0.8, 0.8);
        ctx.stroke();
        ctx.restore();
      } else if (v.kind === "ground_impact") {
        const r = (v.radius || 54) * (0.25 + p * 0.9);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = v.color;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = 14;
        ctx.lineWidth = 4 * alpha + 1;
        ctx.beginPath();
        ctx.ellipse(v.x, v.y, r, r * 0.34, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(v.x, v.y, r * 0.6, r * 0.2, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (v.kind === "dark_wave") {
        const cx = v.x1 + (v.x2 - v.x1) * Math.min(1, p * 1.45);
        const cy = v.y1 + (v.y2 - v.y1) * Math.min(1, p * 1.45);
        const ang = Math.atan2(v.y2 - v.y1, v.x2 - v.x1);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.shadowColor = v.color;
        ctx.shadowBlur = v.isBoss ? 18 : 12;
        ctx.strokeStyle = v.color;
        ctx.lineWidth = (v.isBoss ? 7 : 4.5) * alpha + 1;
        ctx.beginPath();
        ctx.moveTo(v.x1, v.y1);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        const wr = v.isBoss ? 20 : 13;
        ctx.fillStyle = v.color;
        ctx.beginPath();
        ctx.moveTo(-wr * 0.3, -wr);
        ctx.quadraticCurveTo(wr * 0.95, 0, -wr * 0.3, wr);
        ctx.quadraticCurveTo(wr * 0.35, 0, -wr * 0.3, -wr);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    });

    // 2. Additive Burst Particles
    runtime.particles.forEach((pt) => {
      const alpha = Math.max(0, pt.lifeMs / pt.maxLifeMs);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.shadowColor = pt.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size * (0.45 + alpha * 0.55), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    ctx.restore();
  }

  function drawMinimap(ctx) {
    const worldW = D.WORLD_WIDTH || 2400;
    const worldH = D.WORLD_HEIGHT || 900;
    const mw = 150;
    const mh = 56;
    const mx = 800 - mw - 12;
    const my = 12;

    ctx.save();
    // Minimap Container
    ctx.fillStyle = "rgba(7, 11, 20, 0.82)";
    ctx.strokeStyle = "rgba(148, 163, 184, 0.4)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(mx, my, mw, mh, 6);
    ctx.fill();
    ctx.stroke();

    // Arena Playable Bounds outline inside minimap
    const b = D.ARENA_BOUNDS;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.lineWidth = 1;
    ctx.strokeRect(
      mx + (b.minX / worldW) * mw,
      my + (b.minY / worldH) * mh,
      ((b.maxX - b.minX) / worldW) * mw,
      ((b.maxY - b.minY) / worldH) * mh
    );

    // Camera Viewport Box
    const vx = mx + (runtime.camera.x / worldW) * mw;
    const vy = my + (runtime.camera.y / worldH) * mh;
    const vw = (800 / worldW) * mw;
    const vh = (440 / worldH) * mh;
    ctx.strokeStyle = "rgba(56, 189, 248, 0.6)";
    ctx.lineWidth = 1;
    ctx.strokeRect(vx, vy, vw, vh);

    // Enemy / Boss Dots
    runtime.enemies.forEach((e) => {
      const ex = mx + (e.x / worldW) * mw;
      const ey = my + (e.y / worldH) * mh;
      ctx.beginPath();
      if (e.isBoss) {
        ctx.fillStyle = "#f43f5e";
        ctx.arc(ex, ey, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillStyle = e.aggro ? "#fb7185" : "rgba(245, 158, 11, 0.85)";
        ctx.arc(ex, ey, 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // Hero Dot
    const hx = mx + (runtime.hero.x / worldW) * mw;
    const hy = my + (runtime.hero.y / worldH) * mh;
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(hx, hy, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(hx, hy, 1.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function renderCanvas(nowMs) {
    const ctx = runtime.ctx;
    if (!ctx) return;
    const nowSec = nowMs / 1000;
    const zone = getCurrentZone();

    ctx.fillStyle = "#090d16";
    ctx.fillRect(0, 0, 800, 440);

    ctx.save();
    if (runtime.screenShakeMs > 0) {
      const decay = Math.min(1, runtime.screenShakeMs / 160);
      const amp = runtime.screenShakePower * decay;
      const sx = (Math.random() - 0.5) * 2 * amp;
      const sy = (Math.random() - 0.5) * 2 * amp;
      ctx.translate(sx, sy);
    }

    // Translate world by camera offset
    ctx.translate(-Math.round(runtime.camera.x), -Math.round(runtime.camera.y));

    drawSceneBackground(ctx, zone, nowSec);
    drawAfterimages(ctx);

    // Depth sort Hero & Monsters by Y
    const drawables = [{ y: runtime.hero.y, fn: () => drawHero(ctx, nowSec) }];
    runtime.enemies.forEach((e) => {
      drawables.push({ y: e.y, fn: () => drawMonster(ctx, e, nowSec) });
    });
    drawables.sort((a, b) => a.y - b.y);
    drawables.forEach((d) => d.fn());

    // Summoned Spirit Wisps with Glowing Light Trails
    runtime.summons.forEach((sm) => {
      const sx = runtime.hero.x + Math.cos(sm.angle) * 46;
      const sy = runtime.hero.y - 46 + Math.sin(sm.angle) * 16;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      if (Array.isArray(sm.trail) && sm.trail.length > 1) {
        for (let t = 1; t < sm.trail.length; t++) {
          const ratio = t / sm.trail.length;
          ctx.strokeStyle = sm.color;
          ctx.globalAlpha = ratio * 0.55;
          ctx.lineWidth = ratio * 6;
          ctx.beginPath();
          ctx.moveTo(sm.trail[t - 1].x, sm.trail[t - 1].y);
          ctx.lineTo(sm.trail[t].x, sm.trail[t].y);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = sm.color;
      ctx.shadowColor = sm.color;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(sx, sy, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    // Projectiles (Arrows, Snipe Beams, Arcane Orbs, Wisp Bolts with Motion Trails)
    runtime.projectiles.forEach((p) => {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      if (Array.isArray(p.trail) && p.trail.length > 1) {
        for (let t = 1; t < p.trail.length; t++) {
          const ratio = t / p.trail.length;
          ctx.strokeStyle = p.color;
          ctx.globalAlpha = ratio * 0.72;
          ctx.lineWidth = ratio * (p.kind === "snipe_arrow" ? 5.5 : 3.5);
          ctx.beginPath();
          ctx.moveTo(p.trail[t - 1].x, p.trail[t - 1].y);
          ctx.lineTo(p.trail[t].x, p.trail[t].y);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.translate(p.x, p.y);
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 12;
      if (p.kind === "arrow" || p.kind === "snipe_arrow") {
        const ang = p.target ? Math.atan2(p.target.y - 22 - p.y, p.target.x - p.x) : (p.angle || 0);
        ctx.rotate(ang);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.kind === "snipe_arrow" ? 4.2 : 2.8;
        ctx.beginPath();
        ctx.moveTo(-16, 0);
        ctx.lineTo(12, 0);
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-8, 0);
        ctx.lineTo(12, 0);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    });

    // Legacy Slashes (kept for compatibility)
    runtime.slashes.forEach((s) => {
      const alpha = Math.max(0, s.lifeMs / s.maxLifeMs);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius * (1.15 - alpha * 0.25), -0.9, 0.9);
      ctx.stroke();
      ctx.restore();
    });

    // All Skill & Monster/Boss VFX + Burst Particles
    drawVfxAndParticles(ctx, nowSec);

    // Floating Combat Numbers
    runtime.floatingTexts.forEach((ft) => {
      ctx.save();
      ctx.globalAlpha = Math.min(1, ft.lifeMs / 350);
      ctx.font = `700 ${ft.size}px 'JetBrains Mono', 'Noto Sans Thai', monospace`;
      ctx.textAlign = "center";
      ctx.strokeStyle = "rgba(0,0,0,0.85)";
      ctx.lineWidth = 3;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    });

    ctx.restore();

    // Screen-space Minimap (150x56 px at top-right)
    drawMinimap(ctx);
  }

  // =========================================================================
  // 9. UI Rendering (HUD, 4-Slot Skill Deck, 7 Tabs, Modals, Admin)
  // =========================================================================
  function updateLiveHudAndBars() {
    const cs = computeStats();
    const cls = D.CLASSES[state.classId] || D.CLASSES.novice;
    const genderBadge = state.gender === "female" ? "♀" : "♂";
    const expNeed = expForNextLevel(state.level);
    const expPct = Math.min(100, Math.floor((state.exp / expNeed) * 100));

    document.getElementById("hudHeroTitle").textContent = `${cls.name} · ${genderBadge} · Lv.${state.level}`;

    // Class Advancement Hint Button
    const btnAdv = document.getElementById("btnHudClassAdvance");
    const canTier1 = state.classId === "novice" && state.level >= 10;
    const canTier2 = cls.tier === 1 && Array.isArray(cls.nextClasses) && state.level >= 35;
    btnAdv.hidden = !(canTier1 || canTier2);
    if (!btnAdv.hidden) {
      btnAdv.textContent = canTier2 ? "เปลี่ยนอาชีพขั้น 2!" : "เปลี่ยนอาชีพขั้น 1!";
    }

    document.getElementById("hudHpText").textContent = `${fmt(state.hp)} / ${fmt(cs.maxHp)}`;
    document.getElementById("hudHpFill").style.width = `${Math.min(100, (state.hp / cs.maxHp) * 100)}%`;
    document.getElementById("hudMpText").textContent = `${fmt(state.mp)} / ${fmt(cs.maxMp)}`;
    document.getElementById("hudMpFill").style.width = `${Math.min(100, (state.mp / cs.maxMp) * 100)}%`;
    document.getElementById("hudExpText").textContent = `${fmt(state.exp)} / ${fmt(expNeed)} (${expPct}%)`;
    document.getElementById("hudExpFill").style.width = `${expPct}%`;

    document.getElementById("hudCoins").textContent = fmt(state.currencies.coins);
    document.getElementById("hudCrystals").textContent = fmt(state.currencies.crystals);
    document.getElementById("hudStones").textContent = fmt(state.currencies.stones);
    document.getElementById("hudShards").textContent = fmt(state.currencies.shards);

    document.getElementById("btnOpenTalents").textContent = `Talent (${state.talentPoints})`;

    const zone = getCurrentZone();
    if (state.tower.inTower) {
      document.getElementById("stageMapName").textContent = `Abyss Tower · ชั้น ${state.tower.currentFloor}`;
      document.getElementById("stageWaveMeta").textContent = `สูงสุดชั้น ${state.tower.maxFloor} · โบนัส ATK +${cs.towerBonusPct}%`;
    } else {
      const maxSt = state.zoneProgress.maxStagePerZone[zone.id] || 1;
      document.getElementById("stageMapName").textContent = `${zone.name} · ด่าน ${state.zoneProgress.currentStage}/100`;
      document.getElementById("stageWaveMeta").textContent = `เวฟ ${runtime.stageKills}/${runtime.stageTargetKills} · ผ่านสูงสุด ${maxSt}/100`;
    }

    // Skill Deck 4 Slots
    for (let i = 0; i < 4; i++) {
      const skId = state.skillDeck[i];
      const sk = skId ? D.SKILLS[skId] : null;
      const rune = D.SKILL_RUNES[state.skillRunes[i] || "none"] || D.SKILL_RUNES.none;
      const btn = document.getElementById(`btnSkill${i + 1}`);
      const nameEl = document.getElementById(`skill${i + 1}Name`);
      const cdEl = document.getElementById(`skill${i + 1}Cd`);
      const descEl = document.getElementById(`skill${i + 1}Desc`);

      if (!sk) {
        nameEl.textContent = "ว่าง";
        cdEl.textContent = "-";
        cdEl.className = "skill-cd tabular-nums";
        descEl.textContent = "คลิกจัด Deck เพื่อใส่สกิล";
        btn.disabled = true;
      } else {
        const mpCost = Math.max(1, Math.round(sk.mpCost * rune.mpMult * cs.skillMpMult));
        const cdLeft = runtime.skillCooldowns[i];
        nameEl.textContent = sk.name;
        descEl.textContent = `MP ${mpCost} · รูน: ${rune.shortName}`;
        if (cdLeft > 0) {
          cdEl.textContent = `${(cdLeft / 1000).toFixed(1)}s`;
          cdEl.className = "skill-cd tabular-nums on-cd";
          btn.disabled = true;
        } else if (state.mp < mpCost) {
          cdEl.textContent = "MP ไม่พอ";
          cdEl.className = "skill-cd tabular-nums no-mp";
          btn.disabled = true;
        } else {
          cdEl.textContent = "พร้อม";
          cdEl.className = "skill-cd tabular-nums";
          btn.disabled = false;
        }
      }
    }

    // Auto toggles & Mining badge
    const btnAutoPush = document.getElementById("btnToggleAutoPush");
    btnAutoPush.textContent = `ไต่ด่าน: ${state.zoneProgress.autoPush ? "ON" : "OFF"}`;
    btnAutoPush.className = `btn btn-compact ${state.zoneProgress.autoPush ? "btn-auto-on" : "btn-auto-off"}`;

    const btnAutoHunt = document.getElementById("btnToggleAutoHunt");
    btnAutoHunt.textContent = `Auto-Hunt: ${state.settings.autoHunt ? "ON" : "OFF"}`;
    btnAutoHunt.className = `btn btn-compact ${state.settings.autoHunt ? "btn-auto-on" : "btn-auto-off"}`;

    const btnAutoSkill = document.getElementById("btnToggleAutoSkill");
    btnAutoSkill.textContent = `Auto-Skill: ${state.settings.autoSkill ? "ON" : "OFF"}`;
    btnAutoSkill.className = `btn btn-compact ${state.settings.autoSkill ? "btn-auto-on" : "btn-auto-off"}`;

    document.getElementById("stageModeText").textContent = state.settings.autoHunt ? "Auto-Hunt" : "Manual";
    document.getElementById("stageMiningBadge").textContent = state.mining.active ? `กำลังขุด (Lv.${state.mining.level})` : "ปิดอยู่";

    // Pity & Buffs
    document.getElementById("cardPityText").textContent = `${state.pity.cardMisses} / ${D.PITY_CARD_THRESHOLD}`;
    document.getElementById("cardPityFill").style.width = `${Math.min(100, (state.pity.cardMisses / D.PITY_CARD_THRESHOLD) * 100)}%`;
    document.getElementById("stonePityText").textContent = `${state.pity.stoneMisses} / ${D.PITY_STONE_THRESHOLD}`;
    document.getElementById("stonePityFill").style.width = `${Math.min(100, (state.pity.stoneMisses / D.PITY_STONE_THRESHOLD) * 100)}%`;

    const now = Date.now();
    const activeBuffs = [];
    if (state.buffs.blessingUntil > now) activeBuffs.push(`EXP+Coins ${Math.ceil((state.buffs.blessingUntil - now) / 1000)}s`);
    if (state.buffs.overdriveUntil > now) activeBuffs.push(`Frenzy ${Math.ceil((state.buffs.overdriveUntil - now) / 1000)}s`);
    if (state.buffs.atkUntil > now) activeBuffs.push(`Elixir ${Math.ceil((state.buffs.atkUntil - now) / 1000)}s`);
    if (state.buffs.luckUntil > now) activeBuffs.push(`Charm ${Math.ceil((state.buffs.luckUntil - now) / 1000)}s`);
    if (state.buffs.combatSkillUntil > now) activeBuffs.push(`Surge ${Math.ceil((state.buffs.combatSkillUntil - now) / 1000)}s`);
    const buffEl = document.getElementById("activeBuffStrip");
    buffEl.textContent = activeBuffs.length ? activeBuffs.join(" · ") : "ไม่มีบัฟยา";
    buffEl.className = "buff-strip" + (activeBuffs.length ? " has-buff" : "");

    // Quest
    const q = D.QUESTS[state.quest.index];
    if (q) {
      const done = state.quest.progress >= q.target;
      document.getElementById("questTitleText").textContent = q.title;
      document.getElementById("questProgressText").textContent = `${Math.min(q.target, state.quest.progress)} / ${q.target}`;
      document.getElementById("questRewardText").textContent = `รางวัล: ${fmt(q.rewardCoins)} Coins · ${q.rewardStones} Stones · ${q.rewardCrystals} Crystals`;
      document.getElementById("btnClaimQuest").disabled = !done;
    }

    // Re-render active tab details cleanly
    renderActiveTabPanel();
  }

  function renderActiveTabPanel() {
    const tab = state.settings.activeTab;
    if (tab === "tabStatus") renderStatusTab();
    else if (tab === "tabEquip") renderEquipTab();
    else if (tab === "tabForge") renderForgeTab();
    else if (tab === "tabLife") renderLifeTab();
    else if (tab === "tabTower") renderTowerTab();
    else if (tab === "tabBag") renderBagTab();
    else if (tab === "tabShop") renderShopTab();
  }

  function renderStatusTab() {
    const cs = computeStats();
    const cls = D.CLASSES[state.classId] || D.CLASSES.novice;
    const canTier1 = state.classId === "novice" && state.level >= 10;
    const canTier2 = cls.tier === 1 && Array.isArray(cls.nextClasses) && state.level >= 35;

    document.getElementById("classSummaryBox").innerHTML = `
      <div class="class-card-banner">
        <div>
          <div style="font-weight:700;color:var(--accent-gold);font-size:0.96rem;">
            ${cls.name} · ${state.gender === "female" ? "หญิง (♀)" : "ชาย (♂)"} · จุติ ${state.rebirth.count} ครั้ง
          </div>
          <div style="font-size:0.78rem;color:var(--text-secondary);margin-top:2px;">${cls.description}</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-compact" data-action="open-gender">เปลี่ยนเพศ</button>
          ${
            canTier1 || canTier2
              ? `<button type="button" class="btn btn-primary btn-compact" data-action="open-class">เปลี่ยนอาชีพ!</button>`
              : ""
          }
        </div>
      </div>
    `;

    document.getElementById("hpMpReadout").textContent = `HP ${fmt(state.hp)}/${fmt(cs.maxHp)} · MP ${fmt(state.mp)}/${fmt(cs.maxMp)}`;
    const movePct = Math.max(0, Math.round(((cs.moveSpeed - 148) / 148) * 100));
    const expBonusPct = Math.round((cs.expMult - 1) * 100);
    const coinBonusPct = Math.round((cs.coinMult - 1) * 100);
    const dropPct = Math.round(cs.dropMult * 100);
    const skDmgPct = Math.round((cs.skillDmgMult - 1) * 100);
    const skCdPct = Math.round((1 - cs.skillCdMult) * 100);
    const statCards = [
      ["ATK กายภาพ", fmt(cs.atk)],
      ["MATK เวท", fmt(cs.matk)],
      ["DEF ป้องกัน", fmt(cs.def)],
      ["ASPD", `${cs.aspd} (${(1000 / cs.attackIntervalMs).toFixed(2)}/วิ)`],
      ["CRIT Rate", `${cs.critRate}%`],
      ["CRIT DMG", `${cs.critDmg}%`],
      ["แม่นยำ (HIT)", fmt(cs.hitRate)],
      ["หลบหลีก (Dodge)", `${cs.evasion}%`],
      ["ดูดเลือด / สะท้อน", `${cs.lifesteal}% / ${cs.reflectPct}%`],
      ["ความเร็วเดิน (Move)", `${cs.moveSpeed} px/s (+${movePct}%)`],
      ["โบนัส EXP / Coins", `+${expBonusPct}% / +${coinBonusPct}%`],
      ["อัตราการดรอป (Drop)", `${dropPct}%`],
      ["พลังสกิล / ลด CD", `+${skDmgPct}% / -${skCdPct}%`]
    ];
    document.getElementById("derivedStatsGrid").innerHTML = statCards
      .map(([l, v]) => `<div class="stat-box"><span class="stat-box-label">${l}</span><span class="stat-box-val tabular-nums">${v}</span></div>`)
      .join("");

    document.getElementById("statPointsReadout").textContent = `แต้มคงเหลือ: ${fmt(state.statPoints)}`;
    const statDescs = {
      str: "STR (พลังโจมตี + Max HP + DEF)",
      agi: "AGI (ความเร็วตี ASPD + หลบหลีก + เดินเร็ว)",
      dex: "DEX (ดาเมจธนู + แม่นยำ + ASPD + CRIT)",
      int: "INT (พลังเวท MATK + Max MP + ฟื้น MP)",
      luk: "LUK (อัตราคริ CRIT% + CRIT DMG%)"
    };
    document.getElementById("statAllocatorList").innerHTML = STAT_KEYS.map((k) => {
      const val = cs[k];
      return `
        <div class="stat-alloc-row">
          <div class="stat-alloc-info">
            <span class="stat-alloc-name">${k.toUpperCase()}</span>
            <span class="stat-alloc-desc">${statDescs[k]}</span>
          </div>
          <div class="stat-alloc-controls">
            <span class="stat-val-num tabular-nums">${val}</span>
            <button type="button" class="btn btn-secondary btn-compact" data-add-stat="${k}" data-amt="1" ${state.statPoints < 1 ? "disabled" : ""}>+1</button>
            <button type="button" class="btn btn-secondary btn-compact" data-add-stat="${k}" data-amt="5" ${state.statPoints < 5 ? "disabled" : ""}>+5</button>
            <button type="button" class="btn btn-primary btn-compact" data-add-stat="${k}" data-amt="all" ${state.statPoints < 1 ? "disabled" : ""}>ทั้งหมด</button>
          </div>
        </div>
      `;
    }).join("");

    // Stage Jump Bar
    const zone = getCurrentZone();
    const maxStage = state.zoneProgress.maxStagePerZone[zone.id] || 1;
    const curStage = state.zoneProgress.currentStage;
    let stageOpts = "";
    for (let s = 1; s <= maxStage; s++) {
      stageOpts += `<option value="${s}" ${s === curStage ? "selected" : ""}>ด่าน ${s}/100 ${s % 10 === 0 ? "(บอส)" : ""}</option>`;
    }
    document.getElementById("stageJumpBar").innerHTML = `
      <span style="font-size:0.8rem;font-weight:600;color:var(--text-primary);">${zone.name}:</span>
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
        <button type="button" class="btn btn-secondary btn-xs" data-jump-stage="${Math.max(1, curStage - 10)}">-10</button>
        <button type="button" class="btn btn-secondary btn-xs" data-jump-stage="${Math.max(1, curStage - 1)}">-1</button>
        <select id="selStagePicker" class="mini-select">${stageOpts}</select>
        <button type="button" class="btn btn-secondary btn-xs" data-jump-stage="${Math.min(maxStage, curStage + 1)}">+1</button>
        <button type="button" class="btn btn-secondary btn-xs" data-jump-stage="${Math.min(maxStage, curStage + 10)}">+10</button>
        <button type="button" class="btn btn-primary btn-xs" data-jump-stage="${maxStage}">ด่านสูงสุด (${maxStage})</button>
      </div>
    `;

    // 6 Zones Selector (True Progression Gate: must defeat Zone Boss Stage 100)
    document.getElementById("mapSelectorList").innerHTML = D.ZONES.map((z) => {
      const unlocked = isZoneUnlocked(z);
      const isCur = !state.tower.inTower && state.zoneProgress.currentZoneId === z.id;
      const zMax = state.zoneProgress.maxStagePerZone[z.id] || 1;
      const prevZone = z.index > 0 ? D.ZONES.find((p) => p.index === z.index - 1) : null;
      const unlockText = z.index === 0
        ? `แนะนำ Lv.${z.recLevel}+ · โซนเริ่มต้น`
        : `แนะนำ Lv.${z.recLevel}+ · ปลดล็อกเมื่อผ่านบอส ${prevZone.name} ด่าน 100`;
      return `
        <div class="map-item ${isCur ? "is-current" : ""} ${!unlocked ? "is-locked" : ""}">
          <div class="map-info">
            <span class="map-title-line">${z.name} (${z.subtitle})</span>
            <span class="map-sub-line">${unlockText} · ผ่านแล้ว ${zMax}/100</span>
            <span class="map-desc-line">${z.description}</span>
          </div>
          <button type="button" class="btn ${isCur ? "btn-primary" : "btn-secondary"} btn-compact" data-select-zone="${z.id}" ${!unlocked ? "disabled" : ""}>
            ${isCur ? "กำลังฟาร์ม" : unlocked ? "ย้ายโซน" : `ล็อก (ผ่านโซน ${z.index} ด่าน 100)`}
          </button>
        </div>
      `;
    }).join("");
  }

  function renderStatsDetailModal() {
    const cs = computeStats();
    const bd = cs.breakdown;
    const sources = [
      { key: "base", label: "พื้นฐานตัวละคร & เลเวล" },
      { key: "cls", label: "อาชีพ & Bestiary Mastery" },
      { key: "equip", label: "อุปกรณ์ & ตีบวก (+1..+12)" },
      { key: "sets", label: "โบนัสเซ็ตอุปกรณ์ (Set Bonus)" },
      { key: "cards", label: "การ์ดมอนสเตอร์ (หลัก & ฝังรู)" },
      { key: "talent", label: "ผังพรสวรรค์ (Talent & Keystone)" },
      { key: "rebirth", label: "จุติ (Rebirth) & Abyss Tower" },
      { key: "buffs", label: "บัฟยา & สกิลชั่วคราว" }
    ];

    const movePct = Math.max(0, Math.round(((cs.moveSpeed - 148) / 148) * 100));
    let html = `
      <div class="stats-grid">
        <div class="stat-box"><span class="stat-box-label">STR / AGI / DEX / INT / LUK</span><span class="stat-box-val tabular-nums">${cs.str} / ${cs.agi} / ${cs.dex} / ${cs.int} / ${cs.luk}</span></div>
        <div class="stat-box"><span class="stat-box-label">ATK / MATK / DEF</span><span class="stat-box-val tabular-nums">${fmt(cs.atk)} / ${fmt(cs.matk)} / ${fmt(cs.def)}</span></div>
        <div class="stat-box"><span class="stat-box-label">HP / MP สูงสุด</span><span class="stat-box-val tabular-nums">${fmt(cs.maxHp)} / ${fmt(cs.maxMp)}</span></div>
        <div class="stat-box"><span class="stat-box-label">CRIT Rate / CRIT DMG</span><span class="stat-box-val tabular-nums">${cs.critRate}% / ${cs.critDmg}%</span></div>
        <div class="stat-box"><span class="stat-box-label">ความเร็วเคลื่อนที่ (Move Speed)</span><span class="stat-box-val tabular-nums">${cs.moveSpeed} px/s (+${movePct}%)</span></div>
        <div class="stat-box"><span class="stat-box-label">EXP / Coins / Drop Rate</span><span class="stat-box-val tabular-nums">x${cs.expMult.toFixed(2)} / x${cs.coinMult.toFixed(2)} / ${Math.round(cs.dropMult * 100)}%</span></div>
        <div class="stat-box"><span class="stat-box-label">พลังสกิล / ลดคูลดาวน์</span><span class="stat-box-val tabular-nums">+${Math.round((cs.skillDmgMult - 1) * 100)}% / -${Math.round((1 - cs.skillCdMult) * 100)}%</span></div>
        <div class="stat-box"><span class="stat-box-label">ASPD / หลบหลีก / ดูดเลือด</span><span class="stat-box-val tabular-nums">${cs.aspd} / ${cs.evasion}% / ${cs.lifesteal}%</span></div>
        <div class="stat-box"><span class="stat-box-label">สะท้อนดาเมจ / ระยะตี</span><span class="stat-box-val tabular-nums">${cs.reflectPct}% / ${cs.range} px</span></div>
      </div>
      <div class="section-divider" style="margin:8px 0;"></div>
      <h3 class="section-title">ที่มาของค่าพลังแยกตามแหล่งที่มา</h3>
      <div class="inventory-list">
    `;

    sources.forEach((src) => {
      const b = bd[src.key];
      const parts = [];
      if (b.str) parts.push(`STR +${b.str}`);
      if (b.agi) parts.push(`AGI +${b.agi}`);
      if (b.dex) parts.push(`DEX +${b.dex}`);
      if (b.int) parts.push(`INT +${b.int}`);
      if (b.luk) parts.push(`LUK +${b.luk}`);
      if (b.atk) parts.push(`ATK +${fmt(b.atk)}`);
      if (b.matk) parts.push(`MATK +${fmt(b.matk)}`);
      if (b.atkPct) parts.push(`ATK ${b.atkPct >= 0 ? "+" : ""}${Math.round(b.atkPct * 100)}%`);
      if (b.matkPct) parts.push(`MATK ${b.matkPct >= 0 ? "+" : ""}${Math.round(b.matkPct * 100)}%`);
      if (b.def) parts.push(`DEF +${fmt(b.def)}`);
      if (b.defPct) parts.push(`DEF ${b.defPct >= 0 ? "+" : ""}${Math.round(b.defPct * 100)}%`);
      if (b.maxHp) parts.push(`Max HP +${fmt(b.maxHp)}`);
      if (b.hpPct) parts.push(`HP ${b.hpPct >= 0 ? "+" : ""}${Math.round(b.hpPct * 100)}%`);
      if (b.maxMp) parts.push(`Max MP +${fmt(b.maxMp)}`);
      if (b.mpPct) parts.push(`MP +${Math.round(b.mpPct * 100)}%`);
      if (b.critRate) parts.push(`CRIT +${b.critRate.toFixed(1).replace(/\.0$/, "")}%`);
      if (b.critDmg) parts.push(`CDMG +${b.critDmg}%`);
      if (b.evasion) parts.push(`Dodge +${b.evasion}%`);
      if (b.moveSpeed) parts.push(`Move +${b.moveSpeed} px/s`);
      if (b.aspd) parts.push(`ASPD +${b.aspd}`);
      if (b.lifesteal) parts.push(`ดูดเลือด +${b.lifesteal.toFixed(1).replace(/\.0$/, "")}%`);
      if (b.reflectPct) parts.push(`สะท้อน +${b.reflectPct}%`);
      if (b.expPct) parts.push(`EXP +${Math.round(b.expPct * 100)}%`);
      if (b.coinPct) parts.push(`Coins +${Math.round(b.coinPct * 100)}%`);
      if (b.dropPct) parts.push(`Drop +${Math.round(b.dropPct * 100)}%`);
      if (b.skillDmgPct) parts.push(`Skill DMG +${Math.round(b.skillDmgPct * 100)}%`);
      if (b.skillCdPct) parts.push(`Cooldown -${Math.round(b.skillCdPct * 100)}%`);
      html += `
        <div class="inv-row">
          <div class="inv-main">
            <span class="inv-name" style="color:var(--accent-gold);">${src.label}</span>
            <span class="inv-meta">${parts.length ? parts.join(" · ") : "ยังไม่มีโบนัสจากแหล่งนี้"}</span>
          </div>
        </div>
      `;
    });

    html += `</div>`;
    document.getElementById("statsDetailModalBody").innerHTML = html;
  }

  function formatItemStats(stats) {
    return Object.keys(stats || {})
      .map((k) => `${k.toUpperCase()} +${stats[k]}`)
      .join(" · ");
  }

  function scoreEquipmentItem(eq, dmgStat) {
    if (!eq || !eq.stats) return 0;
    const s = eq.stats;
    const rRank = { common: 1, rare: 2, epic: 3, legendary: 4 }[eq.rarity] || 1;
    const refBonus = (eq.refine || 0) * 35;
    const sockBonus = (eq.maxSockets || 0) * 18 + (eq.socketedCards ? eq.socketedCards.filter(Boolean).length * 25 : 0);
    let statScore = 0;
    if (dmgStat === "matk") {
      statScore += (s.matk || 0) * 3.2 + (s.int || 0) * 5.0 + (s.atk || 0) * 0.6;
    } else if (dmgStat === "ranged") {
      statScore += (s.atk || 0) * 2.8 + (s.dex || 0) * 5.2 + (s.agi || 0) * 2.5 + (s.str || 0) * 1.2;
    } else {
      statScore += (s.atk || 0) * 3.2 + (s.str || 0) * 4.8 + (s.dex || 0) * 2.2 + (s.matk || 0) * 0.4;
    }
    statScore += (s.def || 0) * 2.8 + (s.maxHp || 0) * 0.28 + (s.maxMp || 0) * 0.2;
    statScore += (s.critRate || 0) * 14 + (s.critDmg || 0) * 4.5;
    statScore += (s.agi || 0) * 2.4 + (s.luk || 0) * 2.2 + (s.evasion || 0) * 6 + (s.moveSpeed || 0) * 2.2;
    return statScore + rRank * 25 + refBonus + sockBonus;
  }

  function getSortScore(eq, sortKey) {
    const s = eq.stats || {};
    const rRank = { common: 1, rare: 2, epic: 3, legendary: 4 }[eq.rarity] || 1;
    if (sortKey === "rarity_desc" || sortKey === "rarity_asc") {
      return rRank * 1000000 + scoreEquipmentItem(eq, computeStats().dmgStat);
    }
    if (sortKey === "atk_matk") return (s.atk || 0) + (s.matk || 0) + (eq.refine || 0) * 15;
    if (sortKey === "def_hp") return (s.def || 0) * 12 + (s.maxHp || 0);
    if (sortKey === "crit") return (s.critRate || 0) * 8 + (s.critDmg || 0);
    if (sortKey === "agi_speed") return (s.agi || 0) * 4 + (s.moveSpeed || 0) + (s.evasion || 0) * 3;
    if (sortKey === "dex_int_luk") return (s.dex || 0) + (s.int || 0) + (s.luk || 0);
    return rRank;
  }

  function autoEquipBest() {
    const cs = computeStats();
    const allowRing2 = (state.rebirth.upgrades.second_ring || 0) >= 1;
    let upgradedCount = 0;

    // 1. Weapon, Armor, Boots
    ["weapon", "armor", "boots"].forEach((slot) => {
      const candidates = state.equipmentBag.filter((x) => x.slot === slot);
      if (candidates.length === 0) return;
      candidates.sort((a, b) => scoreEquipmentItem(b, cs.dmgStat) - scoreEquipmentItem(a, cs.dmgStat));
      const best = candidates[0];
      const cur = state.equipped[slot];
      const curScore = cur ? scoreEquipmentItem(cur, cs.dmgStat) : -1;
      if (scoreEquipmentItem(best, cs.dmgStat) > curScore) {
        const idx = state.equipmentBag.findIndex((x) => x.uid === best.uid);
        if (idx !== -1) state.equipmentBag.splice(idx, 1);
        if (cur) state.equipmentBag.push(cur);
        state.equipped[slot] = best;
        upgradedCount++;
      }
    });

    // 2. Ring 1 & Ring 2 (if unlocked)
    const ringSlots = allowRing2 ? ["ring", "ring2"] : ["ring"];
    ringSlots.forEach((rSlot) => {
      const candidates = state.equipmentBag.filter((x) => x.slot === "ring");
      if (candidates.length === 0) return;
      candidates.sort((a, b) => scoreEquipmentItem(b, cs.dmgStat) - scoreEquipmentItem(a, cs.dmgStat));
      const best = candidates[0];
      const cur = state.equipped[rSlot];
      const curScore = cur ? scoreEquipmentItem(cur, cs.dmgStat) : -1;
      if (scoreEquipmentItem(best, cs.dmgStat) > curScore) {
        const idx = state.equipmentBag.findIndex((x) => x.uid === best.uid);
        if (idx !== -1) state.equipmentBag.splice(idx, 1);
        if (cur) state.equipmentBag.push(cur);
        state.equipped[rSlot] = best;
        upgradedCount++;
      }
    });

    if (upgradedCount > 0) {
      audio.play("loot");
      addLog(`Auto-Equip Best: สวมใส่อุปกรณ์ที่ดีขึ้นอัตโนมัติ ${upgradedCount} ช่อง!`, "success");
    } else {
      addLog("Auto-Equip Best: อุปกรณ์ที่สวมใส่อยู่ดีที่สุดแล้ว", "rare");
    }
    runtime.uiDirty = true;
    saveState();
  }

  function renderEquipTab() {
    document.getElementById("equipPunchReadout").textContent = `Socket Punch: ${state.currencies.punches} ชิ้น`;
    const slotLabels = {
      weapon: "อาวุธ (Weapon)",
      armor: "ชุดเกราะ (Armor)",
      boots: "รองเท้า (Boots)",
      ring: "แหวน 1 (Ring 1)",
      ring2: "แหวน 2 (Ring 2 — ปลดล็อกเมื่อจุติ)"
    };
    const allowRing2 = (state.rebirth.upgrades.second_ring || 0) >= 1;

    document.getElementById("equippedSlotsGrid").innerHTML = EQUIP_SLOTS.map((slot) => {
      const filterTarget = slot === "ring2" ? "ring" : slot;
      const isSelectedFilter = runtime.bagFilter === filterTarget;
      const activeStyle = isSelectedFilter ? "border-color:var(--accent-gold);box-shadow:inset 0 0 0 1px var(--accent-gold);" : "";
      if (slot === "ring2" && !allowRing2) {
        return `
          <div class="equip-slot-card is-locked" data-filter-slot="${filterTarget}" style="cursor:pointer;${activeStyle}">
            <span class="equip-slot-label">${slotLabels[slot]}</span>
            <span style="font-size:0.78rem;color:var(--text-muted);">ปลดล็อกได้ในหน้าต่าง จุติ (Rebirth) ด้วย Astral Shards</span>
          </div>
        `;
      }
      const eq = state.equipped[slot];
      if (!eq) {
        return `
          <div class="equip-slot-card is-empty" data-filter-slot="${filterTarget}" style="cursor:pointer;${activeStyle}">
            <span class="equip-slot-label">${slotLabels[slot]}</span>
            <span style="font-size:0.78rem;color:var(--text-muted);">ยังไม่ได้สวมใส่ (คลิกเพื่อกรอง)</span>
          </div>
        `;
      }
      const rMeta = D.RARITY_META[eq.rarity] || D.RARITY_META.common;
      const tpl = D.EQUIPMENT_TEMPLATES[eq.templateId];
      const setObj = tpl && tpl.setId && D.EQUIPMENT_SETS ? D.EQUIPMENT_SETS[tpl.setId] : null;
      const canSocket = slot === "weapon" || slot === "armor";
      let socketHtml = "";
      if (canSocket) {
        const buttons = [];
        for (let i = 0; i < (eq.maxSockets || 0); i++) {
          const cId = eq.socketedCards && eq.socketedCards[i];
          const card = cId ? D.CARDS[cId] : null;
          buttons.push(
            `<button type="button" class="socket-btn ${card ? "filled" : ""}" data-socket-slot="${slot}" data-socket-idx="${i}">
              ${card ? `การ์ด: ${card.name}` : "+ ใส่การ์ด"}
            </button>`
          );
        }
        if ((eq.maxSockets || 0) < D.MAX_ITEM_SOCKETS) {
          buttons.push(
            `<button type="button" class="socket-btn" data-punch-slot="${slot}" ${state.currencies.punches < 1 ? "disabled" : ""}>
              เจาะรู (${eq.maxSockets || 0}/${D.MAX_ITEM_SOCKETS})
            </button>`
          );
        }
        socketHtml = `<div class="socket-row">${buttons.join("")}</div>`;
      }
      return `
        <div class="equip-slot-card" data-filter-slot="${filterTarget}" style="cursor:pointer;${activeStyle}">
          <div class="equip-slot-top">
            <span class="equip-slot-label">${slotLabels[slot]}</span>
            ${slot !== "weapon" ? `<button type="button" class="btn-text-link" data-unequip-slot="${slot}">ถอด</button>` : ""}
          </div>
          <div class="equip-item-name" style="color:${rMeta.color}">${eq.name} ${eq.refine > 0 ? `+${eq.refine}` : ""}</div>
          ${setObj ? `<div style="font-size:0.7rem;color:${setObj.color};">[${setObj.name}]</div>` : ""}
          <div class="equip-item-stats">${formatItemStats(eq.stats)}</div>
          ${socketHtml}
        </div>
      `;
    }).join("");

    // Active Set Bonuses Box
    const activeSets = computeActiveSets();
    const setBox = document.getElementById("activeSetBonusesBox");
    if (setBox) {
      if (activeSets.length === 0) {
        setBox.innerHTML = `<div class="empty-state-note">ยังไม่มีโบนัสเซ็ตอุปกรณ์ (ใส่ครบ 2 ชิ้น / 4 ชิ้นเพื่อปลดล็อกพลังเซ็ต)</div>`;
      } else {
        setBox.innerHTML = activeSets
          .map(({ set, count, has2, has4 }) => {
            return `
              <div class="inv-row" style="margin-top:6px;border-color:${has2 ? set.color : "var(--border-hairline)"};">
                <div class="inv-main">
                  <span class="inv-name" style="color:${set.color}">${set.name} (${count}/4 ชิ้น)</span>
                  <span class="inv-meta" style="color:${has2 ? "#34d399" : "var(--text-muted)"};">[2 ชิ้น] ${set.desc2}</span>
                  <span class="inv-meta" style="color:${has4 ? "#fde047" : "var(--text-muted)"};">[4 ชิ้น] ${set.desc4}</span>
                </div>
              </div>
            `;
          })
          .join("");
      }
    }

    // Update filter buttons UI
    document.querySelectorAll("#bagFilterButtons [data-bag-filter]").forEach((btn) => {
      const active = btn.dataset.bagFilter === runtime.bagFilter;
      btn.className = `btn ${active ? "btn-primary" : "btn-secondary"} btn-xs`;
    });
    const selSort = document.getElementById("selBagSort");
    if (selSort) selSort.value = runtime.bagSort;

    // Auto-Sell settings
    const rarities = ["common", "rare", "epic"];
    document.getElementById("autoLootSettings").innerHTML = rarities
      .map((r) => {
        const rm = D.RARITY_META[r];
        const cur = state.autoSell[r] || "keep";
        return `
          <div class="auto-loot-item">
            <span class="auto-loot-label" style="color:${rm.color}">${rm.shortLabel}</span>
            <select class="auto-select" data-autosell-rarity="${r}">
              <option value="keep" ${cur === "keep" ? "selected" : ""}>เก็บเข้าคลัง</option>
              <option value="sell" ${cur === "sell" ? "selected" : ""}>ขายเป็น Coins</option>
              <option value="salvage" ${cur === "salvage" ? "selected" : ""}>ย่อยเป็น Stones</option>
            </select>
          </div>
        `;
      })
      .join("");

    // Filtered + Sorted Bag List
    const filteredBag = state.equipmentBag.filter((eq) => runtime.bagFilter === "all" || eq.slot === runtime.bagFilter);
    const sortedBag = [...filteredBag].sort((a, b) => {
      const sa = getSortScore(a, runtime.bagSort);
      const sb = getSortScore(b, runtime.bagSort);
      return runtime.bagSort === "rarity_asc" ? sa - sb : sb - sa;
    });

    document.getElementById("equipBagSummary").textContent = `แสดง ${sortedBag.length} / ${state.equipmentBag.length} ชิ้น (สูงสุด 60)`;
    const bagEl = document.getElementById("equipmentBagList");
    if (sortedBag.length === 0) {
      bagEl.innerHTML = `<div class="empty-state-note">${state.equipmentBag.length === 0 ? "ยังไม่มีอุปกรณ์สำรองในคลัง" : "ไม่พบอุปกรณ์ในหมวดหมู่ที่เลือก"}</div>`;
    } else {
      bagEl.innerHTML = sortedBag
        .map((eq) => {
          const rMeta = D.RARITY_META[eq.rarity] || D.RARITY_META.common;
          const tpl = D.EQUIPMENT_TEMPLATES[eq.templateId];
          const setObj = tpl && tpl.setId && D.EQUIPMENT_SETS ? D.EQUIPMENT_SETS[tpl.setId] : null;
          return `
            <div class="inv-row">
              <div class="inv-main">
                <span class="inv-name" style="color:${rMeta.color}">${eq.name} ${eq.refine > 0 ? `+${eq.refine}` : ""} [${eq.slot.toUpperCase()}]</span>
                <span class="inv-meta">${formatItemStats(eq.stats)}${setObj ? ` · <span style="color:${setObj.color}">${setObj.name}</span>` : ""}</span>
              </div>
              <div class="inv-actions">
                <button type="button" class="btn btn-primary btn-xs" data-equip-uid="${eq.uid}">สวมใส่</button>
                <button type="button" class="btn btn-secondary btn-xs" data-sell-uid="${eq.uid}">ขาย (${eq.sellValue})</button>
                <button type="button" class="btn btn-secondary btn-xs" data-salvage-uid="${eq.uid}">ย่อย (${eq.salvageStones})</button>
              </div>
            </div>
          `;
        })
        .join("");
    }
  }

  function renderForgeTab() {
    const slot = state.forgeSlot === "armor" ? "armor" : "weapon";
    const eq = state.equipped[slot];
    const container = document.getElementById("forgePanelContent");

    let html = `
      <div class="forge-target-switch">
        <button type="button" class="btn ${slot === "weapon" ? "btn-primary" : "btn-secondary"}" data-forge-slot="weapon">ตีบวกอาวุธ (Weapon)</button>
        <button type="button" class="btn ${slot === "armor" ? "btn-primary" : "btn-secondary"}" data-forge-slot="armor">ตีบวกชุดเกราะ (Armor)</button>
      </div>
    `;

    if (!eq) {
      html += `<div class="empty-state-note" style="margin-top:10px;">กรุณาสวมใส่อุปกรณ์ในช่อง ${slot.toUpperCase()} ก่อนตีบวก</div>`;
      container.innerHTML = html;
      return;
    }

    const rMeta = D.RARITY_META[eq.rarity] || D.RARITY_META.common;
    const curRef = D.REFINE_TABLE[eq.refine || 0];
    const nextRef = D.REFINE_TABLE[(eq.refine || 0) + 1];

    html += `
      <div class="refine-showcase" style="margin-top:10px;">
        <div class="refine-weapon-header">
          <div>
            <div class="refine-weapon-name" style="color:${rMeta.color}">${eq.name}</div>
            <div class="section-sub">ออร่าปัจจุบัน: ${curRef.auraLabel}</div>
          </div>
          <div class="refine-level-display tabular-nums">+${eq.refine || 0} / +12</div>
        </div>
        <div class="refine-stats-compare">
          <div class="refine-metric-card">
            <span class="refine-metric-title">โบนัสปัจจุบัน</span>
            <span class="refine-metric-value tabular-nums">+${curRef.flatBonus} Flat · +${Math.round(curRef.pctBonus * 100)}%</span>
          </div>
          <div class="refine-metric-card">
            <span class="refine-metric-title">ขั้นถัดไป</span>
            <span class="refine-metric-value tabular-nums">${nextRef ? `+${nextRef.flatBonus} Flat · +${Math.round(nextRef.pctBonus * 100)}%` : "MAX +12"}</span>
          </div>
        </div>
        ${
          nextRef
            ? `
          <div class="refine-chances-row">
            <div class="chance-box"><span class="chance-label">สำเร็จ</span><span class="chance-val chance-success tabular-nums">${nextRef.successRate}%</span></div>
            <div class="chance-box"><span class="chance-label">ลดขั้น</span><span class="chance-val chance-downgrade tabular-nums">${nextRef.downgradeRate}%</span></div>
            <div class="chance-box"><span class="chance-label">แตก/พัง</span><span class="chance-val chance-break tabular-nums">${nextRef.breakRate}%</span></div>
          </div>
          <div class="refine-cost-row">
            <span class="tabular-nums">ใช้: <strong class="coin-text">${fmt(nextRef.coinCost)} Coins</strong> · <strong class="stone-text">${nextRef.stoneCost} Soul Stone</strong></span>
            <button type="button" class="btn btn-primary" data-do-refine="${slot}" ${
                state.currencies.coins < nextRef.coinCost || state.currencies.stones < nextRef.stoneCost ? "disabled" : ""
              }>ตีบวกสู่ +${nextRef.level}</button>
          </div>
        `
            : `<div class="empty-state-note">อุปกรณ์ชิ้นนี้ตีบวกถึงระดับสูงสุด +12 แล้ว!</div>`
        }
      </div>
    `;
    container.innerHTML = html;
  }

  function renderLifeTab() {
    const m = state.mining;
    const expNeed = expForMiningNextLevel(m.level);
    document.getElementById("miningPanelContent").innerHTML = `
      <div class="section-head">
        <h2 class="section-title">ระบบขุดแร่อัตโนมัติ (Mining · ทำงานคู่ขนานกับการฟาร์ม)</h2>
        <span class="section-sub tabular-nums">Mining Lv.${m.level} (${m.exp}/${expNeed} EXP)</span>
      </div>
      <div class="mini-track" style="height:8px;"><div class="mini-fill pity-mining-fill" style="width:${Math.min(100, (m.exp / expNeed) * 100)}%"></div></div>
      <div class="ores-grid">
        <div class="ore-card"><span style="color:${D.ORES.iron.color};font-weight:700;">Iron Ore</span><span class="tabular-nums">${fmt(state.ores.iron)} ก้อน</span></div>
        <div class="ore-card"><span style="color:${D.ORES.mithril.color};font-weight:700;">Mithril Ore (Lv.5+)</span><span class="tabular-nums">${fmt(state.ores.mithril)} ก้อน</span></div>
        <div class="ore-card"><span style="color:${D.ORES.orichalcum.color};font-weight:700;">Orichalcum (Lv.12+)</span><span class="tabular-nums">${fmt(state.ores.orichalcum)} ก้อน</span></div>
      </div>
      <button type="button" class="btn ${m.active ? "btn-auto-on" : "btn-primary"}" data-toggle-mining="1">
        ${m.active ? "กำลังขุดแร่อัตโนมัติ: ON (คลิกเพื่อพัก)" : "เริ่มขุดแร่อัตโนมัติ (Mining: OFF)"}
      </button>
    `;

    document.getElementById("craftingRecipesList").innerHTML = D.CRAFT_RECIPES.map((rec) => {
      const canCraft =
        m.level >= rec.reqMiningLv &&
        state.currencies.coins >= rec.costCoins &&
        (state.ores.iron || 0) >= (rec.costOres.iron || 0) &&
        (state.ores.mithril || 0) >= (rec.costOres.mithril || 0) &&
        (state.ores.orichalcum || 0) >= (rec.costOres.orichalcum || 0);
      return `
        <div class="inv-row">
          <div class="inv-main">
            <span class="inv-name" style="color:${rec.accentColor}">${rec.name}</span>
            <span class="inv-meta">${rec.description}</span>
            <span class="inv-meta tabular-nums">ต้องการ Mining Lv.${rec.reqMiningLv} · ${fmt(rec.costCoins)} Coins · Iron ${rec.costOres.iron} / Mithril ${rec.costOres.mithril} / Orichalcum ${rec.costOres.orichalcum}</span>
          </div>
          <button type="button" class="btn btn-primary btn-compact" data-craft-id="${rec.id}" ${!canCraft ? "disabled" : ""}>หลอมสร้าง</button>
        </div>
      `;
    }).join("");
  }

  function renderTowerTab() {
    const cs = computeStats();
    const rule = getActiveTowerRule();
    document.getElementById("towerPanelContent").innerHTML = `
      <div class="tower-banner-card">
        <div class="section-head">
          <h2 class="section-title" style="color:#fca5a5;">หอคอยอเวจีไร้ที่สิ้นสุด (Endless Abyss Tower)</h2>
          <span class="section-sub tabular-nums">ชั้นสูงสุดที่พิชิต: ชั้น ${state.tower.maxFloor - 1}</span>
        </div>
        <p class="modal-copy">
          ไต่หอคอยไร้ขีดจำกัดเพื่อรับโบนัส <strong style="color:var(--accent-gold)">ATK/MATK ถาวร +4% ต่อชั้น</strong> (ปัจจุบัน: +${cs.towerBonusPct}%) และทุกๆ 5 ชั้นจะได้รับ <strong>+2 Talent Points &amp; +3 Astral Shards!</strong>
        </p>
        ${rule ? `<div class="tower-rule-alert">${rule.label}</div>` : ""}
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${
            state.tower.inTower
              ? `<button type="button" class="btn btn-danger" data-tower-toggle="exit">ออกจาก Abyss Tower (กลับโซนฟาร์ม)</button>`
              : `<button type="button" class="btn btn-boss" data-tower-toggle="enter">เข้าสู่ Abyss Tower (ชั้น ${state.tower.currentFloor})</button>`
          }
        </div>
      </div>
    `;
  }

  function renderBagTab() {
    document.getElementById("bagStoneCount").textContent = fmt(state.currencies.stones);
    document.getElementById("consumablesList").innerHTML = Object.keys(D.CONSUMABLES)
      .map((id) => {
        const item = D.CONSUMABLES[id];
        const qty = state.consumables[id] || 0;
        const buyBtn = item.coinPrice
          ? `<button type="button" class="btn btn-secondary btn-xs" data-buy-pot="${id}" ${state.currencies.coins < item.coinPrice ? "disabled" : ""}>ซื้อ (${item.coinPrice} Coins)</button>`
          : "";
        return `
          <div class="inv-row">
            <div class="inv-main">
              <span class="inv-name" style="color:${item.color}">${item.name} (x${qty})</span>
              <span class="inv-meta">${item.description}</span>
            </div>
            <div class="inv-actions">
              ${buyBtn}
              <button type="button" class="btn btn-primary btn-xs" data-use-item="${id}" ${qty < 1 ? "disabled" : ""}>ใช้งาน</button>
            </div>
          </div>
        `;
      })
      .join("");

    document.getElementById("equippedCardCount").textContent = String(state.equippedCards.length);
    let slotsHtml = "";
    for (let i = 0; i < D.MAX_EQUIPPED_CARDS; i++) {
      const cId = state.equippedCards[i];
      const card = cId ? D.CARDS[cId] : null;
      slotsHtml += card
        ? `
        <div class="card-slot filled" style="border-color:${card.accentColor}">
          <span class="card-slot-title" style="color:${card.accentColor}">${card.name}</span>
          <span class="card-slot-effect">${card.effectText}</span>
          <button type="button" class="btn btn-secondary btn-xs" data-unequip-card="${i}">ถอดการ์ด</button>
        </div>`
        : `<div class="card-slot"><span style="font-size:0.75rem;color:var(--text-muted);">ช่องการ์ดว่าง #${i + 1}</span></div>`;
    }
    document.getElementById("equippedCardsRow").innerHTML = slotsHtml;

    const ownedCardIds = Object.keys(state.cards).filter((k) => state.cards[k] > 0);
    document.getElementById("cardAlbumSummary").textContent = `${ownedCardIds.length} / ${Object.keys(D.CARDS).length} แบบ`;
    document.getElementById("cardAlbumList").innerHTML = Object.keys(D.CARDS)
      .map((cId) => {
        const card = D.CARDS[cId];
        const qty = state.cards[cId] || 0;
        const isEquipped = state.equippedCards.includes(cId);
        return `
          <div class="inv-row ${isEquipped ? "is-equipped" : ""}">
            <div class="inv-main">
              <span class="inv-name" style="color:${card.accentColor}">${card.name} (มี ${qty} ใบ)</span>
              <span class="inv-meta">${card.effectText}</span>
            </div>
            <button type="button" class="btn btn-primary btn-xs" data-equip-card="${cId}" ${qty < 1 || state.equippedCards.length >= D.MAX_EQUIPPED_CARDS ? "disabled" : ""}>ใส่ช่องหลัก</button>
          </div>
        `;
      })
      .join("");

    document.getElementById("bestiaryList").innerHTML = Object.keys(D.MONSTERS)
      .map((mId) => {
        const m = D.MONSTERS[mId];
        const kills = state.bestiary[mId] || 0;
        let tier = "ยังไม่มี";
        let tierCls = "tier-none";
        if (kills >= 1000) {
          tier = "Gold (x4)";
          tierCls = "tier-gold";
        } else if (kills >= 250) {
          tier = "Silver (x2)";
          tierCls = "tier-silver";
        } else if (kills >= 50) {
          tier = "Bronze (x1)";
          tierCls = "tier-bronze";
        }
        return `
          <div class="inv-row">
            <div class="inv-main">
              <span class="inv-name">${m.name}</span>
              <span class="inv-meta">สังหารแล้ว: ${fmt(kills)} ตัว · โบนัส: ${m.masteryStat.label} +${m.masteryStat.perTier}/ขั้น (50/250/1000)</span>
            </div>
            <span class="mastery-tier-text ${tierCls}">${tier}</span>
          </div>
        `;
      })
      .join("");
  }

  function renderShopTab() {
    document.getElementById("shopCrystalBalance").textContent = fmt(state.currencies.crystals);
    document.getElementById("crystalTopupGrid").innerHTML = D.CRYSTAL_TOPUP_PACKS.map(
      (p) => `
      <div class="topup-card">
        <span class="topup-amount tabular-nums">${p.label}</span>
        <span class="topup-note">${p.note}</span>
        <button type="button" class="btn btn-crystal btn-compact" data-topup-id="${p.id}">รับฟรี (ทดสอบ)</button>
      </div>`
    ).join("");

    document.getElementById("shopItemsList").innerHTML = D.SHOP_ITEMS.map(
      (item) => `
      <div class="shop-row">
        <div class="shop-info">
          <span class="shop-name" style="color:${item.accentColor}">${item.name}</span>
          <span class="shop-desc">${item.description}</span>
        </div>
        <button type="button" class="btn btn-crystal btn-compact" data-buy-shop="${item.id}" ${state.currencies.crystals < item.costCrystals ? "disabled" : ""}>
          ${fmt(item.costCrystals)} Crystals
        </button>
      </div>`
    ).join("");
  }

  // =========================================================================
  // 10. Modals: Gender, 13-Class Advancement, 4-Slot Skill Deck, Deep Talents, Rebirth, Admin
  // =========================================================================
  function openGenderModal() {
    document.getElementById("genderModal").hidden = false;
  }

  function selectGender(gender) {
    state.gender = gender === "female" ? "female" : "male";
    state.genderChosen = true;
    document.getElementById("genderModal").hidden = true;
    addLog(`เลือกตัวละครเพศ ${state.gender === "female" ? "หญิง (♀)" : "ชาย (♂)"}`, "success");
    runtime.uiDirty = true;
    saveState();
  }

  function openClassModal() {
    const cls = D.CLASSES[state.classId] || D.CLASSES.novice;
    let options = [];
    if (state.classId === "novice" && state.level >= 10) {
      options = ["swordsman", "assassin", "mage", "archer"];
      document.getElementById("classModalTitle").textContent = "เปลี่ยนอาชีพขั้น 1 (Lv.10+)";
      document.getElementById("classModalSub").textContent = "เลือก 1 ใน 4 สายอาชีพหลัก เพื่อปลดล็อกชุดประจำอาชีพและสกิลเฉพาะสาย";
    } else if (cls.tier === 1 && Array.isArray(cls.nextClasses) && state.level >= 35) {
      options = cls.nextClasses;
      document.getElementById("classModalTitle").textContent = "เปลี่ยนอาชีพขั้น 2 (Lv.35+)";
      document.getElementById("classModalSub").textContent = `เลือกสายวิวัฒนาการขั้นสูงของ ${cls.name}`;
    }
    const grid = document.getElementById("classChoicesGrid");
    if (options.length === 0) {
      grid.innerHTML = `<div class="empty-state-note">ยังไม่ถึงเงื่อนไขเลเวลสำหรับเปลี่ยนอาชีพถัดไป (ขั้น 1: Lv.10 / ขั้น 2: Lv.35)</div>`;
    } else {
      grid.innerHTML = options
        .map((cId) => {
          const c = D.CLASSES[cId];
          const skNames = (c.unlockSkills || []).map((s) => D.SKILLS[s].name).join(", ");
          return `
            <div class="class-choice-card">
              <div>
                <div class="class-choice-title" style="color:${c.accentColor}">${c.name}</div>
                <p class="class-choice-desc" style="margin-top:6px;">${c.description}</p>
                <p class="class-choice-desc" style="margin-top:6px;color:var(--accent-sky);">สกิลปลดล็อก: ${skNames}</p>
              </div>
              <button type="button" class="btn btn-primary" data-advance-class="${c.id}">เลือกอาชีพนี้</button>
            </div>
          `;
        })
        .join("");
    }
    document.getElementById("classModal").hidden = false;
  }

  function advanceToClass(targetClassId) {
    const c = D.CLASSES[targetClassId];
    if (!c) return;
    state.classId = targetClassId;
    (c.unlockSkills || []).forEach((sId) => {
      if (!state.unlockedSkills.includes(sId)) state.unlockedSkills.push(sId);
      if (!state.skillDeck.includes(sId)) {
        const emptyIdx = state.skillDeck.findIndex((x) => !x);
        if (emptyIdx !== -1) state.skillDeck[emptyIdx] = sId;
      }
    });
    const cs = computeStats();
    state.hp = cs.maxHp;
    state.mp = cs.maxMp;
    state.quest.totalAdvancements = (state.quest.totalAdvancements || 0) + 1;
    updateQuestProgress("advance", 1, true);
    audio.play("levelUp");
    addLog(`เปลี่ยนอาชีพเป็น ${c.name} สำเร็จ! ปลดล็อกชุดและสกิลใหม่แล้ว`, "level");
    document.getElementById("classModal").hidden = true;
    runtime.uiDirty = true;
    saveState();
  }

  function renderSkillDeckModal() {
    const body = document.getElementById("skillDeckModalBody");
    const unlockedOptions = state.unlockedSkills
      .map((sId) => D.SKILLS[sId])
      .filter(Boolean);

    let html = "";
    for (let i = 0; i < 4; i++) {
      const curSkillId = state.skillDeck[i] || "";
      const curRuneId = state.skillRunes[i] || "none";
      const curSk = curSkillId ? D.SKILLS[curSkillId] : null;
      const curRune = D.SKILL_RUNES[curRuneId] || D.SKILL_RUNES.none;

      const skOpts =
        `<option value="">-- ช่องว่าง --</option>` +
        unlockedOptions
          .map((sk) => `<option value="${sk.id}" ${sk.id === curSkillId ? "selected" : ""}>${sk.name} (${sk.category})</option>`)
          .join("");

      const runeOpts = Object.keys(D.SKILL_RUNES)
        .map((rId) => {
          const r = D.SKILL_RUNES[rId];
          return `<option value="${rId}" ${rId === curRuneId ? "selected" : ""}>${r.name}</option>`;
        })
        .join("");

      html += `
        <div class="deck-slot-config">
          <div class="section-head">
            <span style="font-weight:700;color:var(--accent-gold);">ช่องสกิล #${i + 1} (ปุ่มลัด ${i + 1})</span>
            <span class="section-sub">${curSk ? curSk.description : "ยังไม่ได้เลือกสกิล"}</span>
          </div>
          <div class="deck-select-grid">
            <select class="auto-select" data-deck-skill="${i}">${skOpts}</select>
            <select class="auto-select" data-deck-rune="${i}">${runeOpts}</select>
          </div>
          <div style="font-size:0.74rem;color:${curRune.color};">เอฟเฟกต์รูน: ${curRune.description}</div>
        </div>
      `;
    }
    body.innerHTML = html;
  }

  function renderTalentModal() {
    const spent = getSpentTalentPoints();
    document.getElementById("talentPointsBadge").textContent = `แต้ม Talent คงเหลือ: ${state.talentPoints} · ใช้ไปแล้วในโหนดพื้นฐาน: ${spent}`;

    document.getElementById("talentBasicGrid").innerHTML = D.TALENT_BASIC_NODES.map((n) => {
      const rank = state.talents[n.id] || 0;
      const maxed = rank >= n.maxRank;
      return `
        <div class="talent-card ${maxed ? "is-maxed" : ""}">
          <div>
            <div style="display:flex;justify-content:space-between;gap:8px;">
              <strong style="font-size:0.86rem;color:var(--accent-gold);">${n.name}</strong>
              <span class="tabular-nums" style="font-size:0.8rem;font-weight:700;">Lv.${rank}/${n.maxRank}</span>
            </div>
            <p class="class-choice-desc" style="margin-top:4px;">${n.descPerRank}</p>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-primary btn-xs" data-up-talent="${n.id}" data-amt="1" ${state.talentPoints < 1 || maxed ? "disabled" : ""}>+1</button>
            <button type="button" class="btn btn-secondary btn-xs" data-up-talent="${n.id}" data-amt="5" ${state.talentPoints < 1 || maxed ? "disabled" : ""}>+5</button>
          </div>
        </div>
      `;
    }).join("");

    document.getElementById("talentKeystoneGrid").innerHTML = D.TALENT_KEYSTONES.map((k) => {
      const active = Boolean(state.talents[k.id]);
      const unlockedReq = spent >= k.reqSpent;
      return `
        <div class="talent-card is-keystone ${active ? "is-maxed" : ""}">
          <div>
            <div style="display:flex;justify-content:space-between;gap:8px;">
              <strong style="font-size:0.86rem;color:var(--accent-crystal);">${k.name}</strong>
              <span style="font-size:0.75rem;color:${active ? "#34d399" : "var(--text-secondary)"};">${active ? "เปิดใช้งานแล้ว" : `ต้องใช้ ${k.reqSpent} แต้ม`}</span>
            </div>
            <p class="class-choice-desc" style="margin-top:4px;">${k.description}</p>
          </div>
          <button type="button" class="btn ${active ? "btn-auto-on" : "btn-crystal"} btn-xs" data-toggle-keystone="${k.id}" ${!active && (!unlockedReq || state.talentPoints < 1) ? "disabled" : ""}>
            ${active ? "เปิดใช้งานอยู่ (1 แต้ม)" : "ปลดล็อก Keystone (ใช้ 1 แต้ม)"}
          </button>
        </div>
      `;
    }).join("");
  }

  function renderRebirthModal() {
    const canRebirth = state.level >= 50;
    const rewardShards = canRebirth ? Math.max(10, Math.floor((state.level - 40) * 1.4) + state.rebirth.count * 4) : 0;
    document.getElementById("rebirthStatusBox").innerHTML = `
      <div class="offline-stat-row">
        <span>จำนวนครั้งที่จุติแล้ว: <strong class="shard-text">${state.rebirth.count} ครั้ง</strong></span>
        <span>Shards คงเหลือ: <strong class="shard-text">${fmt(state.currencies.shards)}</strong></span>
      </div>
      <div class="offline-stat-row" style="margin-top:6px;">
        <span>เงื่อนไขจุติ: Lv.50+ (ปัจจุบัน Lv.${state.level})</span>
        <span>จะได้รับ: <strong class="shard-text">+${rewardShards} Astral Shards</strong></span>
      </div>
    `;
    const btn = document.getElementById("btnPerformRebirth");
    btn.disabled = !canRebirth;
    btn.textContent = canRebirth ? `จุติทันที (+${rewardShards} Astral Shards)` : "จุติทันที (ต้อง Lv.50+)";

    document.getElementById("rebirthUpgradesList").innerHTML = D.REBIRTH_UPGRADES.map((u) => {
      const rank = state.rebirth.upgrades[u.id] || 0;
      const maxed = rank >= u.maxRank;
      const cost = u.baseCost + rank * u.costStep;
      return `
        <div class="inv-row">
          <div class="inv-main">
            <span class="inv-name" style="color:var(--accent-shard)">${u.name} (Lv.${rank}/${u.maxRank})</span>
            <span class="inv-meta">${u.description}</span>
          </div>
          <button type="button" class="btn btn-crystal btn-xs" data-buy-rebirth="${u.id}" ${maxed || state.currencies.shards < cost ? "disabled" : ""}>
            ${maxed ? "MAX" : `อัป (${cost} Shards)`}
          </button>
        </div>
      `;
    }).join("");
  }

  function performRebirth() {
    if (state.level < 50) return;
    const rewardShards = Math.max(10, Math.floor((state.level - 40) * 1.4) + state.rebirth.count * 4);
    state.currencies.shards += rewardShards;
    state.rebirth.count += 1;

    state.level = 1;
    state.exp = 0;
    state.classId = "novice";
    state.unlockedSkills = ["soul_slash", "soul_mend"];
    state.skillDeck = ["soul_slash", "soul_mend", null, null];
    state.stats = { str: 6, agi: 6, dex: 6, int: 5, luk: 5 };
    state.statPoints = (state.rebirth.upgrades.start_sp || 0) * 15;
    state.zoneProgress.currentZoneId = "misty_vale";
    state.zoneProgress.currentStage = 1;
    state.tower.inTower = false;
    state.currencies.coins = 500;
    runtime.stageDeaths = 0;
    runtime.lastDeathStageKey = "";

    const cs = computeStats();
    state.hp = cs.maxHp;
    state.mp = cs.maxMp;
    audio.play("levelUp");
    addLog(`จุติครั้งที่ ${state.rebirth.count} สำเร็จ! ได้รับ +${rewardShards} Astral Shards และ +${state.statPoints} Stat Points เริ่มต้น`, "pity");
    setupCurrentWave(false);
    renderRebirthModal();
    runtime.uiDirty = true;
    saveState();
  }

  // =========================================================================
  // 11. Admin Panel & Custom .png Sprite Chroma-Key (#00FF00 Removal)
  // =========================================================================
  function processSpriteChromaKey(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const off = document.createElement("canvas");
        off.width = w;
        off.height = h;
        const octx = off.getContext("2d");
        octx.drawImage(img, 0, 0, w, h);

        const imgData = octx.getImageData(0, 0, w, h);
        const data = imgData.data;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          // ตัดสีเขียว Chroma-Key (#00FF00 และโทนเขียวใกล้เคียง) ให้โปร่งใสอัตโนมัติ
          if (g > 155 && g - r > 52 && g - b > 52) {
            data[i + 3] = 0;
          } else if (g > 130 && g - r > 32 && g - b > 32) {
            data[i + 3] = Math.round(data[i + 3] * 0.35);
          }
        }
        octx.putImageData(imgData, 0, 0);
        state.customSpriteDataUrl = off.toDataURL("image/png");
        loadCustomSpriteFromState();
        saveState();
        addLog("อัปโหลดและตัดพื้นหลังเขียว (#00FF00) ของ Custom Sprite เรียบร้อยแล้ว!", "success");
        renderAdminPanel();
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  function renderAdminPanel() {
    const classOpts = Object.keys(D.CLASSES)
      .map((id) => `<option value="${id}" ${id === runtime.adminClassSelected ? "selected" : ""}>${D.CLASSES[id].name}</option>`)
      .join("");
    const zoneOpts = D.ZONES.map((z) => `<option value="${z.id}" ${z.id === runtime.adminZoneSelected ? "selected" : ""}>${z.name}</option>`).join("");
    const eqOpts = Object.keys(D.EQUIPMENT_TEMPLATES)
      .map((id) => `<option value="${id}" ${id === runtime.adminEquipTemplateSelected ? "selected" : ""}>${D.EQUIPMENT_TEMPLATES[id].name}</option>`)
      .join("");
    const cardOpts = Object.keys(D.CARDS)
      .map((id) => `<option value="${id}" ${id === runtime.adminCardSelected ? "selected" : ""}>${D.CARDS[id].name}</option>`)
      .join("");

    document.getElementById("adminPanelBody").innerHTML = `
      <div class="admin-actions-grid">
        <button type="button" class="btn btn-primary btn-compact" data-adm="coins_100k">+100k Soul Coins</button>
        <button type="button" class="btn btn-crystal btn-compact" data-adm="crystals_5k">+5,000 Crystals</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="stones_500">+500 Soul Stones</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="punches_10">+10 Socket Punch</button>
        <button type="button" class="btn btn-crystal btn-compact" data-adm="shards_50">+50 Astral Shards</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="ores_500">+500 แร่ทุกชนิด</button>
        <button type="button" class="btn btn-primary btn-compact" data-adm="lv_up_1">+1 Level</button>
        <button type="button" class="btn btn-primary btn-compact" data-adm="lv_up_10">+10 Levels</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="lv_set_35">Jump to Lv.35</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="lv_set_50">Jump to Lv.50</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="sp_50">+50 Stat Points</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="tp_20">+20 Talent Points</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="mining_5">+5 Mining Lv</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="tower_10">+10 Tower Floors</button>
        <button type="button" class="btn btn-auto-on btn-compact" data-adm="full_heal">Full HP &amp; MP</button>
      </div>

      <div class="section-divider" style="margin:6px 0;"></div>

      <div class="admin-spawn-row">
        <button type="button" class="btn btn-secondary btn-compact" data-adm="gender_male">เปลี่ยนเพศ: ชาย (♂)</button>
        <button type="button" class="btn btn-crystal btn-compact" data-adm="gender_female">เปลี่ยนเพศ: หญิง (♀)</button>
        <select id="admSelClass" class="admin-select">${classOpts}</select>
        <button type="button" class="btn btn-primary btn-compact" data-adm="switch_class">เปลี่ยนอาชีพทันที</button>
      </div>

      <div class="admin-spawn-row">
        <button type="button" class="btn btn-primary btn-compact" data-adm="unlock_all_zones">ปลดล็อกทั้ง 6 โซน (600 ด่าน)</button>
        <select id="admSelZone" class="admin-select">${zoneOpts}</select>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="jump_stage_10">ด่าน +10</button>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="jump_stage_100">ไปด่าน 100 โซนนี้</button>
      </div>

      <div class="admin-spawn-row">
        <select id="admSelEquip" class="admin-select">${eqOpts}</select>
        <button type="button" class="btn btn-primary btn-compact" data-adm="spawn_legendary">เสกอุปกรณ์ Legendary</button>
        <select id="admSelCard" class="admin-select">${cardOpts}</select>
        <button type="button" class="btn btn-secondary btn-compact" data-adm="spawn_card">เสกการ์ด +1</button>
      </div>

      <div class="sprite-upload-box">
        <strong style="color:var(--accent-sky);font-size:0.86rem;">อัปโหลดรูปตัวละคร .png (Chroma-Key ตัดพื้นหลังเขียว #00FF00 อัตโนมัติ)</strong>
        <div class="admin-spawn-row">
          <input type="file" id="admSpriteInput" accept="image/png,image/*" class="text-input" style="flex:1 1 220px;padding:6px;" />
          <button type="button" class="btn btn-danger-ghost btn-compact" data-adm="reset_sprite" ${!state.customSpriteDataUrl ? "disabled" : ""}>กลับไปใช้โมเดลอัตโนมัติ</button>
        </div>
        <span class="section-sub">สถานะ Sprite: ${state.customSpriteDataUrl ? "กำลังใช้รูป Sprite ที่อัปโหลดเอง" : "กำลังใช้โมเดลจากโฟลเดอร์ assets/ (หรืออนิเมะสำรองเมื่อขาดไฟล์)"}</span>
        <div class="debug-box">${
          (D.EXPECTED_SPRITES || [])
            .map((s) => `${runtime.availableSpriteFiles.includes(s.file) ? "[OK]" : "[ขาด - ใช้ Vector สำรอง]"} assets/${s.file} — ${s.label}`)
            .join("\n")
        }</div>
      </div>
    `;
  }

  // =========================================================================
  // 12. Event Listeners & Delegation
  // =========================================================================
  function bindEvents() {
    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-tab");
        state.settings.activeTab = target;
        document.querySelectorAll(".tab-btn").forEach((b) => {
          b.classList.toggle("active", b === btn);
          b.setAttribute("aria-selected", b === btn ? "true" : "false");
        });
        document.querySelectorAll(".tab-panel").forEach((p) => {
          const isTarget = p.id === target;
          p.hidden = !isTarget;
          p.classList.toggle("active", isTarget);
        });
        runtime.uiDirty = true;
      });
    });

    // Keyboard Controls
    window.addEventListener("keydown", (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
      runtime.keys[e.code] = true;
      if (e.code === "Space") {
        e.preventDefault();
        if (runtime.hero.attackCdMs <= 0) performBasicAttack(computeStats());
      } else if (e.code === "Digit1") triggerSkill(0);
      else if (e.code === "Digit2") triggerSkill(1);
      else if (e.code === "Digit3") triggerSkill(2);
      else if (e.code === "Digit4") triggerSkill(3);
    });
    window.addEventListener("keyup", (e) => {
      runtime.keys[e.code] = false;
    });

    // Canvas Click-to-Move (World Coordinates via Camera Offset)
    runtime.canvas.addEventListener("click", (e) => {
      const rect = runtime.canvas.getBoundingClientRect();
      const cx = ((e.clientX - rect.left) / rect.width) * 800 + runtime.camera.x;
      const cy = ((e.clientY - rect.top) / rect.height) * 440 + runtime.camera.y;
      const b = D.ARENA_BOUNDS;
      runtime.hero.moveTarget = {
        x: Math.max(b.minX, Math.min(b.maxX, cx)),
        y: Math.max(b.minY, Math.min(b.maxY, cy))
      };
    });

    // Stage & HUD Buttons
    document.getElementById("btnManualAttack").addEventListener("click", () => {
      if (runtime.hero.attackCdMs <= 0) performBasicAttack(computeStats());
    });
    document.getElementById("btnToggleAutoHunt").addEventListener("click", () => {
      state.settings.autoHunt = !state.settings.autoHunt;
      runtime.uiDirty = true;
      saveState();
    });
    document.getElementById("btnToggleAutoSkill").addEventListener("click", () => {
      state.settings.autoSkill = !state.settings.autoSkill;
      runtime.uiDirty = true;
      saveState();
    });
    document.getElementById("btnToggleAutoPush").addEventListener("click", () => {
      state.zoneProgress.autoPush = !state.zoneProgress.autoPush;
      runtime.uiDirty = true;
      saveState();
    });
    document.getElementById("btnSummonBoss").addEventListener("click", () => {
      if (state.tower.inTower) return;
      runtime.stageDeaths = 0;
      runtime.lastDeathStageKey = "";
      setupCurrentWave(true);
    });
    document.getElementById("btnClaimQuest").addEventListener("click", claimQuestReward);
    document.getElementById("btnClearLog").addEventListener("click", () => {
      document.getElementById("combatLog").innerHTML = "";
    });

    // Skill Slot Buttons
    for (let i = 0; i < 4; i++) {
      document.getElementById(`btnSkill${i + 1}`).addEventListener("click", () => triggerSkill(i));
    }

    // Auto-Potion Selectors
    document.getElementById("selAutoHp").addEventListener("change", (e) => {
      state.autoPotion.hpPct = Number(e.target.value) || 0;
      saveState();
    });
    document.getElementById("selAutoMp").addEventListener("change", (e) => {
      state.autoPotion.mpPct = Number(e.target.value) || 0;
      saveState();
    });

    // Audio & Screen Shake Settings
    document.getElementById("btnToggleAudio").addEventListener("click", (e) => {
      state.settings.soundEnabled = !state.settings.soundEnabled;
      audio.enabled = state.settings.soundEnabled;
      e.target.textContent = `เสียง: ${audio.enabled ? "เปิด" : "ปิด"}`;
      saveState();
    });
    document.getElementById("selShakePct").addEventListener("change", (e) => {
      const pct = Number(e.target.value);
      state.settings.shakePct = Number.isFinite(pct) ? pct : 50;
      if (state.settings.shakePct <= 0) {
        runtime.screenShakeMs = 0;
        runtime.screenShakePower = 0;
      }
      saveState();
    });

    // Modals Open/Close
    document.getElementById("btnOpenStatsModal").addEventListener("click", () => {
      renderStatsDetailModal();
      document.getElementById("statsDetailModal").hidden = false;
    });
    document.getElementById("btnCloseStatsModal").addEventListener("click", () => {
      document.getElementById("statsDetailModal").hidden = true;
    });
    document.getElementById("btnHudClassAdvance").addEventListener("click", openClassModal);
    document.getElementById("btnCloseClassModal").addEventListener("click", () => {
      document.getElementById("classModal").hidden = true;
    });
    document.getElementById("btnCloseGenderModal").addEventListener("click", () => {
      document.getElementById("genderModal").hidden = true;
      state.genderChosen = true;
      saveState();
    });
    document.querySelectorAll("[data-pick-gender]").forEach((btn) => {
      btn.addEventListener("click", () => selectGender(btn.getAttribute("data-pick-gender")));
    });

    document.getElementById("btnOpenSkillDeck").addEventListener("click", () => {
      renderSkillDeckModal();
      document.getElementById("skillDeckModal").hidden = false;
    });
    document.getElementById("btnCloseSkillDeckModal").addEventListener("click", () => {
      document.getElementById("skillDeckModal").hidden = true;
      runtime.uiDirty = true;
      saveState();
    });

    document.getElementById("btnOpenTalents").addEventListener("click", () => {
      renderTalentModal();
      document.getElementById("talentModal").hidden = false;
    });
    document.getElementById("btnCloseTalentModal").addEventListener("click", () => {
      document.getElementById("talentModal").hidden = true;
    });
    document.getElementById("btnResetTalents").addEventListener("click", () => {
      let refund = 0;
      D.TALENT_BASIC_NODES.forEach((n) => {
        refund += state.talents[n.id] || 0;
        state.talents[n.id] = 0;
      });
      D.TALENT_KEYSTONES.forEach((k) => {
        if (state.talents[k.id]) refund += 1;
        state.talents[k.id] = false;
      });
      state.talentPoints += refund;
      renderTalentModal();
      runtime.uiDirty = true;
      saveState();
    });

    document.getElementById("btnOpenRebirth").addEventListener("click", () => {
      renderRebirthModal();
      document.getElementById("rebirthModal").hidden = false;
    });
    document.getElementById("btnCloseRebirthModal").addEventListener("click", () => {
      document.getElementById("rebirthModal").hidden = true;
    });
    document.getElementById("btnPerformRebirth").addEventListener("click", performRebirth);

    document.getElementById("btnCloseSocketModal").addEventListener("click", () => {
      document.getElementById("socketModal").hidden = true;
    });

    document.getElementById("btnClaimOffline").addEventListener("click", () => {
      document.getElementById("offlineModal").hidden = true;
      if (!state.genderChosen) openGenderModal();
    });

    // Reset Save
    document.getElementById("btnOpenReset").addEventListener("click", () => {
      document.getElementById("resetModal").hidden = false;
    });
    document.getElementById("btnCancelReset").addEventListener("click", () => {
      document.getElementById("resetModal").hidden = true;
    });
    document.getElementById("btnConfirmReset").addEventListener("click", () => {
      localStorage.removeItem(D.SAVE_KEY);
      state = createDefaultState();
      runtime.customSpriteImg = null;
      runtime.stageDeaths = 0;
      runtime.lastDeathStageKey = "";
      runtime.hero.x = 240;
      runtime.hero.y = 540;
      document.getElementById("resetModal").hidden = true;
      setupCurrentWave(false);
      runtime.uiDirty = true;
      openGenderModal();
    });

    // Batch Equip Actions & Filters
    document.getElementById("btnAutoEquipBest").addEventListener("click", autoEquipBest);
    document.getElementById("selBagSort").addEventListener("change", (e) => {
      runtime.bagSort = e.target.value || "rarity_desc";
      renderEquipTab();
    });
    document.getElementById("btnAutoSellJunk").addEventListener("click", () => {
      let earned = 0;
      let count = 0;
      state.equipmentBag = state.equipmentBag.filter((eq) => {
        if (eq.rarity === "common") {
          earned += eq.sellValue;
          count++;
          return false;
        }
        return true;
      });
      state.currencies.coins += earned;
      addLog(`ขายอุปกรณ์ Common ${count} ชิ้น ได้ +${fmt(earned)} Coins`, "rare");
      runtime.uiDirty = true;
      saveState();
    });
    document.getElementById("btnSalvageExtra").addEventListener("click", () => {
      let stones = 0;
      let count = 0;
      state.equipmentBag = state.equipmentBag.filter((eq) => {
        if (eq.rarity === "common" || eq.rarity === "rare") {
          stones += eq.salvageStones;
          count++;
          return false;
        }
        return true;
      });
      state.currencies.stones += stones;
      addLog(`ย่อยอุปกรณ์ Common/Rare ${count} ชิ้น ได้ +${fmt(stones)} Soul Stones`, "rare");
      runtime.uiDirty = true;
      saveState();
    });

    // Admin Access
    document.getElementById("btnSecretAdmin").addEventListener("click", () => {
      if (state.isAdmin) {
        renderAdminPanel();
        document.getElementById("adminPanelModal").hidden = false;
      } else {
        document.getElementById("adminLoginError").hidden = true;
        document.getElementById("adminPassInput").value = "";
        document.getElementById("adminLoginModal").hidden = false;
      }
    });
    document.getElementById("btnCancelAdminLogin").addEventListener("click", () => {
      document.getElementById("adminLoginModal").hidden = true;
    });
    document.getElementById("adminLoginForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const val = document.getElementById("adminPassInput").value.trim();
      if (val === DEV_PASSCODE) {
        state.isAdmin = true;
        document.getElementById("adminLoginModal").hidden = true;
        renderAdminPanel();
        document.getElementById("adminPanelModal").hidden = false;
        saveState();
      } else {
        document.getElementById("adminLoginError").hidden = false;
      }
    });
    document.getElementById("btnLockAdmin").addEventListener("click", () => {
      state.isAdmin = false;
      document.getElementById("adminPanelModal").hidden = true;
      saveState();
    });
    document.getElementById("btnCloseAdminModal").addEventListener("click", () => {
      document.getElementById("adminPanelModal").hidden = true;
    });

    // Delegated Click & Change Handlers across Dynamic Panels
    document.addEventListener("click", (e) => {
      const slotCard = !e.target.closest("button") ? e.target.closest("[data-filter-slot]") : null;
      if (slotCard) {
        const f = slotCard.dataset.filterSlot;
        runtime.bagFilter = runtime.bagFilter === f ? "all" : f;
        renderEquipTab();
        return;
      }

      const target = e.target.closest("button");
      if (!target) return;

      if (target.dataset.bagFilter) {
        runtime.bagFilter = target.dataset.bagFilter;
        renderEquipTab();
        return;
      }
      if (target.dataset.action === "open-gender") openGenderModal();
      else if (target.dataset.action === "open-class") openClassModal();
      else if (target.dataset.advanceClass) advanceToClass(target.dataset.advanceClass);
      else if (target.dataset.addStat) {
        const k = target.dataset.addStat;
        const amt = target.dataset.amt === "all" ? state.statPoints : Math.min(state.statPoints, Number(target.dataset.amt));
        if (amt > 0) {
          state.stats[k] += amt;
          state.statPoints -= amt;
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.jumpStage) {
        const zone = getCurrentZone();
        const maxS = state.zoneProgress.maxStagePerZone[zone.id] || 1;
        state.tower.inTower = false;
        state.zoneProgress.currentStage = Math.max(1, Math.min(maxS, Number(target.dataset.jumpStage)));
        runtime.stageDeaths = 0;
        runtime.lastDeathStageKey = "";
        setupCurrentWave(false);
        saveState();
      } else if (target.dataset.selectZone) {
        const z = getZoneById(target.dataset.selectZone);
        if (z && isZoneUnlocked(z)) {
          state.tower.inTower = false;
          state.zoneProgress.currentZoneId = z.id;
          state.zoneProgress.currentStage = state.zoneProgress.maxStagePerZone[z.id] || 1;
          runtime.stageDeaths = 0;
          runtime.lastDeathStageKey = "";
          setupCurrentWave(false);
          saveState();
        }
      } else if (target.dataset.equipUid) {
        const idx = state.equipmentBag.findIndex((x) => x.uid === target.dataset.equipUid);
        if (idx !== -1) {
          const item = state.equipmentBag[idx];
          let slot = item.slot;
          const allowRing2 = (state.rebirth.upgrades.second_ring || 0) >= 1;
          if (slot === "ring" && state.equipped.ring && allowRing2 && !state.equipped.ring2) {
            slot = "ring2";
          }
          state.equipmentBag.splice(idx, 1);
          if (state.equipped[slot]) state.equipmentBag.push(state.equipped[slot]);
          state.equipped[slot] = item;
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.unequipSlot) {
        const slot = target.dataset.unequipSlot;
        if (state.equipped[slot] && state.equipmentBag.length < 60) {
          state.equipmentBag.push(state.equipped[slot]);
          state.equipped[slot] = null;
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.sellUid) {
        const idx = state.equipmentBag.findIndex((x) => x.uid === target.dataset.sellUid);
        if (idx !== -1) {
          const item = state.equipmentBag.splice(idx, 1)[0];
          state.currencies.coins += item.sellValue;
          audio.play("coin");
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.salvageUid) {
        const idx = state.equipmentBag.findIndex((x) => x.uid === target.dataset.salvageUid);
        if (idx !== -1) {
          const item = state.equipmentBag.splice(idx, 1)[0];
          state.currencies.stones += item.salvageStones;
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.punchSlot) {
        const eq = state.equipped[target.dataset.punchSlot];
        if (eq && state.currencies.punches >= 1 && (eq.maxSockets || 0) < D.MAX_ITEM_SOCKETS) {
          state.currencies.punches -= 1;
          eq.maxSockets = (eq.maxSockets || 0) + 1;
          audio.play("refineSuccess");
          addLog(`เจาะรูการ์ดบน ${eq.name} สำเร็จ (${eq.maxSockets}/${D.MAX_ITEM_SOCKETS})!`, "success");
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.socketSlot) {
        const slot = target.dataset.socketSlot;
        const idx = Number(target.dataset.socketIdx);
        const eq = state.equipped[slot];
        if (!eq) return;
        if (eq.socketedCards && eq.socketedCards[idx]) {
          const oldCard = eq.socketedCards[idx];
          state.cards[oldCard] = (state.cards[oldCard] || 0) + 1;
          eq.socketedCards[idx] = null;
          runtime.uiDirty = true;
          saveState();
        } else {
          runtime.socketPickerContext = { slot, idx };
          const avail = Object.keys(state.cards).filter((k) => state.cards[k] > 0);
          document.getElementById("socketCardPickerList").innerHTML = avail.length
            ? avail
                .map((cId) => {
                  const c = D.CARDS[cId];
                  return `
                  <div class="inv-row">
                    <div class="inv-main">
                      <span class="inv-name" style="color:${c.accentColor}">${c.name} (x${state.cards[cId]})</span>
                      <span class="inv-meta">${c.effectText}</span>
                    </div>
                    <button type="button" class="btn btn-primary btn-xs" data-pick-socket-card="${cId}">ฝังการ์ด</button>
                  </div>`;
                })
                .join("")
            : `<div class="empty-state-note">ยังไม่มีการ์ดมอนสเตอร์ในกระเป๋า</div>`;
          document.getElementById("socketModal").hidden = false;
        }
      } else if (target.dataset.pickSocketCard && runtime.socketPickerContext) {
        const cId = target.dataset.pickSocketCard;
        const { slot, idx } = runtime.socketPickerContext;
        const eq = state.equipped[slot];
        if (eq && (state.cards[cId] || 0) > 0) {
          state.cards[cId] -= 1;
          if (!Array.isArray(eq.socketedCards)) eq.socketedCards = [];
          eq.socketedCards[idx] = cId;
          document.getElementById("socketModal").hidden = true;
          audio.play("loot");
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.forgeSlot) {
        state.forgeSlot = target.dataset.forgeSlot;
        runtime.uiDirty = true;
      } else if (target.dataset.doRefine) {
        const eq = state.equipped[target.dataset.doRefine];
        if (!eq || (eq.refine || 0) >= 12) return;
        const next = D.REFINE_TABLE[(eq.refine || 0) + 1];
        if (state.currencies.coins < next.coinCost || state.currencies.stones < next.stoneCost) return;
        state.currencies.coins -= next.coinCost;
        state.currencies.stones -= next.stoneCost;
        state.quest.totalRefines = (state.quest.totalRefines || 0) + 1;
        updateQuestProgress("refine", 1, false);

        const roll = Math.random() * 100;
        if (roll < next.successRate) {
          eq.refine = next.level;
          audio.play("refineSuccess");
          addLog(`ตีบวก ${eq.name} สำเร็จสู่ +${eq.refine}!`, "success");
        } else if (roll < next.successRate + next.downgradeRate) {
          eq.refine = Math.max(0, (eq.refine || 0) - 1);
          audio.play("refineFail");
          addLog(`ตีบวก ${eq.name} ล้มเหลว ลดระดับเหลือ +${eq.refine}`, "danger");
        } else {
          eq.refine = 0;
          audio.play("refineBreak");
          addLog(`ตีบวก ${eq.name} แตกเสียหาย! รีเซ็ตระดับตีบวกเป็น +0`, "danger");
        }
        runtime.uiDirty = true;
        saveState();
      } else if (target.dataset.toggleMining) {
        state.mining.active = !state.mining.active;
        runtime.uiDirty = true;
        saveState();
      } else if (target.dataset.craftId) {
        const rec = D.CRAFT_RECIPES.find((r) => r.id === target.dataset.craftId);
        if (!rec) return;
        if (
          state.mining.level < rec.reqMiningLv ||
          state.currencies.coins < rec.costCoins ||
          (state.ores.iron || 0) < (rec.costOres.iron || 0) ||
          (state.ores.mithril || 0) < (rec.costOres.mithril || 0) ||
          (state.ores.orichalcum || 0) < (rec.costOres.orichalcum || 0)
        ) {
          return;
        }
        state.currencies.coins -= rec.costCoins;
        state.ores.iron -= rec.costOres.iron || 0;
        state.ores.mithril -= rec.costOres.mithril || 0;
        state.ores.orichalcum -= rec.costOres.orichalcum || 0;
        if (rec.kind === "punch") {
          state.currencies.punches += 1;
          addLog(`หลอมสร้าง Socket Punch สำเร็จ (+1 ชิ้น)!`, "success");
        } else {
          const rRoll = Math.random();
          const rarity =
            rec.minRarity === "epic"
              ? rRoll < 0.25
                ? "legendary"
                : "epic"
              : rRoll < 0.1
              ? "legendary"
              : rRoll < 0.38
              ? "epic"
              : "rare";
          const gear = createEquipmentItem(rec.templateId, rarity, 0);
          state.equipmentBag.unshift(gear);
          addLog(`หลอมสร้าง ${gear.name} (${D.RARITY_META[rarity].shortLabel}) สำเร็จ!`, "rare");
        }
        audio.play("refineSuccess");
        runtime.uiDirty = true;
        saveState();
      } else if (target.dataset.towerToggle) {
        state.tower.inTower = target.dataset.towerToggle === "enter";
        runtime.stageDeaths = 0;
        runtime.lastDeathStageKey = "";
        setupCurrentWave(false);
        saveState();
      } else if (target.dataset.useItem) {
        useConsumable(target.dataset.useItem, false);
        saveState();
      } else if (target.dataset.buyPot) {
        const item = D.CONSUMABLES[target.dataset.buyPot];
        if (item && item.coinPrice && state.currencies.coins >= item.coinPrice) {
          state.currencies.coins -= item.coinPrice;
          state.consumables[item.id] = (state.consumables[item.id] || 0) + 1;
          audio.play("coin");
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.equipCard) {
        const cId = target.dataset.equipCard;
        if ((state.cards[cId] || 0) > 0 && state.equippedCards.length < D.MAX_EQUIPPED_CARDS) {
          state.cards[cId] -= 1;
          state.equippedCards.push(cId);
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.unequipCard) {
        const idx = Number(target.dataset.unequipCard);
        const cId = state.equippedCards.splice(idx, 1)[0];
        if (cId) state.cards[cId] = (state.cards[cId] || 0) + 1;
        runtime.uiDirty = true;
        saveState();
      } else if (target.dataset.topupId) {
        const pack = D.CRYSTAL_TOPUP_PACKS.find((p) => p.id === target.dataset.topupId);
        if (pack) {
          state.currencies.crystals += pack.crystals;
          audio.play("loot");
          addLog(`เติมทดสอบสำเร็จ! ได้รับ ${pack.label}`, "shop");
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.buyShop) {
        const sItem = D.SHOP_ITEMS.find((s) => s.id === target.dataset.buyShop);
        if (!sItem || state.currencies.crystals < sItem.costCrystals) return;
        state.currencies.crystals -= sItem.costCrystals;
        if (sItem.category === "stones") state.currencies.stones += sItem.amount;
        else if (sItem.category === "punch") state.currencies.punches += sItem.amount;
        else if (sItem.category === "buff_blessing") state.buffs.blessingUntil = Date.now() + sItem.durationSec * 1000;
        else if (sItem.category === "buff_overdrive") state.buffs.overdriveUntil = Date.now() + sItem.durationSec * 1000;
        else if (sItem.category === "card_box") {
          const allCards = Object.keys(D.CARDS);
          for (let i = 0; i < (sItem.count || 1); i++) {
            const cId = allCards[Math.floor(Math.random() * allCards.length)];
            state.cards[cId] = (state.cards[cId] || 0) + 1;
            addLog(`เปิดกล่องสุ่มการ์ดได้: ${D.CARDS[cId].name}!`, "shop");
          }
        }
        audio.play("loot");
        runtime.uiDirty = true;
        saveState();
      } else if (target.dataset.upTalent) {
        const node = D.TALENT_BASIC_NODES.find((n) => n.id === target.dataset.upTalent);
        const cur = state.talents[node.id] || 0;
        const add = Math.min(state.talentPoints, Number(target.dataset.amt), node.maxRank - cur);
        if (add > 0) {
          state.talentPoints -= add;
          state.talents[node.id] = cur + add;
          renderTalentModal();
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.toggleKeystone) {
        const kId = target.dataset.toggleKeystone;
        if (!state.talents[kId] && state.talentPoints >= 1) {
          state.talentPoints -= 1;
          state.talents[kId] = true;
          renderTalentModal();
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.buyRebirth) {
        const up = D.REBIRTH_UPGRADES.find((u) => u.id === target.dataset.buyRebirth);
        const rank = state.rebirth.upgrades[up.id] || 0;
        const cost = up.baseCost + rank * up.costStep;
        if (rank < up.maxRank && state.currencies.shards >= cost) {
          state.currencies.shards -= cost;
          state.rebirth.upgrades[up.id] = rank + 1;
          renderRebirthModal();
          runtime.uiDirty = true;
          saveState();
        }
      } else if (target.dataset.adm && state.isAdmin) {
        const act = target.dataset.adm;
        if (act === "coins_100k") state.currencies.coins += 100000;
        else if (act === "crystals_5k") state.currencies.crystals += 5000;
        else if (act === "stones_500") state.currencies.stones += 500;
        else if (act === "punches_10") state.currencies.punches += 10;
        else if (act === "shards_50") state.currencies.shards += 50;
        else if (act === "ores_500") {
          state.ores.iron += 500;
          state.ores.mithril += 500;
          state.ores.orichalcum += 500;
        } else if (act === "lv_up_1") gainExp(expForNextLevel(state.level));
        else if (act === "lv_up_10") {
          for (let i = 0; i < 10; i++) gainExp(expForNextLevel(state.level));
        } else if (act === "lv_set_35") {
          while (state.level < 35) gainExp(expForNextLevel(state.level));
        } else if (act === "lv_set_50") {
          while (state.level < 50) gainExp(expForNextLevel(state.level));
        } else if (act === "sp_50") state.statPoints += 50;
        else if (act === "tp_20") state.talentPoints += 20;
        else if (act === "mining_5") state.mining.level += 5;
        else if (act === "tower_10") state.tower.maxFloor += 10;
        else if (act === "full_heal") {
          const cs = computeStats();
          state.hp = cs.maxHp;
          state.mp = cs.maxMp;
        } else if (act === "gender_male") selectGender("male");
        else if (act === "gender_female") selectGender("female");
        else if (act === "switch_class") advanceToClass(runtime.adminClassSelected);
        else if (act === "unlock_all_zones") {
          state.zoneProgress.maxUnlockedZoneIndex = D.ZONES.length - 1;
          D.ZONES.forEach((z) => {
            state.zoneProgress.maxStagePerZone[z.id] = D.STAGES_PER_ZONE;
          });
          addLog("Admin: ปลดล็อกทั้ง 6 โซน x 100 ด่าน = 600 ด่านทั้งหมดแล้ว!", "shop");
        } else if (act === "jump_stage_10") {
          const z = getZoneById(runtime.adminZoneSelected);
          state.tower.inTower = false;
          state.zoneProgress.currentZoneId = z.id;
          state.zoneProgress.maxUnlockedZoneIndex = Math.max(state.zoneProgress.maxUnlockedZoneIndex, z.index);
          const nextS = Math.min(100, (state.zoneProgress.currentStage || 1) + 10);
          state.zoneProgress.currentStage = nextS;
          state.zoneProgress.maxStagePerZone[z.id] = Math.max(state.zoneProgress.maxStagePerZone[z.id] || 1, nextS);
          runtime.stageDeaths = 0;
          runtime.lastDeathStageKey = "";
          setupCurrentWave(false);
        } else if (act === "jump_stage_100") {
          const z = getZoneById(runtime.adminZoneSelected);
          state.tower.inTower = false;
          state.zoneProgress.currentZoneId = z.id;
          state.zoneProgress.maxUnlockedZoneIndex = Math.max(state.zoneProgress.maxUnlockedZoneIndex, z.index);
          state.zoneProgress.currentStage = 100;
          state.zoneProgress.maxStagePerZone[z.id] = 100;
          runtime.stageDeaths = 0;
          runtime.lastDeathStageKey = "";
          setupCurrentWave(true);
        } else if (act === "spawn_legendary") {
          state.equipmentBag.unshift(createEquipmentItem(runtime.adminEquipTemplateSelected, "legendary", 0));
        } else if (act === "spawn_card") {
          state.cards[runtime.adminCardSelected] = (state.cards[runtime.adminCardSelected] || 0) + 1;
        } else if (act === "reset_sprite") {
          state.customSpriteDataUrl = null;
          runtime.customSpriteImg = null;
          renderAdminPanel();
        }
        runtime.uiDirty = true;
        saveState();
      }
    });

    document.addEventListener("change", (e) => {
      const el = e.target;
      if (el.id === "selStagePicker") {
        state.tower.inTower = false;
        state.zoneProgress.currentStage = Number(el.value) || 1;
        runtime.stageDeaths = 0;
        runtime.lastDeathStageKey = "";
        setupCurrentWave(false);
        saveState();
      } else if (el.dataset.autosellRarity) {
        state.autoSell[el.dataset.autosellRarity] = el.value;
        saveState();
      } else if (el.dataset.deckSkill !== undefined) {
        const idx = Number(el.dataset.deckSkill);
        state.skillDeck[idx] = el.value || null;
        renderSkillDeckModal();
        runtime.uiDirty = true;
        saveState();
      } else if (el.dataset.deckRune !== undefined) {
        const idx = Number(el.dataset.deckRune);
        state.skillRunes[idx] = el.value || "none";
        renderSkillDeckModal();
        runtime.uiDirty = true;
        saveState();
      } else if (el.id === "admSelClass") {
        runtime.adminClassSelected = el.value;
      } else if (el.id === "admSelZone") {
        runtime.adminZoneSelected = el.value;
      } else if (el.id === "admSelEquip") {
        runtime.adminEquipTemplateSelected = el.value;
      } else if (el.id === "admSelCard") {
        runtime.adminCardSelected = el.value;
      } else if (el.id === "admSpriteInput" && el.files && el.files[0]) {
        processSpriteChromaKey(el.files[0]);
      }
    });
  }

  // =========================================================================
  // 13. Offline Progress & Main Loop Boot
  // =========================================================================
  function handleOfflineGains() {
    const elapsedSec = Math.floor((Date.now() - (state.lastSavedAt || Date.now())) / 1000);
    if (elapsedSec < D.MIN_OFFLINE_SECONDS) {
      if (!state.genderChosen) openGenderModal();
      return;
    }
    const cappedSec = Math.min(D.MAX_OFFLINE_SECONDS, elapsedSec);
    const zone = getCurrentZone();
    const scale = getStageScale(zone, state.zoneProgress.currentStage).reward;
    const kills = Math.max(1, Math.floor(cappedSec / 5));
    const coinsEarned = Math.round(kills * 22 * scale);
    const expEarned = Math.round(kills * 28 * scale);

    state.currencies.coins += coinsEarned;
    gainExp(expEarned);

    const mins = Math.floor(cappedSec / 60);
    document.getElementById("offlineDurationText").textContent = `ออฟไลน์นาน ${mins} นาที (${cappedSec} วินาที)`;
    document.getElementById("offlineSummaryBody").innerHTML = `
      <div class="offline-stat-row"><span>ล่าวิญญาณออฟไลน์ (~${fmt(kills)} ตัว)</span><span>${zone.name} ด่าน ${state.zoneProgress.currentStage}</span></div>
      <div class="offline-stat-row"><span>Soul Coins ที่ได้รับ</span><strong class="coin-text tabular-nums">+${fmt(coinsEarned)}</strong></div>
      <div class="offline-stat-row"><span>EXP ที่ได้รับ</span><strong class="exp-label tabular-nums">+${fmt(expEarned)}</strong></div>
    `;
    document.getElementById("offlineModal").hidden = false;
  }

  function frameLoop(nowMs) {
    if (!runtime.lastFrameTime) runtime.lastFrameTime = nowMs;
    const dtMs = Math.min(80, Math.max(1, nowMs - runtime.lastFrameTime));
    runtime.lastFrameTime = nowMs;

    updateGame(dtMs);
    renderCanvas(nowMs);
    requestAnimationFrame(frameLoop);
  }

  function init() {
    runtime.canvas = document.getElementById("gameCanvas");
    runtime.ctx = runtime.canvas.getContext("2d");

    loadState();
    audio.enabled = state.settings.soundEnabled;
    document.getElementById("btnToggleAudio").textContent = `เสียง: ${audio.enabled ? "เปิด" : "ปิด"}`;
    document.getElementById("selShakePct").value = String(state.settings.shakePct !== undefined ? state.settings.shakePct : 50);
    document.getElementById("selAutoHp").value = String(state.autoPotion.hpPct);
    document.getElementById("selAutoMp").value = String(state.autoPotion.mpPct);

    loadCustomSpriteFromState();
    preloadAssetSprites();
    initAmbientParticles();
    bindEvents();
    setupCurrentWave(false);

    // Snap camera to starter hero position on boot
    runtime.camera.x = Math.max(0, Math.min((D.WORLD_WIDTH || 2400) - 800, runtime.hero.x - 400));
    runtime.camera.y = Math.max(0, Math.min((D.WORLD_HEIGHT || 900) - 440, runtime.hero.y - 230));

    // Sync active tab visual on boot
    const activeTabBtn = document.querySelector(`.tab-btn[data-tab="${state.settings.activeTab}"]`);
    if (activeTabBtn) activeTabBtn.click();

    updateLiveHudAndBars();
    handleOfflineGains();
    addLog("ยินดีต้อนรับสู่ Aethelgard: Soul Grinder! เลือกเพศ อาชีพ และจัด Skill Deck ได้ทันที", "success");

    setInterval(saveState, D.AUTO_SAVE_INTERVAL_MS);
    requestAnimationFrame(frameLoop);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
