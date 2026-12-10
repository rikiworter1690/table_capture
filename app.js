'use strict';
/* ビリヤード配置撮影 PWA */
const APP_VERSION = '1.1.2';
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const D2R = Math.PI / 180;

/* ================= 設定 ================= */
const PRESETS = {
  standard: { topW: 40, botW: 90, topY: 20, botY: 80 },
  high:     { topW: 58, botW: 94, topY: 16, botY: 78 },
  far:      { topW: 28, botW: 82, topY: 24, botY: 76 },
};
const DEFAULTS = {
  dest: 'drive',                 // 'drive' | 'server'
  driveClientId: '',
  driveFolderId: '',
  endpoint: 'http://localhost:8000/api/upload',
  color: '#00e5ff',
  width: 2,
  show: { frame: true, center: true, level: true, grid: false },
  guide: { preset: 'standard', ...PRESETS.standard },
  useTakePhoto: true,
};
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem('bc.settings') || '{}');
    return {
      ...DEFAULTS, ...s,
      show: { ...DEFAULTS.show, ...(s.show || {}) },
      guide: { ...DEFAULTS.guide, ...(s.guide || {}) },
    };
  } catch { return structuredClone(DEFAULTS); }
}
const state = loadState();
const saveState = () => localStorage.setItem('bc.settings', JSON.stringify(state));

