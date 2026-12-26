const WORKER_URL = 'https://nedoput.dpdns.org';
const WORKER_URL_ALT = 'https://tg-proxy.nedoputhub.workers.dev';
const YANDEX_FUNC_URL = 'https://functions.yandexcloud.net/d4eqst9hgrsh7kc7m2ui';

// ===== Определение платформы (TG / MAX) =====
const tgApi  = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : null;
const maxApi = window.WebApp ? window.WebApp : null;

const hasTgInitData  = !!(tgApi  && typeof tgApi.initData  === 'string' && tgApi.initData.length  > 0);
const hasMaxInitData = !!(maxApi && typeof maxApi.initData === 'string' && maxApi.initData.length > 0);

let platform;
let tg;

if (hasTgInitData) {
  platform = 'tg';
  tg = tgApi;
} else if (hasMaxInitData) {
  platform = 'max';
  tg = maxApi;
} else if (tgApi) {
  platform = 'tg';
  tg = tgApi;
} else if (maxApi) {
  platform = 'max';
  tg = maxApi;
} else {
  platform = 'unknown';
  tg = null;
}

console.log('[app] platform =', platform,
  'tg=', !!tg,
  'tgInit=', hasTgInitData,
  'maxInit=', hasMaxInitData,
  'maxApi?', !!maxApi,
  'maxInitType=', maxApi ? typeof maxApi.initData : 'n/a',
  'maxInitLen=', maxApi && typeof maxApi.initData === 'string' ? maxApi.initData.length : 0,
  'tgInitType=', tgApi ? typeof tgApi.initData : 'n/a');

// ===== Тема (только для MAX и браузера; в Telegram нативно) =====
const THEME_KEY = 'nedoput_theme'; // 'light' | 'dark' | null (auto)

function getSystemTheme() {
  try {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch (_) {}
  return 'light';
}

function getSavedTheme() {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch (_) {}
  return null;
}

function applyTheme(theme) {
  const html = document.documentElement;
  if (theme === 'dark') html.classList.add('theme-dark');
  else html.classList.remove('theme-dark');
  const btn = document.getElementById('theme-toggle');
  if (btn) btn.textContent = theme === 'dark' ? '☀️' : '🌙';
}

function initTheme() {
  // В Telegram тема управляется нативно через --tg-theme-*; ничего не трогаем
  if (platform === 'tg') return;

  const btn = document.getElementById('theme-toggle');
  if (btn) btn.classList.remove('hidden');

  const saved = getSavedTheme();
  const theme = saved || getSystemTheme();
  applyTheme(theme);

  // Следим за системными изменениями, если пользователь не переопределил вручную
  try {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq && typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', function (e) {
        if (!getSavedTheme()) applyTheme(e.matches ? 'dark' : 'light');
      });
    }
  } catch (_) {}

  if (btn) {
    btn.onclick = function () {
      const current = document.documentElement.classList.contains('theme-dark') ? 'dark' : 'light';
      const next = current === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
    };
  }
}

const MAX_TEXT_LEN = 32768;
const MAX_FILES = 20;
const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

const state = {
  user: null,
  mode: 'public',
  categories: new Set(),
  countries: new Set(),
  catalogs: { categories: [], countries: [] },
  statsDays: 7,
  files: []
};

const FAQ_DATA = [
  { q: "📸 Как отправить пост?", a: "Заполни форму на вкладке «Предложить»: выбери рубрики, добавь текст и медиа, затем нажми «Отправить». Пост уйдёт на проверку ИИ, а затем либо опубликуется, либо уйдёт админу." },
  { q: "📏 Какие лимиты на текст?", a: "В Mini App можно до 32 768 символов независимо от наличия медиа. В боте (личные сообщения) лимит остаётся 4096 символов для текста и 1024 для подписи к медиа." },
  { q: "📎 Сколько файлов можно прикрепить?", a: "В Mini App — до 20 файлов, каждый не более 50 МБ. В боте — до 10 файлов." },
  { q: "🕵️ Что значит «Анонимно»?", a: "В посте не будет твоего имени и @username, только подпись «👤 Автор: Пользователь-аноним»." },
  { q: "⏳ Почему пост на модерации?", a: "ИИ-модератор мог засомневаться (например, слишком короткий текст или медиа без описания). Админ проверит вручную в ближайшее время." },
  { q: "💬 Как связаться с автором?", a: "Напиши боту в личные сообщения команду /help и выбери «Связаться с автором», либо используй кнопку в основном меню бота." },
  { q: "📭 Почему поста нет в канале?", a: "Возможно, он ещё на модерации, отклонён админом, или не прошёл проверку на спам/офтоп." }
];

// ===== Прогресс-бар =====
let progressTimer = null;
let progressAnimTimer = null;

function showProgress(labelText) {
  if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
  if (progressAnimTimer) { clearInterval(progressAnimTimer); progressAnimTimer = null; }

  const wrap = $('drive-progress');
  const label = $('drive-label');
  const fill = $('progress-fill');
  if (!wrap || !label || !fill) return;

  fill.className = 'progress-fill';
  fill.style.width = '0%';
  label.textContent = labelText || 'Отправка...';
  label.className = 'drive-label';
  wrap.classList.remove('hidden');

  void fill.offsetWidth;

  let w = 0;
  progressAnimTimer = setInterval(function () {
    if (w >= 90) {
      clearInterval(progressAnimTimer);
      progressAnimTimer = null;
      return;
    }
    w += Math.max(0.3, (90 - w) * 0.06);
    if (w > 90) w = 90;
    fill.style.width = w + '%';
  }, 250);
}

function updateProgressLabel(labelText) {
  const label = $('drive-label');
  if (label) label.textContent = labelText;
}

