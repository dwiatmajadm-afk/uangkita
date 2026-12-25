/**
 * Uang Kita — Server lokal privat untuk sinkronisasi laptop & HP
 * Tanpa dependency tambahan (murni Node.js bawaan).
 * Jalankan: node server.js
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const DATA_FILE = path.join(ROOT, 'data.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4'
};

const STATIC_ALLOWED = new Set(['index.html', 'style.css', 'app.js', 'config.js', 'bgm.mp3']);

function loadData() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      return { users: [], households: {}, sessions: {} };
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      households: parsed.households && typeof parsed.households === 'object' ? parsed.households : {},
      sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {}
    };
  } catch {
    return { users: [], households: {}, sessions: {} };
  }
}

let db = loadData();

function saveData() {
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), s, 64).toString('hex');
  return `${s}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function makeInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) out += chars[bytes[i] % chars.length];
  return out;
}

function makeId(prefix = '') {
  return prefix + crypto.randomBytes(8).toString('hex');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 1_000_000) {
        req.destroy();
        reject(new Error('Body terlalu besar'));
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Format JSON tidak valid'));
      }
    });
    req.on('error', reject);
  });
}

function getAuth(req) {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  const userId = db.sessions[token];
  if (!userId) return null;
  const user = db.users.find(u => u.id === userId);
  if (!user) return null;
  const hh = db.households[user.householdId];
  if (!hh) return null;
  return { token, user, hh };
}

function publicState(user, hh) {
  const members = db.users
    .filter(u => u.householdId === hh.id)
    .map(u => ({ username: u.username, createdAt: u.createdAt }));
  return {
    user: { id: user.id, username: user.username },
    household: {
      inviteCode: hh.inviteCode,
      members,
      transactions: hh.transactions,
      budgets: hh.budgets,
      savingsTarget: hh.savingsTarget
    }
  };
}

function getLocalIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  try {
    // --- API ---
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, mode: 'server' });
    }

    if (pathname === '/api/register' && req.method === 'POST') {
      const body = await readBody(req);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const inviteCode = String(body.inviteCode || '').trim().toUpperCase();

      if (username.length < 3 || username.length > 32) {
        return sendJson(res, 400, { error: 'Nama pengguna harus 3 sampai 32 karakter.' });
      }
      if (password.length < 6) {
        return sendJson(res, 400, { error: 'Kata sandi minimal 6 karakter.' });
      }
      if (db.users.some(u => u.username.toLowerCase() === username.toLowerCase())) {
        return sendJson(res, 409, { error: 'Nama pengguna sudah dipakai. Pilih nama lain.' });
      }

      let hh;
      if (inviteCode) {
        hh = Object.values(db.households).find(h => h.inviteCode === inviteCode);
        if (!hh) {
          return sendJson(res, 404, { error: 'Kode undangan tidak ditemukan. Cek lagi dari akun pasangan.' });
        }
      } else {
        const hhId = makeId('hh_');
        let code = makeInviteCode();
        while (Object.values(db.households).some(h => h.inviteCode === code)) {
          code = makeInviteCode();
        }
        hh = {
          id: hhId,
          inviteCode: code,
          transactions: [],
          budgets: {},
          savingsTarget: 0,
          createdAt: new Date().toISOString()
        };
        db.households[hhId] = hh;
      }

      const user = {
        id: makeId('u_'),
        username,
        passHash: hashPassword(password),
        householdId: hh.id,
        createdAt: new Date().toISOString()
      };
      db.users.push(user);

      const token = crypto.randomBytes(24).toString('hex');
      db.sessions[token] = user.id;
      saveData();

      return sendJson(res, 201, { token, ...publicState(user, hh) });
    }

    if (pathname === '/api/login' && req.method === 'POST') {
      const body = await readBody(req);
      const username = String(body.username || '').trim();
      const password = String(body.password || '');

      const user = db.users.find(u => u.username.toLowerCase() === username.toLowerCase());
      if (!user || !verifyPassword(password, user.passHash)) {
        return sendJson(res, 401, { error: 'Nama pengguna atau kata sandi salah.' });
      }
      const hh = db.households[user.householdId];
      if (!hh) return sendJson(res, 500, { error: 'Data buku keuangan tidak ditemukan.' });

      const token = crypto.randomBytes(24).toString('hex');
      db.sessions[token] = user.id;
      saveData();

      return sendJson(res, 200, { token, ...publicState(user, hh) });
    }

    if (pathname === '/api/logout' && req.method === 'POST') {
      const auth = getAuth(req);
      if (auth) {
        delete db.sessions[auth.token];
        saveData();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/me' && req.method === 'GET') {
      const auth = getAuth(req);
      if (!auth) return sendJson(res, 401, { error: 'Sesi berakhir. Silakan masuk lagi.' });
      return sendJson(res, 200, publicState(auth.user, auth.hh));
    }

    if (pathname === '/api/transactions' && req.method === 'POST') {
      const auth = getAuth(req);
      if (!auth) return sendJson(res, 401, { error: 'Silakan masuk dulu.' });
      const body = await readBody(req);
      const type = String(body.type || '');
      const amount = Math.floor(Number(body.amount));
      const category = String(body.category || '').trim().slice(0, 60);
      const date = String(body.date || '');
      const note = String(body.note || '').trim().slice(0, 140);

      if (!['income', 'expense', 'saving'].includes(type)) {
        return sendJson(res, 400, { error: 'Jenis catatan tidak valid.' });
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return sendJson(res, 400, { error: 'Jumlah harus lebih dari 0.' });
      }
      if (!category) return sendJson(res, 400, { error: 'Kategori wajib diisi.' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return sendJson(res, 400, { error: 'Format tanggal tidak valid.' });
      }

      const tx = {
        id: makeId('tx_'),
        type,
        amount,
        category,
        date,
        note,
        addedBy: auth.user.username,
        createdAt: new Date().toISOString()
      };
      auth.hh.transactions.push(tx);
      saveData();
      return sendJson(res, 201, { transaction: tx, ...publicState(auth.user, auth.hh) });
    }

    if (pathname.startsWith('/api/transactions/') && req.method === 'DELETE') {
      const auth = getAuth(req);
      if (!auth) return sendJson(res, 401, { error: 'Silakan masuk dulu.' });
      const id = decodeURIComponent(pathname.slice('/api/transactions/'.length));
      const before = auth.hh.transactions.length;
      auth.hh.transactions = auth.hh.transactions.filter(t => t.id !== id);
      if (auth.hh.transactions.length === before) {
        return sendJson(res, 404, { error: 'Catatan tidak ditemukan.' });
      }
      saveData();
      return sendJson(res, 200, publicState(auth.user, auth.hh));
    }

    if (pathname === '/api/budget' && req.method === 'PUT') {
      const auth = getAuth(req);
      if (!auth) return sendJson(res, 401, { error: 'Silakan masuk dulu.' });
      const body = await readBody(req);
      const month = String(body.month || '');
      const limit = Math.floor(Number(body.limit));
      if (!/^\d{4}-\d{2}$/.test(month)) {
        return sendJson(res, 400, { error: 'Format bulan tidak valid.' });
      }
      if (!Number.isFinite(limit) || limit < 0) {
        return sendJson(res, 400, { error: 'Batas harus 0 atau lebih.' });
      }
      if (limit === 0) delete auth.hh.budgets[month];
      else auth.hh.budgets[month] = limit;
      saveData();
      return sendJson(res, 200, publicState(auth.user, auth.hh));
    }

    if (pathname === '/api/savings-target' && req.method === 'PUT') {
      const auth = getAuth(req);
      if (!auth) return sendJson(res, 401, { error: 'Silakan masuk dulu.' });
      const body = await readBody(req);
      const target = Math.floor(Number(body.target));
      if (!Number.isFinite(target) || target < 0) {
        return sendJson(res, 400, { error: 'Target tabungan harus 0 atau lebih.' });
      }
      auth.hh.savingsTarget = target;
      saveData();
      return sendJson(res, 200, publicState(auth.user, auth.hh));
    }

    // --- STATIC ---
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    if (!STATIC_ALLOWED.has(rel)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Tidak ditemukan');
    }
    const filePath = path.join(ROOT, rel);
    const ext = path.extname(filePath);
    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY'
    });
    res.end(content);
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Terjadi kesalahan server.' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIPs();
  console.log('Uang Kita server aktif (mode privat).');
  console.log(`- Komputer ini : http://localhost:${PORT}`);
  for (const ip of ips) {
    console.log(`- WiFi lain    : http://${ip}:${PORT}`);
  }
});