/* ================= IndexedDB ================= */
const STORE = 'shots';
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('billiard-capture', 1);
  r.onupgradeneeded = () => {
    const s = r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    s.createIndex('capturedAt', 'capturedAt');
    s.createIndex('status', 'status');
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function tx(mode, fn) {
  const db = await dbp;
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    let out;
    const rq = fn(t.objectStore(STORE));
    if (rq) rq.onsuccess = () => (out = rq.result);
    t.oncomplete = () => res(out);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
const dbAdd = (r) => tx('readwrite', (s) => s.add(r));
const dbPut = (r) => tx('readwrite', (s) => s.put(r));
const dbAll = () => tx('readonly', (s) => s.getAll());
const dbDel = (id) => tx('readwrite', (s) => s.delete(id));

/* ================= UI 共通 ================= */
let toastTimer;
function toast(msg, ms = 2500) {
  const t = $('#toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}
function switchView(name) {
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  if (name === 'camera') { startCamera(); layoutOverlay(); } else stopCamera();
  if (name === 'list') renderList();
}
$$('#tabs button').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));

/* ================= ガイド描画 ================= */
const NS = 'http://www.w3.org/2000/svg';
function svgEl(name, attrs) {
  const e = document.createElementNS(NS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  return e;
}
/** 手前(t=0)→奥(t=1) の台上の奥行き位置 t に対する画面上の幅・Y（透視を考慮） */
function atDepth(t) {
  const g = state.guide;
  const w = 1 / ((1 - t) / g.botW + t / g.topW);          // 幅は距離に反比例
  const dw = g.topW - g.botW;
  const y = Math.abs(dw) < 1e-6 ? g.botY + (g.topY - g.botY) * t
                                : g.botY + ((w - g.botW) / dw) * (g.topY - g.botY);
  return { w, y };
}
function guideCorners() {
  const g = state.guide;
  return {
    farLeft:   { x: 50 - g.topW / 2, y: g.topY }, farRight:  { x: 50 + g.topW / 2, y: g.topY },
    nearRight: { x: 50 + g.botW / 2, y: g.botY }, nearLeft:  { x: 50 - g.botW / 2, y: g.botY },
  };
}
function drawGuide() {
  const svg = $('#guide');
  svg.replaceChildren();
  const c = state.color, sw = state.width;
  const base = { stroke: c, 'stroke-width': sw, fill: 'none', 'stroke-linejoin': 'round' };
  const sz = $('#overlay').getBoundingClientRect();
  const asp = sz.height ? sz.width / sz.height : 0.75;   // 円を真円に見せる補正

  if (state.show.grid) {
    const gl = { stroke: '#fff', 'stroke-width': 1, opacity: 0.3 };
    for (const p of [33.333, 66.667]) {
      svg.append(svgEl('line', { x1: p, y1: 0, x2: p, y2: 100, ...gl }));
      svg.append(svgEl('line', { x1: 0, y1: p, x2: 100, y2: p, ...gl }));
    }
  }
  if (state.show.frame) {
    const k = guideCorners();
    const pts = [k.farLeft, k.farRight, k.nearRight, k.nearLeft].map((p) => `${p.x},${p.y}`).join(' ');
    svg.append(svgEl('polygon', { points: pts, ...base }));
    for (const p of Object.values(k)) {                    // 四隅の合わせ目印
      svg.append(svgEl('ellipse', { cx: p.x, cy: p.y, rx: 1.2, ry: 1.2 * asp, ...base }));
    }
  }
  if (state.show.center) {
    const g = state.guide, ext = 3;
    svg.append(svgEl('line', { x1: 50, y1: g.topY - ext, x2: 50, y2: g.botY + ext, ...base }));  // 長辺方向
    for (const [t, dash] of [[0.5, ''], [0.25, '4 4'], [0.75, '4 4']]) {                       // 短辺方向
      const { w, y } = atDepth(t);
      svg.append(svgEl('line', { x1: 50 - w / 2, y1: y, x2: 50 + w / 2, y2: y, ...base, 'stroke-dasharray': dash }));
      svg.append(svgEl('ellipse', { cx: 50, cy: y, rx: 0.9, ry: 0.9 * asp, fill: c, stroke: 'none' }));
    }
  }
  // トグル・スライダ表示の同期
  $$('.tog').forEach((b) => b.classList.toggle('on', !!state.show[b.dataset.tog]));
  $('#horizon').classList.toggle('hidden', !state.show.level);
  $('#horizonRef').classList.toggle('hidden', !state.show.level);
  $('#hud').classList.toggle('hidden', !state.show.level);
}
/** video の実表示領域（レターボックス除く）にオーバーレイを合わせる */
function layoutOverlay() {
  const v = $('#video'), st = $('#stage').getBoundingClientRect(), o = $('#overlay');
  let w = st.width, h = st.height, x = 0, y = 0;
  if (v.videoWidth && v.videoHeight) {
    const va = v.videoWidth / v.videoHeight;
    if (st.width / st.height > va) { w = st.height * va; x = (st.width - w) / 2; }
    else { h = st.width / va; y = (st.height - h) / 2; }
  }
  Object.assign(o.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
  drawGuide();
}
window.addEventListener('resize', layoutOverlay);
$('#video').addEventListener('loadedmetadata', layoutOverlay);

/* ガイド設定 UI */
function syncSheet() {
  const g = state.guide;
  $('#preset').value = g.preset;
  $('#gColor').value = state.color;
  $('#gWidth').value = state.width; $('#gWidthV').textContent = state.width;
  for (const k of ['topW', 'botW', 'topY', 'botY']) { $('#' + k).value = g[k]; $('#' + k + 'V').textContent = g[k]; }
  $('#useTakePhoto').checked = state.useTakePhoto;
}
$$('.tog').forEach((b) => b.addEventListener('click', () => {
  state.show[b.dataset.tog] = !state.show[b.dataset.tog]; saveState(); drawGuide();
}));
$('#btnSheet').addEventListener('click', () => { syncSheet(); $('#sheet').classList.remove('hidden'); });
$('#btnSheetClose').addEventListener('click', () => $('#sheet').classList.add('hidden'));
$('#preset').addEventListener('change', (e) => {
  const p = e.target.value;
  state.guide = { preset: p, ...(PRESETS[p] || state.guide) };
  saveState(); syncSheet(); drawGuide();
});
for (const k of ['topW', 'botW', 'topY', 'botY']) {
  $('#' + k).addEventListener('input', (e) => {
    state.guide[k] = +e.target.value; state.guide.preset = 'custom';
    $('#preset').value = 'custom'; $('#' + k + 'V').textContent = e.target.value;
    saveState(); drawGuide();
  });
}
$('#gColor').addEventListener('input', (e) => { state.color = e.target.value; saveState(); drawGuide(); });
$('#gWidth').addEventListener('input', (e) => { state.width = +e.target.value; $('#gWidthV').textContent = e.target.value; saveState(); drawGuide(); });
$('#useTakePhoto').addEventListener('change', (e) => { state.useTakePhoto = e.target.checked; saveState(); });

/* ================= 傾きセンサー（水準器） ================= */
let orient = null;           // 最新の傾き情報
let orientTimer = null;
function onOrient(e) {
  if (e.beta == null || e.gamma == null) return;
  const b = e.beta * D2R, g = e.gamma * D2R;
  // 端末座標系での「真上」ベクトル
  const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b), uz = Math.cos(b) * Math.cos(g);
  const reliable = Math.hypot(ux, uy) > 0.25;                 // ほぼ水平置きだと不安定
  const roll = reliable ? -Math.atan2(ux, uy) / D2R : null;   // +: 時計回りに傾いている
  const pitch = Math.asin(Math.max(-1, Math.min(1, uz))) / D2R; // 俯角（真下=90°）
  orient = { roll, pitch, alpha: e.alpha, beta: e.beta, gamma: e.gamma, t: Date.now() };
  updateLevelUI();
}
function updateLevelUI() {
  const hz = $('#horizon'), hud = $('#hud');
  hz.className = hz.className.replace(/\b(ok|warn|bad|none)\b/g, '').trim();
  hud.className = hud.className.replace(/\b(ok|warn|bad)\b/g, '').trim();
  if (!orient || orient.roll == null) {
    hz.classList.add('none'); hz.style.transform = '';
    $('#hudRoll').textContent = orient ? '傾き: 立てて構えてください' : '傾き: センサー無効';
    $('#hudPitch').textContent = '';
    return;
  }
  const a = Math.abs(orient.roll);
  const cls = a < 1 ? 'ok' : a < 3 ? 'warn' : 'bad';
  hz.classList.add(cls); hud.classList.add(cls);
  hz.style.transform = `rotate(${-orient.roll}deg)`;          // 実際の水平線の見え方
  $('#hudRoll').textContent = `傾き ${orient.roll >= 0 ? '+' : ''}${orient.roll.toFixed(1)}°${a < 1 ? ' ✓' : ''}`;
  $('#hudPitch').textContent = `俯角 ${orient.pitch.toFixed(0)}°`;
}
function initOrientation() {
  const DOE = window.DeviceOrientationEvent;
  if (!DOE) { updateLevelUI(); return; }
  if (typeof DOE.requestPermission === 'function') {          // iOS 13+
    $('#btnSensor').classList.remove('hidden');
    $('#btnSensor').addEventListener('click', async () => {
      try {
        const r = await DOE.requestPermission();
        if (r === 'granted') { window.addEventListener('deviceorientation', onOrient); $('#btnSensor').classList.add('hidden'); }
        else toast('傾きセンサーが許可されませんでした');
      } catch (e) { toast('センサー許可に失敗: ' + e.message); }
    });
  } else {
    window.addEventListener('deviceorientation', onOrient);
  }
  updateLevelUI();
}

/* ================= カメラ ================= */
let stream = null, imageCapture = null;
function camMsg(msg) {
  const m = $('#camMsg');
  m.textContent = msg || ''; m.classList.toggle('hidden', !msg);
}
let starting = null;
function startCamera() {
  if (stream) return Promise.resolve();
  return (starting ||= doStartCamera().finally(() => { starting = null; }));   // 多重起動を防ぐ
}
async function doStartCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    camMsg('この環境ではライブカメラを使えません（HTTPS必須）。左下の「標準カメラ」で撮影できます。');
    return;
  }
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } },
    });
    if (!$('#view-camera').classList.contains('active')) { s.getTracks().forEach((t) => t.stop()); return; }  // 起動待ち中にタブ移動
    stream = s;
    const v = $('#video');
    v.srcObject = s;
    await v.play().catch(() => {});
    const track = s.getVideoTracks()[0];
    track.addEventListener('ended', () => { if (stream === s) { stopCamera(); camMsg('カメラが停止しました。タブを切り替えて再起動してください'); } });
    imageCapture = null;
    try { imageCapture = ('ImageCapture' in window) ? new ImageCapture(track) : null; } catch { imageCapture = null; }
    camMsg('');
  } catch (e) {
    stream = null;
    camMsg(`カメラを起動できません（${e.name}）。権限を確認するか、左下の「標準カメラ」を使ってください。`);
  }
}
function stopCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null; imageCapture = null;
  $('#video').srcObject = null;
}
document.addEventListener('visibilitychange', () => {
  if (!$('#view-camera').classList.contains('active')) return;
  document.hidden ? stopCamera() : startCamera();
});