function hideProgress() {
  const wrap = $('drive-progress');
  if (wrap) wrap.classList.add('hidden');
}

function finishProgress(success) {
  if (progressAnimTimer) { clearInterval(progressAnimTimer); progressAnimTimer = null; }

  const fill = $('progress-fill');
  const label = $('drive-label');
  if (!fill || !label) {
    if (progressTimer) clearTimeout(progressTimer);
    progressTimer = setTimeout(hideProgress, 800);
    return;
  }

  if (success) {
    fill.style.width = '100%';
    label.textContent = '🏁 Готово!';
    label.className = 'drive-label ok';
  } else {
    fill.className = 'progress-fill err';
    label.textContent = '❌ Ошибка';
    label.className = 'drive-label err';
  }

  if (progressTimer) clearTimeout(progressTimer);
  progressTimer = setTimeout(function () {
    hideProgress();
    progressTimer = null;
  }, 1500);
}

// ===== Базовые утилиты =====
function $(id) { return document.getElementById(id); }
function show(id) { const el = $(id); if (el) el.classList.remove('hidden'); }
function hide(id) { const el = $(id); if (el) el.classList.add('hidden'); }

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// showAlert с fallback для MAX
function showAlert(msg) {
  try {
    if (tg && typeof tg.showAlert === 'function') { tg.showAlert(String(msg)); return; }
  } catch (_) {}
  try { window.alert(String(msg)); } catch (_) {}
}

// showConfirm с fallback для MAX
function tgConfirm(message) {
  return new Promise(function (resolve) {
    try {
      if (tg && typeof tg.showConfirm === 'function') {
        tg.showConfirm(String(message), function (ok) { resolve(!!ok); });
      } else if (typeof window.confirm === 'function') {
        resolve(window.confirm(String(message)));
      } else {
        resolve(false);
      }
    } catch (e) {
      resolve(false);
    }
  });
}

function setBtnLoading(btn, loading) {
  if (!btn) return;
  if (loading) {
    if (!btn.dataset.origText) btn.dataset.origText = btn.textContent;
    btn.textContent = '⏳...';
    btn.disabled = true;
  } else {
    if (btn.dataset.origText) {
      btn.textContent = btn.dataset.origText;
      delete btn.dataset.origText;
    }
    btn.disabled = false;
  }
}

function getInitData() {
  return (tg && typeof tg.initData === 'string') ? tg.initData : '';
}

function _isMaxHost() {
  try {
    var h = location.hostname;
    return h.indexOf('nedoput-app.website.yandexcloud.net') !== -1
        || h.indexOf('agish.gitverse.site') !== -1;
  } catch (_) { return false; }
}

function _workerBases() {
  return [WORKER_URL, WORKER_URL_ALT];
}

function _isNetworkError(res) {
  return !!(res && res.ok === false && res.error === 'fetch_failed');
}

async function _apiOnce(base, path, method, body, initData) {
  let url = base + path;
  const opts = { method: method || 'GET', headers: {} };

  if ((method || 'GET') === 'GET') {
    url += (url.includes('?') ? '&' : '?') + 'init_data=' + encodeURIComponent(initData) + '&platform=' + platform;
  } else {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(Object.assign({}, body || {}, { init_data: initData, platform: platform }));
  }

  const controller = new AbortController();
  const timer = setTimeout(function () {
    try { controller.abort('timeout 25s: ' + (method || 'GET') + ' ' + path); }
    catch (_) { controller.abort(); }
  }, 25000);
  try {
    const resp = await fetch(url, Object.assign({}, opts, { signal: controller.signal }));
    const json = await resp.json().catch(function () {
      return { ok: false, error: 'bad_json', detail: 'Ошибка чтения ответа сервера: ' + (method || 'GET') + ' ' + path };
    });
    return json;
  } catch (e) {
    const msg = (e && (e.message || e.name)) ? (e.message || e.name) : String(e);
    return { ok: false, error: 'fetch_failed', detail: (method || 'GET') + ' ' + path + ' | ' + msg };
  } finally {
    clearTimeout(timer);
  }
}

const YANDEX_ACTION_MAP = {
  '/mini/auth': 'miniapp_auth',
  '/mini/menu': 'miniapp_menu',
  '/mini/submit': 'miniapp_submit',
  '/mini/admin/moderation/list': 'miniapp_admin_moderation_list',
  '/mini/admin/moderation/action': 'miniapp_admin_moderation_action',
  '/mini/admin/schedule/list': 'miniapp_admin_schedule_list',
  '/mini/admin/schedule/action': 'miniapp_admin_schedule_action',
  '/mini/admin/schedule/create': 'miniapp_admin_schedule_create',
  '/mini/admin/stats': 'miniapp_admin_stats',
  '/mini/admin/settings/get': 'miniapp_admin_settings_get',
  '/mini/admin/settings/toggle': 'miniapp_admin_settings_toggle'
};

async function api(path, method, body) {
  const m = (method || 'GET').toUpperCase();
  let cleanPath = path;
  let qs = null;
  const qi = path.indexOf('?');
  if (qi !== -1) {
    cleanPath = path.slice(0, qi);
    qs = {};
    new URLSearchParams(path.slice(qi + 1)).forEach(function (v, k) { qs[k] = v; });
  }

  // MAX: всё идёт напрямую в Yandex Function (по платформе или по хосту)
  if (platform === 'max' || _isMaxHost()) {
    const action = YANDEX_ACTION_MAP[cleanPath];
    if (action) {
      const payload = Object.assign({}, body || {}, qs || {});
      if (payload.page !== undefined) payload.page = parseInt(payload.page, 10) || 0;
      if (payload.days !== undefined) payload.days = parseInt(payload.days, 10) || 7;
      return await apiYandex(action, payload);
    }
  }

  // TG (и fallback): через Cloudflare Worker
  const initData = getInitData();
  const bases = _workerBases();

  if (cleanPath === '/mini/submit') {
    return await _apiOnce(bases[0], path, m, body, initData);
  }

  let last = null;
  for (let i = 0; i < bases.length; i++) {
    const res = await _apiOnce(bases[i], path, m, body, initData);
    last = res;
    if (!_isNetworkError(res)) return res;
  }
  return last;
}

