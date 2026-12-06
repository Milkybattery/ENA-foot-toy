/*
 * ENA desktop
 *  - drag any window (or the body-part picture on it): the picture travels with the window
 *  - windows stay completely on screen (above the taskbar); body-part children may extend offscreen
 *  - right-click a window (or long-press on touch) for a Windows 98 option menu
 *  - ENA Properties controls foot/cock size and sensitivity, with working tabs & OK/Cancel/Apply
 */
(() => {
  'use strict';

  const DESK_W = 1024;
  const DESK_H = 768;
  const TASKBAR_TOP = 740;     // y where the taskbar border starts in BG.png
  const ALPHA_HIT = 32;        // pixel counts as "solid" above this alpha (0-255)
  const DRAG_SLOP = 3;         // px before a press turns into a drag
  const LONG_PRESS_MS = 550;   // touch: hold to open option menu
  const SLIDER_TRAVEL = 126;   // 137px track - 11px thumb
  const DAZED_MS = 2600;       // unified duration for any Dazed phase
  const STORAGE_KEY = 'ena-desktop-state-v1';

  const FACES = [
    { id: 'head_1', label: 'Neutral',  src: 'assets/head_1.png', w: 135, h: 171 },
    { id: 'head_2', label: 'Confused', src: 'assets/head_2.png', w: 136, h: 170 },
    { id: 'head_3', label: 'Nervous',  src: 'assets/head_3.png', w: 135, h: 171 },
    { id: 'head_4', label: 'Shocked',  src: 'assets/head_4.png', w: 134, h: 169 },
    { id: 'head_5', label: 'Dazed',    src: 'assets/head_5.png', w: 135, h: 169 },
  ];
  const HEAD_BASE_CX = 84 + 135 / 2;
  const HEAD_BASE_BOTTOM = 83 + 171;

  const HELP_TEXTS = {
    head: 'ENA — Reacts to aggressive vertical massaging on her feet/cock, and looks confused while you mess with her settings.',
    foot_l: 'ENA Foot L — Click-hold and stroke vertically (faster strokes excite more; some spots are extra sensitive). Drag border or Shift+drag to move.',
    foot_r: 'ENA Foot R — Click-hold and stroke vertically (faster strokes excite more; some spots are extra sensitive). Drag border or Shift+drag to move.',
    heart: 'ENA Cock — Click-hold and stroke up and down to massage, or drag the titlebar to move.',
    props: 'ENA Properties — Configure the size and sensitivity of ENA\'s parts.',
    feetSize: 'Adjusts the display size of ENA Foot L and ENA Foot R.',
    cockSize: 'Adjusts the display size of ENA Cock.',
    feetSens: 'Adjusts how sensitive ENA\'s feet are when massaged.',
    cockSens: 'Adjusts how sensitive ENA Cock is when massaged.',
    ok: 'Saves changes and closes the ENA Properties window.',
    cancel: 'Discards unapplied changes and closes the ENA Properties window.',
    apply: 'Applies your changes without closing ENA Properties.',
    tabSize: 'Shows options for resizing ENA\'s feet and cock.',
    tabSens: 'Shows options for feet and cock massage sensitivity.',
  };

  const desktop = document.getElementById('desktop');
  const taskbar = document.getElementById('taskbar');
  const contextLayer = document.getElementById('context-layer');
  const helpTip = document.getElementById('help-tip');

  /* ------------------------------------------------------------------ *
   * Fit the fixed 1024x768 desktop into whatever size the browser is.
   * ------------------------------------------------------------------ */
  function fit() {
    const s = Math.min(window.innerWidth / DESK_W, window.innerHeight / DESK_H);
    const x = Math.round((window.innerWidth - DESK_W * s) / 2);
    const y = Math.round((window.innerHeight - DESK_H * s) / 2);
    desktop.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
    desktop.classList.toggle('upscaled', s > 1);
  }
  window.addEventListener('resize', fit);
  fit();

  // client (screen) coordinates -> desktop coordinates
  function toDesk(e) {
    const r = desktop.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) * DESK_W) / r.width,
      y: ((e.clientY - r.top) * DESK_H) / r.height,
    };
  }

  /* ------------------------------------------------------------------ *
   * Windows
   * ------------------------------------------------------------------ */
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function setPos(w, x, y) {
    const cx = Math.round(clamp(x, 0, DESK_W - w.fw));
    const cy = Math.round(clamp(y, 0, TASKBAR_TOP - w.fh));
    w.x = cx;
    w.y = cy;
    w.el.style.translate = `${cx}px ${cy}px`;
  }

  const wins = [...desktop.querySelectorAll('.win')].map((el) => {
    const childEl = el.querySelector('.child');
    const fw = parseFloat(el.style.width) || el.offsetWidth || 281;
    const fh = parseFloat(el.style.height) || el.offsetHeight || 321;
    const w = {
      el,
      id: el.dataset.id,
      title: el.dataset.title || el.dataset.id,
      taskIndex: Number(el.dataset.task) || 99,
      x: Number(el.dataset.x) || 0,
      y: Number(el.dataset.y) || 0,
      fw,
      fh,
      child: null,
      minimized: false,
      btn: null,
    };
    if (childEl) {
      const ox = parseFloat(childEl.dataset.originX);
      const oy = parseFloat(childEl.dataset.originY);
      const cw = childEl.width || parseFloat(childEl.getAttribute('width')) || 0;
      const ch = childEl.height || parseFloat(childEl.getAttribute('height')) || 0;
      w.child = {
        el: childEl,
        dx: parseFloat(childEl.style.left) || 0,
        dy: parseFloat(childEl.style.top) || 0,
        w: cw,
        h: ch,
        ox: Number.isFinite(ox) ? ox : cw / 2,
        oy: Number.isFinite(oy) ? oy : ch / 2,
        scale: 1,
        rot: 0,
        pulse: 1,
        heat: 0,
        phase: 0,
        mask: null,
      };
      if (Number.isFinite(ox) && Number.isFinite(oy)) {
        childEl.style.transformOrigin = `${ox}px ${oy}px`;
      }
    }
    setPos(w, w.x, w.y);
    return w;
  });

  const winById = new Map(wins.map((w) => [w.id, w]));

  // Stacking order, bottom -> top. Starts as the order in index.html.
  let order = wins.slice();
  let active = null;

  function applyZ() {
    order.forEach((w, i) => { w.el.style.zIndex = i + 1; });
  }
  applyZ();

  function raise(w) {
    if (order[order.length - 1] === w) return;
    order = order.filter((o) => o !== w);
    order.push(w);
    applyZ();
  }

  function setActive(w) {
    active = w;
    wins.forEach((o) => {
      const on = o === w;
      o.btn.classList.toggle('active', on);
      o.btn.setAttribute('aria-pressed', String(on));
    });
  }

  function activate(w) {
    raise(w);
    setActive(w);
    saveState();
  }

  /* ------------------------------------------------------------------ *
   * Per-pixel hit testing: transparent parts of a body-part picture are
   * click-through. Also accounts for current child scale.
   * ------------------------------------------------------------------ */
  const maskCache = new Map();

  function whenLoaded(img) {
    if (img.complete && img.naturalWidth) return Promise.resolve();
    return new Promise((res) => {
      img.addEventListener('load', res, { once: true });
      img.addEventListener('error', res, { once: true });
    });
  }

  function extractMask(img, key) {
    if (maskCache.has(key)) return Promise.resolve(maskCache.get(key));
    return whenLoaded(img).then(() => {
      try {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        const px = g.getImageData(0, 0, c.width, c.height).data;
        const a = new Uint8Array(c.width * c.height);
        for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3];
        const mask = { w: c.width, h: c.height, a };
        maskCache.set(key, mask);
        return mask;
      } catch (err) {
        console.info('Alpha hit-testing unavailable (serve the folder over http to enable it).', err.name);
        return null;
      }
    });
  }

  wins.forEach((w) => {
    if (!w.child) return;
    const img = w.child.el;
    extractMask(img, img.getAttribute('src')).then((mask) => {
      if (mask) w.child.mask = mask;
    });
  });

  // Preload face sprites & their alpha masks so switching faces is instant
  let baseFaceId = 'head_1';
  let displayedFaceId = 'head_1';
  FACES.forEach((face) => {
    const pre = new Image();
    pre.src = face.src;
    extractMask(pre, face.src);
  });

  function renderFace(faceId) {
    if (displayedFaceId === faceId) return;
    const face = FACES.find((f) => f.id === faceId);
    const headWin = winById.get('head');
    if (!face || !headWin || !headWin.child) return;
    displayedFaceId = face.id;
    const c = headWin.child;
    const img = c.el;
    const dx = Math.round(HEAD_BASE_CX - face.w / 2);
    const dy = HEAD_BASE_BOTTOM - face.h;
    c.dx = dx;
    c.dy = dy;
    c.w = face.w;
    c.h = face.h;
    img.width = face.w;
    img.height = face.h;
    img.style.left = `${dx}px`;
    img.style.top = `${dy}px`;
    img.src = face.src;
    if (maskCache.has(face.src)) {
      c.mask = maskCache.get(face.src);
    } else {
      c.mask = null;
      extractMask(img, face.src).then((mask) => {
        if (displayedFaceId === face.id && mask) c.mask = mask;
      });
    }
  }

  function setFace(faceId) {
    baseFaceId = faceId;
    stimulation = 0;
    wasShocked = false;
    dazeMode = null;
    dazedEnterAt = 0;
    dazedUntil = 0;
    pendingStroke = 0;
    settingsConfusedUntil = 0;
    renderFace(faceId);
    saveState();
  }

  function childLocalCoords(c, lx, ly) {
    const s = (c.scale || 1) * (c.pulse || 1);
    let rx = lx - c.dx - c.ox;
    let ry = ly - c.dy - c.oy;
    if (c.rot) {
      const rad = (-c.rot * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const tx = rx * cos - ry * sin;
      const ty = rx * sin + ry * cos;
      rx = tx;
      ry = ty;
    }
    return {
      sx: rx / s + c.ox,
      sy: ry / s + c.oy,
    };
  }

  function hitChild(c, lx, ly) {
    const pt = childLocalCoords(c, lx, ly);
    const sx = Math.floor(pt.sx);
    const sy = Math.floor(pt.sy);
    if (sx < 0 || sy < 0 || sx >= c.w || sy >= c.h) return false;
    if (!c.mask) return true;
    return c.mask.a[sy * c.mask.w + sx] >= ALPHA_HIT;
  }

  function hitTest(x, y) {
    for (let i = order.length - 1; i >= 0; i--) {
      const w = order[i];
      if (w.minimized) continue;
      const lx = x - w.x;
      const ly = y - w.y;
      if (w.child && hitChild(w.child, lx, ly)) return w;
      if (lx >= 0 && ly >= 0 && lx < w.fw && ly < w.fh) return w;
    }
    return null;
  }

  /* ------------------------------------------------------------------ *
   * Minimize / restore (instant, no zoom animation)
   * ------------------------------------------------------------------ */
  function minimize(w) {
    if (w.minimized) return;
    w.minimized = true;
    if (active === w) {
      const next = order.slice().reverse().find((o) => !o.minimized);
      setActive(next || null);
    }
    w.el.classList.add('is-min');
    saveState();
  }

  function restore(w) {
    if (!w.minimized) return;
    w.minimized = false;
    w.el.classList.remove('is-min');
    activate(w);
  }

  /* ------------------------------------------------------------------ *
   * Taskbar: one button per window
   * ------------------------------------------------------------------ */
  wins
    .slice()
    .sort((a, b) => a.taskIndex - b.taskIndex)
    .forEach((w) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'task';
      btn.setAttribute('aria-pressed', 'false');
      btn.dataset.for = w.id;

      const icon = document.createElement('img');
      icon.className = 'task-icon';
      icon.src = 'assets/ena_icon.png';
      icon.width = 13;
      icon.height = 13;
      icon.alt = '';
      btn.appendChild(icon);

      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = w.title;
      btn.appendChild(label);

      btn.addEventListener('click', (e) => {
        closeMenu();
        if (e.detail > 0) {
          const p = toDesk(e);
          if (hitTest(p.x, p.y)) return;
        }
        if (w.minimized) restore(w);
        else if (active === w) minimize(w);
        else activate(w);
      });

      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const p = toDesk(e);
        if (hitTest(p.x, p.y)) return;
        openMenu(w, p.x, p.y);
      });

      taskbar.appendChild(btn);
      w.btn = btn;
    });

  setActive(wins.find((w) => w.el.hasAttribute('data-active')) || null);

  /* ------------------------------------------------------------------ *
   * ENA Properties state & controls
   * ------------------------------------------------------------------ */
  const propsWin = winById.get('props');
  const applyBtn = document.getElementById('btn-apply');
  const okBtn = document.getElementById('btn-ok');
  const cancelBtn = document.getElementById('btn-cancel');
  const tabBtns = [...document.querySelectorAll('.prop-tab')];
  const tabPages = {
    size: document.getElementById('page-size'),
    sensitivity: document.getElementById('page-sensitivity'),
  };
  const sliders = [...document.querySelectorAll('.prop-slider')];

  const saved = { feetSize: 50, cockSize: 50, feetSens: 50, cockSens: 50 };
  let draft = { ...saved };
  let activeTab = 'size';
  let stateReady = false;

  function saveState() {
    if (!stateReady) return;
    try {
      const payload = {
        settings: { ...saved },
        activeTab,
        baseFaceId,
        order: order.map((w) => w.id),
        activeId: active ? active.id : null,
        windows: Object.fromEntries(
          wins.map((w) => [w.id, { x: w.x, y: w.y, minimized: w.minimized }])
        ),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors (e.g. private browsing / restricted origin)
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;

      if (data.settings && typeof data.settings === 'object') {
        ['feetSize', 'cockSize', 'feetSens', 'cockSens'].forEach((k) => {
          const v = Number(data.settings[k]);
          if (Number.isFinite(v)) saved[k] = Math.round(clamp(v, 0, 100));
        });
        draft = { ...saved };
      }

      if (data.activeTab === 'size' || data.activeTab === 'sensitivity') {
        activeTab = data.activeTab;
      }

      if (typeof data.baseFaceId === 'string' && FACES.some((f) => f.id === data.baseFaceId)) {
        baseFaceId = data.baseFaceId;
      }

      if (data.windows && typeof data.windows === 'object') {
        wins.forEach((w) => {
          const st = data.windows[w.id];
          if (!st || typeof st !== 'object') return;
          if (Number.isFinite(Number(st.x)) && Number.isFinite(Number(st.y))) {
            setPos(w, Number(st.x), Number(st.y));
          }
          w.minimized = Boolean(st.minimized);
          w.el.classList.toggle('is-min', w.minimized);
        });
      }

      if (Array.isArray(data.order)) {
        const seen = new Set();
        const nextOrder = [];
        data.order.forEach((id) => {
          const w = winById.get(id);
          if (w && !seen.has(w)) {
            seen.add(w);
            nextOrder.push(w);
          }
        });
        wins.forEach((w) => {
          if (!seen.has(w)) nextOrder.push(w);
        });
        order = nextOrder;
        applyZ();
      }

      if (data.activeId === null) {
        setActive(null);
      } else if (typeof data.activeId === 'string') {
        const aw = winById.get(data.activeId);
        if (aw && !aw.minimized) setActive(aw);
        else {
          const fallback = order.slice().reverse().find((o) => !o.minimized) || null;
          setActive(fallback);
        }
      }
    } catch {
      // Ignore malformed storage
    }
  }

  function sliderToScale(val) {
    // 0 -> 0.5x, 50 -> 1.0x (exact original), 100 -> 1.65x
    return val <= 50
      ? 0.5 + (val / 50) * 0.5
      : 1.0 + ((val - 50) / 50) * 0.65;
  }

  function applyChildTransform(c) {
    const s = (c.scale || 1) * (c.pulse || 1);
    const r = c.rot || 0;
    if (s === 1 && r === 0) {
      c.el.style.transform = '';
    } else if (r === 0) {
      c.el.style.transform = `scale(${s})`;
    } else {
      c.el.style.transform = `scale(${s}) rotate(${r.toFixed(3)}deg)`;
    }
  }

  function applySettings(cfg) {
    const feetScale = sliderToScale(cfg.feetSize);
    const cockScale = sliderToScale(cfg.cockSize);
    ['foot_l', 'foot_r'].forEach((id) => {
      const w = winById.get(id);
      if (w && w.child) {
        w.child.scale = feetScale;
        applyChildTransform(w.child);
      }
    });
    const heartWin = winById.get('heart');
    if (heartWin && heartWin.child) {
      heartWin.child.scale = cockScale;
      applyChildTransform(heartWin.child);
    }
  }

  function isDirty() {
    return Object.keys(saved).some((k) => draft[k] !== saved[k]);
  }

  function syncPropsUI() {
    sliders.forEach((sl) => {
      const prop = sl.dataset.prop;
      const val = draft[prop];
      sl.setAttribute('aria-valuenow', String(val));
      const thumb = sl.querySelector('.prop-thumb');
      thumb.style.left = `${Math.round((val / 100) * SLIDER_TRAVEL)}px`;
    });
    applyBtn.disabled = !isDirty();
  }

  let settingsConfusedUntil = 0;

  function markSliderMessing(holdMs = 900) {
    settingsConfusedUntil = Math.max(settingsConfusedUntil, performance.now() + holdMs);
    updateFaceFromStimulation();
    scheduleStimLoop();
  }

  function clearSettingsMessing() {
    settingsConfusedUntil = 0;
    updateFaceFromStimulation();
  }

  function switchTab(tabName) {
    activeTab = tabName;
    tabBtns.forEach((b) => {
      const on = b.dataset.tab === tabName;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    });
    Object.entries(tabPages).forEach(([name, page]) => {
      const on = name === tabName;
      page.classList.toggle('is-active', on);
      page.hidden = !on;
    });
    saveState();
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (helpMode) return;
      switchTab(btn.dataset.tab);
    });
  });

  function setSliderFromDeskX(sl, deskX) {
    const r = sl.getBoundingClientRect();
    const d = desktop.getBoundingClientRect();
    const slLeftDesk = ((r.left - d.left) * DESK_W) / d.width;
    // Center thumb on pointer position within 0..SLIDER_TRAVEL
    const px = clamp(deskX - slLeftDesk - 5.5, 0, SLIDER_TRAVEL);
    const val = Math.round((px / SLIDER_TRAVEL) * 100);
    const prop = sl.dataset.prop;
    if (draft[prop] === val) return;
    draft[prop] = val;
    syncPropsUI();
    applySettings(draft);
    markSliderMessing(900);
  }

  let activeSlider = null;
  sliders.forEach((sl) => {
    sl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || helpMode) return;
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
      activate(propsWin);
      sl.focus();
      activeSlider = { sl, id: e.pointerId };
      sl.setPointerCapture(e.pointerId);
      setSliderFromDeskX(sl, toDesk(e).x);
      markSliderMessing(900);
    });

    sl.addEventListener('pointermove', (e) => {
      if (!activeSlider || activeSlider.sl !== sl || e.pointerId !== activeSlider.id) return;
      markSliderMessing(900);
      setSliderFromDeskX(sl, toDesk(e).x);
    });

    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => {
      sl.addEventListener(ev, (e) => {
        if (activeSlider && activeSlider.sl === sl && e.pointerId === activeSlider.id) {
          if (sl.hasPointerCapture(e.pointerId)) sl.releasePointerCapture(e.pointerId);
          activeSlider = null;
          markSliderMessing(900);
        }
      });
    });

    sl.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 5;
      const prop = sl.dataset.prop;
      let next = draft[prop];
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next -= step;
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next += step;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = 100;
      else return;
      e.preventDefault();
      next = clamp(next, 0, 100);
      if (next !== draft[prop]) {
        draft[prop] = next;
        syncPropsUI();
        applySettings(draft);
        markSliderMessing(900);
      }
    });
  });

  function commitProps() {
    Object.assign(saved, draft);
    syncPropsUI();
    clearSettingsMessing();
    saveState();
  }

  function cancelProps() {
    draft = { ...saved };
    syncPropsUI();
    applySettings(draft);
    clearSettingsMessing();
    minimize(propsWin);
  }

  applyBtn.addEventListener('click', () => {
    if (helpMode || applyBtn.disabled) return;
    commitProps();
  });
  okBtn.addEventListener('click', () => {
    if (helpMode) return;
    commitProps();
    minimize(propsWin);
  });
  cancelBtn.addEventListener('click', () => {
    if (helpMode) return;
    cancelProps();
  });

  loadState();
  switchTab(activeTab);
  renderFace(baseFaceId);
  syncPropsUI();
  applySettings(draft);
  stateReady = true;

  /* ------------------------------------------------------------------ *
   * Massage system -> aggressive vertical motion, hotspots, wiggle,
   * no relief until stopped, and Confused only when messing with settings
   * ------------------------------------------------------------------ */
  const toyWins = ['foot_l', 'foot_r', 'heart'].map((id) => winById.get(id)).filter(Boolean);
  let stimulation = 0;       // 0..100
  let wasShocked = false;
  let dazeMode = null;       // 'slowdown' | 'rest' | null
  let dazedEnterAt = 0;
  let dazedUntil = 0;
  let lastRubAt = 0;
  let lastFastAt = 0;
  let pendingStroke = 0;
  let rub = null;            // { w, id, lx, ly, vx, vy, startedAt, lastMoveAt, lastSpot }
  let stimRaf = 0;
  let lastTick = 0;

  function getSensitivityForWindow(w) {
    if (w.id === 'foot_l' || w.id === 'foot_r') return draft.feetSens;
    if (w.id === 'heart') return draft.cockSens;
    return 0;
  }

  function sensitivityScale(sens) {
    if (sens <= 0) return 0;
    // Balanced base sensitivity at 50% (0.42x), scaling up to 1.35x at High (100%)
    return sens <= 50
      ? (sens / 50) * 0.42
      : 0.42 + ((sens - 50) / 50) * 0.93;
  }

  function gaussian2D(nx, ny, cx, cy, sx, sy) {
    const dx = (nx - cx) / sx;
    const dy = (ny - cy) / sy;
    return Math.exp(-0.5 * (dx * dx + dy * dy));
  }

  // Some anatomical spots on each sprite are noticeably more sensitive than others
  function getSpotMultiplier(w, p) {
    if (!w || !w.child) return 1;
    const c = w.child;
    const pt = childLocalCoords(c, p.x - w.x, p.y - w.y);
    const nx = clamp(pt.sx / c.w, 0, 1);
    const ny = clamp(pt.sy / c.h, 0, 1);

    if (w.id === 'foot_l') {
      const arch = gaussian2D(nx, ny, 0.57, 0.56, 0.16, 0.14);
      const toes = gaussian2D(nx, ny, 0.55, 0.25, 0.24, 0.10);
      const heel = gaussian2D(nx, ny, 0.48, 0.86, 0.20, 0.13);
      return clamp(0.85 + arch * 1.05 + toes * 0.65 - heel * 0.28, 0.6, 2.0);
    }
    if (w.id === 'foot_r') {
      const arch = gaussian2D(nx, ny, 0.43, 0.56, 0.16, 0.14);
      const toes = gaussian2D(nx, ny, 0.45, 0.25, 0.24, 0.10);
      const heel = gaussian2D(nx, ny, 0.52, 0.86, 0.20, 0.13);
      return clamp(0.85 + arch * 1.05 + toes * 0.65 - heel * 0.28, 0.6, 2.0);
    }
    if (w.id === 'heart') {
      const tip = gaussian2D(nx, ny, 0.52, 0.19, 0.16, 0.12);
      const shaft = gaussian2D(nx, ny, 0.51, 0.48, 0.18, 0.20);
      const base = gaussian2D(nx, ny, 0.50, 0.80, 0.28, 0.14);
      return clamp(0.85 + tip * 1.15 + shaft * 0.45 - base * 0.25, 0.65, 2.1);
    }
    return 1;
  }

  function isRubbableHit(w, p) {
    if (!w || !w.child) return false;
    if (w.id !== 'foot_l' && w.id !== 'foot_r' && w.id !== 'heart') return false;
    return hitChild(w.child, p.x - w.x, p.y - w.y);
  }

  function isMessingWithSettings(now) {
    return Boolean(activeSlider) || now < settingsConfusedUntil;
  }

  function faceForState() {
    const now = performance.now();
    // 1. Confused only while actively messing with a slider (+ small timer)
    if (isMessingWithSettings(now)) {
      return 'head_2'; // Confused
    }
    // 2. Shocked always takes top priority among tickle faces
    if (stimulation >= 68) return 'head_4'; // Shocked
    // 3. Slowdown Dazed after Shocked while still rubbing
    if (rub && dazeMode === 'slowdown' && now < dazedUntil) return 'head_5';
    const rubReady = Boolean(rub && now - rub.startedAt >= 280);
    if (stimulation >= 30 || rubReady) return 'head_3'; // Nervous
    // 4. Resting Dazed (if released from Shocked/Dazed), then reverts to Neutral
    if (dazeMode === 'rest' && now < dazedUntil && (!dazedEnterAt || now >= dazedEnterAt)) {
      return 'head_5';
    }
    return baseFaceId; // Neutral (or user-selected resting face)
  }

  function updateFaceFromStimulation() {
    renderFace(faceForState());
  }

  function scheduleStimLoop() {
    if (stimRaf) return;
    const now = performance.now();
    const anyHeat = toyWins.some((w) => w.child && w.child.heat > 0.001);
    if (!rub && !dazeMode && stimulation <= 0 && !anyHeat && !isMessingWithSettings(now)) return;
    lastTick = now;
    stimRaf = requestAnimationFrame(stepStimLoop);
  }

  function addStimulation(amount, now) {
    if (amount <= 0) return;
    stimulation = clamp(stimulation + amount, 0, 100);
    lastRubAt = now;
    if (stimulation >= 68) {
      wasShocked = true;
      if (dazeMode === 'slowdown') {
        dazeMode = null;
        dazedUntil = 0;
      }
    }
    updateFaceFromStimulation();
    scheduleStimLoop();
  }

  function stepStimLoop(now) {
    stimRaf = 0;
    const dt = Math.min(0.1, (now - lastTick) / 1000);
    lastTick = now;

    if (rub) {
      if (dazeMode === 'rest' && now - rub.startedAt >= 280) {
        dazeMode = null;
        dazedEnterAt = 0;
        dazedUntil = 0;
      }

      const sens = getSensitivityForWindow(rub.w);
      const sensMult = sensitivityScale(sens);
      if (sensMult > 0 && pendingStroke > 0) {
        const maxRate = 38 * sensMult * (rub.lastSpot || 1);
        const gain = Math.min(pendingStroke, maxRate * dt);
        pendingStroke = Math.max(0, pendingStroke - gain) * Math.pow(0.15, dt);
        addStimulation(gain, now);
      } else {
        pendingStroke = 0;
      }

      // If she's Shocked and you slow down while still rubbing, go Dazed briefly before checking Nervous
      if (stimulation > 48 && now - lastFastAt >= 350) {
        stimulation = Math.max(48, stimulation - 36 * dt);
        if (wasShocked && stimulation < 68) {
          wasShocked = false;
          stimulation = 48;
          dazeMode = 'slowdown';
          dazedEnterAt = 0;
          dazedUntil = now + DAZED_MS;
        }
      }
      if (dazeMode === 'slowdown' && now >= dazedUntil) {
        dazeMode = null;
        dazedUntil = 0;
      }
      updateFaceFromStimulation();
    } else {
      pendingStroke = 0;
      if (dazeMode === 'rest') {
        if (dazedEnterAt && now >= dazedEnterAt) {
          dazedEnterAt = 0;
          stimulation = 0;
        }
        if (now >= dazedUntil) {
          dazeMode = null;
          dazedEnterAt = 0;
          dazedUntil = 0;
        }
      } else if (stimulation > 0 && now - lastRubAt >= 750) {
        // Remain Nervous briefly (~0.75s + decay) after tickling ends before returning to Neutral
        stimulation = Math.max(0, stimulation - 22 * dt);
      }
      updateFaceFromStimulation();
    }

    // Wiggle the part being toyed with: stronger and faster as stimulation rises
    let anyHeat = false;
    const stimLevel = rub ? Math.max(0.12, stimulation / 100) : stimulation / 100;
    toyWins.forEach((w) => {
      const c = w.child;
      if (!c) return;
      const isActiveToy = Boolean(rub && rub.w === w);
      if (isActiveToy) {
        c.heat = Math.min(1, c.heat + dt * 2.2);
      } else {
        c.heat = Math.max(0, c.heat - dt * 0.85);
      }

      if (c.heat > 0.002 && stimLevel > 0.01) {
        anyHeat = true;
        const intensity = c.heat * (0.12 + 0.88 * stimLevel);
        const speed = 10 + 18 * stimLevel; // rad/s
        c.phase += dt * speed;
        const degMax = 0.6 + 4.4 * intensity;
        const pulseMax = 0.005 + 0.032 * intensity;
        c.rot = Math.sin(c.phase) * degMax;
        c.pulse = 1 + Math.sin(c.phase * 1.7 + 0.7) * pulseMax;
      } else {
        c.heat = 0;
        c.rot = 0;
        c.pulse = 1;
      }
      applyChildTransform(c);
    });

    if (rub || dazeMode || stimulation > 0 || anyHeat || isMessingWithSettings(now)) {
      stimRaf = requestAnimationFrame(stepStimLoop);
    }
  }

  function endRub() {
    if (rub && desktop.hasPointerCapture(rub.id)) desktop.releasePointerCapture(rub.id);
    const now = performance.now();
    pendingStroke = 0;
    wasShocked = false;

    if (stimulation >= 68) {
      // Ended in Shocked -> brief Shocked hold, then unified Dazed -> Neutral
      dazeMode = 'rest';
      dazedEnterAt = now + 550;
      dazedUntil = dazedEnterAt + DAZED_MS;
    } else if (dazeMode === 'slowdown' && now < dazedUntil) {
      // Released while already in slowdown Dazed -> finish remaining Dazed, then Neutral
      dazeMode = 'rest';
      dazedEnterAt = 0;
      stimulation = 0;
    } else if (dazeMode === 'rest' && now < dazedUntil) {
      // Brief tap < 280ms during resting Dazed -> keep resting until timer ends
    } else {
      // Ended in Nervous (or before) -> stay Nervous -> Neutral (never Dazed)
      dazeMode = null;
      dazedEnterAt = 0;
      dazedUntil = 0;
      if (rub && now - rub.startedAt >= 280 && stimulation < 34) {
        stimulation = 34;
      }
      lastRubAt = now;
    }
    rub = null;
    desktop.classList.remove('is-rubbing');
    updateFaceFromStimulation();
    scheduleStimLoop();
  }

  function openProperties(tabName = 'size') {
    if (propsWin.minimized) restore(propsWin);
    else activate(propsWin);
    switchTab(tabName);
  }

  /* ------------------------------------------------------------------ *
   * Titlebar buttons ([?] help and [X] close/minimize)
   * ------------------------------------------------------------------ */
  let helpMode = false;

  function hideHelpTip() {
    helpTip.hidden = true;
    helpTip.textContent = '';
  }

  function setHelpMode(on) {
    helpMode = on;
    desktop.classList.toggle('help-mode', on);
  }

  function showHelpTipAt(text, deskX, deskY) {
    helpTip.textContent = text;
    helpTip.hidden = false;
    const w = helpTip.offsetWidth;
    const h = helpTip.offsetHeight;
    const x = Math.round(clamp(deskX + 10, 4, DESK_W - w - 4));
    const y = Math.round(clamp(deskY + 14, 4, TASKBAR_TOP - h - 4));
    helpTip.style.left = `${x}px`;
    helpTip.style.top = `${y}px`;
  }

  function resolveHelpText(target, p) {
    const sl = target.closest('.prop-slider');
    if (sl) return HELP_TEXTS[sl.dataset.prop];
    if (target.closest('#btn-ok')) return HELP_TEXTS.ok;
    if (target.closest('#btn-cancel')) return HELP_TEXTS.cancel;
    if (target.closest('#btn-apply')) return HELP_TEXTS.apply;
    if (target.closest('#tab-size')) return HELP_TEXTS.tabSize;
    if (target.closest('#tab-sens')) return HELP_TEXTS.tabSens;
    const w = hitTest(p.x, p.y);
    return w ? HELP_TEXTS[w.id] : null;
  }

  desktop.querySelectorAll('.win-btn').forEach((btn) => {
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || helpMode) return;
      e.stopPropagation();
      closeMenu();
      const winEl = btn.closest('.win');
      const w = wins.find((o) => o.el === winEl);
      if (w) activate(w);
    });

    btn.addEventListener('click', (e) => {
      if (helpMode) return;
      e.stopPropagation();
      const winEl = btn.closest('.win');
      const w = wins.find((o) => o.el === winEl);
      if (!w) return;
      if (btn.dataset.action === 'close') {
        if (w.id === 'props') cancelProps();
        else minimize(w);
      } else if (btn.dataset.action === 'help') {
        hideHelpTip();
        setHelpMode(true);
      }
    });
  });

  /* ------------------------------------------------------------------ *
   * Windows 98 context / option menu
   * ------------------------------------------------------------------ */
  const CHECK_SVG =
    '<svg class="ctx-check" viewBox="0 0 7 7" shape-rendering="crispEdges" aria-hidden="true">' +
    '<path d="M0 3h1v1H0zM1 4h1v1H1zM2 5h1v1H2zM3 4h1v1H3zM4 3h1v1H4zM5 2h1v1H5zM6 1h1v1H6z" fill="currentColor"/>' +
    '<path d="M0 2h1v1H0zM1 3h1v1H1zM2 4h1v1H2zM3 3h1v1H3zM4 2h1v1H4zM5 1h1v1H5zM6 0h1v1H6z" fill="currentColor"/>' +
    '</svg>';
  const ARROW_SVG =
    '<svg class="ctx-arrow" viewBox="0 0 4 7" shape-rendering="crispEdges" aria-hidden="true">' +
    '<path d="M0 0h1v7H0zM1 1h1v5H1zM2 2h1v3H2zM3 3h1v1H3z" fill="currentColor"/>' +
    '</svg>';

  let openMenuState = null;

  function closeMenu() {
    if (!openMenuState) return;
    contextLayer.innerHTML = '';
    contextLayer.setAttribute('aria-hidden', 'true');
    openMenuState = null;
  }

  function formatMenuLabel(label, mnemIndex) {
    if (mnemIndex == null || mnemIndex < 0 || mnemIndex >= label.length) {
      return document.createTextNode(label);
    }
    const frag = document.createDocumentFragment();
    if (mnemIndex > 0) frag.append(label.slice(0, mnemIndex));
    const u = document.createElement('span');
    u.className = 'ctx-mnem';
    u.textContent = label[mnemIndex];
    frag.append(u);
    if (mnemIndex + 1 < label.length) frag.append(label.slice(mnemIndex + 1));
    return frag;
  }

  function buildMenuItems(w) {
    const items = [];
    if (w.id === 'head') {
      items.push({
        label: 'Faces',
        mnem: 0,
        submenu: FACES.map((f) => ({
          label: f.label,
          checked: baseFaceId === f.id,
          action: () => setFace(f.id),
        })),
      });
      items.push({ sep: true });
    }
    items.push({
      label: 'Move',
      mnem: 0,
      action: () => startMoveMode(w),
    });
    items.push({
      label: w.minimized ? 'Restore' : 'Minimize',
      mnem: 2,
      action: () => (w.minimized ? restore(w) : minimize(w)),
    });
    if (w.id !== 'props') {
      items.push({ sep: true });
      items.push({
        label: 'Properties',
        mnem: 0,
        action: () => openProperties('size'),
      });
    }
    return items;
  }

  function createMenuEl(items, role = 'menu') {
    const menu = document.createElement('div');
    menu.className = 'ctx-menu';
    menu.setAttribute('role', role);

    const rowEls = [];
    items.forEach((it) => {
      if (it.sep) {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        sep.setAttribute('role', 'separator');
        menu.appendChild(sep);
        return;
      }

      const row = document.createElement('div');
      row.className = 'ctx-item';
      row.setAttribute('role', 'menuitem');
      if (it.submenu) row.setAttribute('aria-haspopup', 'true');
      if (it.checked) {
        row.setAttribute('aria-checked', 'true');
        row.insertAdjacentHTML('beforeend', CHECK_SVG);
      }
      row.appendChild(formatMenuLabel(it.label, it.mnem));
      if (it.submenu) row.insertAdjacentHTML('beforeend', ARROW_SVG);

      row._itemData = it;
      rowEls.push(row);
      menu.appendChild(row);
    });

    return { menu, rowEls };
  }

  function clampMenuPos(menu, x, y) {
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let mx = x;
    let my = y;
    if (mx + mw > DESK_W) mx = Math.max(0, x - mw);
    if (my + mh > TASKBAR_TOP) my = Math.max(0, TASKBAR_TOP - mh);
    menu.style.left = `${Math.round(mx)}px`;
    menu.style.top = `${Math.round(my)}px`;
  }

  function openMenu(w, x, y) {
    closeMenu();
    hideHelpTip();
    setHelpMode(false);

    const items = buildMenuItems(w);
    const { menu, rowEls } = createMenuEl(items);
    contextLayer.appendChild(menu);
    contextLayer.setAttribute('aria-hidden', 'false');
    clampMenuPos(menu, x, y);

    let subEl = null;
    let activeRow = null;

    function closeSubmenu() {
      if (subEl) {
        subEl.remove();
        subEl = null;
      }
    }

    function openSubmenu(parentRow, subItems) {
      closeSubmenu();
      const sub = createMenuEl(subItems, 'menu');
      subEl = sub.menu;
      contextLayer.appendChild(subEl);

      const parentLeft = parseFloat(menu.style.left) || 0;
      const parentTop = parseFloat(menu.style.top) || 0;
      const rowTop = parentTop + parentRow.offsetTop;
      const rightX = parentLeft + menu.offsetWidth - 3;
      const sw = subEl.offsetWidth;
      const sh = subEl.offsetHeight;

      const sx = (rightX + sw <= DESK_W)
        ? rightX
        : Math.max(0, parentLeft - sw + 3);
      const sy = (rowTop + sh <= TASKBAR_TOP)
        ? rowTop
        : Math.max(0, TASKBAR_TOP - sh);

      subEl.style.left = `${Math.round(sx)}px`;
      subEl.style.top = `${Math.round(sy)}px`;

      let subActive = null;
      sub.rowEls.forEach((sr) => {
        sr.addEventListener('pointerenter', () => {
          if (subActive) subActive.classList.remove('is-active');
          subActive = sr;
          sr.classList.add('is-active');
        });
        sr.addEventListener('pointerdown', (e) => e.stopPropagation());
        sr.addEventListener('click', (e) => {
          e.stopPropagation();
          const fn = sr._itemData.action;
          closeMenu();
          if (fn) fn();
        });
      });
    }

    rowEls.forEach((row) => {
      row.addEventListener('pointerenter', () => {
        if (activeRow && activeRow !== row) activeRow.classList.remove('is-active');
        activeRow = row;
        row.classList.add('is-active');
        if (row._itemData.submenu) openSubmenu(row, row._itemData.submenu);
        else closeSubmenu();
      });

      row.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (row._itemData.submenu) {
          if (activeRow && activeRow !== row) activeRow.classList.remove('is-active');
          activeRow = row;
          row.classList.add('is-active');
          openSubmenu(row, row._itemData.submenu);
        }
      });

      row.addEventListener('click', (e) => {
        e.stopPropagation();
        if (row._itemData.submenu) return;
        const fn = row._itemData.action;
        closeMenu();
        if (fn) fn();
      });
    });

    openMenuState = { menu, w };
  }

  /* ------------------------------------------------------------------ *
   * Dragging, context-menu Move mode, and click-hold rubbing
   * ------------------------------------------------------------------ */
  let drag = null;
  let moveTarget = null; // { w, ox, oy, sx, sy }
  let longPress = 0;
  let lastLongPress = -1e9;

  function endMoveMode() {
    if (!moveTarget) return;
    moveTarget = null;
    desktop.classList.remove('is-moving');
    saveState();
  }

  function startMoveMode(w) {
    if (w.minimized) restore(w);
    else activate(w);
    endDrag();
    endRub();
    moveTarget = { w, ox: w.x, oy: w.y, sx: null, sy: null };
    desktop.classList.add('is-moving');
  }

  function endDrag() {
    clearTimeout(longPress);
    const wasMoved = Boolean(drag && drag.moved);
    if (drag && desktop.hasPointerCapture(drag.id)) desktop.releasePointerCapture(drag.id);
    drag = null;
    if (wasMoved) saveState();
  }

  desktop.addEventListener('pointerdown', (e) => {
    const p = toDesk(e);

    if (moveTarget) {
      e.preventDefault();
      e.stopPropagation();
      endMoveMode();
      return;
    }

    if (helpMode) {
      e.preventDefault();
      e.stopPropagation();
      const text = resolveHelpText(e.target, p);
      setHelpMode(false);
      if (text) showHelpTipAt(text, p.x, p.y);
      else hideHelpTip();
      return;
    }

    hideHelpTip();

    if (e.target.closest('#context-layer')) return;
    closeMenu();

    if (e.button !== 0 || drag || rub) return;
    if (e.target.closest('.task, .win-btn, .prop-tab, .prop-slider, .prop-btn')) return;

    const w = hitTest(p.x, p.y);
    if (!w) return;
    e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    activate(w);

    if (!e.shiftKey && isRubbableHit(w, p)) {
      const now = performance.now();
      rub = {
        w,
        id: e.pointerId,
        lx: p.x,
        ly: p.y,
        vx: 0,
        vy: 0,
        startedAt: now,
        lastMoveAt: now,
        lastSpot: getSpotMultiplier(w, p),
      };
      pendingStroke = 0;
      desktop.classList.add('is-rubbing');
      desktop.setPointerCapture(e.pointerId);
      updateFaceFromStimulation();
      scheduleStimLoop();
      return;
    }

    drag = { w, id: e.pointerId, sx: p.x, sy: p.y, ox: w.x, oy: w.y, moved: false };
    desktop.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') {
      longPress = setTimeout(() => {
        if (drag && !drag.moved) {
          const target = drag.w;
          const lx = drag.sx;
          const ly = drag.sy;
          endDrag();
          lastLongPress = performance.now();
          openMenu(target, lx, ly);
        }
      }, LONG_PRESS_MS);
    }
  });

  desktop.addEventListener('pointermove', (e) => {
    const p = toDesk(e);

    if (moveTarget) {
      if (moveTarget.sx === null) {
        moveTarget.sx = p.x;
        moveTarget.sy = p.y;
      } else {
        setPos(moveTarget.w, moveTarget.ox + (p.x - moveTarget.sx), moveTarget.oy + (p.y - moveTarget.sy));
      }
      return;
    }

    if (rub && e.pointerId === rub.id) {
      const dx = p.x - rub.lx;
      const dy = p.y - rub.ly;
      const dist = Math.hypot(dx, dy);
      if (dist >= 1.5) {
        const now = performance.now();
        const dtMove = clamp((now - rub.lastMoveAt) / 1000, 0.008, 0.12);
        const sens = getSensitivityForWindow(rub.w);
        if (sens > 0 && isRubbableHit(rub.w, p)) {
          const spot = getSpotMultiplier(rub.w, p);
          rub.lastSpot = spot;
          const speed = dist / dtMove; // px/sec: aggressiveness of mouse motion
          const aggr = clamp(Math.pow(speed / 650, 1.85), 0.03, 2.2);
          const vertRatio = Math.abs(dy) / dist;
          const dirWeight = 0.20 + 0.80 * vertRatio;
          const dot = dx * rub.vx + dy * rub.vy;
          const reversalBoost = dot < 0 ? 1.25 : 1.0;
          const isFast = speed >= 500 && vertRatio >= 0.45;
          if (isFast) {
            lastFastAt = now;
          }
          pendingStroke += Math.min(dist, 48) * 0.024 * aggr * dirWeight * spot * reversalBoost * sensitivityScale(sens);
          lastRubAt = now;
          scheduleStimLoop();
        }
        rub.lx = p.x;
        rub.ly = p.y;
        rub.vx = dx;
        rub.vy = dy;
        rub.lastMoveAt = now;
      }
      return;
    }

    if (!drag || e.pointerId !== drag.id) return;
    const dx = p.x - drag.sx;
    const dy = p.y - drag.sy;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_SLOP) return;
      drag.moved = true;
      clearTimeout(longPress);
    }
    const w = drag.w;
    setPos(w, drag.ox + dx, drag.oy + dy);
  });

  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) =>
    desktop.addEventListener(type, (e) => {
      if (rub && e.pointerId === rub.id) {
        endRub();
        return;
      }
      if (drag && e.pointerId === drag.id) endDrag();
    })
  );

  /* ------------------------------------------------------------------ *
   * Right-click a window -> open Windows 98 option menu
   * ------------------------------------------------------------------ */
  desktop.addEventListener('contextmenu', (e) => {
    endMoveMode();
    if (e.target.closest('#context-layer')) {
      e.preventDefault();
      return;
    }
    if (e.target.closest('.task')) return; // handled by taskbar listener
    const p = toDesk(e);
    const w = hitTest(p.x, p.y);
    if (!w) {
      closeMenu();
      return;
    }
    e.preventDefault();
    if (performance.now() - lastLongPress < 1000) return; // touch long-press already handled it
    endDrag();
    endRub();
    openMenu(w, p.x, p.y);
  });

  window.addEventListener('keydown', (e) => {
    if (moveTarget) {
      const step = e.shiftKey ? 16 : 6;
      if (e.key === 'ArrowLeft') setPos(moveTarget.w, moveTarget.w.x - step, moveTarget.w.y);
      else if (e.key === 'ArrowRight') setPos(moveTarget.w, moveTarget.w.x + step, moveTarget.w.y);
      else if (e.key === 'ArrowUp') setPos(moveTarget.w, moveTarget.w.x, moveTarget.w.y - step);
      else if (e.key === 'ArrowDown') setPos(moveTarget.w, moveTarget.w.x, moveTarget.w.y + step);
      else if (e.key === 'Enter' || e.key === 'Escape') endMoveMode();
      else return;
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      closeMenu();
      hideHelpTip();
      setHelpMode(false);
    }
  });
})();