const withTimeout = (p, ms, label) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(label + 'がタイムアウト')), ms))]);

/** シャッター瞬間の映像フレームを即座に確保する（takePhoto がカメラを再設定する前に行う） */
function snapshotVideo(scale = 1) {
  const v = $('#video');
  if (!v.videoWidth || !v.videoHeight) return Promise.resolve(null);
  try {
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * scale); c.height = Math.round(v.videoHeight * scale);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);          // 描画は同期で完了
    return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
  } catch { return Promise.resolve(null); }
}
async function grabFrame() {
  const reasons = [];
  // 0) まず映像フレームを確保（高解像度撮影が失敗しても、この画像で保存できる）
  let snap = await snapshotVideo(1);
  if (!snap) snap = await snapshotVideo(0.5);
  const snapMethod = snap ? 'canvas' : null;

  // 1) ImageCapture.takePhoto（センサー最大解像度 → だめなら引数なし）
  if (state.useTakePhoto && imageCapture) {
    const track = stream?.getVideoTracks()[0];
    if (track && track.readyState === 'live') {
      let opts;
      try {
        const caps = await imageCapture.getPhotoCapabilities();
        if (caps.imageWidth?.max && caps.imageHeight?.max) opts = { imageWidth: caps.imageWidth.max, imageHeight: caps.imageHeight.max };
      } catch {}
      for (const o of opts ? [opts, undefined] : [undefined]) {
        try {
          const blob = await withTimeout(imageCapture.takePhoto(o), 6000, 'takePhoto');
          if (blob && blob.size > 0) return { blob, method: 'takePhoto' };
          reasons.push('takePhoto:空の画像');
        } catch (e) {
          reasons.push(`takePhoto:${e.name || ''} ${e.message || ''}`.trim()); console.warn('takePhoto failed', e);
          if (/タイムアウト/.test(e.message)) break;          // 応答なしなら再試行しない
        }
      }
    } else reasons.push('トラックが終了しています');
  }
  // 2) 確保済みのフレームで保存
  if (snap) return { blob: snap, method: snapMethod, fallbackReason: reasons.join(' / ') || null };
  throw new Error([...reasons, '映像フレームを取得できませんでした（カメラを再起動してください）'].join(' / '));
}
let shooting = false;
async function onShutter() {
  if (shooting) return;
  if (!stream) { toast('カメラが起動していません'); return; }
  shooting = true;
  $('#flash').classList.remove('on'); void $('#flash').offsetWidth; $('#flash').classList.add('on');
  navigator.vibrate?.(30);
  const snap = orient ? { ...orient } : null;                  // シャッター瞬間の傾きを固定
  let frame;
  try { frame = await grabFrame(); }
  catch (e) { console.error(e); toast('撮影失敗（取得）: ' + e.message, 8000); shooting = false; return; }
  try {
    await saveShot(frame.blob, { method: frame.method, orientation: snap, fallbackReason: frame.fallbackReason });
    if (frame.fallbackReason) toast(`保存しました（高解像度撮影に失敗したため映像フレームで保存: ${frame.fallbackReason}）`, 8000);
  }
  catch (e) { console.error(e); toast(`撮影失敗（保存）: ${e.name} ${e.message}`, 8000); }
  finally { shooting = false; }
}
$('#btnShutter').addEventListener('click', onShutter);
$('#fileInput').addEventListener('change', async (e) => {
  for (const f of e.target.files) await saveShot(f, { method: 'file-input', orientation: orient ? { ...orient } : null });
  e.target.value = '';
});