async function apiYandex(action, body) {
  const controller = new AbortController();
  const timer = setTimeout(function () {
    try { controller.abort('timeout 180s: ' + action); } catch (_) { controller.abort(); }
  }, 180000);
  try {
    const resp = await fetch(YANDEX_FUNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({}, body || {}, {
        action: action,
        init_data: getInitData(),
        platform: 'max'
      })),
      signal: controller.signal
    });
    const outer = await resp.json().catch(function () { return { ok: false, error: 'bad_json' }; });
    return outer && outer.body ? JSON.parse(outer.body) : outer;
  } catch (e) {
    const msg = (e && (e.message || e.name)) ? (e.message || e.name) : String(e);
    return { ok: false, error: 'fetch_failed', detail: action + ' | ' + msg };
  } finally {
    clearTimeout(timer);
  }
}

async function uploadFile(file) {
  const bases = _workerBases();

  if (platform === 'max' || _isMaxHost()) {
    const mediaType = file.type.indexOf('video') === 0 ? 'video' : 'photo';
    const CHUNK_RAW = 900000;
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_RAW));
    const uploadId = 'u_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    let lastToken = null;
    let lastFileId = null;

    for (let i = 0; i < totalChunks; i++) {
      updateProgressLabel('Загрузка файла (часть ' + (i + 1) + '/' + totalChunks + ')...');
      const start = i * CHUNK_RAW;
      const end = Math.min(start + CHUNK_RAW, file.size);
      const blob = file.slice(start, end);

      const b64 = await new Promise(function (resolve, reject) {
        const reader = new FileReader();
        reader.onload = function () { resolve(String(reader.result || '').split(',')[1] || ''); };
        reader.onerror = function () { reject(new Error('file read failed')); };
        reader.readAsDataURL(blob);
      });

      let chunkOk = false;
      let lastErrMsg = '';
      for (let attempt = 1; attempt <= 2; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(function () {
          try { controller.abort('timeout 120s upload chunk'); } catch (_) { controller.abort(); }
        }, 120000);
        try {
          const resp = await fetch(YANDEX_FUNC_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'miniapp_upload_max_chunk',
              init_data: getInitData(),
              platform: 'max',
              media_type: mediaType,
              upload_id: uploadId,
              chunk_index: i,
              total_chunks: totalChunks,
              file_base64: b64
            }),
            signal: controller.signal
          });
          const outer = await resp.json().catch(function () { return { ok: false, error: 'bad_json' }; });
          const json = outer && outer.body ? JSON.parse(outer.body) : outer;
          if (!json || !json.ok) {
            throw new Error('upload: ' + (json && (json.error || json.detail) || 'unknown'));
          }
          if (json.token) lastToken = json.token;
          if (json.file_id) lastFileId = json.file_id;
          chunkOk = true;
          break;
        } catch (e) {
          const msg = (e && (e.message || e.name)) ? (e.message || e.name) : String(e);
          lastErrMsg = msg;
          if (attempt < 2) {
            await new Promise(function (r) { setTimeout(r, 1500); });
          }
        } finally {
          clearTimeout(timer);
        }
      }
      if (!chunkOk) {
        return { ok: false, error: 'fetch_failed', detail: 'upload chunk ' + (i + 1) + '/' + totalChunks + ' | ' + lastErrMsg };
      }
    }

    if (!lastToken) return { ok: false, error: 'no_token' };
    return { ok: true, token: lastToken, file_id: lastFileId, media_type: mediaType };
  }

  const fd = new FormData();
  fd.append('init_data', getInitData());
  fd.append('platform', platform);
  fd.append('is_admin', (state.user && state.user.is_admin) ? 'true' : 'false');
  fd.append('file', file);
  const resp = await fetch(bases[0] + '/mini/upload', { method: 'POST', body: fd });
  return resp.json().catch(function () { return { ok: false, error: 'bad_json' }; });
}

async function uploadMedia(files) {
  const media = [];
  for (let i = 0; i < files.length; i++) {
    updateProgressLabel('Загрузка файла ' + (i + 1) + ' из ' + files.length + '...');
    const up = await uploadFile(files[i]);
    if (!up.ok) throw new Error('upload: ' + (up.error || '?') + (up.detail ? ' — ' + up.detail : ''));
    if ((platform === 'max' || _isMaxHost()) && up.token) {
      media.push({
        type: up.media_type,
        token: up.token,
        file_id: up.file_id || null
      });
    } else {
      media.push({ type: up.media_type, file_id: up.file_id });
    }
  }
  return media;
}

