// Client: registrazione, fotocamera, galleria con rivelazione
const $ = s => document.querySelector(s);
const state = { event: null, guest: null, stream: null, facing: 'environment', clockSkew: 0, busy: false, pending: null };

function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  $('#' + id).classList.remove('hidden');
  if (id !== 'camera') stopCamera();
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2500);
}
async function api(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (state.guest) headers['x-guest-id'] = state.guest.id;
  const r = await fetch(url, { ...opts, headers });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Errore di rete');
  return data;
}
const now = () => Date.now() + state.clockSkew;
function fmtReveal(d) {
  return d.toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

// ---------- Avvio ----------
async function init() {
  state.event = await api('/api/event');
  state.clockSkew = new Date(state.event.serverNow) - Date.now();
  document.title = state.event.name;
  $('#event-name').textContent = state.event.name;
  $('#shots-total').textContent = state.event.shotsPerGuest;
  $('#reveal-label').textContent = state.event.revealAt ? 'a ' + fmtReveal(new Date(state.event.revealAt)) : 'al momento della sorpresa';
  if (state.event.startAt) {
    $('#start-line').textContent = `🎉 La festa inizia ${fmtReveal(new Date(state.event.startAt))}`;
    $('#start-line').classList.remove('hidden');
  }

  const saved = JSON.parse(localStorage.getItem('guest') || 'null');
  if (saved) {
    state.guest = saved;
    try { Object.assign(state.guest, await api('/api/me')); }
    catch { state.guest = null; localStorage.removeItem('guest'); }
  }
  if (!state.guest) return show('welcome');
  state.event.revealed ? openGallery() : openCamera();
}

$('#name-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const g = await api('/api/guests', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: $('#name-input').value }),
    });
    state.guest = { ...g, used: 0, total: state.event.shotsPerGuest };
    localStorage.setItem('guest', JSON.stringify({ id: g.id, name: g.name }));
    state.event.revealed ? openGallery() : openCamera();
  } catch (err) { $('#welcome-err').textContent = err.message; }
});