/* ================= 保存 ================= */
async function makeThumb(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
  catch { bmp = await createImageBitmap(blob); }
  const s = Math.min(1, 320 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const out = { width: bmp.width, height: bmp.height };
  bmp.close?.();
  out.thumb = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.7));
  return out;
}
async function saveShot(blob, { method, orientation, fallbackReason = null }) {
  const th = await makeThumb(blob).catch(() => ({ thumb: null, width: null, height: null }));
  const tags = $('#tags').value.split(/[,、]/).map((s) => s.trim()).filter(Boolean);
  const g = state.guide;
  const rec = {
    uuid: crypto.randomUUID?.() || String(Date.now()) + Math.random().toString(16).slice(2),
    capturedAt: new Date().toISOString(),
    blob, thumb: th.thumb,
    frame: { width: th.width, height: th.height },
    orientation: orientation || null,
    guide: {                       // 画像サイズに対する割合(0-1)。台の四隅の目安（preset/調整後）
      preset: g.preset,
      corners: Object.fromEntries(Object.entries(guideCorners()).map(([k, p]) => [k, { x: +(p.x / 100).toFixed(4), y: +(p.y / 100).toFixed(4) }])),
      note: 'x,y は撮影プレビュー表示領域に対する割合。takePhoto時はプレビューと画角が異なる場合あり',
    },
    note: $('#note').value.trim(),
    tags, method, fallbackReason,
    status: 'pending', error: null, sentAt: null,
    userAgent: navigator.userAgent, appVersion: APP_VERSION,
  };
  await dbAdd(rec);
  await updateBadge();
  toast(`保存しました（${(blob.size / 1048576).toFixed(1)}MB・${method}）`);
}
async function updateBadge() {
  const n = (await dbAll()).filter((r) => r.status !== 'sent').length;
  const b = $('#badge');
  b.textContent = n; b.classList.toggle('hidden', n === 0);
}

