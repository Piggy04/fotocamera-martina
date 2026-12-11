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
  $('#shutter').disabled = left <= 0 || notStarted();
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
      video: { facingMode: state.facing, width: { ideal: 2560 }, height: { ideal: 1920 } }, audio: false,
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
  if (state.busy) return;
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
}
function closeReview() {
  state.pending = null;
  $('#review').classList.add('hidden');
  $('#review-img').removeAttribute('src');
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
async function sendPhoto(canvas) {
  state.busy = true; $('#shutter').disabled = true;
  try {
    const full = scaled(canvas, 2000);
    const blob = await new Promise(r => full.toBlob(r, 'image/jpeg', 0.85));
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
async function openGallery() {
  show('gallery');
  await loadGallery();
}
async function loadGallery() {
  clearInterval(timer);
  const data = await api('/api/photos');
  state.event.revealAt = data.revealAt;
  const revealed = data.revealed;
  $('#to-camera').classList.toggle('hidden', revealed);
  $('#photo-count').textContent = `${data.photos.length} foto`;

  const grid = $('#grid'); grid.innerHTML = '';
  if (!data.photos.length) grid.innerHTML = '<p class="empty">Ancora nessuno scatto. Inizia tu!</p>';
  for (const p of data.photos) {
    const b = document.createElement('button');
    b.className = 'tile' + (revealed ? '' : ' locked');
    const img = new Image();
    img.loading = 'lazy';
    img.src = revealed ? p.thumb : (p.blur || '');
    img.alt = revealed ? `Foto di ${p.author}` : 'Foto nascosta';
    b.append(img);
    b.insertAdjacentHTML('beforeend', `<span class="tag"></span>${revealed ? '' : '<span class="lock">🔒</span>'}`);
    b.querySelector('.tag').textContent = p.author;
    if (revealed) b.onclick = () => openLightbox(p);
    grid.append(b);
  }

  const cd = $('#countdown');
  if (revealed) {
    cd.innerHTML = 'Le foto sono state svelate! 🎉<br><small>Tocca una foto per ingrandirla e scaricarla</small>';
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
function openLightbox(p) {
  $('#lb-img').src = p.url;
  $('#lb-author').textContent = `📷 ${p.author}`;
  $('#lb-dl').href = p.url + '?download=1';
  $('#lightbox').classList.remove('hidden');
}
$('#lb-close').onclick = () => $('#lightbox').classList.add('hidden');

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopCamera();
  else if (!$('#camera').classList.contains('hidden')) startCamera();
});

init().catch(e => { document.body.innerHTML = `<p style="padding:24px">Errore: ${e.message}</p>`; });