// ===== Boot =====
// async function boot() {
//   // ===== ВРЕМЕННАЯ ДИАГНОСТИКА: показать состояние WebApp API на экране =====
//   try {
//     const loadingDiv = document.querySelector('#loading div[style*="text-align:center"]');
//     if (loadingDiv) {
//       const hasWA = !!window.WebApp;
//       let waKeys = 'none';
//       let waInitType = 'n/a';
//       let waInitLen = 'n/a';
//       if (hasWA) {
//         try {
//           waKeys = Object.keys(window.WebApp).slice(0, 8).join(',');
//           waInitType = typeof window.WebApp.initData;
//           waInitLen = (window.WebApp.initData && window.WebApp.initData.length) || 0;
//         } catch (e) { waKeys = 'err:' + e.message; }
//       }
//       const hasTGapi = !!(window.Telegram && window.Telegram.WebApp);
//       let tgInitType = 'n/a';
//       let tgInitLen = 'n/a';
//       if (hasTGapi) {
//         try {
//           tgInitType = typeof window.Telegram.WebApp.initData;
//           tgInitLen = (window.Telegram.WebApp.initData && window.Telegram.WebApp.initData.length) || 0;
//         } catch (e) {}
//       }
//       loadingDiv.innerHTML =
//         '<div style="font-size:11px;text-align:left;word-break:break-all;padding:8px;background:#fffbe6;border:1px solid #f0c36d;border-radius:6px;">' +
//         '<b>DIAG:</b><br>' +
//         'platform=<b>' + platform + '</b><br>' +
//         'hasWebApp=' + hasWA + '<br>' +
//         'WA.initData: type=' + waInitType + ', len=' + waInitLen + '<br>' +
//         'WA.keys=[' + waKeys + ']<br>' +
//         'hasTGapi=' + hasTGapi + '<br>' +
//         'TG.initData: type=' + tgInitType + ', len=' + tgInitLen + '<br>' +
//         'ua=' + (navigator.userAgent || '').slice(0, 120) +
//         '</div>';
//       loadingDiv.style.cssText = 'text-align:center;color:var(--hint);padding:0 16px;';
//     }
//   } catch (e) {}
//   // ===== КОНЕЦ ДИАГНОСТИКИ =====

  if (!tg) {
    showError('Не удалось загрузить WebApp API. Откройте Mini App из Telegram или MAX.');
    return;
  }
  if (typeof tg.ready === 'function') { try { tg.ready(); } catch (_) {} }
  if (typeof tg.expand === 'function') { try { tg.expand(); } catch (_) {} }

  if (!getInitData()) {
    showError('Нет данных авторизации. Откройте Mini App из Telegram или MAX (не в обычном браузере).');
    return;
  }

  try {
    const auth = await api('/mini/auth', 'POST', {});
    if (!auth.ok) throw new Error(auth.detail || auth.error || 'auth failed');
    state.user = auth.user;
    renderUserBar();

    const menu = await api('/mini/menu');
    if (!menu.ok) throw new Error(menu.detail || menu.error || 'menu failed');
    state.catalogs.categories = menu.categories || [];
    state.catalogs.countries = menu.countries || [];
    renderCatalogs();
    renderFAQ();

    show('tabs');
    if (state.user.is_admin) {
      document.querySelectorAll('.admin-only').forEach(function (el) {
        el.classList.remove('hidden');
      });
      show('admin-schedule-block');
    }
    bindTabs();

    bindSubmitForm();
    updateCharCounter();
    hide('loading');
    show('main');
  } catch (e) {
    showError(e.message);
  }
}

function showError(msg) {
  hide('loading');
  hide('main');
  const el = $('error-msg');
  if (el) {
    el.textContent = msg + '\n\n[tech] platform=' + platform
      + ' WebApp=' + (typeof window.WebApp)
      + ' TG=' + (typeof window.Telegram)
      + ' maxScriptErr=' + (window.__maxScriptError || 0)
      + ' href=' + (location.href || '').slice(0, 150);
  }
  show('error');
}

function renderUserBar() {
  const u = state.user;
  const full = [u.first_name || '', u.last_name || ''].join(' ').trim();
  const name = full || u.username || ('id' + u.id);
  const el = $('user-bar');
  if (el) el.textContent = '👤 ' + name + (u.is_admin ? ' · админ' : '');
}

function renderCatalogs() {
  const catsEl = $('cats');
  if (!catsEl) return;
  catsEl.innerHTML = '';
  state.catalogs.categories.forEach(function (c) {
    const b = document.createElement('button');
    b.className = 'chip' + (state.categories.has(c.key) ? ' active' : '');
    b.textContent = c.emoji + ' ' + c.label;
    b.onclick = function () {
      if (state.categories.has(c.key)) state.categories.delete(c.key);
      else state.categories.add(c.key);
      renderCatalogs();
    };
    catsEl.appendChild(b);
  });

  const cntEl = $('countries');
  if (!cntEl) return;
  cntEl.innerHTML = '';
  state.catalogs.countries.forEach(function (c) {
    const b = document.createElement('button');
    b.className = 'chip' + (state.countries.has(c.key) ? ' active' : '');
    b.textContent = c.emoji + ' ' + c.label;
    b.onclick = function () {
      if (state.countries.has(c.key)) {
        state.countries.delete(c.key);
      } else {
        if (state.countries.size >= 5) {
          showAlert('Можно выбрать не более 5 стран');
          return;
        }
        state.countries.add(c.key);
      }
      renderCatalogs();
    };
    cntEl.appendChild(b);
  });
}

function renderFAQ() {
  const el = $('faq-list');
  if (!el) return;
  el.innerHTML = '';
  FAQ_DATA.forEach(function (item) {
    const details = document.createElement('details');
    details.innerHTML = '<summary>' + esc(item.q) + '</summary><p>' + esc(item.a) + '</p>';
    el.appendChild(details);
  });
}