/* ================= 一覧 ================= */
const selected = new Set();
let urls = [];
const STATUS_LABEL = { pending: '未送信', sent: '送信済', error: 'エラー', sending: '送信中' };
const fmtDate = (iso) => new Date(iso).toLocaleString('ja-JP', { hour12: false });

async function renderList() {
  urls.forEach(URL.revokeObjectURL); urls = [];
  const all = (await dbAll()).sort((a, b) => b.id - a.id);
  const ul = $('#items');
  ul.replaceChildren();
  const cnt = (s) => all.filter((r) => r.status === s).length;
  $('#listSummary').textContent = all.length
    ? `全${all.length}件（未送信 ${cnt('pending')} / エラー ${cnt('error')} / 送信済 ${cnt('sent')}）`
    : 'まだ撮影データがありません。';
  for (const r of all) {
    const li = document.createElement('li');
    const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: selected.has(r.id) });
    cb.addEventListener('change', () => (cb.checked ? selected.add(r.id) : selected.delete(r.id)));
    const img = document.createElement('img');
    const tu = URL.createObjectURL(r.thumb || r.blob); urls.push(tu); img.src = tu;
    img.addEventListener('click', () => {
      const fu = URL.createObjectURL(r.blob); urls.push(fu);
      $('#lbImg').src = fu; $('#lightbox').classList.remove('hidden');
    });
    const m = document.createElement('div'); m.className = 'meta';
    const t = document.createElement('div'); t.className = 't';
    t.append(fmtDate(r.capturedAt));
    const bd = document.createElement('span'); bd.className = 'badge ' + r.status; bd.textContent = STATUS_LABEL[r.status] || r.status;
    t.append(bd);
    const n = Object.assign(document.createElement('div'), { className: 'n', textContent: r.note || '（メモなし）' });
    const roll = r.orientation?.roll;
    const s = Object.assign(document.createElement('div'), {
      className: 's',
      textContent: [
        r.tags?.length ? '#' + r.tags.join(' #') : '',
        `${(r.blob.size / 1048576).toFixed(1)}MB`,
        r.frame?.width ? `${r.frame.width}×${r.frame.height}` : '',
        roll != null ? `傾き${roll.toFixed(1)}°` : '',
      ].filter(Boolean).join(' / '),
    });
    m.append(t, n, s);
    if (r.error) m.append(Object.assign(document.createElement('div'), { className: 's', textContent: '⚠ ' + r.error, style: 'color:var(--bad)' }));
    const acts = document.createElement('div'); acts.className = 'acts';
    const bSend = mkBtn(r.status === 'pending' ? '送信' : '再送', 'primary', async () => { await sendRecords([r.id]); });
    const bMemo = mkBtn('メモ編集', '', async () => {
      const v = prompt('メモ', r.note || ''); if (v === null) return;
      const tg = prompt('タグ（カンマ区切り）', (r.tags || []).join(',')); if (tg === null) return;
      r.note = v.trim(); r.tags = tg.split(/[,、]/).map((x) => x.trim()).filter(Boolean);
      await dbPut(r); renderList();
    });
    const bDel = mkBtn('削除', 'danger', async () => {
      if (!confirm('この画像を削除しますか？')) return;
      await dbDel(r.id); selected.delete(r.id); renderList(); updateBadge();
    });
    acts.append(bSend, bMemo, bDel); m.append(acts);
    li.append(cb, img, m); ul.append(li);
  }
}
function mkBtn(label, cls, fn) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
  if (cls) b.className = cls; b.addEventListener('click', fn); return b;
}
$('#lightbox').addEventListener('click', () => $('#lightbox').classList.add('hidden'));
$('#btnSelAll').addEventListener('click', async () => {
  const all = await dbAll();
  if (selected.size === all.length) selected.clear(); else all.forEach((r) => selected.add(r.id));
  renderList();
});
$('#btnSendSel').addEventListener('click', () => {
  if (!selected.size) return toast('送信する画像を選択してください');
  sendRecords([...selected]);
});
$('#btnSendAll').addEventListener('click', async () => {
  const ids = (await dbAll()).filter((r) => r.status === 'pending' || r.status === 'error').sort((a, b) => a.id - b.id).map((r) => r.id);
  if (!ids.length) return toast('未送信の画像はありません');
  sendRecords(ids);
});
$('#btnDelSel').addEventListener('click', async () => {
  if (!selected.size) return toast('削除する画像を選択してください');
  if (!confirm(`選択した ${selected.size} 件を削除しますか？（未送信を含む場合、元に戻せません）`)) return;
  for (const id of selected) await dbDel(id);
  selected.clear(); renderList(); updateBadge();
});
$('#btnDelSent').addEventListener('click', async () => {
  const sent = (await dbAll()).filter((r) => r.status === 'sent');
  if (!sent.length) return toast('送信済みデータはありません');
  if (!confirm(`送信済み ${sent.length} 件を削除しますか？`)) return;
  for (const r of sent) { await dbDel(r.id); selected.delete(r.id); }
  renderList(); updateBadge();
});

