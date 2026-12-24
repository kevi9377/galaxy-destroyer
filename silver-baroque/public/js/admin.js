/* ==========================================================================
   Панель автора: вход, редактирование любых надписей, работы (фото/видео),
   «Обо мне», музыка, контакты. Сохранение — в data/content.json на сервере.
   ========================================================================== */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
  const setPath = (o, p, v) => { const ks = p.split('.'); let cur = o; ks.slice(0, -1).forEach(k => { if (cur[k] == null) cur[k] = {}; cur = cur[k]; }); cur[ks[ks.length - 1]] = v; };

  let content = null;
  let dirty = false;

  // ---------- утилиты ----------
  async function api(url, opts = {}) {
    const r = await fetch(url, { credentials: 'same-origin', ...opts });
    if (r.status === 401) { showLogin(); throw new Error('Требуется вход'); }
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : await r.text();
    if (!r.ok) throw new Error(data.error || 'Ошибка сервера');
    return data;
  }
  function toast(msg, isErr = false) {
    const t = $('#adminToast'); t.textContent = msg; t.classList.toggle('err', isErr); t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), isErr ? 9000 : 3200);
  }
  function markDirty() { dirty = true; $('#saveAllBtn').textContent = 'Сохранить изменения •'; }

  async function uploadFile(file, onProgress) {
    const fd = new FormData(); fd.append('file', file);
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload');
      xhr.upload.onprogress = e => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        try { const j = JSON.parse(xhr.responseText); if (xhr.status >= 200 && xhr.status < 300) resolve(j); else reject(new Error(j.error || 'Ошибка загрузки')); }
        catch (e) { reject(new Error('Ошибка ответа сервера')); }
      };
      xhr.onerror = () => reject(new Error('Сеть недоступна'));
      xhr.send(fd);
    });
  }

  // ---------- вход ----------
  function showLogin() { $('#loginScreen').hidden = false; $('#adminApp').hidden = true; $('#loginUser').focus(); }
  function showAdmin() { $('#loginScreen').hidden = true; $('#adminApp').hidden = false; }

  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const login = $('#loginUser').value.trim(), password = $('#loginPass').value;
    const err = $('#loginError'); err.hidden = true;
    try {
      await api('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, password }) });
      $('#loginPass').value = '';
      await boot();
    } catch (ex) { err.hidden = false; err.textContent = ex.message || 'Неверный логин или пароль'; }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/logout', { method: 'POST' }); } catch {}
    showLogin();
  });

  // ---------- поля ----------
  function field({ label, path, type = 'text', hint = '', full = false, value }) {
    const v = value !== undefined ? value : getPath(content, path);
    const cls = `field${full ? ' full' : ''}`;
    if (type === 'textarea') {
      return `<label class="${cls}"><span>${esc(label)}</span><textarea data-path="${esc(path)}" rows="3">${esc(v ?? '')}</textarea>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
    }
    return `<label class="${cls}"><span>${esc(label)}</span><input type="${type}" data-path="${esc(path)}" value="${esc(v ?? '')}" ${type === 'range' ? 'min="0" max="1" step="0.05"' : ''}>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
  }
  function bindInputs(root) {
    $$('[data-path]', root).forEach(inp => {
      inp.addEventListener('input', () => { setPath(content, inp.dataset.path, inp.type === 'number' || inp.type === 'range' ? +inp.value : inp.value); markDirty(); });
    });
  }

  // ---------- вкладка «Надписи» ----------
  function renderTexts() {
    const f = $('#textsForm');
    f.innerHTML = [
      field({ label: 'Название сайта (в шапке)', path: 'site.brand' }),
      field({ label: 'Подпись под названием', path: 'site.brandSub' }),
      field({ label: 'Пункт меню 1', path: 'site.nav.home' }),
      field({ label: 'Пункт меню 2', path: 'site.nav.about' }),
      field({ label: 'Пункт меню 3', path: 'site.nav.contact' }),
      field({ label: 'Ссылка входа для автора', path: 'site.labels.admin' }),
      field({ label: 'Первый экран: надзаголовок', path: 'site.hero.eyebrow' }),
      field({ label: 'Первый экран: заголовок', path: 'site.hero.title' }),
      field({ label: 'Первый экран: подзаголовок', path: 'site.hero.subtitle', type: 'textarea', full: true }),
      field({ label: 'Кнопка 1', path: 'site.hero.cta' }),
      field({ label: 'Кнопка 2', path: 'site.hero.cta2' }),
      field({ label: 'Галерея: надзаголовок', path: 'site.gallery.eyebrow' }),
      field({ label: 'Галерея: заголовок', path: 'site.gallery.title' }),
      field({ label: 'Галерея: подзаголовок', path: 'site.gallery.subtitle', type: 'textarea', full: true }),
      field({ label: 'Счётчик работ: подпись', path: 'site.labels.worksCount' }),
      field({ label: 'Подвал: строка 1', path: 'site.footer.line1' }),
      field({ label: 'Подвал: строка 2', path: 'site.footer.line2' }),
    ].join('');
    bindInputs(f);
  }

  // ---------- вкладка «Обо мне» ----------
  function renderAbout() {
    const f = $('#aboutForm');
    f.innerHTML = [
      field({ label: 'Надзаголовок', path: 'site.about.eyebrow' }),
      field({ label: 'Заголовок', path: 'site.about.title' }),
      field({ label: 'Приветствие (крупный текст)', path: 'site.about.lead', type: 'textarea', full: true }),
      field({ label: 'Абзац 1', path: 'site.about.text1', type: 'textarea', full: true }),
      field({ label: 'Абзац 2', path: 'site.about.text2', type: 'textarea', full: true }),
      field({ label: 'Цитата', path: 'site.about.quote' }),
      field({ label: 'Навыки (через запятую)', path: '__skills', value: (content.site.about.skills || []).join(', '), full: true }),
      field({ label: 'Заголовок блока навыков', path: 'site.about.skillsTitle' }),
      field({ label: 'Заголовок блока фактов', path: 'site.about.factsTitle' }),
    ].join('') + `
      <div class="field full">
        <span>Портрет (фото или видео)</span>
        <div class="we-preview" id="portraitPreview" style="max-width:260px"></div>
        <div class="we-drop" id="portraitDrop" style="max-width:260px"><b>Загрузить портрет</b><span>JPG, PNG, WebP или MP4/WebM</span></div>
      </div>
      <div class="field full"><span>Факты (подписи и значения)</span><div id="factsEditor" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px"></div></div>`;
    // особое поле навыков
    const skillsInp = $('[data-path="__skills"]', f);
    skillsInp.addEventListener('input', () => { content.site.about.skills = skillsInp.value.split(',').map(s => s.trim()).filter(Boolean); markDirty(); });
    renderPortrait(); renderFacts();
    bindInputs(f);
  }
  function renderPortrait() {
    const box = $('#portraitPreview'), url = content.site.about.portrait || '';
    const isVid = /\.(mp4|webm|mov)(\?|$)/i.test(url);
    box.innerHTML = url ? (isVid ? `<video src="${esc(url)}" muted loop playsinline autoplay></video>` : `<img src="${esc(url)}" alt="">`) : '<div class="empty">Портрет не задан</div>';
    const drop = $('#portraitDrop');
    drop.onclick = () => pickFile('image/*,video/*', async file => {
      drop.innerHTML = '<b>Загрузка…</b><span>пожалуйста, подождите</span>';
      try { const res = await uploadFile(file); content.site.about.portrait = res.url; renderPortrait(); markDirty(); toast('Портрет загружен'); }
      catch (e) { toast(e.message, true); renderPortrait(); }
    });
  }
  function renderFacts() {
    const box = $('#factsEditor'); const facts = content.site.about.facts || [];
    box.innerHTML = facts.map((f, i) => `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><input data-fact="label" data-i="${i}" value="${esc(f.label)}" placeholder="Подпись"><input data-fact="value" data-i="${i}" value="${esc(f.value)}" placeholder="Значение"></div>`).join('') +
      `<button class="btn btn-ghost btn-sm" type="button" id="addFactBtn" style="justify-self:start">＋ факт</button>`;
    $$('input[data-fact]', box).forEach(inp => inp.addEventListener('input', () => { content.site.about.facts[+inp.dataset.i][inp.dataset.fact] = inp.value; markDirty(); }));
    $('#addFactBtn').onclick = () => { content.site.about.facts.push({ label: 'Подпись', value: 'Значение' }); renderFacts(); markDirty(); };
  }

  // ---------- вкладка «Работы» ----------
  function renderWorks() {
    const box = $('#worksEditor');
    if (!content.works.length) { box.innerHTML = '<div class="empty-note">Работ пока нет — нажмите «Добавить работу».</div>'; return; }
    box.innerHTML = content.works.map((w, i) => {
      const isVid = w.mediaType === 'video' || /\.(mp4|webm|mov|m4v|ogv)(\?|$)/i.test(w.mediaUrl || '');
      const prev = w.mediaUrl
        ? (isVid ? `<video src="${esc(w.mediaUrl)}" ${w.poster ? `poster="${esc(w.poster)}"` : ''} muted loop playsinline autoplay></video>` : `<img src="${esc(w.mediaUrl)}" alt="">`)
        : '<div class="empty">Медиа не выбрано</div>';
      return `<div class="card-panel work-edit" data-i="${i}">
        <div class="we-media">
          <div class="we-preview">${prev}</div>
          <div class="we-drop" data-drop="${i}"><b>Загрузить фото или видео</b><span>JPG, PNG, WebP, GIF · MP4, WebM, MOV</span></div>
          <div class="upload-progress" data-prog="${i}" hidden><i></i></div>
        </div>
        <div class="we-fields">
          <label class="field"><span>Название работы</span><input data-w="title" data-i="${i}" value="${esc(w.title || '')}"></label>
          <label class="field"><span>Категория</span><input data-w="category" data-i="${i}" value="${esc(w.category || '')}" list="catList"></label>
          <label class="field"><span>Год</span><input data-w="year" data-i="${i}" value="${esc(w.year || '')}"></label>
          <label class="field"><span>Тип медиа</span>
            <select data-w="mediaType" data-i="${i}"><option value="image" ${!isVid ? 'selected' : ''}>Изображение</option><option value="video" ${isVid ? 'selected' : ''}>Видео</option></select></label>
          <label class="field full"><span>Описание</span><textarea data-w="description" data-i="${i}" rows="2">${esc(w.description || '')}</textarea></label>
          <div class="we-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-replace="${i}">Заменить медиа</button>
            <button class="btn btn-ghost btn-sm" type="button" data-remove-media="${i}">Убрать медиа</button>
            <div class="we-order">
              <button class="mini-btn" type="button" data-up="${i}" title="Выше">↑</button>
              <button class="mini-btn" type="button" data-down="${i}" title="Ниже">↓</button>
              <button class="mini-btn danger" type="button" data-del="${i}" title="Удалить работу">✕</button>
            </div>
          </div>
        </div>
      </div>`;
    }).join('') + `<datalist id="catList">${[...new Set(content.works.map(w => w.category).filter(Boolean))].map(c => `<option value="${esc(c)}">`).join('')}</datalist>`;
    // события
    $$('[data-w]', box).forEach(inp => inp.addEventListener('input', () => { content.works[+inp.dataset.i][inp.dataset.w] = inp.value; markDirty(); }));
    $$('[data-drop],[data-replace]', box).forEach(el => el.addEventListener('click', () => {
      const i = +(el.dataset.drop ?? el.dataset.replace);
      pickFile('image/*,video/*', async file => {
        const prog = $(`[data-prog="${i}"]`, box); prog.hidden = false; const bar = prog.querySelector('i');
        try {
          const res = await uploadFile(file, p => { bar.style.width = Math.round(p * 100) + '%'; });
          content.works[i].mediaUrl = res.url;
          content.works[i].mediaType = res.type === 'video' ? 'video' : 'image';
          if (res.type === 'video') content.works[i].poster = '';
          renderWorks(); markDirty(); if (res.storage === 'github') toast(res.synced ? 'Медиа загружено и сохранено в GitHub' : ('Медиа загружено на сайт, но НЕ в GitHub: ' + (res.syncError || 'проверьте токен')), !res.synced); else toast('Медиа загружено');
        } catch (e) { toast(e.message, true); prog.hidden = true; }
      });
    }));
    $$('[data-remove-media]', box).forEach(b => b.addEventListener('click', () => { const i = +b.dataset.removeMedia; content.works[i].mediaUrl = ''; content.works[i].poster = ''; renderWorks(); markDirty(); }));
    $$('[data-up]', box).forEach(b => b.addEventListener('click', () => { const i = +b.dataset.up; if (i > 0) { [content.works[i - 1], content.works[i]] = [content.works[i], content.works[i - 1]]; renderWorks(); markDirty(); } }));
    $$('[data-down]', box).forEach(b => b.addEventListener('click', () => { const i = +b.dataset.down; if (i < content.works.length - 1) { [content.works[i + 1], content.works[i]] = [content.works[i], content.works[i + 1]]; renderWorks(); markDirty(); } }));
    $$('[data-del]', box).forEach(b => b.addEventListener('click', () => {
      const i = +b.dataset.del;
      if (confirm(`Удалить работу «${content.works[i].title || 'без названия'}»?`)) { content.works.splice(i, 1); renderWorks(); markDirty(); }
    }));
  }
  $('#addWorkBtn').addEventListener('click', () => {
    content.works.push({ id: 'w' + Date.now(), title: 'Новая работа', category: '', year: String(new Date().getFullYear()), description: '', mediaType: 'image', mediaUrl: '', poster: '' });
    renderWorks(); markDirty();
    const last = $('.work-edit:last-of-type'); if (last) last.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  // ---------- вкладка «Музыка» ----------
  function renderMusic() {
    const m = content.site.music || (content.site.music = {});
    $('#musicPreview').src = m.url || '';
    $('#musicFileName').textContent = m.url ? (m.title || m.url.split('/').pop()) : 'Файл не выбран';
    const volPct = Math.round((m.volume ?? 0.55) * 100);
    $('#musicForm').innerHTML = [
      field({ label: 'Подпись к композиции', path: 'site.music.title' }),
      `<label class="field"><span>Громкость: <b id="volVal">${volPct}%</b></span><input type="range" min="0" max="100" step="5" value="${volPct}" id="volRange"></label>`,
      `<label class="field full check"><input type="checkbox" data-path="site.music.enabled" ${m.enabled ? 'checked' : ''}><span>Музыка включена на сайте</span></label>`,
      `<label class="field full check"><input type="checkbox" data-path="site.music.autoplay" ${m.autoplay !== false ? 'checked' : ''}><span>Включать автоматически при открытии сайта</span></label>`,
    ].join('');
    bindInputs($('#musicForm'));
    const vr = $('#volRange');
    if (vr) vr.addEventListener('input', () => { content.site.music.volume = +vr.value / 100; $('#volVal').textContent = vr.value + '%'; markDirty(); });
    $$('input[type=checkbox]', $('#musicForm')).forEach(cb => cb.addEventListener('change', () => { setPath(content, cb.dataset.path, cb.checked); markDirty(); }));
  }
  function bindMusicUpload() {
    const drop = $('#musicDrop'), input = $('#musicFile');
    const handle = async file => {
      if (!file) return;
      $('#musicFileName').textContent = 'Загрузка: ' + file.name;
      try {
        const res = await uploadFile(file);
        if (res.type !== 'audio') { toast('Это не аудиофайл', true); return; }
        content.site.music.url = res.url;
        if (!content.site.music.title || /^demo/i.test(content.site.music.title)) content.site.music.title = file.name.replace(/\.[^.]+$/, '');
        content.site.music.enabled = true;
        renderMusic(); markDirty(); if (res.storage === 'github') toast(res.synced ? 'Музыка загружена и сохранена в GitHub' : ('Музыка загружена на сайт, но НЕ в GitHub: ' + (res.syncError || 'проверьте токен')), !res.synced); else toast('Музыка загружена');
      } catch (e) { toast(e.message, true); }
    };
    $('#musicPickBtn').addEventListener('click', e => { e.stopPropagation(); input.click(); });
    drop.addEventListener('click', () => input.click());
    input.addEventListener('change', () => handle(input.files[0]));
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('drag'); handle(e.dataTransfer.files[0]); });
    $('#musicRemoveBtn').addEventListener('click', () => { content.site.music.url = ''; content.site.music.enabled = false; renderMusic(); markDirty(); toast('Музыка убрана'); });
  }

  // ---------- вкладка «Оформление и контакты» ----------
  function renderLook() {
    const f = $('#lookForm');
    f.innerHTML = [
      field({ label: 'Связь: надзаголовок', path: 'site.contact.eyebrow' }),
      field({ label: 'Связь: заголовок', path: 'site.contact.title' }),
      field({ label: 'Связь: подзаголовок', path: 'site.contact.subtitle', type: 'textarea', full: true }),
      field({ label: 'E-mail', path: 'site.contact.email' }),
      field({ label: 'Telegram', path: 'site.contact.telegram', hint: '@ник или ссылка' }),
      field({ label: 'Instagram', path: 'site.contact.instagram', hint: '@ник или ссылка' }),
    ].join('');
    bindInputs(f);
  }

  // ---------- выбор файла ----------
  function pickFile(accept, cb) {
    const inp = $('#hiddenUpload'); inp.value = ''; inp.accept = accept;
    inp.onchange = () => { if (inp.files[0]) cb(inp.files[0]); };
    inp.click();
  }

  // ---------- вкладки ----------
  $$('.admin-tab').forEach(t => t.addEventListener('click', () => {
    $$('.admin-tab').forEach(x => x.classList.toggle('active', x === t));
    $$('.admin-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === t.dataset.tab));
  }));

  // ---------- сохранение ----------
  async function saveAll() {
    try {
      const btn = $('#saveAllBtn'); btn.disabled = true; btn.textContent = 'Сохранение…';
      const r = await api('/api/content', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(content) });
      dirty = false; btn.textContent = 'Сохранить изменения';
      if (r.storage === 'github') toast(r.synced ? 'Сохранено на сайте и в GitHub' : ('Сохранено на сайте, но НЕ в GitHub: ' + (r.syncError || 'проверьте токен')), !r.synced);
      else if (r.storage === 'ephemeral') toast('Сохранено — но без постоянного хранилища правки могут сброситься после перезапуска');
      else toast('Изменения сохранены — обновите сайт');
    } catch (e) { toast(e.message, true); $('#saveAllBtn').textContent = 'Сохранить изменения'; }
    finally { $('#saveAllBtn').disabled = false; }
  }
  $('#saveAllBtn').addEventListener('click', saveAll);
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveAll(); } });

  // ---------- индикатор сохранности ----------
  async function renderStorage() {
    const box = $('#storageNote');
    try {
      const st = await api('/api/storage');
      box.hidden = false;
      if (st.mode === 'github') {
        box.className = 'storage-note ok';
        box.innerHTML = `✓ Изменения сохраняются в GitHub (<b>${esc(st.repo)}</b>) — переживут перезапуск сайта. Если нужна копия всех файлов, нажмите «Резервная копия».`;
        if (st.lastError) box.innerHTML += `<br><b>Последняя ошибка GitHub:</b> ${esc(st.lastError)}`;
      } else if (st.mode === 'disk') {
        box.className = 'storage-note ok';
        box.innerHTML = '✓ Сайт работает с постоянным диском — надписи и загруженные файлы сохраняются навсегда.';
      } else {
        box.className = 'storage-note warn';
        box.innerHTML = '⚠ Сейчас сайт запущен без постоянного хранилища: после перезапуска или «сна» Render загруженные файлы и правки могут сброситься. <b>Перед большими изменениями нажмите «Резервная копия»</b> (скачается ZIP с надписями и файлами). Постоянное хранение включается настройками GITHUB_TOKEN/GITHUB_REPO или постоянным диском — см. README.';
        if (st.lastError) box.innerHTML += `<br><b>Последняя ошибка GitHub:</b> ${esc(st.lastError)}`;
      }
      // если GitHub настроен — даём кнопку живой проверки токена
      const chk = $('#storageCheck');
      if (st.github) {
        chk.hidden = false; chk.className = 'storage-check';
        chk.innerHTML = '<span>Хотите убедиться, что токен GitHub работает?</span><button class="btn btn-ghost btn-sm" type="button" id="checkGhBtn">Проверить подключение</button>';
        $('#checkGhBtn').addEventListener('click', checkGh);
      } else { chk.hidden = true; }
    } catch (e) { box.hidden = true; }
  }

  async function checkGh() {
    const chk = $('#storageCheck');
    chk.className = 'storage-check'; chk.innerHTML = '<span>Проверяю GitHub…</span>';
    try {
      const r = await api('/api/storage/check');
      if (r.ok) {
        chk.className = 'storage-check ok';
        chk.innerHTML = `<span>✓ Всё в порядке: репозиторий <code>${esc(r.repo)}</code>, ветка <code>${esc(r.branch)}</code>. Сохранения будут уходить в GitHub.</span><button class="btn btn-ghost btn-sm" type="button" id="checkGhBtn">Проверить ещё раз</button>`;
      } else {
        chk.className = 'storage-check err';
        chk.innerHTML = `<span>✕ ${esc(r.error || 'Ошибка подключения')}</span><button class="btn btn-ghost btn-sm" type="button" id="checkGhBtn">Проверить ещё раз</button>`;
      }
    } catch (e) {
      chk.className = 'storage-check err';
      chk.innerHTML = `<span>✕ ${esc(e.message || 'Ошибка')}</span>`;
    }
    const b = $('#checkGhBtn'); if (b) b.addEventListener('click', checkGh);
  }

  // ---------- запуск ----------
  async function boot() {
    const me = await api('/api/me');
    if (!me.admin) { showLogin(); return; }
    content = await api('/api/content');
    showAdmin();
    renderTexts(); renderAbout(); renderWorks(); renderMusic(); renderLook(); bindMusicUpload(); renderStorage();
    dirty = false; $('#saveAllBtn').textContent = 'Сохранить изменения';
    // если после сна Render поднял данные из GitHub — скажем об этом
    try {
      const st = await api('/api/storage');
      if (st.mode === 'github' && st.restored && (st.restored.content || st.restored.files > 0)) {
        toast(`Данные восстановлены из GitHub: надписи ${st.restored.content ? 'да' : 'нет'}, файлов ${st.restored.files}`);
      }
    } catch (e) {}
  }
  if (location.protocol === 'file:') {
    const card = document.querySelector('.login-card');
    const note = document.createElement('p');
    note.className = 'login-error';
    note.style.color = '#e9d9a8';
    note.style.marginTop = '14px';
    note.textContent = 'Панель автора работает только на запущенном сервере (npm start → http://localhost:3000/admin.html). Сейчас сайт открыт как файл — для просмотра это нормально.';
    card.appendChild(note);
  } else {
    boot().catch(e => { showLogin(); });
  }
})();