// ---------- Fotocamera ----------
let waitTimer;
const notStarted = () => state.event.startAt && now() < new Date(state.event.startAt);
function updateWait() {
  clearInterval(waitTimer);
  const box = $('#wait');
  if (!notStarted()) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  $('#wait-when').textContent = fmtReveal(new Date(state.event.startAt));
  const tick = () => {
    const ms = new Date(state.event.startAt) - now();
    if (ms <= 0) { clearInterval(waitTimer); box.classList.add('hidden'); updateCounter(); toast('La festa è iniziata: scatta! 📸'); return; }
    const d = Math.floor(ms / 864e5), h = Math.floor(ms / 3.6e6) % 24, m = Math.floor(ms / 6e4) % 60, s = Math.floor(ms / 1000) % 60;
    $('#wait-count').textContent = (d ? `${d}g ` : '') + `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  };
  tick(); waitTimer = setInterval(tick, 1000);
}
function updateCounter() {
  const left = state.guest.total - state.guest.used;
  $('#shots-left').textContent = left;
  $('#shutter').disabled = left <= 0 || notStarted() || !!state.pending;
  $('#cam-msg').textContent = left <= 0 ? 'Rullino finito! Le tue foto aspettano la rivelazione ✨' : '';
}
async function openCamera() {
  if (state.event.revealAt && now() >= new Date(state.event.revealAt)) return openGallery();
  show('camera');
  $('#hello').textContent = `Ciao ${state.guest.name}`;
  updateCounter();
  updateWait();
  await startCamera();
}
async function startCamera() {
  stopCamera();
  if (!navigator.mediaDevices?.getUserMedia) return; // useremo il file input
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: state.facing, width: { ideal: 4096 }, height: { ideal: 3072 } }, audio: false,
    });
    const v = $('#video');
    v.srcObject = state.stream;
    v.classList.toggle('mirror', state.facing === 'user');
  } catch (e) {
    state.stream = null;
    $('#cam-msg').textContent = 'Fotocamera non disponibile qui: tocca il pulsante per usare quella del telefono.';
  }
}
function stopCamera() {
  state.stream?.getTracks().forEach(t => t.stop());
  state.stream = null;
}
$('#flip').onclick = () => { state.facing = state.facing === 'user' ? 'environment' : 'user'; startCamera(); };
$('#to-gallery').onclick = openGallery;
$('#to-camera').onclick = openCamera;

$('#shutter').onclick = async () => {
  if (state.busy || state.pending) return; // prima scegli Tieni o Rifai
  if (!state.stream) return $('#file-input').click();
  const v = $('#video');
  if (!v.videoWidth) return;
  const c = document.createElement('canvas');
  c.width = v.videoWidth; c.height = v.videoHeight;
  const ctx = c.getContext('2d');
  if (state.facing === 'user') { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
  ctx.drawImage(v, 0, 0);
  flash();
  review(c);
};
$('#file-input').onchange = async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  const img = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  c.getContext('2d').drawImage(img, 0, 0);
  review(c);
};

// Anteprima: lo scatto conta solo se lo tieni
function review(canvas) {
  state.pending = canvas;
  $('#review-img').src = scaled(canvas, 1200).toDataURL('image/jpeg', 0.85);
  const left = state.guest.total - state.guest.used;
  $('#keep').textContent = `Tieni ✓`;
  $('#review-hint').textContent = left - 1 > 0
    ? `Se la tieni ne restano ${left - 1}. Se la rifai non perdi niente.`
    : 'È il tuo ultimo scatto! Se la rifai non perdi niente.';
  $('#keep').disabled = false;
  $('#review').classList.remove('hidden');
  $('#camera').classList.add('reviewing'); // nasconde lo scatto finché non scegli
  updateCounter();
}
function closeReview() {
  state.pending = null;
  $('#review').classList.add('hidden');
  $('#review-img').removeAttribute('src');
  $('#camera').classList.remove('reviewing');
  updateCounter();
}
$('#retake').onclick = closeReview;
$('#keep').onclick = async () => {
  if (!state.pending || state.busy) return;
  $('#keep').disabled = true; $('#keep').textContent = 'Salvo…';
  const ok = await sendPhoto(state.pending);
  if (ok) closeReview();
  else { $('#keep').disabled = false; $('#keep').textContent = 'Riprova a salvare'; }
};
function flash() {
  const f = $('#flash'); f.classList.add('on');
  requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('on')));
  navigator.vibrate?.(30);
}
function scaled(src, maxSide) {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
// Foto finale: la qualità più alta possibile restando sotto ~1 MB
const MAX_PHOTO_BYTES = 1024 * 1024;
const toJpeg = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
async function encodePhoto(canvas) {
  let best = null;
  for (const side of [3000, 2400, 2000]) {
    const c = scaled(canvas, side);
    for (const q of [0.92, 0.86, 0.8, 0.74]) {
      const b = await toJpeg(c, q);
      if (b.size <= MAX_PHOTO_BYTES) return b;
      if (!best || b.size < best.size) best = b;
    }
  }
  return best; // caso estremo: la più piccola ottenuta
}
async function sendPhoto(canvas) {
  state.busy = true; $('#shutter').disabled = true;
  try {
    const blob = await encodePhoto(canvas);
    const blur = scaled(canvas, 24).toDataURL('image/jpeg', 0.5); // anteprima minuscola, verrà sfocata
    const fd = new FormData();
    fd.append('blur', blur);
    const thumb = await new Promise(r => scaled(canvas, 480).toBlob(r, 'image/jpeg', 0.75));
    fd.append('thumb', thumb, 'mini.jpg');
    fd.append('photo', blob, 'scatto.jpg');
    const res = await api('/api/photos', { method: 'POST', body: fd });
    state.guest.used = res.used;
    toast(`Salvata! Ne restano ${res.total - res.used}`);
    state.busy = false; updateCounter();
    return true;
  } catch (e) { toast(e.message); }
  state.busy = false; updateCounter();
  return false;
}

// ---------- Galleria ----------
let timer;
const gal = { photos: [], view: 'people', list: [] };
async function openGallery() {
  show('gallery');
  await loadGallery();
}
// Foto raggruppate per persona: nomi in ordine alfabetico, foto in ordine di scatto
function byPerson(photos) {
  const map = new Map();
  for (const p of photos) {
    const k = p.author.trim().toLocaleLowerCase('it');
    if (!map.has(k)) map.set(k, { name: p.author.trim(), photos: [] });
    map.get(k).photos.push(p);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' }));
}
// orario dello scatto, es. "21:47"
const fmtTime = iso => new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
// showName: false nella vista "Per persona", dove il nome è già sopra la striscia
function tile(p, revealed, onClick, showName = true) {
  const b = document.createElement('button');
  b.className = 'tile' + (revealed ? '' : ' locked');
  const img = new Image();
  img.loading = 'lazy';
  img.src = revealed ? p.thumb : (p.blur || '');
  img.alt = revealed ? `Foto di ${p.author}` : 'Foto nascosta';
  b.append(img);
  b.insertAdjacentHTML('beforeend', `<span class="tag"></span>${revealed ? '' : '<span class="lock">🔒</span>'}`);
  b.querySelector('.tag').textContent = showName ? `${p.author} · ${fmtTime(p.takenAt)}` : fmtTime(p.takenAt);
  if (onClick) b.onclick = onClick;
  return b;
}
function renderGallery(revealed) {
  const grid = $('#grid'), people = $('#people');
  grid.innerHTML = ''; people.innerHTML = '';
  const photos = gal.photos;
  if (!photos.length) { grid.innerHTML = '<p class="empty">Ancora nessuno scatto. Inizia tu!</p>'; return; }
  if (!revealed || gal.view === 'all') {
    gal.list = photos;
    photos.forEach((p, i) => grid.append(tile(p, revealed, revealed && (() => openLightbox(i)))));
    return;
  }
  // vista "Per persona": nome sopra e le sue foto da scorrere
  const groups = byPerson(photos);
  gal.list = groups.flatMap(g => g.photos);
  let index = 0;
  for (const g of groups) {
    const sec = document.createElement('section');
    sec.className = 'person';
    sec.innerHTML = '<div class="person-head"><h3><span></span><small></small></h3><button>▶ Guarda</button></div><div class="strip"></div>';
    sec.querySelector('h3 span').textContent = g.name;
    sec.querySelector('h3 small').textContent = `${g.photos.length} foto`;
    // "Guarda": cartellino col nome, poi le sue foto
    sec.querySelector('.person-head button').onclick = () => startShow([{ title: g.name, count: g.photos.length }, ...g.photos.map(p => ({ photo: p }))]);
    const strip = sec.querySelector('.strip');
    for (const p of g.photos) { const i = index++; strip.append(tile(p, true, () => openLightbox(i), false)); }
    people.append(sec);
  }
}
$('#view-people').onclick = () => setView('people');
$('#view-all').onclick = () => setView('all');
function setView(v) {
  gal.view = v;
  $('#view-people').classList.toggle('on', v === 'people');
  $('#view-all').classList.toggle('on', v === 'all');
  renderGallery(true);
}
// slideshow completo: tutte le foto in ordine di scatto, persone mescolate
$('#play-all').onclick = () => startShow(
  gal.photos.slice().sort((a, b) => a.takenAt.localeCompare(b.takenAt)).map(p => ({ photo: p })));

async function loadGallery() {
  clearInterval(timer);
  const data = await api('/api/photos');
  state.event.revealAt = data.revealAt;
  const revealed = data.revealed;
  $('#to-camera').classList.toggle('hidden', revealed);
  $('#photo-count').textContent = `${data.photos.length} foto`;
  $('#gal-tools').classList.toggle('hidden', !revealed || !data.photos.length);
  gal.photos = data.photos;
  renderGallery(revealed);

  const cd = $('#countdown');
  if (revealed) {
    cd.innerHTML = 'Le foto sono state svelate! 🎉<br><small>Tocca una foto per ingrandirla, scorri per vedere le altre</small>';
  } else if (!data.revealAt) {
    cd.innerHTML = 'Le foto sono ancora segrete 🤫<b>✦ ✦ ✦</b><small>Le sveleremo tutte insieme, al momento giusto</small>';
  } else {
    const tick = () => {
      const ms = new Date(data.revealAt) - now();
      if (ms <= 0) { clearInterval(timer); return loadGallery(); }
      const h = Math.floor(ms / 3.6e6), m = Math.floor(ms / 6e4) % 60, s = Math.floor(ms / 1000) % 60;
      cd.innerHTML = `Le foto si sveleranno tra<b>${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s</b><small>${fmtReveal(new Date(data.revealAt))}</small>`;
    };
    tick(); timer = setInterval(tick, 1000);
  }
}

// ---------- Lightbox: carosello con swipe ----------
// Ogni foto è una "pagina" larga quanto lo schermo: lo scorrimento è quello nativo
// del telefono (segue il dito). Si caricano solo la foto visibile e le vicine.
const lb = { i: 0, slides: [] };
function preload(url) { if (url) { const im = new Image(); im.src = url; } }
function openLightbox(i) {
  const track = $('#lb-track');
  track.innerHTML = '';
  lb.slides = gal.list.map(p => {
    const d = document.createElement('div');
    d.className = 'lb-slide';
    const img = new Image();
    img.alt = `Foto di ${p.author}`;
    img.decoding = 'async';
    d.append(img);
    track.append(d);
    return img;
  });
  $('#lightbox').classList.remove('hidden');
  lb.i = i;
  track.scrollLeft = i * track.clientWidth; // subito sulla foto toccata, senza animazione
  updateLb();
}
function updateLb() {
  const p = gal.list[lb.i];
  if (!p) return;
  for (let k = lb.i - 1; k <= lb.i + 1; k++) {
    const img = lb.slides[k];
    if (img && !img.src) img.src = gal.list[k].url;
  }
  preload(gal.list[lb.i + 2]?.url);
  $('#lb-author').textContent = `📷 ${p.author}`;
  $('#lb-time').textContent = `ore ${fmtTime(p.takenAt)}`;
  $('#lb-pos').textContent = `${lb.i + 1} / ${gal.list.length}`;
  $('#lb-dl').href = p.url + '?download=1';
  $('#lb-prev').disabled = lb.i === 0;
  $('#lb-next').disabled = lb.i === gal.list.length - 1;
}
$('#lb-track').addEventListener('scroll', () => {
  const t = $('#lb-track');
  const i = Math.round(t.scrollLeft / t.clientWidth);
  if (i !== lb.i && i >= 0 && i < gal.list.length) { lb.i = i; updateLb(); }
}, { passive: true });
function lbGo(d, smooth = true) {
  const n = lb.i + d;
  if (n < 0 || n >= gal.list.length) return;
  const t = $('#lb-track');
  t.scrollTo({ left: n * t.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
}
// tocco sulla metà sinistra = foto precedente, metà destra = successiva (come Instagram)
$('#lb-track').addEventListener('click', e => {
  const t = $('#lb-track');
  lbGo(e.clientX < t.getBoundingClientRect().left + t.clientWidth / 2 ? -1 : 1, false);
});
function closeLb() { $('#lightbox').classList.add('hidden'); $('#lb-track').innerHTML = ''; lb.slides = []; }
$('#lb-close').onclick = closeLb;
$('#lb-prev').onclick = () => lbGo(-1);
$('#lb-next').onclick = () => lbGo(1);
window.addEventListener('resize', () => { // rotazione del telefono: resta sulla stessa foto
  if (!$('#lightbox').classList.contains('hidden')) { const t = $('#lb-track'); t.scrollLeft = lb.i * t.clientWidth; }
});

// ---------- Slideshow ----------
const SHOW_PHOTO_MS = 4000, SHOW_TITLE_MS = 2500;
const sh = { steps: [], i: 0, t: null, paused: false, idleT: null, wake: null };
// steps: elenco di passi { photo } oppure { title, count } (cartellino col nome)
function startShow(steps) {
  if (!steps.length) return;
  sh.steps = steps;
  sh.i = 0; sh.paused = false; sh.holding = false;
  $('#show-pause').textContent = '⏸';
  $('#show').classList.remove('hidden');
  document.documentElement.requestFullscreen?.().catch(() => {});
  navigator.wakeLock?.request('screen').then(w => sh.wake = w).catch(() => {});
  wakeControls();
  showStep();
}
function showStep() {
  clearTimeout(sh.t);
  const step = sh.steps[sh.i];
  if (!step) return stopShow();
  const img = $('#show-img'), title = $('#show-title');
  if (step.title) {
    $('#show-title-name').textContent = step.title;
    $('#show-title-count').textContent = `${step.count} foto`;
    title.classList.add('on'); img.classList.remove('on');
    $('#show-name').textContent = '';
    const next = sh.steps[sh.i + 1]; preload(next?.photo?.url);
  } else {
    title.classList.remove('on');
    img.classList.remove('on');
    const p = step.photo;
    img.onload = () => { void img.offsetWidth; img.classList.add('on'); };
    if (img.src.endsWith(p.url) && img.complete) img.onload(); // stessa foto già caricata
    else img.src = p.url;
    $('#show-name').textContent = `📷 ${p.author} · ${fmtTime(p.takenAt)}`;
    preload(sh.steps[sh.i + 1]?.photo?.url);
  }
  sh.stepMs = step.title ? SHOW_TITLE_MS : SHOW_PHOTO_MS;
  sh.remaining = sh.stepMs;
  const bar = $('#show-progress');
  bar.style.transition = 'none'; bar.style.width = (sh.i / sh.steps.length * 100) + '%';
  img.style.animationPlayState = '';
  if (!sh.paused && !sh.holding) runStep();
}
// fa partire (o riprendere) il tempo del passo corrente
function runStep() {
  clearTimeout(sh.t);
  const bar = $('#show-progress');
  sh.stepStart = performance.now();
  requestAnimationFrame(() => { bar.style.transition = `width ${sh.remaining}ms linear`; bar.style.width = ((sh.i + 1) / sh.steps.length * 100) + '%'; });
  $('#show-img').style.animationPlayState = 'running';
  sh.t = setTimeout(() => { sh.i++; showStep(); }, sh.remaining);
}
// ferma il tempo dove si trova (tenendo premuto, come nelle storie di Instagram)
function freezeStep() {
  clearTimeout(sh.t);
  if (sh.stepStart) sh.remaining = Math.max(200, sh.remaining - (performance.now() - sh.stepStart));
  sh.stepStart = 0;
  const bar = $('#show-progress');
  bar.style.width = getComputedStyle(bar).width; bar.style.transition = 'none';
  $('#show-img').style.animationPlayState = 'paused';
}
function stopShow() {
  clearTimeout(sh.t); clearTimeout(sh.idleT);
  $('#show').classList.add('hidden');
  $('#show-img').removeAttribute('src');
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  sh.wake?.release().catch(() => {}); sh.wake = null;
}
function showGo(d) { sh.i = Math.max(0, Math.min(sh.steps.length - 1, sh.i + d)); showStep(); }
function wakeControls() {
  $('#show').classList.remove('idle');
  clearTimeout(sh.idleT);
  sh.idleT = setTimeout(() => $('#show').classList.add('idle'), 2500);
}
$('#show-prev').onclick = e => { e.stopPropagation(); showGo(-1); wakeControls(); };
$('#show-next').onclick = e => { e.stopPropagation(); showGo(1); wakeControls(); };
$('#show-close').onclick = e => { e.stopPropagation(); stopShow(); };
$('#show-pause').onclick = e => {
  e.stopPropagation();
  sh.paused = !sh.paused;
  $('#show-pause').textContent = sh.paused ? '▶' : '⏸';
  if (sh.paused) freezeStep(); else runStep();
  wakeControls();
};
// Come le storie di Instagram: tocco a sinistra = indietro, a destra = avanti,
// tenendo premuto si ferma (e riparte quando lasci). Funziona anche lo swipe.
(() => {
  const el = $('#show');
  let down = null, holdT = null;
  el.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    holdT = setTimeout(() => {
      sh.holding = true;
      if (!sh.paused) freezeStep();
      el.classList.add('holding');
    }, 220);
  });
  const end = e => {
    clearTimeout(holdT);
    if (!down) return;
    const dx = e.clientX - down.x;
    const wasHolding = sh.holding;
    down = null; sh.holding = false; el.classList.remove('holding');
    if (e.type === 'pointercancel') { if (wasHolding && !sh.paused) runStep(); return; }
    if (Math.abs(dx) > 60) return showGo(dx < 0 ? 1 : -1);  // swipe
    if (wasHolding) { if (!sh.paused) runStep(); return; }  // fine pressione: riparte
    showGo(e.clientX < el.clientWidth / 3 ? -1 : 1);         // tocco
    wakeControls();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('contextmenu', e => e.preventDefault()); // niente menu col dito premuto
})();

// tastiera (computer/TV)
document.addEventListener('keydown', e => {
  if (!$('#show').classList.contains('hidden')) {
    if (e.key === 'ArrowRight') showGo(1);
    else if (e.key === 'ArrowLeft') showGo(-1);
    else if (e.key === ' ') $('#show-pause').click();
    else if (e.key === 'Escape') stopShow();
    wakeControls();
  } else if (!$('#lightbox').classList.contains('hidden')) {
    if (e.key === 'ArrowRight') lbGo(1);
    else if (e.key === 'ArrowLeft') lbGo(-1);
    else if (e.key === 'Escape') closeLb();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopCamera();
  else if (!$('#camera').classList.contains('hidden')) startCamera();
});

init().catch(e => { document.body.innerHTML = `<p style="padding:24px">Errore: ${e.message}</p>`; });