/* ================= 送信 ================= */
function explainError(e) {
  if (e.name === 'AbortError') return 'タイムアウト（送信先に届きません）';
  if (e instanceof TypeError && state.dest === 'drive') return 'Googleに接続できません（オフラインの可能性）。電波の良い所で再送してください';
  if (e instanceof TypeError) {
    const mixed = location.protocol === 'https:' && /^http:\/\//i.test(state.endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(state.endpoint);
    return mixed
      ? 'Mixed Content でブロックされた可能性（https→http）。サーバーをHTTPS化するか設定タブの注意書きを参照'
      : '接続失敗：サーバー未起動/URL誤り/CORS未許可/同一Wi-Fiでない 等';
  }
  return e.message;
}
function metadataOf(r) {
  const { id, uuid, capturedAt, orientation, guide, note, tags, frame, method, fallbackReason, userAgent, appVersion } = r;
  return { id, uuid, capturedAt, orientation, guide, note, tags, frame, method, fallbackReason, userAgent, appVersion, mime: r.blob.type, size: r.blob.size, sentAt: new Date().toISOString() };
}
const extOf = (r) => (r.blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');

/* ---------- 送信先A: ローカルPythonサーバー ---------- */
async function sendToServer(r, signal) {
  const fd = new FormData();
  fd.append('image', r.blob, `${r.capturedAt.replace(/[:.]/g, '-')}.${extOf(r)}`);
  fd.append('metadata', JSON.stringify(metadataOf(r)));
  const res = await fetch(state.endpoint, { method: 'POST', body: fd, mode: 'cors', signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
}

/* ---------- 送信先B: Google Drive（専用フォルダを自動作成） ---------- */
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';   // アプリが作成したファイルのみ操作可能
const DRIVE_FOLDER_NAME = 'ビリヤード配置';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
let gisPromise = null, accessToken = null, tokenExp = 0;

function loadGIS() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  gisPromise ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = res;
    s.onerror = () => { gisPromise = null; rej(new TypeError('Googleログイン用スクリプトを読み込めません')); };
    document.head.append(s);
  });
  return gisPromise;
}
/** アクセストークン取得。ユーザー操作（ボタン押下）の直後に呼ぶこと（ポップアップ制限のため） */
async function ensureToken(force = false) {
  if (!state.driveClientId) throw new Error('OAuthクライアントIDが未設定です（設定タブ）');
  if (!force && accessToken && Date.now() < tokenExp - 60000) return accessToken;
  await loadGIS();
  return new Promise((res, rej) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: state.driveClientId,
      scope: DRIVE_SCOPE,
      callback: (r) => {
        if (r.error) return rej(new Error('Googleログイン失敗: ' + (r.error_description || r.error)));
        accessToken = r.access_token; tokenExp = Date.now() + (+r.expires_in || 3600) * 1000;
        res(accessToken);
      },
      error_callback: (e) => rej(new Error('Googleログインがキャンセルまたはブロックされました（' + (e.type || 'unknown') + '）')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}
async function driveFetch(url, opts = {}, retry = true) {
  const token = await ensureToken();
  const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + token } });
  if (res.status === 401 && retry) { accessToken = null; return driveFetch(url, opts, false); }
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).error?.message || ''; } catch {}
    const err = new Error(`Drive API ${res.status}${msg ? ': ' + msg : ''}`);
    err.status = res.status; throw err;
  }
  return res;
}
const driveQ = (q, fields) => `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&pageSize=1`;