function renderChannels() {
  const el = $('channels-content');
  if (!el) return;

  const isTg = (platform === 'tg');
  const targetUrl = isTg
    ? 'https://max.ru/channel_nedoputeshestvenniki'
    : 'https://t.me/nedoputeshestvenniki';
  const targetLabel = isTg ? '🅼 MAX-канал' : '✈️ Telegram-канал';
  const targetText = isTg
    ? 'Наш канал в MAX — там тоже публикуем посты. Присоединяйся:'
    : 'Наш канал в Telegram — там тоже публикуем посты. Присоединяйся:';

  el.innerHTML =
    '<p style="margin-bottom:16px;font-size:15px;line-height:1.5;">' + targetText + '</p>' +
    '<a href="' + targetUrl + '" target="_blank" rel="noopener" class="primary" ' +
    'style="display:block;text-align:center;text-decoration:none;background:var(--button);' +
    'color:var(--button-text);padding:14px;border-radius:10px;font-weight:600;font-size:16px;">' +
    targetLabel + '</a>';
}

function updateDynamicHint(hasFiles) {
  const hint = $('media-limit-hint');
  if (!hint) return;
  if (hasFiles) {
    hint.innerHTML = '⚠️ С медиа лимит текста остаётся <b>32 768</b> символов.';
    hint.className = 'dynamic-hint warn';
  } else {
    hint.innerHTML = '📝 Файлов нет — можно до <b>32 768</b> символов.';
    hint.className = 'dynamic-hint';
  }
}

function updateCharCounter() {
  const textEl = $('text');
  if (!textEl) return;
  const text = textEl.value;
  const hasFiles = state.files.length > 0;
  const len = text.length;
  const counter = $('char-counter');
  const btn = $('submit-btn');
  const res = $('submit-result');
  if (!counter || !btn || !res) return;

  counter.textContent = len + ' / ' + MAX_TEXT_LEN;
  updateDynamicHint(hasFiles);

  if (len > MAX_TEXT_LEN) {
    counter.classList.add('warning');
    btn.disabled = true;
    res.className = 'result err';
    res.textContent = '❌ Текст не может превышать 32 768 символов.';
  } else {
    counter.classList.remove('warning');
    btn.disabled = false;
    if (res.textContent && res.textContent.indexOf('❌') === 0) {
      res.textContent = '';
      res.className = 'result';
    }
  }
}

function renderFilesPreview(errors) {
  const prev = $('files-preview');
  if (!prev) return;
  prev.innerHTML = '';

  if (errors && errors.length) {
    errors.forEach(function (x) {
      const ed = document.createElement('div');
      ed.className = 'err';
      ed.textContent = '❌ ' + x;
      prev.appendChild(ed);
    });
  }

  state.files.forEach(function (f, idx) {
    const d = document.createElement('div');
    d.className = 'file-item';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'file-name';
    const icon = f.type.indexOf('video') === 0 ? '🎥 ' : '🖼 ';
    const sizeStr = (f.size / 1024 / 1024).toFixed(1);
    nameSpan.textContent = icon + f.name + ' (' + sizeStr + ' МБ)';

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'file-remove';
    rmBtn.setAttribute('aria-label', 'Удалить файл');
    rmBtn.textContent = '✕';
    rmBtn.onclick = function () {
      state.files.splice(idx, 1);
      renderFilesPreview();
      updateCharCounter();
    };

    d.appendChild(nameSpan);
    d.appendChild(rmBtn);
    prev.appendChild(d);
  });
}

