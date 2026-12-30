// 单词消消乐 · 游戏逻辑
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const RECORDS_KEY = 'wordpop_records_v1';
  const SETTINGS_KEY = 'wordpop_settings_v1';
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* 存储不可用时静默忽略 */
    }
  }

  const records = readJSON(RECORDS_KEY, {});
  const settings = readJSON(SETTINGS_KEY, {});
  const booksById = {};
  WORD_BOOKS.forEach((book) => { booksById[book.id] = book; });

  // ---------- DOM ----------
  const el = {
    screens: {
      home: $('#screen-home'),
      game: $('#screen-game'),
      result: $('#screen-result'),
    },
    bookGrid: $('#book-grid'),
    totalWords: $('#total-words'),
    btnStart: $('#btn-start'),
    btnHowto: $('#btn-howto'),
    btnSoundHome: $('#btn-sound-home'),
    btnPause: $('#btn-pause'),
    hudLevel: $('#hud-level'),
    hudBook: $('#hud-book'),
    hudScore: $('#hud-score'),
    scorePill: $('#score-pill'),
    timer: $('#timer'),
    timerFill: $('#timer-fill'),
    timerText: $('#timer-text'),
    hudFound: $('#hud-found'),
    hudTotal: $('#hud-total'),
    comboChip: $('#combo-chip'),
    comboChipBadge: $('#combo-badge'),
    board: $('#board'),
    btnHint: $('#btn-hint'),
    btnShuffle: $('#btn-shuffle'),
    btnSound: $('#btn-sound'),
    hintCount: $('#hint-count'),
    shuffleCount: $('#shuffle-count'),
    overlayPause: $('#overlay-pause'),
    overlayHowto: $('#overlay-howto'),
    pauseSub: $('#pause-sub'),
    btnResume: $('#btn-resume'),
    btnRestart: $('#btn-restart'),
    btnQuit: $('#btn-quit'),
    btnHowtoClose: $('#btn-howto-close'),
    resultStamp: $('#result-stamp'),
    resultTitle: $('#result-title'),
    resultSub: $('#result-sub'),
    shareTag: $('#share-tag'),
    shareScoreLabel: $('#share-score-label'),
    shareScore: $('#share-score'),
    shareBonus: $('#share-bonus'),
    statTime: $('#stat-time'),
    statCombo: $('#stat-combo'),
    statAcc: $('#stat-acc'),
    statProgress: $('#stat-progress'),
    wordChips: $('#word-chips'),
    btnPrimary: $('#btn-primary'),
    btnReplay: $('#btn-replay'),
    btnHomeResult: $('#btn-home-result'),
    btnCopy: $('#btn-copy'),
    confettiLayer: $('#confetti-layer'),
    toast: $('#toast'),
  };

  // ---------- 状态 ----------
  const state = {
    bookId: booksById[settings.book] ? settings.book : WORD_BOOKS[0].id,
    book: null,
    level: 1,
    cfg: null,
    pairs: [],
    tiles: [],
    selected: [],
    usedWords: new Set(),
    clearedPairs: new Set(),
    score: 0,
    timeBonus: 0,
    combo: 0,
    maxCombo: 0,
    pairsTotal: 0,
    pairsFound: 0,
    mistakes: 0,
    hintsLeft: 3,
    shufflesLeft: 2,
    timeTotal: 0,
    timeLeft: 0,
    deadline: 0,
    timerId: null,
    lastTickSec: null,
    phase: 'idle', // idle | playing | won | lost
    paused: false,
    locked: false,
    soundOn: settings.sound !== false,
    lastResult: null,
  };

  // ---------- 音效（WebAudio 合成，无外部资源） ----------
  let audioCtx = null;

  function ensureAudio() {
    if (!state.soundOn) return;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        audioCtx = new AC();
      } catch (err) {
        audioCtx = null;
        return;
      }
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }

  function beep(freq, opts = {}) {
    if (!state.soundOn || !audioCtx) return;
    const { delay = 0, dur = 0.12, type = 'sine', vol = 0.16, slideTo = 0 } = opts;
    const t0 = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch (err) {
        /* ignore */
      }
    };
  }

  const sfx = {
    click() { beep(470, { dur: 0.06, type: 'triangle', vol: 0.1 }); },
    tap() { beep(560, { dur: 0.06, type: 'triangle', vol: 0.12 }); },
    match(combo) {
      const base = 523.25 * Math.pow(1.0595, Math.min(combo - 1, 8));
      beep(base, { dur: 0.1, type: 'triangle', vol: 0.2 });
      beep(base * 1.5, { delay: 0.075, dur: 0.16, type: 'triangle', vol: 0.16 });
    },
    wrong() { beep(190, { dur: 0.2, type: 'sawtooth', vol: 0.07, slideTo: 110 }); },
    hint() {
      beep(880, { dur: 0.08, type: 'sine', vol: 0.1 });
      beep(1174.66, { delay: 0.08, dur: 0.14, type: 'sine', vol: 0.1 });
    },
    shuffle() {
      for (let i = 0; i < 4; i += 1) {
        beep(320 + i * 70, { delay: i * 0.045, dur: 0.05, type: 'square', vol: 0.04 });
      }
    },
    tick() { beep(1050, { dur: 0.04, type: 'square', vol: 0.045 }); },
    win() {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
        beep(f, { delay: i * 0.085, dur: 0.24, type: 'triangle', vol: 0.17 });
      });
    },
    lose() {
      [392, 329.63, 261.63].forEach((f, i) => {
        beep(f, { delay: i * 0.15, dur: 0.26, type: 'triangle', vol: 0.13 });
      });
    },
  };

  // ---------- 工具函数 ----------
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function fmtNum(n) {
    return Number(n).toLocaleString('en-US');
  }

  function fmtClock(seconds) {
    const s = Math.max(0, Math.ceil(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function sizeClass(lang, text) {
    const n = text.length;
    if (lang === 'zh') return n >= 4 ? 'sz-1' : 'sz-0';
    if (n <= 5) return 'sz-0';
    if (n <= 8) return 'sz-1';
    if (n <= 9) return 'sz-2';
    return 'sz-3';
  }

  function tileClass(t) {
    return `tile tile-${t.lang} ${sizeClass(t.lang, t.text)}`;
  }

  // ---------- 屏幕与弹层 ----------
  function showScreen(name) {
    Object.keys(el.screens).forEach((key) => {
      el.screens[key].hidden = key !== name;
    });
    window.scrollTo(0, 0);
  }

  function openOverlay(node) { node.hidden = false; }
  function closeOverlay(node) { node.hidden = true; }

  let toastTimer = null;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2000);
  }

  // ---------- 首页 ----------
  function renderHome() {
    el.totalWords.textContent = String(WORD_BOOKS.reduce((sum, b) => sum + b.words.length, 0));
    el.bookGrid.innerHTML = '';
    WORD_BOOKS.forEach((book) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'book-card';
      btn.dataset.book = book.id;
      btn.setAttribute('role', 'radio');
      btn.style.setProperty('--dot', book.color);

      const rec = records[book.id];
      const [en, zh] = book.words[0];

      const top = document.createElement('span');
      top.className = 'book-top';
      const dot = document.createElement('span');
      dot.className = 'book-dot';
      dot.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.className = 'book-name';
      name.textContent = book.name;
      const count = document.createElement('span');
      count.className = 'book-count';
      count.textContent = `${book.words.length} 词`;
      top.append(dot, name, count);

      const desc = document.createElement('span');
      desc.className = 'book-desc';
      desc.textContent = book.desc;

      const meta = document.createElement('span');
      meta.className = 'book-meta';
      meta.textContent = rec && rec.best ? `最高 ${fmtNum(rec.best)} 分 · 第 ${rec.level} 关` : `例：${en} · ${zh}`;

      btn.append(top, desc, meta);
      btn.addEventListener('click', () => {
        ensureAudio();
        sfx.click();
        state.bookId = book.id;
        settings.book = book.id;
        writeJSON(SETTINGS_KEY, settings);
        updateBookSelection();
      });
      el.bookGrid.appendChild(btn);
    });
    updateBookSelection();
  }

  function updateBookSelection() {
    $$('.book-card', el.bookGrid).forEach((btn) => {
      const active = btn.dataset.book === state.bookId;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    });
  }

  // ---------- 关卡配置与抽词 ----------
  function levelConfig(level, book) {
    const pairs = Math.min(10, 5 + level); // 第 1 关 6 对，第 5 关起 10 对
    const base = 18 + pairs * 5; // 48s 起
    const time = Math.round(base * book.timeFactor);
    const cols = pairs <= 7 ? 3 : 4;
    return { pairs, time, cols };
  }

  function uniqueByZh(list) {
    const seen = new Set();
    return list.filter((w) => {
      if (seen.has(w[1])) return false;
      seen.add(w[1]);
      return true;
    });
  }

  function pickPairs(book, count, used) {
    let pool = book.words.filter((w) => !used.has(w[0]));
    if (pool.length < count) {
      used.clear();
      pool = book.words.slice();
    }
    shuffle(pool);
    pool = uniqueByZh(pool);
    if (state.level <= 2) {
      // 前两关优先出短词，降低上手门槛
      const shortPool = pool.filter((w) => w[0].length <= 6);
      if (shortPool.length >= count) pool = shortPool;
    }
    const picked = pool.slice(0, count);
    picked.forEach((w) => used.add(w[0]));
    return picked;
  }

  // ---------- 开局 ----------
  function startRun() {
    state.book = booksById[state.bookId];
    state.usedWords = new Set();
    startLevel(1);
  }

  function startLevel(level) {
    stopTimer();
    closeOverlay(el.overlayPause);
    closeOverlay(el.overlayHowto);

    state.level = level;
    state.cfg = levelConfig(level, state.book);
    state.score = 0;
    state.timeBonus = 0;
    state.combo = 0;
    state.maxCombo = 0;
    state.pairsFound = 0;
    state.pairsTotal = state.cfg.pairs;
    state.mistakes = 0;
    state.hintsLeft = 3;
    state.shufflesLeft = 2;
    state.selected = [];
    state.clearedPairs = new Set();
    state.locked = false;
    state.paused = false;
    state.phase = 'playing';
    state.timeTotal = state.cfg.time;
    state.timeLeft = state.cfg.time;
    state.lastTickSec = null;
    state.lastResult = null;

    state.pairs = pickPairs(state.book, state.cfg.pairs, state.usedWords);

    const tiles = [];
    state.pairs.forEach(([en, zh], pairId) => {
      tiles.push({ pairId, lang: 'en', text: en, matched: false, el: null });
      tiles.push({ pairId, lang: 'zh', text: zh, matched: false, el: null });
    });
    shuffle(tiles);
    state.tiles = tiles;

    renderBoard();
    updateHud();
    updateTools();
    updateTimerUI();
    showScreen('game');
    startTimer();
  }

  function renderBoard() {
    const board = el.board;
    board.className = `board shape-${state.cfg.cols}`;
    board.style.setProperty('--cols', String(state.cfg.cols));
    board.innerHTML = '';

    const frag = document.createDocumentFragment();
    state.tiles.forEach((t, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `${tileClass(t)} intro`;
      btn.textContent = t.text;
      btn.style.setProperty('--in-delay', `${Math.min(i * 24, 420)}ms`);
      btn.setAttribute('aria-label', t.lang === 'en' ? `英文：${t.text}` : `中文：${t.text}`);
      btn.addEventListener('click', () => onTileClick(t));
      t.el = btn;
      const delay = Math.min(i * 24, 420);
      setTimeout(() => btn.classList.remove('intro'), delay + 420);
      frag.appendChild(btn);
    });
    board.appendChild(frag);
  }

  // ---------- 计时 ----------
  function startTimer() {
    clearInterval(state.timerId);
    state.deadline = performance.now() + state.timeLeft * 1000;
    state.timerId = setInterval(tickTimer, 100);
  }

  function stopTimer() {
    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function tickTimer() {
    if (state.paused || state.phase !== 'playing') return;
    const left = Math.max(0, (state.deadline - performance.now()) / 1000);
    state.timeLeft = left;
    updateTimerUI();
    const sec = Math.ceil(left);
    if (sec !== state.lastTickSec) {
      state.lastTickSec = sec;
      if (sec <= 5 && sec > 0) sfx.tick();
    }
    if (left <= 0) timeUp();
  }

  function updateTimerUI() {
    const t = Math.max(0, state.timeLeft);
    el.timerText.textContent = fmtClock(t);
    const pct = state.timeTotal > 0 ? Math.max(0, Math.min(1, t / state.timeTotal)) : 0;
    el.timerFill.style.width = `${(pct * 100).toFixed(1)}%`;
    el.timer.classList.toggle('danger', t <= 10 && t > 0 && state.phase === 'playing');
  }

  // ---------- HUD ----------
  function updateHud(bumpScore = false) {
    el.hudLevel.textContent = `第 ${state.level} 关`;
    el.hudBook.textContent = state.book.name;
    el.hudScore.textContent = fmtNum(state.score);
    el.hudFound.textContent = String(state.pairsFound);
    el.hudTotal.textContent = String(state.pairsTotal);

    if (state.combo >= 2) {
      el.comboChip.hidden = false;
      el.comboChip.textContent = `连击 ×${state.combo}`;
    } else {
      el.comboChip.hidden = true;
    }

    if (bumpScore) {
      el.scorePill.classList.remove('bump');
      void el.scorePill.offsetWidth;
      el.scorePill.classList.add('bump');
    }
  }

  function updateTools() {
    el.hintCount.textContent = String(state.hintsLeft);
    el.shuffleCount.textContent = String(state.shufflesLeft);
    el.btnHint.disabled = state.hintsLeft <= 0;
    el.btnShuffle.disabled = state.shufflesLeft <= 0;
  }

  // ---------- 点击与配对 ----------
  function onTileClick(tile) {
    if (state.phase !== 'playing' || state.paused || state.locked || tile.matched) return;
    ensureAudio();

    const idx = state.selected.indexOf(tile);
    if (idx !== -1) {
      state.selected.splice(idx, 1);
      tile.el.classList.remove('selected');
      sfx.tap();
      return;
    }
    if (state.selected.length >= 2) return;

    state.selected.push(tile);
    tile.el.classList.add('selected');
    sfx.tap();

    if (state.selected.length === 2) {
      const [a, b] = state.selected;
      if (a.pairId === b.pairId) resolveMatch(a, b);
      else resolveMiss(a, b);
    }
  }

  function resolveMatch(a, b) {
    state.selected = [];
    state.combo += 1;
    state.maxCombo = Math.max(state.maxCombo, state.combo);
    state.pairsFound += 1;
    state.clearedPairs.add(a.pairId);

    const mult = Math.min(state.combo, 5);
    const gain = 100 * mult;
    state.score += gain;

    [a, b].forEach((t) => {
      t.matched = true;
      t.el.classList.remove('selected', 'hint', 'wrong', 'intro');
      t.el.classList.add('matched');
      t.el.disabled = true;
      spawnBurst(t.el);
    });

    spawnFloater(a.el, `+${gain}`, state.combo);
    if (state.combo >= 2) pulseComboBadge(state.combo);
    sfx.match(state.combo);
    updateHud(true);

    if (state.pairsFound === state.pairsTotal) winLevel();
  }

  function resolveMiss(a, b) {
    state.combo = 0;
    state.mistakes += 1;
    state.locked = true;
    a.el.classList.add('wrong');
    b.el.classList.add('wrong');
    sfx.wrong();
    updateHud();

    setTimeout(() => {
      a.el.classList.remove('wrong', 'selected');
      b.el.classList.remove('wrong', 'selected');
      state.selected = [];
      state.locked = false;
    }, 430);
  }

  function centerOf(node) {
    return {
      x: node.offsetLeft + node.offsetWidth / 2,
      y: node.offsetTop + node.offsetHeight / 2,
    };
  }

  function spawnFloater(tileEl, text, combo) {
    const { x, y } = centerOf(tileEl);
    const span = document.createElement('span');
    span.className = `floater${combo >= 3 ? ' hot' : ''}`;
    span.textContent = text;
    span.style.left = `${x}px`;
    span.style.top = `${y}px`;
    el.board.appendChild(span);
    setTimeout(() => span.remove(), 920);
  }

  function spawnBurst(tileEl) {
    if (reduceMotion) return;
    const { x, y } = centerOf(tileEl);
    const colors = ['#FFC53D', '#FF6B8A', '#4FA8FF', '#2FD3AE', '#A78BFA', '#FF8A5B'];
    for (let i = 0; i < 6; i += 1) {
      const s = document.createElement('span');
      s.className = 'spark';
      const ang = (Math.PI * 2 * i) / 6 + Math.random() * 0.7;
      const dist = 26 + Math.random() * 24;
      s.style.left = `${x}px`;
      s.style.top = `${y}px`;
      s.style.setProperty('--dx', `${Math.cos(ang) * dist}px`);
      s.style.setProperty('--dy', `${Math.sin(ang) * dist}px`);
      s.style.background = colors[i % colors.length];
      el.board.appendChild(s);
      setTimeout(() => s.remove(), 600);
    }
  }

  function pulseComboBadge(n) {
    const badge = el.comboChipBadge;
    badge.textContent = `连击 ×${n}`;
    badge.classList.toggle('hot', n >= 3 && n < 5);
    badge.classList.toggle('crazy', n >= 5);
    badge.classList.remove('show');
    void badge.offsetWidth;
    badge.classList.add('show');
  }

  // ---------- 道具 ----------
  function clearSelection() {
    state.selected.forEach((t) => t.el.classList.remove('selected'));
    state.selected = [];
  }

  function useHint() {
    if (state.phase !== 'playing' || state.paused || state.locked || state.hintsLeft <= 0) return;
    ensureAudio();
    clearSelection();
    const remaining = state.tiles.filter((t) => !t.matched);
    if (!remaining.length) return;
    const first = remaining[Math.floor(Math.random() * remaining.length)];
    const mate = remaining.find((t) => t !== first && t.pairId === first.pairId);
    [first, mate].forEach((t) => {
      if (!t) return;
      t.el.classList.remove('hint');
      void t.el.offsetWidth;
      t.el.classList.add('hint');
      setTimeout(() => t.el.classList.remove('hint'), 1650);
    });
    state.hintsLeft -= 1;
    updateTools();
    sfx.hint();
  }

  function useShuffle() {
    if (state.phase !== 'playing' || state.paused || state.locked || state.shufflesLeft <= 0) return;
    ensureAudio();
    clearSelection();
    const remaining = state.tiles.filter((t) => !t.matched);
    if (remaining.length < 4) return;
    const pool = remaining.map((t) => ({ pairId: t.pairId, lang: t.lang, text: t.text }));
    shuffle(pool);
    remaining.forEach((t, i) => {
      const next = pool[i];
      t.pairId = next.pairId;
      t.lang = next.lang;
      t.text = next.text;
      t.el.className = `${tileClass(t)} flip`;
      t.el.textContent = t.text;
      t.el.setAttribute('aria-label', t.lang === 'en' ? `英文：${t.text}` : `中文：${t.text}`);
      setTimeout(() => t.el.classList.remove('flip'), 450);
    });
    state.shufflesLeft -= 1;
    updateTools();
    sfx.shuffle();
  }

  // ---------- 暂停 ----------
  function pauseGame() {
    if (state.phase !== 'playing' || state.paused) return;
    state.paused = true;
    state.timeLeft = Math.max(0, (state.deadline - performance.now()) / 1000);
    stopTimer();
    updateTimerUI();
    el.pauseSub.textContent = `${state.book.name} · 第 ${state.level} 关 · 已消除 ${state.pairsFound} / ${state.pairsTotal} 对 · 得分 ${fmtNum(state.score)}`;
    openOverlay(el.overlayPause);
  }

  function resumeGame() {
    if (state.phase !== 'playing' || !state.paused) return;
    state.paused = false;
    closeOverlay(el.overlayPause);
    state.lastTickSec = null;
    startTimer();
  }

  // ---------- 结算 ----------
  function winLevel() {
    state.phase = 'won';
    stopTimer();
    state.timeLeft = Math.max(0, (state.deadline - performance.now()) / 1000);
    state.timeBonus = Math.round(state.timeLeft) * 10;
    updateTimerUI();
    sfx.win();

    const total = state.score + state.timeBonus;
    const rec = records[state.book.id] || { best: 0, level: 0 };
    records[state.book.id] = {
      best: Math.max(rec.best, total),
      level: Math.max(rec.level, state.level),
    };
    writeJSON(RECORDS_KEY, records);

    setTimeout(() => showResult('win'), 700);
  }

  function timeUp() {
    if (state.phase !== 'playing') return;
    state.phase = 'lost';
    stopTimer();
    state.timeLeft = 0;
    updateTimerUI();
    sfx.lose();
    showResult('lose');
  }

  function launchConfetti() {
    const colors = ['#FF2E55', '#FFC53D', '#2FD3AE', '#4FA8FF', '#A78BFA', '#FF8A5B', '#FF6B8A'];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 36; i += 1) {
      const p = document.createElement('i');
      p.className = 'confetti';
      p.style.left = `${Math.random() * 100}%`;
      p.style.background = colors[i % colors.length];
      p.style.width = `${6 + Math.random() * 6}px`;
      p.style.height = `${8 + Math.random() * 8}px`;
      p.style.setProperty('--delay', `${(Math.random() * 0.5).toFixed(2)}s`);
      p.style.setProperty('--dur', `${(1.3 + Math.random() * 1.1).toFixed(2)}s`);
      p.style.setProperty('--drift', `${Math.round((Math.random() - 0.5) * 120)}px`);
      p.style.setProperty('--spin', `${Math.round((Math.random() - 0.5) * 720)}deg`);
      frag.appendChild(p);
    }
    el.confettiLayer.appendChild(frag);
    setTimeout(() => { el.confettiLayer.innerHTML = ''; }, 3400);
  }

  function showResult(status) {
    const win = status === 'win';
    const found = state.pairsFound;
    const pairsTotal = state.pairsTotal;
    const timeBonus = win ? state.timeBonus : 0;
    const total = state.score + timeBonus;
    const usedTime = Math.max(0, state.timeTotal - state.timeLeft);
    const attempts = found + state.mistakes;
    const accuracy = attempts === 0 ? 0 : Math.round((found / attempts) * 100);
    const book = state.book;

    el.resultTitle.textContent = win ? '全部消除！' : '时间到！';
    if (win) {
      el.resultSub.textContent = state.maxCombo >= 5
        ? '连击起飞，手速惊人！'
        : accuracy === 100
          ? '零失误通关，太稳了！'
          : '节奏不错，继续保持！';
    } else {
      el.resultSub.textContent = `还差 ${pairsTotal - found} 对就全部消除了，再来一次！`;
    }
    el.resultStamp.textContent = win ? 'CLEAR!' : 'TIME UP';
    el.resultStamp.classList.toggle('lose', !win);
    el.screens.result.dataset.status = status;

    el.shareTag.textContent = `${book.name} · 第 ${state.level} 关`;
    el.shareScoreLabel.textContent = win ? '本关得分' : '已得分数';
    el.shareScore.textContent = fmtNum(total);
    el.shareBonus.textContent = win
      ? `含剩余时间奖励 +${fmtNum(timeBonus)}`
      : `已消除 ${found} / ${pairsTotal} 对`;
    el.statTime.textContent = fmtClock(usedTime);
    el.statCombo.textContent = `×${state.maxCombo}`;
    el.statAcc.textContent = `${accuracy}%`;
    el.statProgress.textContent = `${found}/${pairsTotal}`;

    el.wordChips.innerHTML = '';
    state.pairs.forEach(([en, zh], pairId) => {
      const chip = document.createElement('span');
      chip.className = `word-chip${state.clearedPairs.has(pairId) ? '' : ' missed'}`;
      const b = document.createElement('b');
      b.textContent = en;
      chip.appendChild(b);
      chip.appendChild(document.createTextNode(` ${zh}`));
      el.wordChips.appendChild(chip);
    });

    el.btnPrimary.textContent = win ? '下一关' : '再试一次';
    el.btnReplay.hidden = !win;

    state.lastResult = {
      status, total, accuracy, usedTime, timeBonus,
      bookName: book.name, level: state.level,
      maxCombo: state.maxCombo, found, pairsTotal,
    };

    el.confettiLayer.innerHTML = '';
    if (win && !reduceMotion) launchConfetti();

    showScreen('result');
  }

  // ---------- 分享文案 ----------
  function buildShareText() {
    const r = state.lastResult;
    if (!r) return '';
    if (r.status === 'win') {
      return `我在【单词消消乐】${r.bookName}第 ${r.level} 关拿了 ${r.total} 分！最高连击 ×${r.maxCombo}，正确率 ${r.accuracy}%。来挑战我，看你能拿多少分～`;
    }
    return `【单词消消乐】${r.bookName}第 ${r.level} 关还差 ${r.pairsTotal - r.found} 对就过了，限时匹配英文单词真的会上头，来挑战试试？`;
  }

  async function copyShareText() {
    const text = buildShareText();
    if (!text) return;
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (err) {
      ok = false;
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch (err) {
        ok = false;
      }
      ta.remove();
    }
    showToast(ok ? '文案已复制，去小红书晒一晒吧' : '复制失败，请长按截图分享');
  }

  // ---------- 音效开关 ----------
  function updateSoundUI() {
    el.btnSound.classList.toggle('muted', !state.soundOn);
    el.btnSound.setAttribute('aria-pressed', String(state.soundOn));
    el.btnSound.setAttribute('aria-label', state.soundOn ? '关闭音效' : '开启音效');
    el.btnSoundHome.textContent = state.soundOn ? '音效：开' : '音效：关';
    el.btnSoundHome.setAttribute('aria-pressed', String(state.soundOn));
  }

  function toggleSound() {
    state.soundOn = !state.soundOn;
    settings.sound = state.soundOn;
    writeJSON(SETTINGS_KEY, settings);
    updateSoundUI();
    if (state.soundOn) {
      ensureAudio();
      sfx.click();
    }
  }

  // ---------- 返回主页 ----------
  function quitToHome() {
    stopTimer();
    state.phase = 'idle';
    state.paused = false;
    closeOverlay(el.overlayPause);
    closeOverlay(el.overlayHowto);
    renderHome();
    showScreen('home');
  }

  // ---------- 事件绑定 ----------
  function bindEvents() {
    document.addEventListener('pointerdown', ensureAudio, { passive: true });

    el.btnStart.addEventListener('click', () => { ensureAudio(); sfx.click(); startRun(); });
    el.btnHowto.addEventListener('click', () => { ensureAudio(); sfx.click(); openOverlay(el.overlayHowto); });
    el.btnHowtoClose.addEventListener('click', () => { sfx.click(); closeOverlay(el.overlayHowto); });
    el.overlayHowto.addEventListener('click', (e) => {
      if (e.target === el.overlayHowto) closeOverlay(el.overlayHowto);
    });

    el.btnPause.addEventListener('click', () => { sfx.click(); pauseGame(); });
    el.btnResume.addEventListener('click', () => { sfx.click(); resumeGame(); });
    el.btnRestart.addEventListener('click', () => { ensureAudio(); sfx.click(); startLevel(state.level); });
    el.btnQuit.addEventListener('click', () => { sfx.click(); quitToHome(); });

    el.btnHint.addEventListener('click', useHint);
    el.btnShuffle.addEventListener('click', useShuffle);
    el.btnSound.addEventListener('click', toggleSound);
    el.btnSoundHome.addEventListener('click', toggleSound);

    el.btnPrimary.addEventListener('click', () => {
      ensureAudio();
      sfx.click();
      const win = state.lastResult && state.lastResult.status === 'win';
      startLevel(win ? state.level + 1 : state.level);
    });
    el.btnReplay.addEventListener('click', () => { ensureAudio(); sfx.click(); startLevel(state.level); });
    el.btnHomeResult.addEventListener('click', () => { sfx.click(); quitToHome(); });
    el.btnCopy.addEventListener('click', () => { ensureAudio(); sfx.click(); copyShareText(); });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && state.phase === 'playing' && !state.paused) pauseGame();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !el.overlayHowto.hidden) closeOverlay(el.overlayHowto);
    });
  }

  // ---------- 启动 ----------
  function init() {
    renderHome();
    updateSoundUI();
    bindEvents();
    showScreen('home');
  }

  init();
})();