async function ensureFolder() {
  if (state.driveFolderId) {
    try {
      const f = await (await driveFetch(`${DRIVE_API}/files/${state.driveFolderId}?fields=id,trashed`)).json();
      if (!f.trashed) return state.driveFolderId;
    } catch (e) { if (e.status !== 404) throw e; }
    state.driveFolderId = '';
  }
  const found = await (await driveFetch(driveQ(`name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`, 'files(id)'))).json();
  let id = found.files?.[0]?.id;
  if (!id) {
    const c = await (await driveFetch(`${DRIVE_API}/files?fields=id`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
    })).json();
    id = c.id;
  }
  state.driveFolderId = id; saveState();
  return id;
}
/** 同名ファイルがあれば内容を更新（再送しても重複しない）、なければ新規作成。再開可能アップロード方式 */
async function driveUpload(name, blob, mime, folderId, signal) {
  const found = await (await driveFetch(driveQ(`name='${name}' and '${folderId}' in parents and trashed=false`, 'files(id)'), { signal })).json();
  const existing = found.files?.[0]?.id;
  const init = await driveFetch(
    `${DRIVE_UPLOAD}/files${existing ? '/' + existing : ''}?uploadType=resumable&fields=id`,
    {
      method: existing ? 'PATCH' : 'POST', signal,
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime },
      body: JSON.stringify(existing ? {} : { name, parents: [folderId] }),
    });
  const loc = init.headers.get('Location');
  if (!loc) throw new Error('Driveのアップロード開始に失敗しました');
  const res = await fetch(loc, { method: 'PUT', headers: { 'Content-Type': mime }, body: blob, signal });
  if (!res.ok) throw new Error(`Driveアップロード失敗 HTTP ${res.status}`);
}
async function sendToDrive(r, signal, folderId) {
  const base = `${r.capturedAt.replace(/[-:.]/g, '')}_${String(r.uuid).slice(0, 8)}`;
  await driveUpload(`${base}.${extOf(r)}`, r.blob, r.blob.type || 'image/jpeg', folderId, signal);
  const json = new Blob([JSON.stringify(metadataOf(r), null, 2)], { type: 'application/json' });
  await driveUpload(`${base}.json`, json, 'application/json', folderId, signal);
}