function bindSubmitForm() {
  document.querySelectorAll('.toggle[data-mode]').forEach(function (b) {
    b.onclick = function () {
      document.querySelectorAll('.toggle[data-mode]').forEach(function (x) {
        x.classList.remove('active');
      });
      b.classList.add('active');
      state.mode = b.dataset.mode;
    };
  });

  const textEl = $('text');
  if (textEl) {
    textEl.addEventListener('input', function () {
      if (this.value.length > MAX_TEXT_LEN) {
        this.value = this.value.slice(0, MAX_TEXT_LEN);
      }
      updateCharCounter();
    });
  }

  const filesEl = $('files');
  if (filesEl) {
    filesEl.onchange = function (e) {
      const picked = Array.from(e.target.files || []);
      e.target.value = '';
      const errors = [];

      picked.forEach(function (f) {
        if (state.files.length >= MAX_FILES) {
          if (errors.indexOf('Не более ' + MAX_FILES + ' файлов') === -1) {
            errors.push('Не более ' + MAX_FILES + ' файлов');
          }
          return;
        }
        if (f.size > MAX_FILE_SIZE) {
          errors.push('Файл «' + f.name + '» больше 50 МБ');
          return;
        }
        const dup = state.files.some(function (x) {
          return x.name === f.name && x.size === f.size && x.lastModified === f.lastModified;
        });
        if (!dup) state.files.push(f);
      });

      renderFilesPreview(errors);
      updateCharCounter();
    };
  }

  const submitBtn = $('submit-btn');
  if (submitBtn) {
    submitBtn.onclick = async function () {
      const btn = $('submit-btn');
      const res = $('submit-result');
      if (!res) return;
      res.className = 'result';
      res.textContent = '';

      const text = ($('text') ? $('text').value : '').trim();
      const files = state.files.slice();
      if (!text && files.length === 0) {
        res.className = 'result err';
        res.textContent = '❌ Добавь текст или медиа';
        return;
      }

      if (text.length > MAX_TEXT_LEN) {
        res.className = 'result err';
        res.textContent = '❌ Текст превышает 32 768 символов.';
        return;
      }

      btn.disabled = true;
      showProgress('Подготовка...');
      try {
        const media = await uploadMedia(files);
        updateProgressLabel('Отправка на сервер (до 30 секунд)...');

        const reqId = 'sub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
        const custom = ($('geo-custom') ? $('geo-custom').value : '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        const submitBody = {
          text: text,
          categories: Array.from(state.categories),
          countries: Array.from(state.countries),
          countries_custom: custom,
          cities: [],
          media: media,
          author_mode: state.mode,
          request_id: reqId
        };
        const submit = (platform === 'max' || _isMaxHost())
          ? await apiYandex('miniapp_submit', submitBody)
          : await api('/mini/submit', 'POST', submitBody);

        if (!submit.ok) {
          if (submit.error === 'too_long_text') throw new Error('Текст не может превышать 32 768 символов.');
          if (submit.error === 'timeout') throw new Error('Сервер не ответил вовремя. Возможно, пост ушёл на проверку — проверь чат с ботом.');
          throw new Error(submit.detail || submit.error || 'Ошибка сервера');
        }

        finishProgress(true);
        res.className = 'result ok';
        res.textContent = '✅ Пост обработан! Проверь чат с ботом (там должна быть отбивка).';
        clearForm();
      } catch (e) {
        finishProgress(false);
        res.className = 'result err';
        res.textContent = '❌ ' + e.message;
      } finally {
        btn.disabled = false;
      }
    };
  }

  const showSchedBtn = $('show-sched-btn');
  if (showSchedBtn) {
    showSchedBtn.onclick = function () {
      const inputs = $('sched-inputs');
      if (inputs) inputs.classList.toggle('hidden');
    };
  }

  const adminSchedConfirm = $('admin-sched-confirm');
  if (adminSchedConfirm) {
    adminSchedConfirm.onclick = async function () {
      const btn = $('admin-sched-confirm');
      const res = $('submit-result');
      if (!res) return;
      const dtEl = $('admin-sched-dt');
      const dtVal = dtEl ? dtEl.value : '';

      if (!dtVal) { showAlert('Выберите дату и время'); return; }
      const ts = new Date(dtVal).getTime() / 1000;
      if (ts <= Date.now() / 1000) { showAlert('Время должно быть в будущем'); return; }

      const text = ($('text') ? $('text').value : '').trim();
      const files = state.files.slice();
      if (!text && files.length === 0) {
        res.className = 'result err';
        res.textContent = '❌ Добавь текст или медиа для отложки';
        return;
      }

      btn.disabled = true;
      showProgress('Подготовка отложки...');
      try {
        const media = await uploadMedia(files);
        updateProgressLabel('Сохраняю отложку...');
        const custom = ($('geo-custom') ? $('geo-custom').value : '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        const submit = await api('/mini/admin/schedule/create', 'POST', {
          text: text,
          categories: Array.from(state.categories),
          countries: Array.from(state.countries),
          countries_custom: custom,
          cities: [],
          media: media,
          publish_at: ts
        });

        if (!submit.ok) throw new Error(submit.detail || submit.error || 'Ошибка сервера');

        finishProgress(true);
        res.className = 'result ok';
        res.textContent = '✅ Пост успешно отложен!';
        clearForm();
        const inputs = $('sched-inputs');
        if (inputs) inputs.classList.add('hidden');
      } catch (e) {
        finishProgress(false);
        res.className = 'result err';
        res.textContent = '❌ ' + e.message;
      } finally {
        btn.disabled = false;
      }
    };
  }
}

function clearForm() {
  if ($('text')) $('text').value = '';
  if ($('files')) $('files').value = '';
  state.files = [];
  renderFilesPreview();
  if ($('geo-custom')) $('geo-custom').value = '';
  if ($('admin-sched-dt')) $('admin-sched-dt').value = '';
  state.categories.clear();
  state.countries.clear();
  renderCatalogs();
  updateCharCounter();
}

function bindTabs() {
  document.querySelectorAll('.tab').forEach(function (t) {
    t.onclick = function () {
      document.querySelectorAll('.tab').forEach(function (x) { x.classList.remove('active'); });
      t.classList.add('active');
      document.querySelectorAll('.tab-pane').forEach(function (x) { x.classList.add('hidden'); });
      show('tab-' + t.dataset.tab);
      if (t.dataset.tab === 'moderation') loadModeration();
      if (t.dataset.tab === 'schedule') loadSchedule();
      if (t.dataset.tab === 'stats') loadStats();
      if (t.dataset.tab === 'settings') loadSettings();
      if (t.dataset.tab === 'channels') renderChannels();
    };
  });

  const modRefresh = $('mod-refresh');
  if (modRefresh) modRefresh.onclick = loadModeration;
  const schedRefresh = $('sched-refresh');
  if (schedRefresh) schedRefresh.onclick = loadSchedule;
}

