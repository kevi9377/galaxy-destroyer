/* ==========================================================================
   Galaxy Destroyer — публичная часть сайта
   Загружает контент из /api/content, рисует галерею, «Обо мне», музыку и лайтбокс
   ========================================================================== */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

  let content = null;
  let activeFilter = 'Все';
  let visibleWorks = [];
  let lbIndex = 0;

  // ---------- загрузка контента ----------
  async function loadContent() {
    // Если сайт открыт просто двойным кликом по index.html (file://) или без сервера —
    // берём встроенный контент из js/content.js
    if (location.protocol === 'file:') {
      content = window.__CONTENT__ || null;
      return;
    }
    try {
      const r = await fetch('api/content', { cache: 'no-store' });
      if (r.ok) { content = await r.json(); return; }
    } catch (e) { /* fallback ниже */ }
    content = window.__CONTENT__ || null;
  }

  // ---------- текст по data-edit ----------
  function applyTexts() {
    $$('[data-edit]').forEach(el => {
      const v = getPath(content, el.dataset.edit);
      if (typeof v === 'string') el.textContent = v;
    });
  }

  // ---------- галерея ----------
  const ICON_VIDEO = '<svg viewBox="0 0 24 24"><path d="M4 6h11v12H4z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15 10l5-3v10l-5-3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  const ICON_IMAGE = '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="9" cy="10" r="1.8" fill="currentColor"/><path d="M5 17l5-5 4 4 2-2 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';

  function renderFilters() {
    const box = $('#filters');
    const cats = ['Все'];
    (content.works || []).forEach(w => { const c = (w.category || '').trim(); if (c && !cats.includes(c)) cats.push(c); });
    if (cats.length <= 2) { box.innerHTML = ''; return; }
    box.innerHTML = cats.map(c => `<button type="button" class="filter-btn${c === activeFilter ? ' active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    $$('.filter-btn', box).forEach(b => b.addEventListener('click', () => {
      activeFilter = b.dataset.cat;
      renderFilters(); renderGallery();
    }));
  }

  function mediaHTML(w, opts = {}) {
    const url = w.mediaUrl || '';
    const poster = w.poster ? ` poster="${esc(w.poster)}"` : '';
    if (w.mediaType === 'video' || /\.(mp4|webm|mov|m4v|ogv)(\?|$)/i.test(url)) {
      return `<video src="${esc(url)}"${poster} muted loop playsinline preload="metadata" ${opts.controls ? 'controls' : ''}></video>`;
    }
    return `<img src="${esc(url)}" alt="${esc(w.title || '')}" loading="lazy">`;
  }

  function renderGallery() {
    const grid = $('#galleryGrid');
    const all = content.works || [];
    visibleWorks = activeFilter === 'Все' ? all : all.filter(w => (w.category || '').trim() === activeFilter);
    $('#worksCount').textContent = all.length;
    if (!visibleWorks.length) {
      grid.innerHTML = '<div class="empty-note">Пока здесь пусто — работы скоро появятся.</div>';
      return;
    }
    grid.innerHTML = visibleWorks.map((w, i) => {
      const isVideo = w.mediaType === 'video' || /\.(mp4|webm|mov|m4v|ogv)(\?|$)/i.test(w.mediaUrl || '');
      const span = 'normal';
      return `<article class="work ${span} reveal" data-i="${i}" tabindex="0" role="button" aria-label="Открыть работу ${esc(w.title || '')}">
        <div class="work-frame">
          <svg class="corner-fr tl" viewBox="0 0 230 230" aria-hidden="true"><use href="#cornerSmall"/></svg>
          <svg class="corner-fr tr" viewBox="0 0 230 230" aria-hidden="true"><use href="#cornerSmall"/></svg>
          <svg class="corner-fr bl" viewBox="0 0 230 230" aria-hidden="true"><use href="#cornerSmall"/></svg>
          <svg class="corner-fr br" viewBox="0 0 230 230" aria-hidden="true"><use href="#cornerSmall"/></svg>
          ${isVideo ? `<span class="work-badge">${ICON_VIDEO}Видео</span>` : ''}
          <div class="work-media">${mediaHTML(w)}</div>
        </div>
        <div class="work-info">
          <h3 class="work-title">${esc(w.title || 'Без названия')}</h3>
          <div class="work-meta">${esc(w.category || '')}${w.year ? ' · ' + esc(w.year) : ''}</div>
          ${w.description ? `<p class="work-desc">${esc(w.description)}</p>` : ''}
        </div>
      </article>`;
    }).join('');
    // авто-проигрывание видео в карточках (без звука)
    $$('video', grid).forEach(v => { v.play().catch(() => {}); });
    $$('.work', grid).forEach(el => {
      const open = () => openLightbox(+el.dataset.i);
      el.addEventListener('click', open);
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
    // первые карточки показываем сразу, остальные — по мере скролла
    $$('.work', grid).forEach((el, i) => { if (i < 4) el.classList.add('in'); });
    observeReveal();
  }

  // ---------- лайтбокс ----------
  function openLightbox(i) {
    lbIndex = i;
    renderLightbox();
    const lb = $('#lightbox');
    lb.hidden = false;
    document.body.style.overflow = 'hidden';
    $('#lbNext').focus({ preventScroll: true });
  }
  function closeLightbox() {
    const lb = $('#lightbox');
    lb.hidden = true; document.body.style.overflow = '';
    $('#lbStage').innerHTML = '';
  }
  function renderLightbox() {
    const w = visibleWorks[lbIndex];
    if (!w) return;
    $('#lbStage').innerHTML = mediaHTML(w, { controls: true });
    const v = $('#lbStage video'); if (v) { v.muted = false; v.loop = true; v.play().catch(() => {}); }
    $('#lbTitle').textContent = w.title || 'Без названия';
    $('#lbDesc').textContent = w.description || '';
    $('#lbMeta').textContent = [w.category, w.year].filter(Boolean).join(' · ');
  }
  function stepLightbox(d) {
    if (!visibleWorks.length) return;
    lbIndex = (lbIndex + d + visibleWorks.length) % visibleWorks.length;
    renderLightbox();
  }

  // ---------- обо мне / контакты ----------
  function renderAbout() {
    const a = content.site?.about || {};
    $('#aboutPortrait').innerHTML = mediaHTML({ mediaUrl: a.portrait, mediaType: /\.(mp4|webm|mov)(\?|$)/i.test(a.portrait || '') ? 'video' : 'image', title: 'Портрет' });
    const pv = $('#aboutPortrait video'); if (pv) { pv.muted = true; pv.loop = true; pv.play().catch(() => {}); }
    $('#skills').innerHTML = (a.skills || []).map(s => `<span class="tag">${esc(s)}</span>`).join('');
    $('#facts').innerHTML = (a.facts || []).map(f => `<div class="fact"><span class="fact-val">${esc(f.value)}</span><span class="fact-label">${esc(f.label)}</span></div>`).join('');
    const c = content.site?.contact || {};
    const items = [];
    if (c.email) items.push({ href: 'mailto:' + c.email, text: c.email, icon: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 7l8.5 6 8.5-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>' });
    if (c.telegram) items.push({ href: c.telegram.startsWith('http') ? c.telegram : 'https://t.me/' + c.telegram.replace(/^@/, ''), text: c.telegram, icon: '<svg viewBox="0 0 24 24"><path d="M21 4L2.5 11.2l5.6 2 2 6.3 3-4.1 5.2 3.9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>' });
    if (c.instagram) items.push({ href: c.instagram.startsWith('http') ? c.instagram : 'https://instagram.com/' + c.instagram.replace(/^@/, ''), text: c.instagram, icon: '<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="7" r="1.2" fill="currentColor"/></svg>' });
    $('#contacts').innerHTML = items.map(it => `<a class="contact-item" href="${esc(it.href)}" target="_blank" rel="noopener">${it.icon}<span>${esc(it.text)}</span></a>`).join('');
  }

  // ---------- музыка ----------
  let audio, musicBtn, toastTimer = null;
  function initMusic() {
    audio = $('#bgAudio'); musicBtn = $('#musicBtn');
    const m = content.site?.music || {};
    if (!m.enabled || !m.url) { musicBtn.style.display = 'none'; return; }
    audio.src = m.url;
    audio.volume = Math.min(1, Math.max(0, m.volume ?? 0.55));
    musicBtn.title = m.title ? `Музыка: ${m.title}` : 'Музыка';
    const savedOff = localStorage.getItem('sb_music_off') === '1';
    const setPlaying = on => { musicBtn.classList.toggle('muted', !on); musicBtn.setAttribute('aria-pressed', on ? 'true' : 'false'); };
    setPlaying(false);
    const attempt = () => {
      audio.play().then(() => { setPlaying(true); hideMusicToast(); }).catch(() => {
        setPlaying(false);
        if (!savedOff) showMusicToast();
      });
    };
    if (!savedOff && m.autoplay !== false) attempt();
    // если браузер заблокировал автозапуск — включаем при первом действии гостя
    const unlock = () => {
      if (localStorage.getItem('sb_music_off') === '1') return;
      if (audio.paused) audio.play().then(() => setPlaying(true)).catch(() => {});
    };
    ['pointerdown', 'keydown', 'touchstart'].forEach(ev => window.addEventListener(ev, unlock, { passive: true }));
    musicBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (audio.paused) { localStorage.removeItem('sb_music_off'); audio.play().then(() => setPlaying(true)).catch(() => {}); }
      else { localStorage.setItem('sb_music_off', '1'); audio.pause(); setPlaying(false); }
      hideMusicToast();
    });
    audio.addEventListener('play', () => setPlaying(true));
    audio.addEventListener('pause', () => setPlaying(false));
  }
  function showMusicToast() {
    if ($('#musicToast')) return;
    const t = document.createElement('div'); t.id = 'musicToast'; t.className = 'music-toast';
    t.innerHTML = '<span>♪ Включить музыку?</span><button type="button" id="musicToastYes">Включить</button><button type="button" id="musicToastNo">Без музыки</button>';
    document.body.appendChild(t);
    $('#musicToastYes').addEventListener('click', e => {
      e.stopPropagation(); localStorage.removeItem('sb_music_off');
      audio.play().then(() => { musicBtn.classList.remove('muted'); hideMusicToast(); }).catch(() => hideMusicToast());
    });
    $('#musicToastNo').addEventListener('click', e => {
      e.stopPropagation(); localStorage.setItem('sb_music_off', '1'); musicBtn.classList.add('muted'); hideMusicToast();
    });
    requestAnimationFrame(() => t.classList.add('show'));
    clearTimeout(toastTimer); toastTimer = setTimeout(hideMusicToast, 12000);
  }
  function hideMusicToast() { const t = $('#musicToast'); if (t) { t.classList.remove('show'); setTimeout(() => t.remove(), 500); } }

  // ---------- анимация появления ----------
  let io = null;
  function observeReveal() {
    if (!('IntersectionObserver' in window)) { $$('.reveal').forEach(e => e.classList.add('in')); return; }
    if (!io) io = new IntersectionObserver(entries => {
      entries.forEach(en => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } });
    }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
    $$('.reveal:not(.in)').forEach(e => io.observe(e));
  }

  // ---------- события ----------
  function bindGlobal() {
    $$('[data-close]').forEach(b => b.addEventListener('click', closeLightbox));
    $('#lbPrev').addEventListener('click', e => { e.stopPropagation(); stepLightbox(-1); });
    $('#lbNext').addEventListener('click', e => { e.stopPropagation(); stepLightbox(1); });
    document.addEventListener('keydown', e => {
      if ($('#lightbox').hidden) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') stepLightbox(-1);
      if (e.key === 'ArrowRight') stepLightbox(1);
    });
  }

  async function init() {
    await loadContent();
    if (!content) return;
    applyTexts();
    renderFilters();
    renderGallery();
    renderAbout();
    initMusic();
    bindGlobal();
    observeReveal();
    // плавный скролл к якорям
    $$('a[href^="#"]').forEach(a => a.addEventListener('click', e => {
      const t = document.querySelector(a.getAttribute('href')); if (t) { e.preventDefault(); t.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    }));
  }
  document.addEventListener('DOMContentLoaded', init);
})();
