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
  let synced = false;
  if (ghEnabled()) {
    const buf = fs.readFileSync(req.file.path);
    synced = await ghPutFile(`uploads/${req.file.filename}`, buf, `upload: ${req.file.filename}`);
  }
  res.json({ url: `/uploads/${req.file.filename}`, name: req.file.originalname, type, size: req.file.size, synced, storage: storageMode() });
});

app.post('/api/content', requireAdmin, async (req, res) => {
  if (!req.body || typeof req.body !== 'object') return res.status(400).json({ error: 'Нет данных' });
  db = req.body;
  saveDB(db);
  let synced = false;
  if (ghEnabled()) {
    synced = await ghPutFile('data/content.json', Buffer.from(JSON.stringify(db, null, 2), 'utf8'), 'content: обновление с панели автора');
  }
  res.json({ ok: true, synced, storage: storageMode() });
});

// удаление файла из uploads (при замене/удалении)
app.post('/api/delete-file', requireAdmin, async (req, res) => {
  const url = String(req.body?.url || '');
  if (url.startsWith('/uploads/')) {
    const base = path.basename(url);
    const file = path.join(UPLOADS, base);
    if (fs.existsSync(file)) fs.unlinkSync(file);
    if (ghEnabled()) await ghDeleteFile(`uploads/${base}`, `delete: ${base}`);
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
const GH = {
  token: process.env.GITHUB_TOKEN || '',
  repo: process.env.GITHUB_REPO || '',            // например: username/galaxy-destroyer
  branch: process.env.GITHUB_BRANCH || 'main',
};
const ghEnabled = () => !!(GH.token && GH.repo);

async function ghFetch(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${GH.repo}/${path}`, {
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
async function ghPutFile(repoPath, buffer, message) {
  if (!ghEnabled()) return false;
  try {
    let sha;
    const g = await ghFetch(`${repoPath}?ref=${encodeURIComponent(GH.branch)}`);
    if (g.status === 200) sha = (await g.json()).sha;
    else if (g.status !== 404) throw new Error(`GitHub GET ${g.status}: ${(await g.text()).slice(0, 200)}`);
    const put = await ghFetch(repoPath, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, content: buffer.toString('base64'), branch: GH.branch, ...(sha ? { sha } : {}) }),
    });
    if (!put.ok) throw new Error(`GitHub PUT ${put.status}: ${(await put.text()).slice(0, 200)}`);
    return true;
  } catch (e) {
    console.error('[github] не удалось сохранить', repoPath, e.message);
    return false;
  }
}
async function ghDeleteFile(repoPath, message) {
  if (!ghEnabled()) return false;
  try {
    const g = await ghFetch(`${repoPath}?ref=${encodeURIComponent(GH.branch)}`);
    if (g.status === 404) return true;
    if (g.status !== 200) return false;
    const sha = (await g.json()).sha;
    const del = await ghFetch(repoPath, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, sha, branch: GH.branch }),
    });
    return del.ok;
  } catch (e) { console.error('[github] delete', e.message); return false; }
}
function storageMode() {
  if (ghEnabled()) return 'github';
  if (process.env.DATA_DIR && process.env.UPLOADS_DIR) return 'disk';
  return 'ephemeral';
}

app.get('/api/storage', (req, res) => res.json({
  mode: storageMode(),
  github: ghEnabled(),
  repo: ghEnabled() ? GH.repo : '',
  disk: !!(process.env.DATA_DIR && process.env.UPLOADS_DIR),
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

app.listen(PORT, () => {
  console.log(`\n  ✦ Galaxy Destroyer — серебряное барокко\n  Сайт:   http://localhost:${PORT}\n  Админ:  http://localhost:${PORT}/admin.html  (admin / ${ADMIN_PASSWORD})\n  Хранение: ${storageMode()}${ghEnabled() ? ' (' + GH.repo + ')' : ''}\n`);
});