async function loadModeration() {
  const el = $('mod-list');
  if (!el) return;
  el.innerHTML = '<div class="spinner small"></div>';
  try {
    const data = await api('/mini/admin/moderation/list?page=0');
    if (!data.ok) throw new Error(data.detail || data.error);
    if (!data.items.length) {
      el.innerHTML = '<p class="empty">📭 Нет заявок</p>';
      return;
    }
    el.innerHTML = '';
    data.items.forEach(function (it) {
      const card = document.createElement('div');
      card.className = 'mod-card';
      card.innerHTML =
        '<div class="mod-head">' +
          '<strong>' + esc(it.author_label) + '</strong>' +
          (it.is_anonymous ? '<span class="badge">🕵️</span>' : '') +
          (it.has_photo ? '<span class="badge">📸</span>' : '') +
        '</div>' +
        '<div class="mod-text">' + esc(it.text_preview || '(без текста)') + '</div>' +
        '<div class="mod-actions">' +
          '<button class="btn-publish">✅ Опубликовать</button>' +
          '<button class="btn-schedule">⏰ Отложить</button>' +
          '<button class="btn-reject">❌ Отклонить</button>' +
          '<button class="btn-remove">🗑 Удалить</button>' +
          '<button class="btn-anon">' + (it.is_anonymous ? '👤 Показать' : '🕵️ Скрыть') + '</button>' +
        '</div>';

      card.querySelector('.btn-publish').onclick = function () { modAction(this, it.id, 'publish'); };
      card.querySelector('.btn-reject').onclick = function () { modAction(this, it.id, 'reject'); };
      card.querySelector('.btn-remove').onclick = function () { modAction(this, it.id, 'remove'); };
      card.querySelector('.btn-anon').onclick = function () {
        modAction(this, it.id, it.is_anonymous ? 'anon_off' : 'anon_on');
      };

      card.querySelector('.btn-schedule').onclick = function () {
        if (card.querySelector('.schedule-box')) return;
        const schedBox = document.createElement('div');
        schedBox.className = 'schedule-box';

        const input = document.createElement('input');
        input.type = 'datetime-local';

        const saveBtn = document.createElement('button');
        saveBtn.className = 'confirm-sched';
        saveBtn.textContent = 'Запланировать';

        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'cancel-sched';
        cancelBtn.textContent = 'Отмена';
        cancelBtn.style.background = 'var(--secondary-bg)';
        cancelBtn.style.color = 'var(--text)';

        saveBtn.onclick = function () {
          if (!input.value) { showAlert('Выберите дату и время'); return; }
          const ts = new Date(input.value).getTime() / 1000;
          if (ts <= Date.now() / 1000) { showAlert('Время должно быть в будущем'); return; }
          modAction(saveBtn, it.id, 'schedule', ts);
        };
        cancelBtn.onclick = function () { schedBox.remove(); };

        schedBox.appendChild(input);
        schedBox.appendChild(saveBtn);
        schedBox.appendChild(cancelBtn);
        card.appendChild(schedBox);
      };

      el.appendChild(card);
    });
  } catch (e) {
    el.innerHTML = '<p class="err">Ошибка: ' + esc(e.message) + '</p>';
  }
}

async function loadSchedule() {
  const el = $('sched-list');
  if (!el) return;
  el.innerHTML = '<div class="spinner small"></div>';
  try {
    const data = await api('/mini/admin/schedule/list');
    if (!data.ok) throw new Error(data.detail || data.error);
    if (!data.posts.length) {
      el.innerHTML = '<p class="empty">📭 Нет отложенных постов</p>';
      return;
    }
    el.innerHTML = '';
    data.posts.forEach(function (it) {
      const dt = new Date(it.publish_at * 1000).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      const card = document.createElement('div');
      card.className = 'mod-card';
      card.innerHTML =
        '<div class="mod-head">' +
          '<strong>⏰ ' + dt + '</strong>' +
          (it.has_photo ? '<span class="badge">📸</span>' : '') +
        '</div>' +
        '<div class="mod-text">' + esc(it.text || '(без текста)') + '</div>' +
        '<div class="mod-actions">' +
          '<button class="btn-edit">✏️ Изменить текст</button>' +
          '<button class="btn-remove">🗑 Удалить</button>' +
        '</div>';

      card.querySelector('.btn-edit').onclick = function () {
        if (card.querySelector('.schedule-box')) return;
        const editor = document.createElement('div');
        editor.className = 'schedule-box';

        const ta = document.createElement('textarea');
        ta.rows = 4;
        ta.value = it.text || '';

        const hint = document.createElement('div');
        hint.className = 'dynamic-hint';
        hint.innerHTML = '📝 До <b>32 768</b> символов.';

        const saveBtn = document.createElement('button');
        saveBtn.textContent = 'Сохранить';
        saveBtn.style.background = '#34c759';

        const cancelBtn = document.createElement('button');
        cancelBtn.textContent = 'Отмена';
        cancelBtn.style.background = 'var(--secondary-bg)';
        cancelBtn.style.color = 'var(--text)';

        saveBtn.onclick = function () {
          schedAction(saveBtn, it.key, 'edit', ta.value);
        };
        cancelBtn.onclick = function () { editor.remove(); };

        editor.appendChild(ta);
        editor.appendChild(hint);
        editor.appendChild(saveBtn);
        editor.appendChild(cancelBtn);
        card.appendChild(editor);
      };

      card.querySelector('.btn-remove').onclick = function () {
        schedAction(this, it.key, 'delete');
      };

      el.appendChild(card);
    });
  } catch (e) {
    el.innerHTML = '<p class="err">Ошибка: ' + esc(e.message) + '</p>';
  }
}

async function modAction(btn, id, action, publishAt) {
  let confirmMsg = null;
  if (action === 'reject') confirmMsg = 'Отклонить заявку?';
  else if (action === 'remove') confirmMsg = 'Удалить из очереди?';
  if (confirmMsg) {
    const ok = await tgConfirm(confirmMsg);
    if (!ok) return;
  }
  setBtnLoading(btn, true);
  try {
    const r = await api('/mini/admin/moderation/action', 'POST', { id: id, action: action, publish_at: publishAt || null });
    if (!r.ok) {
      const errMsg = r.detail ? r.error + ': ' + r.detail : (r.error || 'Неизвестная ошибка');
      throw new Error(errMsg);
    }
    showAlert('Готово');
    await loadModeration();
  } catch (e) {
    showAlert('Ошибка: ' + e.message);
  } finally {
    setBtnLoading(btn, false);
  }
}

async function schedAction(btn, key, action, newText) {
  if (action === 'delete') {
    const ok = await tgConfirm('Удалить отложенный пост?');
    if (!ok) return;
  }
  setBtnLoading(btn, true);
  try {
    const r = await api('/mini/admin/schedule/action', 'POST', { key: key, action: action, new_text: newText || null });
    if (!r.ok) {
      const errMsg = r.detail ? r.error + ': ' + r.detail : (r.error || 'Неизвестная ошибка');
      throw new Error(errMsg);
    }
    showAlert('Готово');
    await loadSchedule();
  } catch (e) {
    showAlert('Ошибка: ' + e.message);
  } finally {
    setBtnLoading(btn, false);
  }
}

