// Fotocamera usa e getta per eventi — server
// Dati salvati su disco: DATA_DIR/db.json + DATA_DIR/photos/*.jpg

const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const archiver = require('archiver');
const createStorage = require('./storage');

// ---------- Configurazione (variabili d'ambiente) ----------
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const EVENT_NAME = process.env.EVENT_NAME || 'Il compleanno di Martina';
// il titolo si può cambiare dal pannello (salvato in db.eventName)
const eventName = () => db.eventName || EVENT_NAME;
const SHOTS_PER_GUEST = parseInt(process.env.SHOTS_PER_GUEST || '15', 10);
// Data/ora in cui le foto diventano visibili a tutti (ISO, con fuso orario!).
// Se non è impostata, la rivelazione è "da decidere": si sceglie dal pannello admin.
const REVEAL_AT = process.env.REVEAL_AT ? new Date(process.env.REVEAL_AT) : null;
// Inizio festa: prima di quest'ora la fotocamera resta chiusa. Vuota = sempre aperta.
const START_AT = process.env.START_AT ? new Date(process.env.START_AT) : null;
const ADMIN_PIN = process.env.ADMIN_PIN || 'cambiami';
const PUBLIC_URL = process.env.PUBLIC_URL || ''; // es. https://festa.onrender.com
const MAX_GUESTS = parseInt(process.env.MAX_GUESTS || '60', 10);
// spazio dell'archivio, solo per l'indicatore nel pannello (Supabase gratis = 1 GB)
const STORAGE_LIMIT_MB = parseInt(process.env.STORAGE_LIMIT_MB || '1024', 10);

const storage = createStorage(process.env, DATA_DIR);

// ---------- "Database" JSON minimale (bastano e avanzano per ~30 persone) ----------
// Tenuto in memoria e salvato (db.json) nell'archivio dopo ogni modifica.
let db = { guests: {}, photos: [], revealOverride: null, startOverride: null };

// Salvataggi in fila: se arrivano più modifiche insieme, il salvataggio successivo
// le include tutte. La promessa restituita si risolve quando la modifica è al sicuro.
let running = Promise.resolve();
let pending = null;
function saveDb() {
  if (pending) return pending;
  pending = running.catch(() => {}).then(() => {
    pending = null;
    running = storage.saveDb(JSON.stringify(db));
    return running;
  });
  return pending;
}
// piccolo aiuto per le route async: gli errori diventano un 500 leggibile
const deletePhotoFiles = async p => {
  await storage.deletePhoto(p.id);
  if (p.hasThumb) await storage.deletePhoto(p.id + '-t');
};
const wrap = fn => (req, res, next) => fn(req, res, next).catch(e => {
  console.error(e);
  if (!res.headersSent) res.status(500).json({ error: 'Errore del server, riprova tra poco' });
});

// startOverride: null = usa START_AT; 'none' = nessun orario; altrimenti data ISO
function startTime() {
  if (db.startOverride === 'none') return null;
  return db.startOverride ? new Date(db.startOverride) : START_AT;
}
const startIso = () => startTime()?.toISOString() || null;
const hasStarted = () => { const t = startTime(); return !t || Date.now() >= t.getTime(); };

// revealOverride: undefined/null = usa REVEAL_AT; 'tbd' = da decidere; altrimenti data ISO
function revealTime() {
  if (db.revealOverride === 'tbd') return null;
  return db.revealOverride ? new Date(db.revealOverride) : REVEAL_AT;
}
function isRevealed() { const t = revealTime(); return !!t && Date.now() >= t.getTime(); }
const revealIso = () => revealTime()?.toISOString() || null;
function isAdmin(req) {
  const pin = req.get('x-admin-pin') || req.query.pin;
  return pin && pin === ADMIN_PIN;
}
function guestFrom(req) {
  const id = req.get('x-guest-id');
  return id && db.guests[id] ? { id, ...db.guests[id] } : null;
}
function shotsUsed(guestId) {
  return db.photos.filter(p => p.guestId === guestId).length;
}

// ---------- App ----------
const app = express();
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 2 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|heic|heif)$/.test(file.mimetype)),
});

// Info evento
app.get('/api/event', (req, res) => {
  res.json({
    name: eventName(),
    shotsPerGuest: SHOTS_PER_GUEST,
    revealAt: revealIso(),
    revealed: isRevealed(),
    startAt: startIso(),
    serverNow: new Date().toISOString(),
  });
});

// Registrazione ospite (solo nome)
app.post('/api/guests', wrap(async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'Scrivi il tuo nome' });
  if (Object.keys(db.guests).length >= MAX_GUESTS) return res.status(403).json({ error: 'Evento al completo' });
  const id = crypto.randomUUID();
  db.guests[id] = { name, createdAt: new Date().toISOString() };
  await saveDb();
  res.json({ id, name });
}));

