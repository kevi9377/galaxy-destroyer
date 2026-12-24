/**
 * Galaxy Destroyer — сервер портфолио «Серебряное барокко».
 * Запуск:  node server.js   (порт по умолчанию 3000, можно задать PORT=8080)
 * Нужен только Node.js (версия 18+). Данные хранятся в папке data/ и uploads/.
 */
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const UPLOADS = process.env.UPLOADS_DIR || path.join(ROOT, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'content.json');
const PORT = process.env.PORT || 3000;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS, { recursive: true });

// ---------- хранилище контента ----------
const DEFAULT_CONTENT = require('./default-content.js');
function loadDB() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { return JSON.parse(JSON.stringify(DEFAULT_CONTENT)); }
}
function saveDB(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}
let db = loadDB();
if (!fs.existsSync(DB_FILE)) saveDB(db);

// ---------- авторизация (логин admin / пароль Kevin_u) ----------
const ADMIN_LOGIN = 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Kevin_u';
const sessions = new Set();

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function isAdmin(req) {
  const sid = parseCookies(req).sb_session;
  return !!sid && sessions.has(sid);
}
function requireAdmin(req, res, next) {
  if (!isAdmin(req)) return res.status(401).json({ error: 'Требуется вход администратора' });
  next();
}

// ---------- загрузка файлов ----------
const ALLOWED = /\.(jpe?g|png|gif|webp|avif|svg|mp4|webm|mov|m4v|ogv|mp3|wav|ogg|m4a|aac|flac)$/i;
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]+/g, '-').slice(0, 60) || 'file';
    cb(null, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${base}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 1024 * 1024 * 1024 }, // до 1 ГБ
  fileFilter: (req, file, cb) => {
    const ok = ALLOWED.test(file.originalname) || /^(image|video|audio)\//.test(file.mimetype);
    cb(ok ? null : new Error('Неподдерживаемый тип файла'), ok);
  }
});

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/uploads', express.static(UPLOADS, { maxAge: '7d' }));
app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));

// ---------- API ----------
app.get('/api/content', (req, res) => res.json(db));

app.post('/api/login', (req, res) => {
  const { login, password } = req.body || {};
  if (login === ADMIN_LOGIN && password === ADMIN_PASSWORD) {
    const sid = crypto.randomBytes(24).toString('hex');
    sessions.add(sid);
    res.setHeader('Set-Cookie', `sb_session=${sid}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 14}; SameSite=Lax`);
    return res.json({ ok: true });
  }
  res.status(401).json({ error: 'Неверный логин или пароль' });
});