/* ---------- キュー送信 ---------- */
let sending = false;
async function sendRecords(ids) {
  if (sending) return toast('送信中です');
  const drive = state.dest === 'drive';
  if (!drive && !state.endpoint) return toast('設定タブで送信先URLを入力してください');
  sending = true;
  let ok = 0, ng = 0, folderId = null;
  try {
    if (drive) {                          // ユーザー操作直後にログイン（ポップアップ制限回避のため最初に実行）
      try { await ensureToken(); folderId = await ensureFolder(); }
      catch (e) { return toast('❌ ' + explainError(e), 5000); }
    }
    const all = await dbAll();
    const targets = ids.map((id) => all.find((r) => r.id === id)).filter(Boolean);
    for (const [i, r] of targets.entries()) {
      toast(`送信中 ${i + 1}/${targets.length}…`, 120000);
      r.status = 'sending'; await dbPut(r);
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 180000);
      try {
        if (drive) await sendToDrive(r, ctrl.signal, folderId); else await sendToServer(r, ctrl.signal);
        r.status = 'sent'; r.sentAt = new Date().toISOString(); r.error = null; r.sentTo = drive ? 'drive' : 'server'; ok++;
      } catch (e) {
        r.status = 'error'; r.error = explainError(e); ng++;
      } finally { clearTimeout(to); await dbPut(r); }
    }
    toast(`送信完了: 成功 ${ok} / 失敗 ${ng}`, 4000);
    renderList(); updateBadge();
  } finally { sending = false; }
}

/* ================= 設定タブ ================= */
function syncDest() {
  $('#dest').value = state.dest;
  $('#driveSettings').classList.toggle('hidden', state.dest !== 'drive');
  $('#serverSettings').classList.toggle('hidden', state.dest !== 'server');
}
$('#dest').addEventListener('change', (e) => { state.dest = e.target.value; saveState(); syncDest(); });
$('#driveClientId').value = state.driveClientId;
$('#btnDriveLogin').addEventListener('click', async () => {
  const out = $('#driveResult');
  state.driveClientId = $('#driveClientId').value.trim(); saveState();
  out.textContent = 'ログイン中…';
  try {
    await ensureToken(true);
    const id = await ensureFolder();
    out.textContent = '';
    out.append(`✅ 接続OK。保存先フォルダ「${DRIVE_FOLDER_NAME}」: `,
      Object.assign(document.createElement('a'), { href: `https://drive.google.com/drive/folders/${id}`, target: '_blank', rel: 'noopener', textContent: 'Driveで開く', style: 'color:var(--accent)' }));
  } catch (e) { out.textContent = '❌ ' + explainError(e); }
});
syncDest();

$('#endpoint').value = state.endpoint;
$('#btnSaveEp').addEventListener('click', () => {
  state.endpoint = $('#endpoint').value.trim(); saveState(); toast('送信先を保存しました');
});
$('#btnTestEp').addEventListener('click', async () => {
  const out = $('#epResult'), raw = $('#endpoint').value.trim();
  out.textContent = '接続テスト中…';
  try {
    const u = new URL(raw);
    u.pathname = u.pathname.replace(/[^/]*$/, 'health');
    const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(u, { mode: 'cors', signal: ctrl.signal }); clearTimeout(to);
    out.textContent = res.ok ? `✅ OK (${u})` : `⚠ HTTP ${res.status} (${u})`;
  } catch (e) {
    out.textContent = '❌ ' + explainError(e);
  }
});
$('#appInfo').textContent = `v${APP_VERSION} / ${location.origin}${location.pathname}`;
$('#btnUpdate').addEventListener('click', async () => {
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg) return toast('Service Worker 未登録です');
  await reg.update();
  const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k)));
  toast('キャッシュを削除しました。再読み込みします'); setTimeout(() => location.reload(), 800);
});

/* ================= 起動 ================= */
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW登録失敗', e));
}
navigator.storage?.persist?.();          // 端末側でデータが勝手に消されにくくする要求
initOrientation();
drawGuide(); syncSheet(); updateBadge();
startCamera();