app.get('/api/me', (req, res) => {
  const g = guestFrom(req);
  if (!g) return res.status(401).json({ error: 'Ospite sconosciuto' });
  res.json({ id: g.id, name: g.name, used: shotsUsed(g.id), total: SHOTS_PER_GUEST });
});

// Caricamento di uno scatto
app.post('/api/photos', upload.fields([{ name: 'photo', maxCount: 1 }, { name: 'thumb', maxCount: 1 }]), wrap(async (req, res) => {
  const file = req.files?.photo?.[0];
  const thumb = req.files?.thumb?.[0];
  const g = guestFrom(req);
  if (!g) return res.status(401).json({ error: 'Ospite sconosciuto' });
  if (isRevealed()) return res.status(403).json({ error: 'Il rullino è chiuso: le foto sono già state svelate!' });
  if (!hasStarted()) return res.status(403).json({ error: 'La festa non è ancora iniziata: la fotocamera si apre all\'inizio!' });
  if (!file) return res.status(400).json({ error: 'Nessuna foto ricevuta' });
  if (shotsUsed(g.id) >= SHOTS_PER_GUEST) return res.status(403).json({ error: 'Hai finito gli scatti!' });

  // anteprima sfocata minuscola generata dal telefono (data URL) — è l'unica cosa visibile prima della rivelazione
  let blur = String(req.body?.blur || '');
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(blur) || blur.length > 6000) blur = '';

  const id = crypto.randomBytes(8).toString('hex');
  await storage.putPhoto(id, file.buffer);
  // miniatura (~480px) per il rullino: fa risparmiare molta banda dopo la rivelazione
  const hasThumb = !!thumb && thumb.size < 300 * 1024;
  if (hasThumb) await storage.putPhoto(id + '-t', thumb.buffer);
  if (shotsUsed(g.id) >= SHOTS_PER_GUEST) { // due scatti arrivati insieme
    await deletePhotoFiles({ id, hasThumb });
    return res.status(403).json({ error: 'Hai finito gli scatti!' });
  }
  const bytes = file.size + (hasThumb ? thumb.size : 0);
  const photo = { id, guestId: g.id, takenAt: new Date().toISOString(), blur, hasThumb, bytes };
  db.photos.push(photo);
  await saveDb();
  res.json({ ok: true, id, used: shotsUsed(g.id), total: SHOTS_PER_GUEST });
}));

// Elenco foto: prima della rivelazione solo anteprime sfocate
app.get('/api/photos', (req, res) => {
  const revealed = isRevealed() || isAdmin(req);
  const list = db.photos
    .slice()
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt))
    .map(p => ({
      id: p.id,
      author: db.guests[p.guestId]?.name || '?',
      takenAt: p.takenAt,
      blur: p.blur,
      url: revealed ? `/photo/${p.id}` : null,
      thumb: revealed ? `/photo/${p.id}${p.hasThumb ? '?size=thumb' : ''}` : null,
    }));
  res.json({ revealed: isRevealed(), revealAt: revealIso(), photos: list });
});

// File foto: bloccato fino alla rivelazione (tranne admin)
app.get('/photo/:id', wrap(async (req, res) => {
  if (!isRevealed() && !isAdmin(req)) return res.status(403).send('Non ancora!');
  const id = String(req.params.id).replace(/[^a-f0-9]/g, '');
  const photo = db.photos.find(p => p.id === id);
  if (!photo) return res.sendStatus(404);
  const small = req.query.size === 'thumb' && photo.hasThumb;
  const stream = await storage.getPhoto(small ? id + '-t' : id);
  if (!stream) return res.sendStatus(404);
  res.type('jpeg').set('Cache-Control', 'private, max-age=86400');
  if (req.query.download) res.attachment(`foto-${id}.jpg`);
  stream.on('error', e => { console.error(e); res.destroy(); });
  stream.pipe(res);
}));

// ---------- Admin ----------
app.get('/api/admin/stats', (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ error: 'PIN errato' });
  const guests = Object.entries(db.guests).map(([id, g]) => ({ name: g.name, used: shotsUsed(id) }));
  const usedBytes = db.photos.reduce((t, p) => t + (p.bytes || 0), 0);
  res.json({
    guests, totalPhotos: db.photos.length, eventName: eventName(), revealAt: revealIso(), revealed: isRevealed(), startAt: startIso(),
    usedBytes, limitBytes: STORAGE_LIMIT_MB * 1024 * 1024,
    avgBytes: db.photos.length ? Math.round(usedBytes / db.photos.length) : 0,
    maxPhotos: MAX_GUESTS * SHOTS_PER_GUEST,
  });
});