app.post('/api/logout', (req, res) => {
  const sid = parseCookies(req).sb_session;
  if (sid) sessions.delete(sid);
  res.setHeader('Set-Cookie', 'sb_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => res.json({ admin: isAdmin(req) }));

app.post('/api/upload', requireAdmin, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Файл не получен' });
  const type = req.file.mimetype.startsWith('video') ? 'video' : req.file.mimetype.startsWith('audio') ? 'audio' : 'image';
  let synced = false, syncError = '';
  if (ghEnabled()) {
    const buf = fs.readFileSync(req.file.path);
    const r = await ghPutFile(`uploads/${req.file.filename}`, buf, `upload: ${req.file.filename}`);
    synced = r.ok; syncError = r.error || '';
  }
  res.json({ url: `/uploads/${req.file.filename}`, name: req.file.originalname, type, size: req.file.size, synced, syncError, storage: storageMode() });
});

app.post('/api/content', requireAdmin, async (req, res) => {
  if (!req.body || typeof req.body !== 'object') return res.status(400).json({ error: 'Нет данных' });
  db = req.body;
  saveDB(db);
  let synced = false, syncError = '';
  if (ghEnabled()) {
    const r = await ghPutFile('data/content.json', Buffer.from(JSON.stringify(db, null, 2), 'utf8'), 'content: обновление с панели автора');
    synced = r.ok; syncError = r.error || '';
  }
  res.json({ ok: true, synced, syncError, storage: storageMode() });
});

// удаление файла из uploads (при замене/удалении)
app.post('/api/delete-file', requireAdmin, async (req, res) => {
  const url = String(req.body?.url || '');
  if (url.startsWith('/uploads/')) {
    const base = path.basename(url);
    const file = path.join(UPLOADS, base);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    if (ghEnabled()) { const r = await ghDeleteFile(`uploads/${base}`, `delete: ${base}`); if (!r.ok) console.error('[github] delete', r.error); }
  }
  res.json({ ok: true });
});

app.use((err, req, res, next) => {
  res.status(400).json({ error: err.message || 'Ошибка' });
});


// ==========================================================================
//  СОХРАННОСТЬ ДАННЫХ
//  1) Постоянный диск: задайте DATA_DIR и UPLOADS_DIR на диске (Render Disk).
//  2) Бесплатный Render без диска: задайте GITHUB_TOKEN и GITHUB_REPO — тогда
//     каждое сохранение и каждый загруженный файл автоматически коммитятся
//     в GitHub-репозиторий, и после перезапуска сервер поднимает их оттуда.
// ==========================================================================
function normalizeRepo(v) {
  let r = String(v || '').trim();
  r = r.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '').trim();
  return r;
}
const GH = {
  token: String(process.env.GITHUB_TOKEN || '').trim().replace(/^Bearer\s+/i, ''),
  repo: normalizeRepo(process.env.GITHUB_REPO),
  branch: String(process.env.GITHUB_BRANCH || '').trim(),
};
const GH_API = (process.env.GITHUB_API_BASE || 'https://api.github.com').replace(/\/+$/, '');
let ghBranchCache = '';
let ghLastError = '';
const ghEnabled = () => !!(GH.token && GH.repo);

async function ghFetch(path, opts = {}) {
  const cleanPath = String(path || '').replace(/^\/+/, '');
  const res = await fetch(`${GH_API}/repos/${GH.repo}${cleanPath ? '/' + cleanPath : ''}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${GH.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'galaxy-destroyer-portfolio',
      ...(opts.headers || {}),
    },
  });
  return res;
}
// понятная расшифровка ошибок GitHub
function ghExplain(status, text) {
  const t = String(text || '');
  if (status === 401) return 'Токен не подошёл (401 Bad credentials). Проверьте, что GITHUB_TOKEN скопирован целиком, без пробелов, и не удалён на GitHub.';
  if (status === 403) {
    if (/rate limit/i.test(t)) return 'GitHub временно ограничил запросы (403 rate limit). Повторите через пару минут.';
    return 'У токена нет прав на запись (403). Создайте classic-токен с галочкой «repo» (или fine-grained — с правом Contents: Read and write) и обновите GITHUB_TOKEN на Render.';
  }
  if (status === 404) return `Репозиторий «${GH.repo}» не найден или токен не имеет к нему доступа (404). Проверьте GITHUB_REPO — он должен быть в виде «логин/название-репозитория», и что токен создан под тем же аккаунтом.`;
  if (status === 422) return 'GitHub отклонил запрос (422). Чаще всего это неверная ветка (ожидается main) или конфликт версий файла.';
  if (status === 409) return 'Конфликт версий файла в GitHub (409). Повторите сохранение.';
  return `GitHub ответил ошибкой ${status}: ${t.slice(0, 160)}`;
}

// определяем ветку: из GITHUB_BRANCH, иначе default_branch репозитория
async function ghBranch() {
  if (GH.branch) return GH.branch;
  if (ghBranchCache) return ghBranchCache;
  try {
    const r = await ghFetch('');
    if (r.ok) { const j = await r.json(); ghBranchCache = j.default_branch || 'main'; return ghBranchCache; }
  } catch (e) { /* ignore */ }
  ghBranchCache = 'main';
  return 'main';
}

// сохранить файл в репозиторий (с повтором при конфликте sha)
async function ghPutFile(repoPath, buffer, message) {
  if (!ghEnabled()) return { ok: false, error: 'Не заданы GITHUB_TOKEN или GITHUB_REPO' };
  try {
    const branch = await ghBranch();
    for (let attempt = 0; attempt < 3; attempt++) {
      let sha;
      const g = await ghFetch(`contents/${repoPath}?ref=${encodeURIComponent(branch)}`);
      if (g.status === 200) sha = (await g.json()).sha;
      else if (g.status !== 404) {
        const txt = await g.text();
        ghLastError = ghExplain(g.status, txt);
        console.error('[github] GET', repoPath, g.status, txt.slice(0, 200));
        return { ok: false, error: ghLastError, status: g.status };
      }
      const put = await ghFetch(`contents/${repoPath}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, content: buffer.toString('base64'), branch, ...(sha ? { sha } : {}) }),
      });
      if (put.ok) { ghLastError = ''; return { ok: true }; }
      const txt = await put.text();
      if (put.status === 409 && attempt < 2) { await new Promise(r => setTimeout(r, 350)); continue; }
      ghLastError = ghExplain(put.status, txt);
      console.error('[github] PUT', repoPath, put.status, txt.slice(0, 200));
      return { ok: false, error: ghLastError, status: put.status };
    }
    return { ok: false, error: ghLastError || 'Не удалось сохранить в GitHub' };
  } catch (e) {
    ghLastError = 'Нет связи с api.github.com: ' + e.message;
    console.error('[github] сеть', e.message);
    return { ok: false, error: ghLastError };
  }
}
async function ghDeleteFile(repoPath, message) {
  if (!ghEnabled()) return { ok: false };
  try {
    const branch = await ghBranch();
    const g = await ghFetch(`contents/${repoPath}?ref=${encodeURIComponent(branch)}`);
    if (g.status === 404) return { ok: true };
    if (g.status !== 200) return { ok: false, error: ghExplain(g.status, await g.text()) };
    const sha = (await g.json()).sha;
    const del = await ghFetch(`contents/${repoPath}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, sha, branch }),
    });
    return { ok: del.ok, error: del.ok ? '' : ghExplain(del.status, await del.text()) };
  } catch (e) { return { ok: false, error: e.message }; }
}
// восстановление из GitHub при старте (после сна/перезапуска Render)
let ghRestoreInfo = { at: 0, content: false, files: 0, error: '' };
async function ghRestore() {
  if (!ghEnabled()) return ghRestoreInfo;
  ghRestoreInfo = { at: Date.now(), content: false, files: 0, error: '' };
  try {
    const branch = await ghBranch();
    // 1) content.json
    const c = await ghFetch(`contents/data/content.json?ref=${encodeURIComponent(branch)}`);
    if (c.ok) {
      const j = await c.json();
      if (j.content) {
        const text = Buffer.from(j.content.replace(/\n/g, ''), 'base64').toString('utf8');
        const parsed = JSON.parse(text);
        db = parsed; saveDB(db); ghRestoreInfo.content = true;
      }
    } else if (c.status !== 404) {
      ghRestoreInfo.error = ghExplain(c.status, await c.text());
    }
    // 2) uploads/
    const u = await ghFetch(`contents/uploads?ref=${encodeURIComponent(branch)}`);
    if (u.ok) {
      const list = await u.json();
      for (const item of Array.isArray(list) ? list : []) {
        if (item.type !== 'file') continue;
        const dest = path.join(UPLOADS, item.name);
        if (fs.existsSync(dest) && fs.statSync(dest).size === item.size) continue;
        if (item.download_url) {
          const dl = await fetch(item.download_url, { headers: { Authorization: `Bearer ${GH.token}`, 'User-Agent': 'galaxy-destroyer-portfolio' } });
          if (dl.ok) { fs.writeFileSync(dest, Buffer.from(await dl.arrayBuffer())); ghRestoreInfo.files++; }
        } else if (item.url) {
          const f = await ghFetch(`contents/uploads/${encodeURIComponent(item.name)}?ref=${encodeURIComponent(branch)}`);
          if (f.ok) { const fj = await f.json(); if (fj.content) { fs.writeFileSync(dest, Buffer.from(fj.content.replace(/\n/g, ''), 'base64')); ghRestoreInfo.files++; } }
        }
      }
    } else if (u.status !== 404) {
      if (!ghRestoreInfo.error) ghRestoreInfo.error = ghExplain(u.status, await u.text());
    }
  } catch (e) {
    ghRestoreInfo.error = 'Нет связи с api.github.com: ' + e.message;
    console.error('[github] restore', e.message);
  }
  console.log(`[github] восстановление: контент ${ghRestoreInfo.content ? 'да' : 'нет'}, файлов скачано ${ghRestoreInfo.files}${ghRestoreInfo.error ? ', ошибка: ' + ghRestoreInfo.error : ''}`);
  return ghRestoreInfo;
}

function storageMode() {
  if (ghEnabled()) return 'github';
  if (process.env.DATA_DIR && process.env.UPLOADS_DIR) return 'disk';
  return 'ephemeral';
}

// живая проверка подключения к GitHub (для кнопки в панели)
app.get('/api/storage/check', requireAdmin, async (req, res) => {
  if (!GH.token && !GH.repo) return res.json({ ok: false, error: 'Переменные GITHUB_TOKEN и GITHUB_REPO не заданы на Render (Environment).' });
  if (!GH.token) return res.json({ ok: false, error: 'Не задан GITHUB_TOKEN.' });
  if (!GH.repo) return res.json({ ok: false, error: 'Не задан GITHUB_REPO (должен быть «логин/название-репозитория»).' });
  try {
    const r = await ghFetch('');
    const txt = await r.text();
    if (!r.ok) return res.json({ ok: false, error: ghExplain(r.status, txt), repo: GH.repo });
    const j = JSON.parse(txt);
    const perms = j.permissions || {};
    if (j.permissions && !(perms.push || perms.admin || perms.maintain)) {
      return res.json({ ok: false, repo: GH.repo, error: 'Токен видит репозиторий, но не может в него писать: нет прав push. Нужен classic-токен с галочкой «repo».' });
    }
    const br = await ghBranch();
    const b = await ghFetch(`branches/${encodeURIComponent(br)}`);
    if (!b.ok) return res.json({ ok: false, repo: GH.repo, error: `Репозиторий доступен, но ветка «${br}» не найдена.` });
    return res.json({ ok: true, repo: GH.repo, branch: br });
  } catch (e) {
    return res.json({ ok: false, error: 'Нет связи с api.github.com: ' + e.message });
  }
});

app.get('/api/storage', (req, res) => res.json({
  mode: storageMode(),
  github: ghEnabled(),
  repo: ghEnabled() ? GH.repo : '',
  disk: !!(process.env.DATA_DIR && process.env.UPLOADS_DIR),
  lastError: ghLastError || ghRestoreInfo.error || '',
  restored: { content: ghRestoreInfo.content, files: ghRestoreInfo.files, at: ghRestoreInfo.at },
}));

// ---------- резервная копия: ZIP (без сжатия) с content.json и uploads ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(files) {
  const chunks = [], central = [];
  let offset = 0;
  const dosTime = () => { const d = new Date(); return { time: ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF, date: (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF }; };
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = f.data;
    const crc = crc32(data);
    const { time, date } = dosTime();
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); local.writeUInt16LE(time, 10); local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    chunks.push(local, name, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(0, 10); cen.writeUInt16LE(time, 12); cen.writeUInt16LE(date, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += local.length + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cd, end]);
}
app.get('/api/backup', requireAdmin, (req, res) => {
  const files = [{ name: 'data/content.json', data: Buffer.from(JSON.stringify(db, null, 2), 'utf8') }];
  for (const f of fs.readdirSync(UPLOADS)) {
    const p = path.join(UPLOADS, f);
    if (fs.statSync(p).isFile()) files.push({ name: `uploads/${f}`, data: fs.readFileSync(p) });
  }
  const zip = makeZip(files);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="galaxy-destroyer-backup.zip"');
  res.send(zip);
});

app.listen(PORT, async () => {
  console.log(`\n  ✦ Galaxy Destroyer — серебряное барокко\n  Сайт:   http://localhost:${PORT}\n  Админ:  http://localhost:${PORT}/admin.html  (admin / ${ADMIN_PASSWORD})\n  Хранение: ${storageMode()}${ghEnabled() ? ' (' + GH.repo + ')' : ''}\n`);
  if (ghEnabled()) await ghRestore();
});
