/**
 * Uang Kita — Aplikasi Keuangan Bulanan Privat
 * Dibangun ulang dari awal dengan standar interaksi Awwwards:
 * - Tema pink (#f26fee) + Dark Mode tersimpan
 * - Reaksi ripple + tactile feedback + suara klik halus (opsional) di setiap tombol
 * - Efek kelopak kecil bunga Baby's Breath berjatuhan seperti salju (60fps canvas + reduced-motion safe)
 * - Pemutar musik latar di pojok kiri bawah
 * - 3 Mode penyimpanan otomatis: Cloud 24/7 (Supabase), Server Privat (WiFi), atau Lokal Browser
 */
(() => {
  'use strict';

  const STORAGE_KEY = 'uangkita_local_v2';
  const TOKEN_KEY = 'uangkita_token_v2';
  const SB_SESSION_KEY = 'uangkita_sb_session_v1';
  const THEME_KEY = 'uangkita_theme_v1';
  const MUSIC_PREF_KEY = 'uangkita_music_v1';

  const appConfig = window.APP_CONFIG || {};
  const SUPABASE_URL = String(appConfig.SUPABASE_URL || '')
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
  const SUPABASE_ANON_KEY = String(appConfig.SUPABASE_ANON_KEY || '').trim();
  const hasCloudConfig = /^https:\/\/.+/i.test(SUPABASE_URL) && SUPABASE_ANON_KEY.length > 20;

  // ---------- MODE & STATE ----------
  let mode = 'local'; // 'cloud' | 'server' | 'local'
  let token = localStorage.getItem(TOKEN_KEY) || '';
  let sbSession = loadSbSession();
  let localStore = loadLocalStore();

  let currentUser = null;
  let household = {
    id: '',
    inviteCode: '',
    members: [],
    transactions: [],
    budgets: {},
    savingsTarget: 0
  };
  let selectedMonth = currentMonth();

  // ---------- THEME (LIGHT / DARK MODE) ----------
  function getInitialTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  let currentTheme = getInitialTheme();

  function applyTheme(theme) {
    currentTheme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', currentTheme);
    localStorage.setItem(THEME_KEY, currentTheme);

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', currentTheme === 'dark' ? '#120b13' : '#fdf7fd');

    document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
      const label = btn.querySelector('.theme-label');
      if (label) label.textContent = currentTheme === 'dark' ? 'Mode Terang' : 'Mode Gelap';
      btn.setAttribute('aria-pressed', String(currentTheme === 'dark'));
    });
  }

  function initThemeToggle() {
    applyTheme(currentTheme);
    document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
      btn.addEventListener('click', () => {
        applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
        showToast(currentTheme === 'dark' ? 'Mode gelap aktif.' : 'Mode terang aktif.');
      });
    });
  }

  // ---------- GLOBAL BUTTON REACTION (RIPPLE + PRESS + OPTIONAL SOFT UI TAP) ----------
  let uiTapCtx = null;

  function playUiTap() {
    // Suara ketukan mikro (<55ms) hanya jika AudioContext sudah aktif karena user mengizinkan musik/interaksi
    if (!isMusicPlaying && !uiTapCtx) return;
    try {
      const ctx = audioCtx || uiTapCtx;
      if (!ctx || ctx.state !== 'running') return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520 + Math.random() * 90, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.045);
      g.gain.setValueAtTime(0.035, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.055);
    } catch {}
  }

  function initButtonReactions() {
    document.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('button');
      if (!btn || btn.disabled) return;

      btn.classList.add('is-pressed');
      setTimeout(() => btn.classList.remove('is-pressed'), 160);

      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const rect = btn.getBoundingClientRect();
        const size = Math.max(rect.width, rect.height, 40);
        const ripple = document.createElement('span');
        ripple.className = 'btn-ripple';
        ripple.style.width = `${size}px`;
        ripple.style.height = `${size}px`;
        ripple.style.left = `${(e.clientX ? e.clientX - rect.left : rect.width / 2)}px`;
        ripple.style.top = `${(e.clientY ? e.clientY - rect.top : rect.height / 2)}px`;
        btn.appendChild(ripple);
        ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
      }
      playUiTap();
    });
  }

  // ---------- LIQUID GLASS POINTER LIGHT ----------
  function initLiquidGlassPointer() {
    const root = document.documentElement;
    const pointerGlow = document.querySelector('.pointer-glow');
    if (!pointerGlow) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      pointerGlow.style.display = 'none';
      return;
    }
    let frame = null;
    let x = window.innerWidth * 0.5;
    let y = window.innerHeight * 0.38;

    function applyPointerPosition() {
      frame = null;
      root.style.setProperty('--light-x', `${x}px`);
      root.style.setProperty('--light-y', `${y}px`);
    }

    window.addEventListener('pointermove', (event) => {
      x = event.clientX;
      y = event.clientY;
      if (!frame) frame = requestAnimationFrame(applyPointerPosition);
    }, { passive: true });

    // Touch devices have no pointer hover, so the glass light still drifts gently.
    let drift = 0;
    function animateMobileLight() {
      if (window.matchMedia('(pointer: coarse)').matches) {
        drift += 0.006;
        x = window.innerWidth * (0.5 + Math.sin(drift) * 0.34);
        y = window.innerHeight * (0.46 + Math.cos(drift * 0.8) * 0.3);
        applyPointerPosition();
      }
      requestAnimationFrame(animateMobileLight);
    }
    animateMobileLight();
  }

  // ---------- BABY'S BREATH SNOW CANVAS ----------
  function initBabysBreathSnow() {
    const canvas = document.getElementById('petalCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion) {
      canvas.style.display = 'none';
      return;
    }

    let width = 0;
    let height = 0;
    let dpr = 1;
    let blossoms = [];
    let rafId = null;

    function makeBlossom(randomY = false) {
      const isDark = currentTheme === 'dark';
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -16 - Math.random() * 60,
        r: 2.3 + Math.random() * 2.8, // kecil seperti salju halus
        speedY: 0.35 + Math.random() * 0.65,
        swayAmp: 0.3 + Math.random() * 0.7,
        swayFreq: 0.008 + Math.random() * 0.014,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.016,
        alpha: (isDark ? 0.22 : 0.28) + Math.random() * 0.14,
        tintVariant: Math.random()
      };
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = width < 640 ? 18 : 30;
      if (blossoms.length === 0) {
        for (let i = 0; i < targetCount; i++) blossoms.push(makeBlossom(true));
      } else if (blossoms.length > targetCount) {
        blossoms.length = targetCount;
      } else {
        while (blossoms.length < targetCount) blossoms.push(makeBlossom(true));
      }
    }

    function drawBabysBreath(b) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.globalAlpha = b.alpha;

      // 5 kelopak mungil bunga baby's breath
      // Mode malam: pink keputihan | Mode terang: pink jelas agar terlihat
      const isDark = currentTheme === 'dark';
      let petalColor;
      if (isDark) {
        petalColor = b.tintVariant > 0.42 ? '#fbd1fa' : '#ffffff';
      } else {
        petalColor = b.tintVariant > 0.65 ? '#e44de0' : (b.tintVariant > 0.3 ? '#f26fee' : '#f791f4');
      }
      ctx.fillStyle = petalColor;

      const offset = b.r * 0.68;
      const petalR = b.r * 0.56;
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * offset, Math.sin(a) * offset, petalR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Titik sari kecil di tengah
      ctx.fillStyle = isDark ? '#f26fee' : '#b825b4';
      ctx.beginPath();
      ctx.arc(0, 0, b.r * 0.34, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    function tick() {
      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < blossoms.length; i++) {
        const b = blossoms[i];
        b.phase += b.swayFreq;
        b.x += Math.sin(b.phase) * b.swayAmp;
        b.y += b.speedY;
        b.rot += b.rotSpeed;

        if (b.y > height + 18) {
          blossoms[i] = makeBlossom(false);
        } else if (b.x < -20) {
          b.x = width + 15;
        } else if (b.x > width + 20) {
          b.x = -15;
        }
        drawBabysBreath(b);
      }
      rafId = requestAnimationFrame(tick);
    }

    resize();
    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      } else if (!document.hidden && !rafId) {
        rafId = requestAnimationFrame(tick);
      }
    });
    rafId = requestAnimationFrame(tick);
  }

  // ---------- SUPABASE CLOUD HELPERS ----------
  function loadSbSession() {
    try {
      const raw = localStorage.getItem(SB_SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveSbSession(sess) {
    sbSession = sess;
    if (sess) localStorage.setItem(SB_SESSION_KEY, JSON.stringify(sess));
    else localStorage.removeItem(SB_SESSION_KEY);
  }

  async function sbRequest(path, options = {}, useAuth = true) {
    const headers = {
      apikey: SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };
    if (useAuth && sbSession?.access_token) {
      headers.Authorization = `Bearer ${sbSession.access_token}`;
    }
    const res = await fetch(`${SUPABASE_URL}${path}`, { ...options, headers });
    const text = await res.text();
    const data = text ? (() => { try { return JSON.parse(text); } catch { return {}; } })() : {};
    if (!res.ok) {
      const msg = data.msg || data.message || data.error_description || data.error || 'Permintaan cloud gagal.';
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function sbRefreshSession() {
    if (!sbSession?.refresh_token) return false;
    try {
      const data = await sbRequest('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        body: JSON.stringify({ refresh_token: sbSession.refresh_token })
      }, false);
      if (data?.access_token) {
        saveSbSession({
          access_token: data.access_token,
          refresh_token: data.refresh_token,
          user: data.user
        });
        return true;
      }
      return false;
    } catch {
      saveSbSession(null);
      return false;
    }
  }

  async function sbAuthed(path, options = {}) {
    try {
      return await sbRequest(path, options, true);
    } catch (err) {
      if (err.status === 401 && await sbRefreshSession()) {
        return await sbRequest(path, options, true);
      }
      throw err;
    }
  }

  function applyCloudState(data) {
    const userEmail = sbSession?.user?.email || '';
    const displayName = data.displayName || sbSession?.user?.user_metadata?.display_name || userEmail.split('@')[0] || 'Pengguna';
    currentUser = {
      id: sbSession?.user?.id || 'cloud_user',
      username: displayName,
      email: userEmail
    };
    household = data.household || {
      id: '',
      inviteCode: '',
      members: [],
      transactions: [],
      budgets: {},
      savingsTarget: 0
    };
  }

  async function cloudFetchState() {
    return await sbAuthed('/rest/v1/rpc/get_my_state', { method: 'POST', body: '{}' });
  }

  async function cloudEnsureHousehold(displayName, inviteCode) {
    const data = await sbAuthed('/rest/v1/rpc/setup_household', {
      method: 'POST',
      body: JSON.stringify({
        p_display_name: displayName || '',
        p_invite_code: inviteCode || null
      })
    });
    applyCloudState(data);
  }

  // ---------- LOCAL STORAGE FALLBACK ----------
  function loadLocalStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { users: [], session: null };
      const parsed = JSON.parse(raw);
      return {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        session: parsed.session || null
      };
    } catch {
      return { users: [], session: null };
    }
  }

  function saveLocalStore() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(localStore));
  }

  function simpleHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16) + '_' + str.length;
  }

  function syncLocalUserToState(user) {
    currentUser = { id: user.id, username: user.username };
    household = {
      id: '',
      inviteCode: '',
      members: [{ username: user.username }],
      transactions: Array.isArray(user.transactions) ? user.transactions : [],
      budgets: user.budgets && typeof user.budgets === 'object' ? user.budgets : {},
      savingsTarget: Number(user.savingsTarget) || 0
    };
  }

  function getLocalUser() {
    if (!currentUser) return null;
    return localStore.users.find(u => u.id === currentUser.id) || null;
  }

  // ---------- SERVER API HELPER ----------
  async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Permintaan gagal.');
    return data;
  }

  async function detectMode() {
    if (hasCloudConfig) {
      mode = 'cloud';
      return;
    }
    if (location.protocol === 'file:') {
      mode = 'local';
      return;
    }
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 1600);
      const res = await fetch('/api/health', { signal: controller.signal });
      clearTimeout(t);
      if (res.ok) {
        const data = await res.json();
        mode = data && data.mode === 'server' ? 'server' : 'local';
      } else {
        mode = 'local';
      }
    } catch {
      mode = 'local';
    }
  }

  function updateModeUI() {
    const authBadge = document.getElementById('modeBadgeAuth');
    const appBadge = document.getElementById('modeBadgeApp');
    const authNote = document.getElementById('authNote');
    const inviteField = document.getElementById('inviteCodeField');
    const regEmailField = document.getElementById('regEmailField');
    const regEmail = document.getElementById('regEmail');
    const loginIdLabel = document.getElementById('loginIdLabel');
    const loginUsername = document.getElementById('loginUsername');
    const regNameLabel = document.getElementById('regNameLabel');
    const syncChip = document.getElementById('syncStatusChip');

    if (mode === 'cloud') {
      authBadge.textContent = 'Cloud 24 Jam Aktif · Beda Jaringan Tetap Privat';
      authBadge.className = 'mode-pill mode-server';
      appBadge.textContent = 'Cloud Privat 24/7';
      appBadge.className = 'mode-pill mode-server';
      authNote.textContent = 'Data disimpan privat di database cloud (Supabase RLS). Hanya akun dalam satu kode undangan yang bisa mengakses.';
      inviteField.classList.remove('hidden');
      regEmailField.classList.remove('hidden');
      regEmail.required = true;
      loginIdLabel.textContent = 'Email';
      loginUsername.type = 'email';
      loginUsername.placeholder = 'contoh: nama@email.com';
      regNameLabel.textContent = 'Nama panggilan';
      syncChip.textContent = 'Cloud 24/7 Aktif';
    } else if (mode === 'server') {
      authBadge.textContent = 'Server Privat Aktif · Sinkron Satu WiFi';
      authBadge.className = 'mode-pill mode-server';
      appBadge.textContent = 'Tersinkron Privat';
      appBadge.className = 'mode-pill mode-server';
      authNote.textContent = 'Data tersimpan privat di komputer ini dan sinkron dalam satu WiFi.';
      inviteField.classList.remove('hidden');
      regEmailField.classList.add('hidden');
      regEmail.required = false;
      loginIdLabel.textContent = 'Nama pengguna';
      loginUsername.type = 'text';
      loginUsername.placeholder = 'contoh: kadek';
      regNameLabel.textContent = 'Nama pengguna';
      syncChip.textContent = 'Sinkron Aktif';
    } else {
      authBadge.textContent = 'Mode Lokal Browser';
      authBadge.className = 'mode-pill mode-local';
      appBadge.textContent = 'Lokal';
      appBadge.className = 'mode-pill mode-local';
      authNote.textContent = 'Data disimpan di browser perangkat ini.';
      inviteField.classList.add('hidden');
      regEmailField.classList.add('hidden');
      regEmail.required = false;
      loginIdLabel.textContent = 'Nama pengguna';
      loginUsername.type = 'text';
      loginUsername.placeholder = 'contoh: kadek';
      regNameLabel.textContent = 'Nama pengguna';
      syncChip.textContent = 'Mode Lokal';
    }
  }

  // ---------- UTIL ----------
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatThousands(n) {
    const num = Math.abs(Math.round(Number(n) || 0));
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function formatRp(n) {
    const num = Math.round(Number(n) || 0);
    return (num < 0 ? '-Rp' : 'Rp') + formatThousands(num);
  }

  function parseMoney(raw) {
    const digits = String(raw ?? '').replace(/[^\d]/g, '');
    return digits ? Number(digits) : 0;
  }

  function setMoneyInput(el, value) {
    if (!el) return;
    const num = Math.floor(Number(value) || 0);
    el.value = num > 0 ? formatThousands(num) : '';
  }

  function initMoneyInputs() {
    document.querySelectorAll('input[data-money-input]').forEach(input => {
      input.addEventListener('input', () => {
        const digits = input.value.replace(/[^\d]/g, '');
        if (!digits) {
          input.value = '';
          return;
        }
        input.value = formatThousands(Number(digits));
      });
    });
  }

  // ---------- MINIMAL INLINE SVG ICONS ----------
  const ICON_PATHS = {
    income: '<path d="M17 7 7 17"/><path d="M17 17H7V7"/>',
    expense: '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>',
    saving: '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/>',
    balance: '<path d="M3 10h18"/><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="16" cy="14" r="1"/>',
    food: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
    shop: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
    car: '<path d="M14 16H9m10 0h3v-3.15a1 1 0 0 0-.84-.99L16 11l-2.7-3.6a1 1 0 0 0-.8-.4H5.24a2 2 0 0 0-1.8 1.1l-.8 1.63A6 6 0 0 0 2 12.42V16h2"/><circle cx="6.5" cy="16.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
    bill: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h4"/>',
    fun: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
    work: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>',
    health: '<path d="M11 2v20"/><path d="M2 11h20"/><circle cx="12" cy="12" r="9"/>',
    tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42Z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'
  };

  function iconSvg(name, cls = 'ui-icon') {
    const body = ICON_PATHS[name] || ICON_PATHS.tag;
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  }

  function categoryIconName(cat, type) {
    const s = String(cat || '').toLowerCase();
    if (/makan|minum|kopi|jajan|sarapan|kuliner|food/.test(s)) return 'food';
    if (/belanja|baju|skin|makeup|shop|pasar|grocer|mall/.test(s)) return 'shop';
    if (/transport|bensin|ojek|gojek|grab|parkir|tol|kereta|motor|mobil/.test(s)) return 'car';
    if (/tagihan|listrik|air|wifi|internet|pulsa|kuota|sewa|kos|cicil|bill/.test(s)) return 'bill';
    if (/hiburan|nonton|film|game|libur|wisata|jalan|fun/.test(s)) return 'fun';
    if (/gaji|bonus|thr|usaha|jualan|proyek|income|freelance/.test(s)) return 'work';
    if (/sehat|obat|dokter|rs|apotek|gym/.test(s)) return 'health';
    if (/tabung|nabung|invest|deposito|emas/.test(s) || type === 'saving') return 'saving';
    if (type === 'income') return 'income';
    return 'tag';
  }

  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function currentMonth() {
    return todayISO().slice(0, 7);
  }

  function shiftMonth(ym, offset) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + offset, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function monthLabel(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym;
    const [y, m] = ym.split('-').map(Number);
    const names = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    return `${names[m - 1]} ${y}`;
  }

  function monthShort(ym) {
    const [y, m] = ym.split('-').map(Number);
    const names = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
    return `${names[m - 1]} '${String(y).slice(2)}`;
  }

  function formatDate(iso) {
    if (!iso) return '-';
    const parts = iso.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
  }

  function daysLeftInMonth(ym) {
    const [y, m] = ym.split('-').map(Number);
    const totalDays = new Date(y, m, 0).getDate();
    const today = todayISO();
    if (ym === currentMonth()) {
      const dayNow = Number(today.slice(8, 10));
      return Math.max(1, totalDays - dayNow + 1);
    }
    return totalDays;
  }

  function typeBadge(t) {
    if (t === 'income') return `<span class="badge badge-income">${iconSvg('income', 'ui-icon ui-icon-sm')}Pemasukan</span>`;
    if (t === 'expense') return `<span class="badge badge-expense">${iconSvg('expense', 'ui-icon ui-icon-sm')}Pengeluaran</span>`;
    if (t === 'saving') return `<span class="badge badge-saving">${iconSvg('saving', 'ui-icon ui-icon-sm')}Tabungan</span>`;
    return '';
  }

  function amountClass(t) {
    return t === 'income' ? 'amount-income' : t === 'expense' ? 'amount-expense' : 'amount-saving';
  }

  function amountPrefix(t) {
    return t === 'income' ? '+' : t === 'expense' ? '-' : '•';
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // ---------- AUTH ----------
  const authView = document.getElementById('authView');
  const appView = document.getElementById('appView');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  const loginError = document.getElementById('loginError');
  const registerError = document.getElementById('registerError');
  const tabLogin = document.getElementById('tabLogin');
  const tabRegister = document.getElementById('tabRegister');

  function showAuth(tab) {
    const isLogin = tab === 'login';
    tabLogin.classList.toggle('active', isLogin);
    tabRegister.classList.toggle('active', !isLogin);
    tabLogin.setAttribute('aria-selected', String(isLogin));
    tabRegister.setAttribute('aria-selected', String(!isLogin));
    loginForm.classList.toggle('hidden', !isLogin);
    registerForm.classList.toggle('hidden', isLogin);
    loginError.textContent = '';
    registerError.textContent = '';
  }

  tabLogin.addEventListener('click', () => showAuth('login'));
  tabRegister.addEventListener('click', () => showAuth('register'));

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    registerError.textContent = '';
    const email = document.getElementById('regEmail').value.trim();
    const username = document.getElementById('regUsername').value.trim();
    const password = document.getElementById('regPassword').value;
    const password2 = document.getElementById('regPassword2').value;
    const inviteCode = document.getElementById('regInviteCode').value.trim().toUpperCase();

    if (mode === 'cloud' && !email) {
      registerError.textContent = 'Email wajib diisi.';
      return;
    }
    if (username.length < 3) {
      registerError.textContent = 'Nama pengguna minimal 3 karakter.';
      return;
    }
    if (password.length < 6) {
      registerError.textContent = 'Kata sandi minimal 6 karakter.';
      return;
    }
    if (password !== password2) {
      registerError.textContent = 'Konfirmasi kata sandi tidak sama.';
      return;
    }

    try {
      if (mode === 'cloud') {
        const res = await sbRequest('/auth/v1/signup', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            data: { display_name: username, invite_code: inviteCode }
          })
        }, false);

        if (!res.access_token) {
          registerForm.reset();
          showAuth('login');
          loginError.textContent = 'Akun dibuat! Cek email untuk konfirmasi lalu silakan masuk.';
          return;
        }

        saveSbSession({
          access_token: res.access_token,
          refresh_token: res.refresh_token,
          user: res.user
        });
        await cloudEnsureHousehold(username, inviteCode);
      } else if (mode === 'server') {
        const res = await api('/api/register', {
          method: 'POST',
          body: JSON.stringify({ username, password, inviteCode })
        });
        token = res.token;
        localStorage.setItem(TOKEN_KEY, token);
        currentUser = res.user;
        household = res.household;
      } else {
        if (localStore.users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
          registerError.textContent = 'Nama pengguna sudah dipakai. Pilih nama lain.';
          return;
        }
        const user = {
          id: uid(),
          username,
          passHash: simpleHash(password),
          transactions: [],
          budgets: {},
          savingsTarget: 0
        };
        localStore.users.push(user);
        localStore.session = { userId: user.id };
        saveLocalStore();
        syncLocalUserToState(user);
      }
      registerForm.reset();
      enterApp();
      showToast('Akun berhasil dibuat. Selamat datang!');
    } catch (err) {
      registerError.textContent = err.message;
    }
  });

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginError.textContent = '';
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;

    try {
      if (mode === 'cloud') {
        const res = await sbRequest('/auth/v1/token?grant_type=password', {
          method: 'POST',
          body: JSON.stringify({ email: username, password })
        }, false);
        saveSbSession({
          access_token: res.access_token,
          refresh_token: res.refresh_token,
          user: res.user
        });
        const state = await cloudFetchState();
        if (!state.household) {
          const meta = res.user?.user_metadata || {};
          await cloudEnsureHousehold(meta.display_name || username.split('@')[0], meta.invite_code || '');
        } else {
          applyCloudState(state);
        }
      } else if (mode === 'server') {
        const res = await api('/api/login', {
          method: 'POST',
          body: JSON.stringify({ username, password })
        });
        token = res.token;
        localStorage.setItem(TOKEN_KEY, token);
        currentUser = res.user;
        household = res.household;
      } else {
        const user = localStore.users.find(u => u.username.toLowerCase() === username.toLowerCase());
        if (!user || user.passHash !== simpleHash(password)) {
          loginError.textContent = 'Nama pengguna atau kata sandi salah.';
          return;
        }
        localStore.session = { userId: user.id };
        saveLocalStore();
        syncLocalUserToState(user);
      }
      loginForm.reset();
      enterApp();
    } catch (err) {
      loginError.textContent = err.message;
    }
  });

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    if (mode === 'cloud') {
      if (sbSession?.access_token) {
        try { await sbAuthed('/auth/v1/logout', { method: 'POST' }); } catch {}
      }
      saveSbSession(null);
    } else if (mode === 'server' && token) {
      try { await api('/api/logout', { method: 'POST' }); } catch {}
      token = '';
      localStorage.removeItem(TOKEN_KEY);
    } else {
      localStore.session = null;
      saveLocalStore();
    }
    currentUser = null;
    appView.classList.add('hidden');
    authView.classList.remove('hidden');
    showAuth('login');
  });

  function enterApp() {
    authView.classList.add('hidden');
    appView.classList.remove('hidden');
    document.getElementById('greeting').textContent = `Halo, ${currentUser.username}`;
    const mp = document.getElementById('monthPicker');
    if (!mp.value) mp.value = currentMonth();
    selectedMonth = mp.value || currentMonth();
    showPage('dashboard');
  }

  // ---------- NAVIGATION ----------
  const navItems = Array.from(document.querySelectorAll('.nav-item[data-page]'));
  navItems.forEach(btn => btn.addEventListener('click', () => showPage(btn.dataset.page)));
  document.querySelectorAll('[data-goto]').forEach(btn => {
    btn.addEventListener('click', () => showPage(btn.dataset.goto));
  });

  function showPage(page) {
    navItems.forEach(btn => btn.classList.toggle('active', btn.dataset.page === page));
    document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
    const target = document.getElementById('page-' + page);
    if (target) target.classList.remove('hidden');
    ['txError', 'budgetError', 'savingsError'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = '';
    });
    render();
    if (page === 'album') renderAlbumGrid();
  }

  const monthPicker = document.getElementById('monthPicker');
  monthPicker.value = currentMonth();
  monthPicker.addEventListener('change', () => {
    selectedMonth = monthPicker.value || currentMonth();
    render();
  });

  // ---------- CALCULATIONS ----------
  function getMonthTx(ym) {
    return household.transactions.filter(t => t.date && t.date.slice(0, 7) === ym);
  }

  function calcTotals(txs) {
    let income = 0, expense = 0, saving = 0;
    for (const t of txs) {
      const amt = Number(t.amount) || 0;
      if (t.type === 'income') income += amt;
      else if (t.type === 'expense') expense += amt;
      else if (t.type === 'saving') saving += amt;
    }
    return { income, expense, saving, balance: income - expense };
  }

  function calcAllTimeSaving() {
    return household.transactions
      .filter(t => t.type === 'saving')
      .reduce((s, t) => s + (Number(t.amount) || 0), 0);
  }

  // ---------- RENDER ----------
  function render() {
    if (!currentUser) return;
    const monthTx = getMonthTx(selectedMonth);
    const totals = calcTotals(monthTx);
    const allSaving = calcAllTimeSaving();
    const budgetLimit = Number(household.budgets[selectedMonth]) || 0;
    const savingsTarget = Number(household.savingsTarget) || 0;

    renderDashboard(monthTx, totals, allSaving, budgetLimit, savingsTarget);
    renderTransactions(monthTx, totals);
    renderBudget(totals, budgetLimit);
    renderSavings(totals, allSaving, savingsTarget);
    renderPartner();
    renderGame();
    renderCalendar();
  }

  // ---------- CALENDAR HARI PENTING INDONESIA ----------
  const calendarEvents = [
    ['2026-01-01', 'Tahun Baru Masehi', 'Hari libur nasional'],
    ['2026-01-16', 'Isra Mikraj Nabi Muhammad SAW', 'Hari raya keagamaan'],
    ['2026-02-17', 'Tahun Baru Imlek 2577 Kongzili', 'Hari raya keagamaan'],
    ['2026-03-19', 'Hari Suci Nyepi Tahun Baru Saka 1948', 'Hari raya keagamaan'],
    ['2026-04-03', 'Wafat Yesus Kristus', 'Hari libur nasional'],
    ['2026-04-05', 'Paskah', 'Hari raya keagamaan'],
    ['2026-05-01', 'Hari Buruh Internasional', 'Hari besar nasional'],
    ['2026-05-14', 'Kenaikan Yesus Kristus', 'Hari libur nasional'],
    ['2026-05-27', 'Idul Adha 1447 H', 'Hari raya keagamaan'],
    ['2026-05-31', 'Hari Raya Waisak 2570 BE', 'Hari raya keagamaan'],
    ['2026-06-01', 'Hari Lahir Pancasila', 'Hari besar nasional'],
    ['2026-06-16', 'Tahun Baru Islam 1448 H', 'Hari raya keagamaan'],
    ['2026-08-17', 'Hari Kemerdekaan Republik Indonesia', 'Hari besar nasional'],
    ['2026-08-25', 'Maulid Nabi Muhammad SAW', 'Hari raya keagamaan'],
    ['2026-12-25', 'Hari Raya Natal', 'Hari libur nasional'],
    ['2026-12-31', 'Malam Tahun Baru', 'Hari besar umum'],
    ['2027-01-01', 'Tahun Baru Masehi', 'Hari libur nasional'],
    ['2027-02-06', 'Tahun Baru Imlek 2578 Kongzili', 'Hari raya keagamaan'],
    ['2027-03-09', 'Hari Suci Nyepi Tahun Baru Saka 1949', 'Hari raya keagamaan'],
    ['2027-03-26', 'Wafat Yesus Kristus', 'Hari libur nasional'],
    ['2027-03-28', 'Paskah', 'Hari raya keagamaan'],
    ['2027-05-01', 'Hari Buruh Internasional', 'Hari besar nasional'],
    ['2027-05-06', 'Kenaikan Yesus Kristus', 'Hari libur nasional'],
    ['2027-05-17', 'Idul Adha 1448 H', 'Hari raya keagamaan'],
    ['2027-05-20', 'Hari Raya Waisak 2571 BE', 'Hari raya keagamaan'],
    ['2027-06-01', 'Hari Lahir Pancasila', 'Hari besar nasional'],
    ['2027-08-17', 'Hari Kemerdekaan Republik Indonesia', 'Hari besar nasional'],
    ['2027-12-25', 'Hari Raya Natal', 'Hari libur nasional']
  ];
  const recurringEvents = [
    ['02-09', 'Hari Pers Nasional', 'Hari besar nasional'],
    ['03-08', 'Hari Perempuan Internasional', 'Hari besar internasional'],
    ['03-22', 'Hari Air Sedunia', 'Hari besar internasional'],
    ['04-21', 'Hari Kartini', 'Hari besar nasional'],
    ['04-22', 'Hari Bumi', 'Hari besar internasional'],
    ['05-20', 'Hari Kebangkitan Nasional', 'Hari besar nasional'],
    ['05-21', 'Hari Reformasi', 'Hari besar nasional'],
    ['06-05', 'Hari Lingkungan Hidup Sedunia', 'Hari besar internasional'],
    ['07-23', 'Hari Anak Nasional', 'Hari besar nasional'],
    ['08-12', 'Hari Pemuda Internasional', 'Hari besar internasional'],
    ['09-09', 'Hari Olahraga Nasional', 'Hari besar nasional'],
    ['09-30', 'Peringatan G30S/PKI', 'Hari peringatan nasional'],
    ['10-01', 'Hari Kesaktian Pancasila', 'Hari peringatan nasional'],
    ['10-02', 'Hari Batik Nasional', 'Hari besar nasional'],
    ['10-05', 'Hari Tentara Nasional Indonesia', 'Hari besar nasional'],
    ['10-28', 'Hari Sumpah Pemuda', 'Hari besar nasional'],
    ['11-10', 'Hari Pahlawan', 'Hari besar nasional'],
    ['11-12', 'Hari Kesehatan Nasional', 'Hari besar nasional'],
    ['11-25', 'Hari Guru Nasional', 'Hari besar nasional'],
    ['12-10', 'Hari Hak Asasi Manusia', 'Hari besar internasional'],
    ['12-22', 'Hari Ibu', 'Hari besar nasional']
  ];

  function renderCalendar() {
    const list = document.getElementById('calendarList');
    const label = document.getElementById('calendarMonthLabel');
    if (!list || !label) return;
    const yearMonth = selectedMonth || currentMonth();
    const year = yearMonth.slice(0, 4);
    const items = calendarEvents
      .filter(item => item[0].startsWith(yearMonth))
      .concat(recurringEvents.map(item => [`${year}-${item[0]}`, item[1], item[2]]).filter(item => item[0].startsWith(yearMonth)))
      .sort((a, b) => a[0].localeCompare(b[0]));
    label.innerHTML = '<span class="section-index">06</span>Agenda · ' + escapeHtml(monthLabel(yearMonth));
    list.innerHTML = items.length ? items.map(item => {
      const date = new Date(`${item[0]}T00:00:00`);
      const day = date.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric' });
      const typeClass = item[2].includes('libur') || item[2].includes('raya') ? 'calendar-tag holiday' : 'calendar-tag';
      return `<article class="calendar-event"><div class="calendar-date">${day}</div><div class="calendar-event-main"><strong>${item[1]}</strong><span class="${typeClass}">${item[2]}</span></div></article>`;
    }).join('') : '<div class="calendar-empty">Belum ada agenda tercatat untuk bulan ini.</div>';
  }

  function renderDashboard(monthTx, totals, allSaving, budgetLimit, savingsTarget) {
    document.getElementById('heroMonthLabel').innerHTML = '<span class="section-index">01</span>Ringkasan · ' + escapeHtml(monthLabel(selectedMonth));
    document.getElementById('statIncome').textContent = formatRp(totals.income);
    document.getElementById('statExpense').textContent = formatRp(totals.expense);
    document.getElementById('statBalance').textContent = formatRp(totals.balance);
    document.getElementById('statSaving').textContent = formatRp(totals.saving);

    // Update 3D chart with latest data (lazy-loaded, may not be ready yet)
    if (_chartState.updateData) {
      try { _chartState.updateData(totals.income, totals.expense, totals.saving); } catch {}
    }

    const heroSub = document.getElementById('heroStatusText');
    if (totals.income === 0 && totals.expense === 0 && totals.saving === 0) {
      heroSub.textContent = 'Belum ada catatan bulan ini. Mulai catat pemasukan atau pengeluaran pertama.';
    } else if (totals.balance < 0) {
      heroSub.textContent = `Perhatian: pengeluaran bulan ini lebih besar ${formatRp(Math.abs(totals.balance))} dari pemasukan.`;
    } else {
      heroSub.textContent = `Sisa uang bulan ini ${formatRp(totals.balance)}. Terus jaga ritme hemat ya.`;
    }

    const alertEl = document.getElementById('budgetAlert');
    alertEl.className = 'alert hidden';
    alertEl.innerHTML = '';
    if (budgetLimit > 0) {
      const ratio = totals.expense / budgetLimit;
      if (totals.expense > budgetLimit) {
        alertEl.className = 'alert alert-danger';
        alertEl.innerHTML = `<strong>Pengingat boros:</strong> Pengeluaran ${escapeHtml(monthLabel(selectedMonth))} melewati batas sebesar <strong>${formatRp(totals.expense - budgetLimit)}</strong>. Tahan jajan dulu ya.`;
      } else if (ratio >= 0.8) {
        alertEl.className = 'alert alert-warning';
        alertEl.innerHTML = `<strong>Hampir mencapai batas:</strong> Sudah terpakai <strong>${Math.round(ratio * 100)}%</strong>. Sisa jatah pengeluaran <strong>${formatRp(budgetLimit - totals.expense)}</strong>.`;
      }
    }

    const compareEl = document.getElementById('monthlyCompareChart');
    const maxVal = Math.max(totals.income, totals.expense, totals.saving, 1);
    document.getElementById('compareChip').textContent = monthShort(selectedMonth);
    compareEl.innerHTML = [
      { label: 'Pemasukan', val: totals.income, cls: 'income', icon: 'income' },
      { label: 'Pengeluaran', val: totals.expense, cls: 'expense', icon: 'expense' },
      { label: 'Tabungan', val: totals.saving, cls: 'saving', icon: 'saving' }
    ].map(item => `
      <div class="compare-row">
        <div class="compare-top">
          <span class="cell-icon-wrap">${iconSvg(item.icon, 'ui-icon ui-icon-sm')}${item.label}</span>
          <span class="${item.cls}">${formatRp(item.val)}</span>
        </div>
        <div class="compare-track">
          <div class="compare-bar ${item.cls}" style="width:${(item.val / maxVal) * 100}%"></div>
        </div>
      </div>`).join('');

    const catMap = {};
    for (const t of monthTx) {
      if (t.type !== 'expense') continue;
      const key = (t.category || 'Lainnya').trim();
      catMap[key] = (catMap[key] || 0) + (Number(t.amount) || 0);
    }
    const cats = Object.entries(catMap).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const catEl = document.getElementById('categoryBreakdown');
    if (cats.length === 0) {
      catEl.innerHTML = '<p class="muted">Belum ada pengeluaran bulan ini.</p>';
    } else {
      const totalExp = Math.max(totals.expense, 1);
      catEl.innerHTML = cats.map(([name, val]) => {
        const pct = Math.round((val / totalExp) * 100);
        return `
          <div class="cat-row">
            <div class="cat-top">
              <span class="cat-name cell-icon-wrap">${iconSvg(categoryIconName(name, 'expense'), 'ui-icon ui-icon-sm')}${escapeHtml(name)}</span>
              <span class="cat-amt">${formatRp(val)} (${pct}%)</span>
            </div>
            <div class="cat-track"><div class="cat-fill" style="width:${pct}%"></div></div>
          </div>`;
      }).join('');
    }

    const months = [];
    for (let i = -5; i <= 0; i++) {
      const ym = shiftMonth(selectedMonth, i);
      months.push({ ym, ...calcTotals(getMonthTx(ym)) });
    }
    const trendMax = Math.max(...months.flatMap(m => [m.income, m.expense, m.saving]), 1);
    document.getElementById('trendChart').innerHTML = months.map(m => {
      const hInc = m.income > 0 ? Math.max(6, (m.income / trendMax) * 100) : 0;
      const hExp = m.expense > 0 ? Math.max(6, (m.expense / trendMax) * 100) : 0;
      const hSav = m.saving > 0 ? Math.max(6, (m.saving / trendMax) * 100) : 0;
      const title = `${monthLabel(m.ym)} | Masuk: ${formatRp(m.income)} | Keluar: ${formatRp(m.expense)} | Tabungan: ${formatRp(m.saving)}`;
      return `
        <div class="trend-col" title="${escapeHtml(title)}">
          <div class="trend-bars">
            <div class="tbar income" style="height:${hInc}%"></div>
            <div class="tbar expense" style="height:${hExp}%"></div>
            <div class="tbar saving" style="height:${hSav}%"></div>
          </div>
          <span class="trend-label">${monthShort(m.ym)}</span>
        </div>`;
    }).join('');

    const budgetSummary = document.getElementById('budgetSummary');
    budgetSummary.innerHTML = budgetLimit > 0
      ? buildBudgetBar(totals.expense, budgetLimit)
      : `<p class="muted">Belum ada batas pengeluaran untuk ${escapeHtml(monthLabel(selectedMonth))}.</p>`;

    const savingsSummary = document.getElementById('savingsSummary');
    if (savingsTarget > 0) {
      const pct = Math.min(100, (allSaving / savingsTarget) * 100);
      const rem = Math.max(0, savingsTarget - allSaving);
      savingsSummary.innerHTML = `
        <div class="budget-meta" style="margin-top:0">
          <strong>${formatRp(allSaving)}</strong> dari target <strong>${formatRp(savingsTarget)}</strong>
          <div>${allSaving >= savingsTarget ? 'Target tercapai!' : `Sisa ${formatRp(rem)} lagi.`}</div>
        </div>
        <div class="budget-bar-wrap">
          <div class="budget-bar-labels"><span>Progres</span><strong>${pct.toFixed(0)}%</strong></div>
          <div class="budget-track"><div class="budget-fill" style="width:${pct}%"></div></div>
        </div>`;
    } else {
      savingsSummary.innerHTML = '<p class="muted">Belum ada target tabungan. Atur target supaya progres terlihat.</p>';
    }

    const recent = [...monthTx]
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, 6);
    const recentBody = document.getElementById('recentTransactions');
    recentBody.innerHTML = recent.length === 0
      ? '<tr><td colspan="6" class="empty">Belum ada catatan bulan ini.</td></tr>'
      : recent.map(t => `
        <tr>
          <td><span class="cell-icon-wrap">${iconSvg('calendar', 'ui-icon ui-icon-sm')}${escapeHtml(formatDate(t.date))}</span></td>
          <td>${typeBadge(t.type)}</td>
          <td><span class="cell-icon-wrap">${iconSvg(categoryIconName(t.category, t.type), 'ui-icon ui-icon-sm')}${escapeHtml(t.category || '-')}</span></td>
          <td>${escapeHtml(t.note || '-')}</td>
          <td><span class="badge badge-user">${iconSvg('user', 'ui-icon ui-icon-sm')}${escapeHtml(t.addedBy || currentUser.username)}</span></td>
          <td class="right ${amountClass(t.type)}">${amountPrefix(t.type)} ${formatRp(t.amount)}</td>
        </tr>`).join('');
  }

  function buildBudgetBar(expense, limit) {
    const pctRaw = limit > 0 ? (expense / limit) * 100 : 0;
    const pct = Math.min(100, pctRaw);
    const remaining = limit - expense;
    const fillClass = pctRaw >= 100 ? 'danger' : pctRaw >= 80 ? 'warn' : '';
    return `
      <div class="budget-bar-wrap" style="margin-top:0">
        <div class="budget-bar-labels">
          <span>Terpakai: <strong>${formatRp(expense)}</strong></span>
          <span>Batas: <strong>${formatRp(limit)}</strong></span>
        </div>
        <div class="budget-track"><div class="budget-fill ${fillClass}" style="width:${pct}%"></div></div>
        <div class="budget-bar-labels" style="margin-top:8px;margin-bottom:0">
          <span>${pctRaw.toFixed(0)}% dari batas</span>
          <span>${remaining >= 0 ? 'Sisa ' + formatRp(remaining) : 'Lewat ' + formatRp(Math.abs(remaining))}</span>
        </div>
      </div>`;
  }

  function renderTransactions(monthTx, totals) {
    document.getElementById('txSumIncome').textContent = formatRp(totals.income);
    document.getElementById('txSumExpense').textContent = formatRp(totals.expense);
    document.getElementById('txSumSaving').textContent = formatRp(totals.saving);
    document.getElementById('txSumBalance').textContent = formatRp(totals.balance);

    const filter = document.getElementById('txFilter').value;
    const q = document.getElementById('txSearch').value.trim().toLowerCase();
    let list = [...monthTx].sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
    if (filter !== 'all') list = list.filter(t => t.type === filter);
    if (q) {
      list = list.filter(t =>
        (t.category || '').toLowerCase().includes(q) ||
        (t.note || '').toLowerCase().includes(q) ||
        (t.addedBy || '').toLowerCase().includes(q)
      );
    }

    const tbody = document.getElementById('txTableBody');
    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty">Tidak ada catatan yang cocok.</td></tr>';
      return;
    }
    tbody.innerHTML = list.map(t => {
        const thumb = t.photoData
          ? `<img src="${t.photoData[0]}" alt="Bukti" class="tx-thumb">`
          : '';
        return `<tr>
          <td><span class="cell-icon-wrap">${iconSvg('calendar', 'ui-icon ui-icon-sm')}${escapeHtml(formatDate(t.date))}</span></td>
          <td>${typeBadge(t.type)}</td>
          <td><span class="cell-icon-wrap">${iconSvg(categoryIconName(t.category, t.type), 'ui-icon ui-icon-sm')}${escapeHtml(t.category || '-')}</span></td>
          <td>${escapeHtml(t.note || '-')}${thumb}</td>
          <td><span class="badge badge-user">${iconSvg('user', 'ui-icon ui-icon-sm')}${escapeHtml(t.addedBy || currentUser.username)}</span></td>
          <td class="right ${amountClass(t.type)}">${amountPrefix(t.type)} ${formatRp(t.amount)}</td>
          <td class="right"><button type="button" class="icon-btn cell-icon-wrap" data-del="${escapeHtml(t.id)}" title="Hapus catatan">${iconSvg('trash', 'ui-icon ui-icon-sm')}Hapus</button></td>
        </tr>`;
      }).join('');

    tbody.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', () => deleteTransaction(btn.getAttribute('data-del')));
    });
  }

  function renderBudget(totals, budgetLimit) {
    const detail = document.getElementById('budgetDetail');
    const input = document.getElementById('budgetLimit');
    if (budgetLimit > 0) {
      const rem = budgetLimit - totals.expense;
      const days = daysLeftInMonth(selectedMonth);
      const perDay = rem > 0 ? Math.floor(rem / days) : 0;
      const status = rem < 0
        ? `<p class="budget-meta" style="color:var(--danger)"><strong>Status:</strong> Lewat batas ${formatRp(Math.abs(rem))}.</p>`
        : totals.expense / budgetLimit >= 0.8
          ? '<p class="budget-meta" style="color:var(--warn)"><strong>Status:</strong> Hampir mencapai batas. Hati-hati ya.</p>'
          : '<p class="budget-meta" style="color:var(--income)"><strong>Status:</strong> Masih aman.</p>';
      const daily = rem > 0
        ? `<div class="daily-box">Rata-rata jatah aman per hari untuk ${days} hari tersisa: <strong>${formatRp(perDay)}/hari</strong>.</div>`
        : '';
      detail.innerHTML = buildBudgetBar(totals.expense, budgetLimit) + status + daily;
      setMoneyInput(input, budgetLimit);
    } else {
      detail.innerHTML = `<p class="muted">Belum ada batas pengeluaran untuk ${escapeHtml(monthLabel(selectedMonth))}.</p>`;
      input.value = '';
    }
  }

  function renderSavings(totals, allSaving, savingsTarget) {
    document.getElementById('savingThisMonth').textContent = formatRp(totals.saving);
    document.getElementById('savingAllTime').textContent = formatRp(allSaving);
    document.getElementById('savingPotential').textContent = formatRp(Math.max(0, totals.balance));

    const detail = document.getElementById('savingsDetail');
    const input = document.getElementById('savingsTarget');
    if (savingsTarget > 0) {
      const pct = Math.min(100, (allSaving / savingsTarget) * 100);
      const rem = Math.max(0, savingsTarget - allSaving);
      detail.innerHTML = `
        <div class="budget-meta" style="margin-top:0">
          Target: <strong>${formatRp(savingsTarget)}</strong> · Terkumpul: <strong class="saving">${formatRp(allSaving)}</strong>
        </div>
        <div class="budget-bar-wrap">
          <div class="budget-bar-labels"><span>Progres</span><strong>${pct.toFixed(0)}%</strong></div>
          <div class="budget-track"><div class="budget-fill" style="width:${pct}%"></div></div>
        </div>
        <p class="budget-meta">${allSaving >= savingsTarget ? '<strong>Target tercapai!</strong>' : `Kurang <strong>${formatRp(rem)}</strong> lagi.`}</p>`;
      setMoneyInput(input, savingsTarget);
    } else {
      detail.innerHTML = '<p class="muted">Belum ada target tabungan.</p>';
      input.value = '';
    }

    const history = household.transactions
      .filter(t => t.type === 'saving')
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
    const histBody = document.getElementById('savingHistoryBody');
    histBody.innerHTML = history.length === 0
      ? '<tr><td colspan="5" class="empty">Belum ada setoran tabungan.</td></tr>'
      : history.map(t => `
        <tr>
          <td><span class="cell-icon-wrap">${iconSvg('calendar', 'ui-icon ui-icon-sm')}${escapeHtml(formatDate(t.date))}</span></td>
          <td><span class="cell-icon-wrap">${iconSvg(categoryIconName(t.category, 'saving'), 'ui-icon ui-icon-sm')}${escapeHtml(t.category || 'Tabungan')}</span></td>
          <td>${escapeHtml(t.note || '-')}</td>
          <td><span class="badge badge-user">${iconSvg('user', 'ui-icon ui-icon-sm')}${escapeHtml(t.addedBy || currentUser.username)}</span></td>
          <td class="right amount-saving">${formatRp(t.amount)}</td>
        </tr>`).join('');
  }

  function renderPartner() {
    const box = document.getElementById('inviteBox');
    const wrap = document.getElementById('memberListWrap');
    const list = document.getElementById('memberList');

    if ((mode === 'server' || mode === 'cloud') && household.inviteCode) {
      box.innerHTML = `
        <p class="muted" style="margin:0">Berikan kode ini ke pasangan saat mendaftar di halaman <strong>Daftar</strong>:</p>
        <div class="invite-code-card">
          <span class="invite-code">${escapeHtml(household.inviteCode)}</span>
          <button type="button" class="btn btn-soft" id="copyCodeBtn">${iconSvg('copy', 'ui-icon ui-icon-sm')}Salin Kode</button>
        </div>
        <p class="field-help">Tautan aplikasi ini: <code>${escapeHtml(location.origin)}</code></p>`;
      document.getElementById('copyCodeBtn').addEventListener('click', () => {
        navigator.clipboard?.writeText(household.inviteCode).then(
          () => showToast('Kode undangan disalin.'),
          () => showToast('Salin manual kode: ' + household.inviteCode)
        );
      });
      wrap.classList.remove('hidden');
      list.innerHTML = (household.members || [])
        .map(m => `<li class="member-pill cell-icon-wrap">${iconSvg('user', 'ui-icon ui-icon-sm')}${escapeHtml(m.username)}</li>`)
        .join('');
    } else {
      box.innerHTML = '<p class="muted" style="margin:0">Saat ini Anda di mode lokal. Isi <code>config.js</code> untuk akses online 24 jam beda jaringan.</p>';
      wrap.classList.add('hidden');
    }
  }

  // ---------- GAME 2048 ----------
  const GAME_SIZE = 4;
  const GAME_BEST_KEY = 'uangkita_2048_best_v1';
  let gameGrid = [];
  let gameScore = 0;
  let gameBest = (() => { try { return Number(localStorage.getItem(GAME_BEST_KEY)) || 0; } catch { return 0; } })();
  let gameWon = false;
  let gameOver = false;
  let gameMerged = [];
  let gameFresh = [];
  let gameStarted = false;

  function gameEmptyGrid() {
    return Array.from({ length: GAME_SIZE }, () => Array(GAME_SIZE).fill(0));
  }
  function gameAddTile() {
    const empty = [];
    for (let r = 0; r < GAME_SIZE; r++) for (let c = 0; c < GAME_SIZE; c++) if (!gameGrid[r][c]) empty.push([r, c]);
    if (!empty.length) return;
    const [r, c] = empty[Math.floor(Math.random() * empty.length)];
    gameGrid[r][c] = Math.random() < 0.9 ? 2 : 4;
    gameFresh.push(r + '-' + c);
  }
  function gameStart() {
    gameGrid = gameEmptyGrid();
    gameScore = 0; gameWon = false; gameOver = false; gameMerged = []; gameFresh = [];
    gameAddTile(); gameAddTile();
    gameStarted = true;
  }
  function gameCanMove() {
    for (let r = 0; r < GAME_SIZE; r++) for (let c = 0; c < GAME_SIZE; c++) {
      const v = gameGrid[r][c];
      if (!v) return true;
      if (c + 1 < GAME_SIZE && gameGrid[r][c + 1] === v) return true;
      if (r + 1 < GAME_SIZE && gameGrid[r + 1][c] === v) return true;
    }
    return false;
  }
  function gameMove(dir) {
    if (gameOver || !gameStarted) return;
    const before = JSON.stringify(gameGrid);
    let gained = 0;
    gameMerged = []; gameFresh = [];
    const line = (arr) => {
      const nums = arr.filter(Boolean);
      const out = [];
      for (let i = 0; i < nums.length; i++) {
        if (i + 1 < nums.length && nums[i] === nums[i + 1]) {
          const merged = nums[i] * 2;
          out.push(merged); gained += merged;
          if (merged === 2048) gameWon = true;
          i++;
        } else out.push(nums[i]);
      }
      while (out.length < GAME_SIZE) out.push(0);
      return out;
    };
    if (dir === 'left' || dir === 'right') {
      for (let r = 0; r < GAME_SIZE; r++) {
        let row = gameGrid[r].slice();
        if (dir === 'right') row.reverse();
        const mergedRow = line(row);
        if (dir === 'right') mergedRow.reverse();
        gameGrid[r] = mergedRow;
      }
    } else {
      for (let c = 0; c < GAME_SIZE; c++) {
        let col = [gameGrid[0][c], gameGrid[1][c], gameGrid[2][c], gameGrid[3][c]];
        if (dir === 'down') col.reverse();
        const mergedCol = line(col);
        if (dir === 'down') mergedCol.reverse();
        for (let r = 0; r < GAME_SIZE; r++) gameGrid[r][c] = mergedCol[r];
      }
    }
    if (JSON.stringify(gameGrid) !== before) {
      gameAddTile();
      gameScore += gained;
      if (gameScore > gameBest) { gameBest = gameScore; try { localStorage.setItem(GAME_BEST_KEY, String(gameBest)); } catch {} }
      if (!gameCanMove()) gameOver = true;
      renderGame();
    }
  }
  function renderGame() {
    const board = document.getElementById('gameBoard');
    if (!board) return;
    if (!gameStarted) { gameGrid = gameEmptyGrid(); gameAddTile(); gameAddTile(); gameStarted = true; }
    board.style.gridTemplateColumns = 'repeat(' + GAME_SIZE + ', 1fr)';
    board.style.gridTemplateRows = 'repeat(' + GAME_SIZE + ', 1fr)';
    let html = '';
    for (let r = 0; r < GAME_SIZE; r++) for (let c = 0; c < GAME_SIZE; c++) {
      const v = gameGrid[r][c];
      const cls = v ? 'game-cell' + (gameFresh.includes(r + '-' + c) ? ' new' : '') : 'game-cell empty';
      html += '<div class="' + cls + '"' + (v ? ' data-v="' + v + '"' : '') + '>' + (v || '') + '</div>';
    }
    board.innerHTML = html;
    const scoreEl = document.getElementById('gameScore');
    const bestEl = document.getElementById('gameBest');
    if (scoreEl) scoreEl.textContent = gameScore;
    if (bestEl) bestEl.textContent = gameBest;
    const over = document.getElementById('gameOver');
    const overTitle = document.getElementById('gameOverTitle');
    const overText = document.getElementById('gameOverText');
    const keep = document.getElementById('gameContinue');
    if (over) {
      if (gameWon || gameOver) {
        over.className = gameWon ? 'game-over win' : 'game-over';
        over.classList.remove('hidden');
        if (overTitle) overTitle.textContent = gameWon ? '2048 tercapai!' : 'Game Over';
        if (overText) overText.textContent = gameWon ? 'Keren. Lanjut main atau mulai ulang?' : 'Skor kamu ' + gameScore + '. Coba lagi, pasti bisa lebih tinggi.';
        if (keep) keep.classList.toggle('hidden', !gameWon || gameOver);
      } else {
        over.classList.add('hidden');
        if (keep) keep.classList.add('hidden');
      }
    }
  }
  function initGame2048() {
    const board = document.getElementById('gameBoard');
    if (!board) return;
    gameStart();
    renderGame();
    const restart = document.getElementById('gameRestart');
    if (restart) restart.addEventListener('click', () => { gameStart(); renderGame(); });
    const again = document.getElementById('gameAgain');
    if (again) again.addEventListener('click', () => { gameStart(); renderGame(); });
    const keep = document.getElementById('gameContinue');
    if (keep) keep.addEventListener('click', () => { gameWon = false; renderGame(); });
    const overlayAgain = document.getElementById('gameAgainOverlay');
    if (overlayAgain) overlayAgain.addEventListener('click', () => { gameStart(); renderGame(); });
    document.addEventListener('keydown', (e) => {
      if (document.getElementById('page-game').classList.contains('hidden')) return;
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      const map = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', a: 'left', d: 'right', w: 'up', s: 'down' };
      const dir = map[e.key] || map[e.key.toLowerCase()];
      if (!dir) return;
      e.preventDefault();
      gameMove(dir);
    }, { passive: false });
    document.querySelectorAll('[data-game-dir]').forEach(btn => {
      btn.addEventListener('click', () => gameMove(btn.dataset.gameDir));
    });
    let touchX = 0, touchY = 0;
    board.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0]; touchX = t.clientX; touchY = t.clientY;
    }, { passive: true });
    board.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0];
      const dx = t.clientX - touchX, dy = t.clientY - touchY;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
      gameMove(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
    }, { passive: true });
  }

  // ---------- ACTIONS ----------
  const txForm = document.getElementById('txForm');
  const txDate = document.getElementById('txDate');
  txDate.value = todayISO();

  document.getElementById('txType').addEventListener('change', (e) => {
    const cat = document.getElementById('txCategory');
    if (e.target.value === 'saving' && !cat.value.trim()) cat.value = 'Tabungan';
  });

    // ---------- PHOTO PREVIEW & COMPRESS ----------
    const _PHOTO_MAX_W = 1024;
    const _PHOTO_QUAL = 0.7;

    function readAndCompressFiles(files) {
      return Promise.all(Array.from(files).map(f => new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = e => {
          const img = new Image();
          img.onload = () => {
            const c = document.createElement('canvas');
            let w = img.width, h = img.height;
            if (w > _PHOTO_MAX_W) { h = Math.round(h * _PHOTO_MAX_W / w); w = _PHOTO_MAX_W; }
            c.width = w; c.height = h;
            c.getContext('2d').drawImage(img, 0, 0, w, h);
            resolve(c.toDataURL('image/jpeg', _PHOTO_QUAL));
          };
          img.src = e.target.result;
        };
        reader.readAsDataURL(f);
      })));
    }

    document.getElementById('txPhoto').addEventListener('change', async (e) => {
      const preview = document.getElementById('txPhotoPreview');
      preview.innerHTML = '';
      if (!e.target.files?.length) return;
      const thumbs = await readAndCompressFiles(e.target.files);
      thumbs.forEach(src => {
        const img = document.createElement('img');
        img.src = src;
        preview.appendChild(img);
      });
    });

  txForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('txError');
    err.textContent = '';

    // Compress attached photos
    const photoFiles = document.getElementById('txPhoto').files;
    let photoData = null;
    if (photoFiles?.length) {
      try { photoData = await readAndCompressFiles(photoFiles); } catch { photoData = null; }
    }

    const payload = {
      type: document.getElementById('txType').value,
      amount: Math.floor(parseMoney(document.getElementById('txAmount').value)),
      category: document.getElementById('txCategory').value.trim(),
      date: document.getElementById('txDate').value,
      note: document.getElementById('txNote').value.trim(),
      photoData: photoData
    };

    if (!payload.amount || payload.amount <= 0) {
      err.textContent = 'Jumlah harus lebih dari 0.';
      return;
    }

    try {
      if (mode === 'cloud') {
        await sbAuthed('/rest/v1/transactions', {
          method: 'POST',
          body: JSON.stringify({
            household_id: household.id,
            type: payload.type,
            amount: payload.amount,
            category: payload.category,
            date: payload.date,
            note: payload.note,
            added_by: currentUser.username,
            photo_data: payload.photoData
          })
        });
        applyCloudState(await cloudFetchState());
      } else if (mode === 'server') {
        const res = await api('/api/transactions', { method: 'POST', body: JSON.stringify(payload) });
        household = res.household;
      } else {
        const user = getLocalUser();
        if (!user) return;
        user.transactions.push({
          id: uid(),
          ...payload,
          addedBy: user.username,
          createdAt: new Date().toISOString()
        });
        saveLocalStore();
        syncLocalUserToState(user);
      }

      const txMonth = payload.date.slice(0, 7);
      if (txMonth && txMonth !== selectedMonth) {
        selectedMonth = txMonth;
        monthPicker.value = txMonth;
      }

      txForm.reset();
      document.getElementById('txType').value = payload.type;
      txDate.value = todayISO();
      document.getElementById('txPhotoPreview').innerHTML = '';
      render();

      if (payload.type === 'expense') {
        const limit = Number(household.budgets[selectedMonth]) || 0;
        if (limit > 0) {
          const totals = calcTotals(getMonthTx(selectedMonth));
          if (totals.expense > limit) return showToast('Tersimpan. Peringatan: sudah melewati batas!');
          if (totals.expense / limit >= 0.8) return showToast('Tersimpan. Mendekati batas pengeluaran!');
        }
      }
      showToast('Catatan berhasil disimpan.');
    } catch (ex) {
      err.textContent = ex.message;
    }
  });

  async function deleteTransaction(id) {
    try {
      if (mode === 'cloud') {
        await sbAuthed(`/rest/v1/transactions?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
        applyCloudState(await cloudFetchState());
      } else if (mode === 'server') {
        const res = await api('/api/transactions/' + encodeURIComponent(id), { method: 'DELETE' });
        household = res.household;
      } else {
        const user = getLocalUser();
        if (!user) return;
        user.transactions = user.transactions.filter(t => t.id !== id);
        saveLocalStore();
        syncLocalUserToState(user);
      }
      render();
      showToast('Catatan dihapus.');
    } catch (ex) {
      showToast(ex.message);
    }
  }

  document.getElementById('txFilter').addEventListener('change', () => {
    const txs = getMonthTx(selectedMonth);
    renderTransactions(txs, calcTotals(txs));
  });
  document.getElementById('txSearch').addEventListener('input', () => {
    const txs = getMonthTx(selectedMonth);
    renderTransactions(txs, calcTotals(txs));
  });

  document.getElementById('exportCsvBtn').addEventListener('click', () => {
    const txs = getMonthTx(selectedMonth);
    if (txs.length === 0) return showToast('Belum ada catatan di bulan ini.');
    const rows = [['Tanggal', 'Jenis', 'Kategori', 'Catatan', 'Oleh', 'Jumlah']];
    for (const t of txs) {
      rows.push([
        t.date,
        t.type,
        t.category,
        t.note || '',
        t.addedBy || currentUser.username,
        t.amount
      ].map(v => `"${String(v).replace(/"/g, '""')}"`));
    }
    const blob = new Blob([rows.map(r => r.join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `uang-kita-${selectedMonth}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('CSV berhasil diunduh.');
  });

  document.getElementById('budgetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('budgetError');
    err.textContent = '';
    const limit = Math.floor(parseMoney(document.getElementById('budgetLimit').value));
    if (!(limit >= 0)) { err.textContent = 'Batas harus angka 0 atau lebih.'; return; }
    try {
      if (mode === 'cloud') {
        if (limit === 0) {
          await sbAuthed(`/rest/v1/budgets?household_id=eq.${encodeURIComponent(household.id)}&month=eq.${encodeURIComponent(selectedMonth)}`, { method: 'DELETE' });
        } else {
          await sbAuthed('/rest/v1/budgets?on_conflict=household_id,month', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates' },
            body: JSON.stringify({ household_id: household.id, month: selectedMonth, amount: limit })
          });
        }
        applyCloudState(await cloudFetchState());
      } else if (mode === 'server') {
        const res = await api('/api/budget', { method: 'PUT', body: JSON.stringify({ month: selectedMonth, limit }) });
        household = res.household;
      } else {
        const user = getLocalUser();
        if (limit === 0) delete user.budgets[selectedMonth];
        else user.budgets[selectedMonth] = limit;
        saveLocalStore();
        syncLocalUserToState(user);
      }
      render();
      showToast(limit > 0 ? 'Batas pengeluaran disimpan.' : 'Batas pengeluaran dihapus.');
    } catch (ex) {
      err.textContent = ex.message;
    }
  });

  document.getElementById('clearBudgetBtn').addEventListener('click', async () => {
    try {
      if (mode === 'cloud') {
        await sbAuthed(`/rest/v1/budgets?household_id=eq.${encodeURIComponent(household.id)}&month=eq.${encodeURIComponent(selectedMonth)}`, { method: 'DELETE' });
        applyCloudState(await cloudFetchState());
      } else if (mode === 'server') {
        const res = await api('/api/budget', { method: 'PUT', body: JSON.stringify({ month: selectedMonth, limit: 0 }) });
        household = res.household;
      } else {
        const user = getLocalUser();
        delete user.budgets[selectedMonth];
        saveLocalStore();
        syncLocalUserToState(user);
      }
      render();
      showToast('Batas pengeluaran dihapus.');
    } catch (ex) {
      showToast(ex.message);
    }
  });

  document.getElementById('savingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('savingsError');
    err.textContent = '';
    const target = Math.floor(parseMoney(document.getElementById('savingsTarget').value));
    if (!(target >= 0)) { err.textContent = 'Target harus angka 0 atau lebih.'; return; }
    try {
      if (mode === 'cloud') {
        await sbAuthed(`/rest/v1/households?id=eq.${encodeURIComponent(household.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ savings_target: target })
        });
        applyCloudState(await cloudFetchState());
      } else if (mode === 'server') {
        const res = await api('/api/savings-target', { method: 'PUT', body: JSON.stringify({ target }) });
        household = res.household;
      } else {
        const user = getLocalUser();
        user.savingsTarget = target;
        saveLocalStore();
        syncLocalUserToState(user);
      }
      render();
      showToast(target > 0 ? 'Target tabungan disimpan.' : 'Target tabungan dihapus.');
    } catch (ex) {
      err.textContent = ex.message;
    }
  });

  document.getElementById('clearSavingsBtn').addEventListener('click', async () => {
    try {
      if (mode === 'cloud') {
        await sbAuthed(`/rest/v1/households?id=eq.${encodeURIComponent(household.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ savings_target: 0 })
        });
        applyCloudState(await cloudFetchState());
      } else if (mode === 'server') {
        const res = await api('/api/savings-target', { method: 'PUT', body: JSON.stringify({ target: 0 }) });
        household = res.household;
      } else {
        const user = getLocalUser();
        user.savingsTarget = 0;
        saveLocalStore();
        syncLocalUserToState(user);
      }
      render();
      showToast('Target tabungan dihapus.');
    } catch (ex) {
      showToast(ex.message);
    }
  });

  // ---------- BACKGROUND MUSIC PLAYER (POJOK KIRI) ----------
  const TRACK_LABELS = {
    lofi: 'Pink Lo-Fi Breeze (Bawaan)',
    musicbox: 'Kotak Musik Berdua (Bawaan)',
    ambient: 'Senja Tenang (Bawaan)',
    bgmfile: 'Lagu Folder (bgm.mp3)',
    custom: 'Lagu Pilihan Sendiri'
  };

  function loadMusicPref() {
    try {
      const raw = localStorage.getItem(MUSIC_PREF_KEY);
      const p = raw ? JSON.parse(raw) : {};
      return {
        track: p.track || 'lofi',
        volume: typeof p.volume === 'number' ? Math.max(0, Math.min(1, p.volume)) : 0.45,
        wantPlay: Boolean(p.wantPlay)
      };
    } catch {
      return { track: 'lofi', volume: 0.45, wantPlay: false };
    }
  }

  function saveMusicPref() {
    localStorage.setItem(MUSIC_PREF_KEY, JSON.stringify(musicPref));
  }

  const musicPref = loadMusicPref();
  let audioCtx = null;
  let masterGain = null;
  let synthTimer = null;
  let synthStep = 0;
  let isMusicPlaying = false;
  let customAudio = null;
  let customObjectUrl = '';
  let customFileName = '';

  const musicFab = document.getElementById('musicFab');
  const musicFabLabel = document.getElementById('musicFabLabel');
  const musicPanel = document.getElementById('musicPanel');
  const musicCloseBtn = document.getElementById('musicCloseBtn');
  const musicPlayBtn = document.getElementById('musicPlayBtn');
  const musicVolume = document.getElementById('musicVolume');
  const musicTrackSelect = document.getElementById('musicTrackSelect');
  const musicNowPlaying = document.getElementById('musicNowPlaying');
  const musicFileInput = document.getElementById('musicFileInput');
  const musicAutoCheck = document.getElementById('musicAutoCheck');

  function ensureAudioCtx() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
      audioCtx = new Ctx();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = musicPref.volume * 0.35;
      masterGain.connect(audioCtx.destination);
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playTone(freq, startTime, duration, type, peakGain) {
    if (!audioCtx || !masterGain) return;
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, peakGain), startTime + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.05);
  }

  function scheduleSynthBeat() {
    if (!audioCtx || !isMusicPlaying) return;
    const now = audioCtx.currentTime;
    const track = musicPref.track;

    if (track === 'lofi') {
      const chords = [
        [261.63, 329.63, 392.00, 493.88],
        [220.00, 261.63, 329.63, 392.00],
        [174.61, 220.00, 261.63, 329.63],
        [196.00, 246.94, 293.66, 329.63]
      ];
      const melody = [659.25, 587.33, 523.25, 493.88, 523.25, 659.25, 783.99, 659.25];
      const bar = Math.floor(synthStep / 4) % chords.length;
      const beat = synthStep % 4;
      if (beat === 0) {
        for (const f of chords[bar]) playTone(f, now, 2.2, 'sine', 0.14);
        playTone(chords[bar][0] / 2, now, 1.9, 'triangle', 0.16);
      }
      if (beat === 1 || beat === 3) {
        playTone(melody[(synthStep + bar) % melody.length], now, 0.75, 'sine', 0.11);
      }
    } else if (track === 'musicbox') {
      const notes = [523.25, 659.25, 783.99, 987.77, 783.99, 659.25, 587.33, 698.46, 880.00, 698.46, 659.25, 523.25];
      const bass = [261.63, 220.00, 174.61, 196.00];
      const n = notes[synthStep % notes.length];
      playTone(n, now, 0.65, 'sine', 0.18);
      playTone(n * 2, now, 0.25, 'sine', 0.04);
      if (synthStep % 3 === 0) {
        playTone(bass[Math.floor(synthStep / 3) % bass.length], now, 1.5, 'sine', 0.12);
      }
    } else {
      const pads = [
        [220.00, 277.18, 329.63, 440.00],
        [196.00, 246.94, 293.66, 392.00],
        [174.61, 220.00, 261.63, 349.23]
      ];
      if (synthStep % 4 === 0) {
        const chord = pads[Math.floor(synthStep / 4) % pads.length];
        for (const f of chord) playTone(f, now, 2.8, 'sine', 0.12);
      }
    }
    synthStep++;
  }

  function stopAudioOnly() {
    clearInterval(synthTimer);
    synthTimer = null;
    if (customAudio) customAudio.pause();
    isMusicPlaying = false;
  }

  function updateMusicUI() {
    const label = musicPref.track === 'custom' && customFileName
      ? customFileName
      : (TRACK_LABELS[musicPref.track] || TRACK_LABELS.lofi);
    musicNowPlaying.textContent = isMusicPlaying ? `Sedang diputar: ${label}` : label;
    musicPlayBtn.textContent = isMusicPlaying ? 'Jeda' : 'Putar';
    musicFab.classList.toggle('playing', isMusicPlaying);
    musicFabLabel.textContent = isMusicPlaying ? 'Musik Aktif' : 'Musik';
    musicVolume.value = String(Math.round(musicPref.volume * 100));
    musicTrackSelect.value = musicPref.track;
    musicAutoCheck.checked = musicPref.wantPlay;
  }

  async function startMusic() {
    stopAudioOnly();
    const track = musicPref.track;

    if (track === 'custom' || track === 'bgmfile') {
      const src = track === 'bgmfile' ? 'bgm.mp3' : customObjectUrl;
      if (!src) {
        showToast('Pilih file lagu MP3/WAV dulu atau ganti ke melodi bawaan.');
        musicPref.track = 'lofi';
        saveMusicPref();
        updateMusicUI();
        return;
      }
      if (!customAudio) {
        customAudio = new Audio();
        customAudio.loop = true;
      }
      if (customAudio.src !== src && !customAudio.src.endsWith('/' + src)) {
        customAudio.src = src;
      }
      customAudio.volume = musicPref.volume;
      try {
        await customAudio.play();
        isMusicPlaying = true;
      } catch {
        isMusicPlaying = false;
        showToast(track === 'bgmfile'
          ? 'File bgm.mp3 belum ada di folder web. Pakai melodi bawaan atau pilih lagu sendiri.'
          : 'Klik Putar lagi untuk memulai audio.');
      }
      updateMusicUI();
      return;
    }

    const ctx = ensureAudioCtx();
    if (!ctx) return showToast('Browser tidak mendukung pemutar audio.');
    masterGain.gain.setValueAtTime(musicPref.volume * 0.35, ctx.currentTime);
    isMusicPlaying = true;
    synthStep = 0;
    scheduleSynthBeat();
    synthTimer = setInterval(scheduleSynthBeat, track === 'musicbox' ? 460 : 620);
    updateMusicUI();
  }

  function pauseMusic() {
    stopAudioOnly();
    updateMusicUI();
  }

  function initMusicPlayer() {
    if (!musicFab) return;
    updateMusicUI();

    musicFab.addEventListener('click', () => musicPanel.classList.toggle('hidden'));
    musicCloseBtn.addEventListener('click', () => musicPanel.classList.add('hidden'));

    musicPlayBtn.addEventListener('click', () => {
      if (isMusicPlaying) {
        musicPref.wantPlay = false;
        saveMusicPref();
        pauseMusic();
      } else {
        musicPref.wantPlay = true;
        saveMusicPref();
        startMusic();
      }
    });

    musicVolume.addEventListener('input', () => {
      musicPref.volume = Number(musicVolume.value) / 100;
      saveMusicPref();
      if (masterGain && audioCtx) masterGain.gain.setValueAtTime(musicPref.volume * 0.35, audioCtx.currentTime);
      if (customAudio) customAudio.volume = musicPref.volume;
    });

    musicTrackSelect.addEventListener('change', () => {
      const nextTrack = musicTrackSelect.value;
      if (nextTrack === 'custom' && !customObjectUrl) {
        musicFileInput.click();
        return;
      }
      musicPref.track = nextTrack;
      saveMusicPref();
      if (isMusicPlaying) startMusic();
      else updateMusicUI();
    });

    musicFileInput.addEventListener('change', () => {
      const file = musicFileInput.files && musicFileInput.files[0];
      if (!file) return updateMusicUI();
      if (customObjectUrl) URL.revokeObjectURL(customObjectUrl);
      customObjectUrl = URL.createObjectURL(file);
      customFileName = file.name;
      musicPref.track = 'custom';
      musicPref.wantPlay = true;
      saveMusicPref();
      startMusic();
      showToast('Lagu dipilih: ' + file.name);
    });

    musicAutoCheck.addEventListener('change', () => {
      musicPref.wantPlay = musicAutoCheck.checked;
      saveMusicPref();
    });

    if (musicPref.wantPlay && musicPref.track !== 'custom') {
      const resumeOnGesture = () => {
        document.removeEventListener('pointerdown', resumeOnGesture);
        if (musicPref.wantPlay && !isMusicPlaying) startMusic();
      };
      document.addEventListener('pointerdown', resumeOnGesture, { once: true });
    }
  }

  // ---------- GLOBAL STATE (shared between IIFE scopes) ----------
  const _chartState = {
    THREE: null,
    EffectComposer: null,
    RenderPass: null,
    UnrealBloomPass: null,
    OutputPass: null,
    renderer: null,
    composer: null,
    animId: null,
    barsGroup: null,
    textsGroup: null,
    updateData: null,
    dispose: null
  };

  // ---------- 3D CHART + BLOOM ----------
  async function initFinancialChart3D() {
    try {
      // Load EVERY module separately and save into _chartState — survives past any scope
      const threeMod      = await import('three');
      const ecMod          = await import('three/addons/postprocessing/EffectComposer.js');
      const rpMod          = await import('three/addons/postprocessing/RenderPass.js');
      const ubMod          = await import('three/addons/postprocessing/UnrealBloomPass.js');
      const opMod          = await import('three/addons/postprocessing/OutputPass.js');

      _chartState.THREE            = threeMod;
      _chartState.EffectComposer   = ecMod.EffectComposer;
      _chartState.RenderPass       = rpMod.RenderPass;
      _chartState.UnrealBloomPass  = ubMod.UnrealBloomPass;
      _chartState.OutputPass       = opMod.OutputPass;
    } catch (err) {
      console.warn('[uangkita] 3D chart skipped:', err);
      return null;
    }

    const THREE       = _chartState.THREE;
    const EC           = _chartState.EffectComposer;
    const RP           = _chartState.RenderPass;
    const UB           = _chartState.UnrealBloomPass;
    const OP           = _chartState.OutputPass;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const container = document.getElementById('chart3dCanvas');
    if (!container) return null;

    // ---------- Renderer ----------
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, Math.max(220, container.clientHeight || container.clientWidth * 0.56));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    _chartState.renderer = renderer;

    // ---------- Scene ----------
    const scene = new THREE.Scene();
    const w = container.clientWidth, h = renderer.domElement.height;
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 100);
    camera.position.set(0, 4, 10);
    camera.lookAt(0, 0, 0);

    // ---------- Lighting ----------
    scene.add(new THREE.AmbientLight(0xffffff, 0.6));
    const dirLight = new THREE.DirectionalLight(0xfff5ff, 1.2);
    dirLight.position.set(3, 8, 5);
    scene.add(dirLight);
    const fillLight = new THREE.DirectionalLight(0xf26fee, 0.4);
    fillLight.position.set(-3, 3, -3);
    scene.add(fillLight);

    // ---------- Bloom post-processing ----------
    const composer = new EC(renderer);
    composer.addPass(new RP(scene, camera));
    const bloom = new UB(new THREE.Vector2(w, h), 0.45, 0.6, 0.75);
    composer.addPass(bloom);
    composer.addPass(new OP());
    _chartState.composer = composer;

    // ---------- Visible group ----------
    const group = new THREE.Group();
    group.rotation.y = prefersReduced ? 0 : -0.18;
    scene.add(group);

    // ---------- Floor ----------
    const floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.MeshStandardMaterial({
        color: currentTheme === 'dark' ? 0x1a0f1c : 0xfdf7fd,
        roughness: 0.95, metalness: 0.02
      })
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.01;
    group.add(floorMesh);

    // ---------- Bars & labels holders ----------
    const barsGroup = new THREE.Group();
    const textsGroup = new THREE.Group();
    group.add(barsGroup);
    group.add(textsGroup);
    _chartState.barsGroup = barsGroup;
    _chartState.textsGroup = textsGroup;

    // Sprite-text helper
    function makeLabel(text, x, y, z, color) {
      const cvs = document.createElement('canvas');
      cvs.width = 256; cvs.height = 128;
      const ctx = cvs.getContext('2d');
      ctx.clearRect(0, 0, 256, 128);
      ctx.fillStyle = '#' + color.toString(16).padStart(6, '0');
      ctx.font = 'bold 42px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 128, 64);
      const tex = new THREE.CanvasTexture(cvs);
      tex.needsUpdate = true;
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false })
      );
      sprite.scale.set(1.8, 0.9, 1);
      sprite.position.set(x, y, z);
      textsGroup.add(sprite);
      return sprite;
    }

    // ---------- updateData ----------
    function clearBars() {
      while (barsGroup.children.length) barsGroup.remove(barsGroup.children[0]);
      while (textsGroup.children.length) textsGroup.remove(textsGroup.children[0]);
    }

    function updateData(income, expense, saving) {
      clearBars();
      const maxV = Math.max(income, expense, saving, 1);
      const barH = 3.5;
      [
        { l: 'Pemasukan', v: income, c: 0x147e59 },
        { l: 'Pengeluaran', v: expense, c: 0xcf3662 },
        { l: 'Tabungan',    v: saving, c: 0xb829b3 }
      ].forEach(function(d, i) {
        const bh = Math.max(0.08, (d.v / maxV) * barH);
        const mat = new THREE.MeshStandardMaterial({
          color: d.c, emissive: d.c, emissiveIntensity: 0.35,
          roughness: 0.35, metalness: 0.25
        });
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.9, bh, 0.9), mat);
        const off = (i - 1) * 1.6;
        mesh.position.set(off, bh / 2, 0);
        mesh.userData.baseY = bh / 2;
        barsGroup.add(mesh);

        const pct = d.v > 0 ? Math.round((d.v / maxV) * 100) : 0;
        makeLabel(d.l + ' ' + pct + '%', off, bh + 0.7, 0, d.c);
      });
    }
    _chartState.updateData = updateData;
    updateData(0, 0, 0);

    // ---------- Animate ----------
    let rot = group.rotation.y, time = 0;

    function animate() {
      _chartState.animId = requestAnimationFrame(animate);
      time += 0.008;
      if (!prefersReduced) { rot += 0.003; group.rotation.y = rot; }
      for (let i = 0; i < barsGroup.children.length; i++) {
        barsGroup.children[i].position.y =
          barsGroup.children[i].userData.baseY +
          Math.sin(time + i * 1.2) * 0.02;
      }
      composer.render();
    }
    animate();

    // ---------- Resize ----------
    const ro = new ResizeObserver(() => {
      const cw = container.clientWidth;
      const ch = Math.max(220, container.clientHeight || cw * 0.56);
      camera.aspect = cw / ch;
      camera.updateProjectionMatrix();
      renderer.setSize(cw, ch);
      composer.setSize(cw, ch);
    });
    ro.observe(container);

    // ---------- Dispose ----------
    function dispose() {
      if (_chartState.animId) cancelAnimationFrame(_chartState.animId);
      _chartState.animId = null;
      ro.disconnect();
      if (renderer && renderer.domElement.parentElement) {
        renderer.dispose();
        renderer.domElement.parentElement.removeChild(renderer.domElement);
      }
      scene.clear();
      composer.dispose();
    }
    _chartState.dispose = dispose;

    return { dispose: dispose };
  }


  // ---------- ALBUM FOTO — Enhanced v2 (Fixed + New Features) ----------
  let _albumMemoryCounter = 0;
  let _currentMainPhoto = null;
  let _editingMemoryId = null;

  // Global action handler for data-album-action buttons
  function handleAlbumAction(action, btn) {
    switch(action) {
      case 'toggle-form':
        toggleMemoryForm();
        break;
      case 'close-form':
        closeMemoryForm();
        break;
      case 'save-caption':
        saveCurrentCaption();
        break;
      case 'edit-photo':
        editCurrentPhoto();
        break;
      case 'delete-photo':
        deleteCurrentPhoto();
        break;
      case 'submit-form':
        // Handled by form submit event
        break;
    }
  }

  function toggleMemoryForm() {
    const memArea = document.getElementById('memoryUploadArea');
    if (!memArea) return;
    const isHidden = memArea.classList.contains('hidden');
    
    if (isHidden) {
      // Opening form - reset it
      resetMemoryForm();
      memArea.classList.remove('hidden');
      // Scroll to form
      setTimeout(() => {
        memArea.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 100);
    } else {
      closeMemoryForm();
    }
  }

  function closeMemoryForm() {
    const memArea = document.getElementById('memoryUploadArea');
    if (memArea) memArea.classList.add('hidden');
    resetMemoryForm();
  }

  function resetMemoryForm() {
    const form = document.getElementById('memoryForm');
    if (form) form.reset();
    
    const editIdInput = document.getElementById('memoryEditId');
    if (editIdInput) editIdInput.value = '';
    
    const titleEl = document.getElementById('memoryFormTitle');
    if (titleEl) titleEl.textContent = 'Tambah Kenangan Baru';
    
    const submitBtn = document.getElementById('submitMemoryBtn');
    if (submitBtn) submitBtn.innerHTML = '💾 Simpan Kenangan';
    
    const preview = document.getElementById('memoryPreview');
    if (preview) preview.innerHTML = '';
    
    const dateInput = document.getElementById('memoryDate');
    if (dateInput) dateInput.value = todayISO();
    
    const errorEl = document.getElementById('memoryError');
    if (errorEl) errorEl.textContent = '';
    
    _editingMemoryId = null;
  }

  function selectPhotoInFrame(item) {
    const img = document.getElementById('mainPhotoImg');
    const placeholder = document.getElementById('mainPhotoPlaceholder');
    const capArea = document.getElementById('mainCaptionArea');
    const titleEl = document.getElementById('mainCaptionText');
    const metaEl = document.getElementById('mainCaptionMeta');
    const editor = document.getElementById('mainCaptionEditor');

    if (!img || !placeholder || !capArea) return;

    _currentMainPhoto = item;

    img.src = item.src;
    img.style.display = 'block';
    placeholder.style.display = 'none';
    capArea.style.display = 'block';

    titleEl.textContent = item.title || '';
    metaEl.textContent = [formatDate(item.date), item._caption ? '' : ''].filter(Boolean).join(' · ') +
      (item.category && item.category !== 'bukti' ? ' · ' + (item.categoryLabel || item.category) : '') +
      (item.caption ? ' · "' + item.caption.slice(0, 60) + '"' : '');
    editor.value = item.caption || '';
  }

  function clearMainFrame() {
    const img = document.getElementById('mainPhotoImg');
    const placeholder = document.getElementById('mainPhotoPlaceholder');
    const capArea = document.getElementById('mainCaptionArea');
    if (img) { img.src = ''; img.style.display = 'none'; }
    if (placeholder) placeholder.style.display = 'flex';
    if (capArea) capArea.style.display = 'none';
    _currentMainPhoto = null;
  }

  function renderAlbumGrid() {
    const grid = document.getElementById('albumGrid');
    const countEl = document.getElementById('galleryCount');
    if (!grid) return;

    const activeTab = document.querySelector('[data-album-tab].active');
    const tab = activeTab ? activeTab.getAttribute('data-album-tab') : 'bukti';

    let items = [];

    if (tab === 'kenangan') {
      localStore.users.forEach(u => {
        (u.memories || []).forEach(m => {
          items.push({
            src: m.src, title: m.title || '', date: m.date || '',
            category: m.category || 'lainnya', categoryLabel: getCategoryLabel(m.category),
            txId: '_m_' + m._id, _caption: m.caption || '', _memory: m
          });
        });
      });
    } else {
      localStore.users.forEach(u => {
        (u.transactions || []).forEach(t => {
          if (t.photoData && t.photoData.length) {
            t.photoData.forEach((src, i) => {
              items.push({
                src, title: (t.category || '') + ': ' + (t.note || ''), date: t.date || '',
                category: 'bukti', categoryLabel: '', txId: t.id, _caption: '', _memory: null
              });
            });
          }
        });
      });
    }

    // Deduplicate by txId or src
    const seen = new Set();
    items = items.filter(item => {
      const key = item.txId || item.src;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // Update gallery count
    if (countEl) countEl.textContent = items.length + ' foto';

    if (items.length === 0) {
      grid.innerHTML = '<div class="album-empty">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>' +
        '<p>' + (tab === 'bukti' ? 'Belum ada foto bukti transaksi.' : 'Belum ada kenangan tersimpan.') + '</p>' +
        '<small>' + (tab === 'bukti' ? 'Upload foto di halaman Catatan Keuangan → Foto Bukti.' : 'Klik "+ Tambah Kenangan" untuk mulai.') + '</small>' +
        '</div>';
      clearMainFrame();
      return;
    }

    // Auto-select first photo in frame when tab changes
    if (!_currentMainPhoto) selectPhotoInFrame(items[0]);

    grid.innerHTML = items.map((item, idx) => {
      const hasCaption = item._caption ? 'photo-caption-badge' : '';
      const isMemory = item.txId && item.txId.startsWith('_m_');
      const memId = isMemory ? item.txId.slice(3) : '';
      
      return '<div class="photo-card" data-album-click="' + idx + '" tabindex="0" role="button" aria-label="' + escapeHtml(item.title) + '">' +
        '<img src="' + item.src + '" alt="' + escapeHtml(item.title) + '" loading="lazy">' +
        (hasCaption ? '<div class="photo-caption-badge">💬</div>' : '') +
        (isMemory ? '<div class="photo-card-actions">' +
          '<button type="button" class="photo-card-action-btn edit" data-edit-mem="' + escapeHtml(memId) + '" title="Edit foto">✏️</button>' +
          '<button type="button" class="photo-card-action-btn delete" data-del-mem="' + escapeHtml(memId) + '" title="Hapus">🗑️</button>' +
        '</div>' : '') +
        '<div class="photo-card-info">' +
        '<div class="photo-card-title">' + escapeHtml(item.title) + '</div>' +
        '<div class="photo-card-meta">' + formatDate(item.date) + (item.categoryLabel ? ' · ' + item.categoryLabel : '') + '</div>' +
        '</div>' +
        '</div>';
    }).join('');

    // Click card → show in main frame
    grid.querySelectorAll('.photo-card').forEach(card => {
      card.addEventListener('click', e => {
        if (e.target.closest('.photo-card-action-btn')) return;
        const idx = parseInt(card.getAttribute('data-album-click'), 10);
        selectPhotoInFrame(items[idx]);
      });
      card.addEventListener('dblclick', e => {
        if (e.target.closest('.photo-card-action-btn')) return;
        const idx = parseInt(card.getAttribute('data-album-click'), 10);
        openLightbox(items[idx]?.src);
      });
      card.addEventListener('keydown', e => { if (e.key === 'Enter') card.click(); });
    });

    // Edit memory buttons
    grid.querySelectorAll('[data-edit-mem]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const memId = btn.getAttribute('data-edit-mem');
        openEditMemoryForm(memId);
      });
    });

    // Delete memory buttons
    grid.querySelectorAll('[data-del-mem]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const memId = btn.getAttribute('data-del-mem');
        if (confirm('Hapus kenangan ini?')) deleteMemory(memId);
      });
    });
  }

  function saveCurrentCaption() {
    if (!_currentMainPhoto) return;
    const editor = document.getElementById('mainCaptionEditor');
    if (!editor) return;
    const caption = editor.value.trim();

    // Save to matching item in local store
    localStore.users.forEach(u => {
      if (u.memories) {
        u.memories.forEach(m => {
          if ('mem_' + m._id === _currentMainPhoto.txId) {
            m.caption = caption;
          }
        });
      }
      if (u.transactions) {
        u.transactions.forEach(t => {
          if (t.id === _currentMainPhoto.txId) {
            t.caption = caption;
          }
        });
      }
    });
    saveLocalStore();
    showToast('Caption disimpan.', 'success');
    renderAlbumGrid();
  }

  function editCurrentPhoto() {
    if (!_currentMainPhoto || !_currentMainPhoto._memory) {
      showToast('Hanya kenangan keluarga yang bisa diedit.', 'info');
      return;
    }
    openEditMemoryForm(_currentMainPhoto.txId.slice(3));
  }

  function deleteCurrentPhoto() {
    if (!_currentMainPhoto || !_currentMainPhoto._memory) {
      showToast('Hanya kenangan keluarga yang bisa dihapus.', 'info');
      return;
    }
    if (confirm('Hapus kenangan "' + _currentMainPhoto.title + '"?')) {
      deleteMemory(_currentMainPhoto.txId.slice(3));
    }
  }

  function openEditMemoryForm(memId) {
    const memArea = document.getElementById('memoryUploadArea');
    const form = document.getElementById('memoryForm');
    const titleEl = document.getElementById('memoryFormTitle');
    const submitBtn = document.getElementById('submitMemoryBtn');
    const editIdInput = document.getElementById('memoryEditId');

    // Find the memory item
    let memoryItem = null;
    localStore.users.forEach(u => {
      if (u.memories) {
        u.memories.forEach(m => {
          if ('mem_' + m._id === '_m_' + memId) {
            memoryItem = m;
          }
        });
      }
    });

    if (!memoryItem) {
      showToast('Kenangan tidak ditemukan.', 'error');
      return;
    }

    // Show form in edit mode
    memArea.classList.remove('hidden');
    titleEl.textContent = 'Edit Kenangan';
    submitBtn.innerHTML = '💾 Update Kenangan';
    editIdInput.value = memId;
    _editingMemoryId = memId;

    // Fill form with existing data
    document.getElementById('memoryTitle').value = memoryItem.title || '';
    document.getElementById('memoryCaption').value = memoryItem.caption || '';
    document.getElementById('memoryDate').value = memoryItem.date || '';
    document.getElementById('memoryCategory').value = memoryItem.category || 'lainnya';

    // Show current photo preview
    const preview = document.getElementById('memoryPreview');
    preview.innerHTML = '<img src="' + memoryItem.src + '" alt="Preview">';

    // Scroll to form
    setTimeout(() => {
      memArea.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 100);
  }

  function getCategoryLabel(cat) {
    const labels = { milestone: 'Milestone', liburan: 'Liburan', makan: 'Makan Bersama', belanja: 'Belanja Besar', lainnya: 'Lainnya' };
    return labels[cat] || cat;
  }

  function openLightbox(src, item) {
    const overlay = document.getElementById('lightboxOverlay');
    const img = document.getElementById('lightboxImg');
    const cap = document.getElementById('lightboxCaption');
    if (!overlay || !src) return;
    img.src = src;
    overlay.classList.remove('hidden');
    
    if (item && cap) {
      cap.innerHTML = '<p>' + escapeHtml(item.title || '') + '</p>' +
        '<small>' + formatDate(item.date || '') + '</small>' +
        (item.caption ? '<p style="margin-top:8px;font-style:italic;">' + escapeHtml(item.caption) + '</p>' : '');
    }
  }

  function closeLightbox() {
    const overlay = document.getElementById('lightboxOverlay');
    if (!overlay) return;
    overlay.classList.add('hidden');
    setTimeout(() => { document.getElementById('lightboxImg').src = ''; }, 150);
  }

  function showToast(message, type = 'info') {
    // Remove existing toasts
    const existing = document.querySelector('.toast-container');
    if (existing) existing.remove();

    const container = document.createElement('div');
    container.className = 'toast-container';
    container.innerHTML = '<div class="toast ' + type + '">' + message + '</div>';
    document.body.appendChild(container);

    setTimeout(() => {
      const toast = container.querySelector('.toast');
      if (toast) {
        toast.style.animation = 'toastOut 0.3s var(--ease-out) forwards';
        setTimeout(() => container.remove(), 300);
      }
    }, 3000);
  }

  async function initAlbum() {
    // Tab buttons
    document.querySelectorAll('[data-album-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-album-tab]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        _currentMainPhoto = null;
        renderAlbumGrid();
      });
    });

    // Global action handler for data-album-action buttons
    document.querySelectorAll('[data-album-action]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const action = btn.getAttribute('data-album-action');
        handleAlbumAction(action, btn);
      });
    });

    // Upload kuitansi button - navigate to transactions
    const uploadTxBtn = document.getElementById('uploadTxBtn');
    if (uploadTxBtn) {
      uploadTxBtn.addEventListener('click', () => {
        showPage('transactions');
      });
    }

    // Lightbox controls
    const lbClose = document.getElementById('lightboxClose');
    const lbOverlay = document.getElementById('lightboxOverlay');
    if (lbClose) lbClose.addEventListener('click', closeLightbox);
    if (lbOverlay) lbOverlay.addEventListener('click', e => { 
      if (e.target === lbOverlay) closeLightbox(); 
    });
    document.addEventListener('keydown', e => { 
      if (e.key === 'Escape') closeLightbox(); 
    });

    // Memory form events
    const memFileInput = document.getElementById('memoryFile');
    const memDropZone = document.getElementById('memoryDropZone');
    const memForm = document.getElementById('memoryForm');

    // File input change handler
    if (memFileInput) {
      memFileInput.addEventListener('change', async (e) => {
        const preview = document.getElementById('memoryPreview');
        preview.innerHTML = '';
        if (!e.target.files?.length) return;
        try {
          const thumbs = await readAndCompressFiles(e.target.files);
          thumbs.forEach(src => {
            const img = document.createElement('img');
            img.src = src;
            preview.appendChild(img);
          });
        } catch (err) {
          console.error('Error reading files:', err);
          showToast('Gagal membaca file foto.', 'error');
        }
      });
    }

    // Drop zone drag and drop
    if (memDropZone) {
      memDropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        memDropZone.classList.add('dragover');
      });
      memDropZone.addEventListener('dragleave', () => {
        memDropZone.classList.remove('dragover');
      });
      memDropZone.addEventListener('drop', async (e) => {
        e.preventDefault();
        memDropZone.classList.remove('dragover');
        const files = e.dataTransfer.files;
        if (files.length > 0) {
          memFileInput.files = files;
          await memFileInput.dispatchEvent(new Event('change'));
        }
      });
    }

    // Memory form submit
    if (memForm) {
      memForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = document.getElementById('memoryError');
        errEl.textContent = '';

        const fileInput = document.getElementById('memoryFile');
        let src = null;
        if (fileInput?.files?.length) {
          try { src = (await readAndCompressFiles(fileInput.files))[0]; } catch { src = null; }
        }
        if (!src) { errEl.textContent = 'Foto wajib diisi.'; return; }

        const title = document.getElementById('memoryTitle').value.trim();
        const caption = document.getElementById('memoryCaption').value.trim();
        const date = document.getElementById('memoryDate').value;
        const category = document.getElementById('memoryCategory').value;
        const editId = document.getElementById('memoryEditId').value;

        if (!title || !date) { errEl.textContent = 'Judul dan tanggal wajib diisi.'; return; }

        const user = getLocalUser();
        if (user) {
          if (!Array.isArray(user.memories)) user.memories = [];

          if (editId) {
            // Edit existing memory
            const memIdx = user.memories.findIndex(m => 'mem_' + m._id === '_m_' + editId);
            if (memIdx !== -1) {
              user.memories[memIdx].src = src;
              user.memories[memIdx].title = title;
              user.memories[memIdx].caption = caption;
              user.memories[memIdx].date = date;
              user.memories[memIdx].category = category;
              showToast('Kenangan diupdate!', 'success');
            } else {
              showToast('Kenangan tidak ditemukan.', 'error');
              return;
            }
          } else {
            // Add new memory
            user.memories.push({
              _id: 'mem_' + (++_albumMemoryCounter) + '_' + Date.now(),
              src, title, date, category, caption
            });
            showToast('Kenangan disimpan!', 'success');
          }
          saveLocalStore();
        }

        // Reset form
        e.target.reset();
        document.getElementById('memoryPreview').innerHTML = '';
        if (document.getElementById('memoryDate')) {
          document.getElementById('memoryDate').value = todayISO();
        }
        document.getElementById('memoryEditId').value = '';
        document.getElementById('memoryFormTitle').textContent = 'Tambah Kenangan Baru';
        document.getElementById('submitMemoryBtn').innerHTML = '💾 Simpan Kenangan';

        _editingMemoryId = null;
        _currentMainPhoto = null;
        renderAlbumGrid();
      });
    }
  }

  function deleteMemory(memId) {
    localStore.users.forEach(u => {
      u.memories = (u.memories || []).filter(m => ('mem_' + m._id) !== memId);
    });
    saveLocalStore();
    if (_currentMainPhoto && _currentMainPhoto.txId === '_m_' + memId) clearMainFrame();
    renderAlbumGrid();
    showToast('Kenangan dihapus.', 'success');
  }

  function deleteMemory(memId) {
    localStore.users.forEach(u => {
      u.memories = (u.memories || []).filter(m => ('mem_' + m._id) !== memId);
    });
    saveLocalStore();
    if (_currentMainPhoto && _currentMainPhoto.txId === '_m_' + memId) clearMainFrame();
    renderAlbumGrid();
    showToast('Kenangan dihapus.');
  }

  async function init() {
    initThemeToggle();
    initButtonReactions();
    initLiquidGlassPointer();
    initBabysBreathSnow();
    initMoneyInputs();
    initMusicPlayer();
    initGame2048();
    initAlbum();

    // Lazy-init 3D chart (non-blocking)
    _chartState.pending = initFinancialChart3D().catch(() => null).then(chart => {
      _chartState._instance = chart;
      return chart;
    });

    await detectMode();
    updateModeUI();

    if (mode === 'cloud' && sbSession?.access_token) {
      try {
        const state = await cloudFetchState();
        if (!state.household) {
          const meta = sbSession?.user?.user_metadata || {};
          await cloudEnsureHousehold(meta.display_name || '', meta.invite_code || '');
        } else {
          applyCloudState(state);
        }
        enterApp();
        return;
      } catch {
        saveSbSession(null);
      }
    } else if (mode === 'server' && token) {
      try {
        const res = await api('/api/me');
        currentUser = res.user;
        household = res.household;
        enterApp();
        return;
      } catch {
        token = '';
        localStorage.removeItem(TOKEN_KEY);
      }
    } else if (mode === 'local' && localStore.session && localStore.session.userId) {
      const user = localStore.users.find(u => u.id === localStore.session.userId);
      if (user) {
        syncLocalUserToState(user);
        enterApp();
        return;
      }
    }

    authView.classList.remove('hidden');
    appView.classList.add('hidden');
    showAuth('login');
  }

  init();
})();