// Svela subito (o reimposta l'orario)
app.post('/api/admin/reveal', wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ error: 'PIN errato' });
  if (req.body?.tbd) {
    db.revealOverride = 'tbd'; // rimetti in attesa, data da decidere
  } else {
    const at = req.body?.at ? new Date(req.body.at) : new Date();
    if (isNaN(at)) return res.status(400).json({ error: 'Data non valida' });
    db.revealOverride = at.toISOString();
  }
  await saveDb();
  res.json({ revealAt: revealIso() });
}));

// Titolo dell'evento (vuoto = torna a quello predefinito)
app.post('/api/admin/name', wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ error: 'PIN errato' });
  const name = String(req.body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  db.eventName = name || null;
  await saveDb();
  res.json({ eventName: eventName() });
}));

// Ora di inizio festa (o nessuna)
app.post('/api/admin/start', wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ error: 'PIN errato' });
  if (req.body?.clear) db.startOverride = 'none';
  else {
    const at = new Date(req.body?.at);
    if (isNaN(at)) return res.status(400).json({ error: 'Data non valida' });
    db.startOverride = at.toISOString();
  }
  await saveDb();
  res.json({ startAt: startIso() });
}));

// Azzera tutto (utile dopo la prova): cancella ospiti e foto
app.post('/api/admin/reset', wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ error: 'PIN errato' });
  if (req.body?.confirm !== 'AZZERA') return res.status(400).json({ error: 'Conferma mancante' });
  const old = db.photos;
  db = { guests: {}, photos: [], revealOverride: 'tbd', startOverride: db.startOverride, eventName: db.eventName }; // titolo e ora di inizio restano
  await saveDb();
  for (const p of old) await deletePhotoFiles(p).catch(e => console.error(e));
  res.json({ ok: true });
}));

app.delete('/api/admin/photos/:id', wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(401).json({ error: 'PIN errato' });
  const i = db.photos.findIndex(p => p.id === req.params.id);
  if (i < 0) return res.sendStatus(404);
  const [p] = db.photos.splice(i, 1);
  await saveDb();
  await deletePhotoFiles(p);
  res.json({ ok: true });
}));

// Scarica tutte le foto in uno zip
app.get('/api/admin/zip', wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(401).send('PIN errato');
  res.attachment('foto-evento.zip');
  const zip = archiver('zip', { store: true });
  zip.on('error', e => { console.error(e); res.end(); });
  zip.pipe(res);
  const photos = db.photos.slice();
  for (const [i, p] of photos.entries()) {
    const author = (db.guests[p.guestId]?.name || 'ospite').replace(/[^\p{L}\p{N} _-]/gu, '');
    const stream = await storage.getPhoto(p.id);
    if (!stream) continue;
    zip.append(stream, { name: `${String(i + 1).padStart(3, '0')}-${author}.jpg` });
    // una foto alla volta: aspetta che sia stata scritta nello zip
    await new Promise((ok, ko) => { zip.once('entry', ok); zip.once('error', ko); });
  }
  await zip.finalize();
}));

// QR code del sito (PNG) — per stampare i bigliettini
app.get('/qr.png', async (req, res) => {
  const url = PUBLIC_URL || `${req.protocol}://${req.get('host')}/`;
  const png = await QRCode.toBuffer(url, { width: 600, margin: 1, color: { dark: '#5a1028', light: '#00000000' } });
  res.type('png').send(png);
});

// Avvio: prima si caricano i dati salvati. Se l'archivio non risponde il server
// NON parte (meglio che ripartire vuoto e sovrascrivere le foto già salvate).
(async () => {
  const saved = await storage.loadDb();
  if (saved) db = { ...db, ...saved };
  else await saveDb(); // prima partenza: crea db.json, così si scopre subito se l'archivio non accetta scritture
  app.listen(PORT, () => {
    console.log(`📸 ${eventName()} — http://localhost:${PORT}`);
    console.log(`   Archivio: ${storage.kind} | ${db.photos.length} foto, ${Object.keys(db.guests).length} ospiti`);
    const t = revealTime();
    console.log(`   Rivelazione: ${t ? t.toLocaleString('it-IT') : 'da decidere'} | ${SHOTS_PER_GUEST} scatti a testa`);
  });
})().catch(e => {
  console.error('ERRORE ARCHIVIO: ' + (e?.message || e));
  console.error('Il sito non parte finché l\'archivio non funziona (così non si perdono foto). Controlla le variabili S3_* su Render.');
  process.exit(1);
});