async function loadStats() {
  const el = $('stats-content');
  if (!el) return;
  el.innerHTML = '<div class="spinner small"></div>';

  document.querySelectorAll('.period-btn').forEach(function (b) {
    b.classList.toggle('active', parseInt(b.dataset.days) === state.statsDays);
    b.onclick = function () {
      state.statsDays = parseInt(b.dataset.days);
      loadStats();
    };
  });

  try {
    const d = await api('/mini/admin/stats?days=' + state.statsDays);
    if (!d.ok) throw new Error(d.detail || d.error);
    let html = '<div class="stat-grid">' +
      '<div class="stat-card"><div class="stat-num">' + d.total + '</div>Всего</div>' +
      '<div class="stat-card"><div class="stat-num">' + d.auto + '</div>🤖 Авто</div>' +
      '<div class="stat-card"><div class="stat-num">' + d.manual + '</div>✋ Вручную</div>' +
      '<div class="stat-card"><div class="stat-num">' + d.rejected + '</div>❌ Отклонено</div>' +
      '<div class="stat-card"><div class="stat-num">' + d.scheduled + '</div>⏰ Отложено</div>' +
      '<div class="stat-card"><div class="stat-num">' + (d.feedback || 0) + '</div>💬 FB</div>' +
      '</div>';

    if (d.top_categories && d.top_categories.length) {
      html += '<h3>🏷 Топ рубрик</h3><ul>';
      d.top_categories.forEach(function (x) { html += '<li>' + esc(x.key) + ' — ' + x.count + '</li>'; });
      html += '</ul>';
    }
    if (d.top_authors && d.top_authors.length) {
      html += '<h3>👥 Топ авторов</h3><ul>';
      d.top_authors.forEach(function (x) { html += '<li>@' + esc(x.username) + ' — ' + x.count + '</li>'; });
      html += '</ul>';
    }
    if (d.subscribers != null) {
      html += '<p style="margin-top:16px">👥 Подписчиков: <b>' + d.subscribers + '</b></p>';
    }
    el.innerHTML = html;
  } catch (e) {
    el.innerHTML = '<p class="err">Ошибка: ' + esc(e.message) + '</p>';
  }
}

async function loadSettings() {
  const el = $('settings-content');
  if (!el) return;
  el.innerHTML = '<div class="spinner small"></div>';
  try {
    const data = await api('/mini/admin/settings/get');
    if (!data.ok) throw new Error(data.detail || data.error);

    const tgToMax = data.crosspost_enabled;
    const maxToTg = data.crosspost_to_tg_enabled;

    el.innerHTML =
      '<div class="mod-card" style="margin-top: 16px;">' +
        '<div class="mod-head"><strong>Кросспост TG → MAX</strong></div>' +
        '<div class="mod-text" style="font-size: 15px;">' +
          'Текущий статус: <b>' + (tgToMax ? 'Включён ✅' : 'Выключен ❌') + '</b><br>' +
          '<span style="font-size: 13px; opacity: 0.7;">Посты из Telegram-канала дублируются в MAX.</span>' +
        '</div>' +
        '<div class="mod-actions">' +
          '<button id="toggle-tg-to-max" class="' + (tgToMax ? 'btn-reject' : 'btn-publish') + '">' +
            (tgToMax ? '🔴 Выключить' : '🟢 Включить') +
          '</button>' +
        '</div>' +
      '</div>' +
      '<div class="mod-card" style="margin-top: 16px;">' +
        '<div class="mod-head"><strong>Кросспост MAX → TG</strong></div>' +
        '<div class="mod-text" style="font-size: 15px;">' +
          'Текущий статус: <b>' + (maxToTg ? 'Включён ✅' : 'Выключен ❌') + '</b><br>' +
          '<span style="font-size: 13px; opacity: 0.7;">Посты, опубликованные в MAX-канале, дублируются в Telegram.</span>' +
        '</div>' +
        '<div class="mod-actions">' +
          '<button id="toggle-max-to-tg" class="' + (maxToTg ? 'btn-reject' : 'btn-publish') + '">' +
            (maxToTg ? '🔴 Выключить' : '🟢 Включить') +
          '</button>' +
        '</div>' +
      '</div>';

    const bindToggle = function (btnId, which) {
      const btn = $(btnId);
      if (!btn) return;
      btn.onclick = async function () {
        this.disabled = true;
        this.textContent = '⏳...';
        try {
          const r = await api('/mini/admin/settings/toggle', 'POST', { which: which });
          if (!r.ok) throw new Error(r.detail || r.error);
          await loadSettings();
        } catch (e) {
          showAlert('Ошибка: ' + e.message);
          this.disabled = false;
        }
      };
    };
    bindToggle('toggle-tg-to-max', 'tg_to_max');
    bindToggle('toggle-max-to-tg', 'max_to_tg');
  } catch (e) {
    el.innerHTML = '<p class="err">Ошибка: ' + esc(e.message) + '</p>';
  }
}

window.addEventListener('unhandledrejection', function (e) {
  try { console.error('Unhandled rejection:', e.reason); } catch (_) {}
  try {
    const msg = e.reason && e.reason.message ? e.reason.message : String(e.reason || 'неизвестно');
    showAlert('Ошибка: ' + msg);
  } catch (_) {}
});
window.addEventListener('error', function (e) {
  try { console.error('Window error:', e.message); } catch (_) {}
});

// ===== Инициализация =====
initTheme();
window.addEventListener('load', boot);
