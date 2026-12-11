# 📸 Fotocamera usa e getta per eventi

Ogni ospite inquadra il QR code sul tavolo, scrive il proprio nome e scatta
dal telefono (niente app da installare). Ha un numero limitato di scatti
(default 15). Fino all'ora della rivelazione nessuno può vedere le foto: nel
rullino si vedono solo miniature sfocate e un conto alla rovescia. All'ora
stabilita le foto si svelano e tutti vedono e scaricano l'intera galleria.

Pensato per ~30 persone (fino a 60 di default, si cambia con `MAX_GUESTS`).

## Pagine
| Indirizzo | Cosa fa |
|---|---|
| `/` | Pagina ospiti: nome → fotocamera → rullino |
| `/admin.html` | Pannello organizzatori (PIN): statistiche, svela subito, cambia orario, zip di tutte le foto |
| `/stampa.html` | Bigliettini rotondi con QR code da stampare (A4, 9 per foglio) |
| `/qr.png` | Solo il QR code, da usare nella tua grafica |

## Impostazioni (variabili d'ambiente)
| Variabile | Default | Note |
|---|---|---|
| `EVENT_NAME` | Il compleanno di Martina | Titolo mostrato agli ospiti |
| `SHOTS_PER_GUEST` | 15 | Scatti a testa |
| `REVEAL_AT` | (da decidere) | Es. `2027-06-13T12:00:00+02:00` — **metti sempre il fuso orario** |
| `START_AT` | (nessuno) | Inizio festa, es. `2026-12-22T20:30:00+01:00`: prima la fotocamera è chiusa. Si cambia anche dal pannello |
| `ADMIN_PIN` | cambiami | PIN del pannello organizzatori |
| `PUBLIC_URL` | (indirizzo attuale) | URL nel QR code, es. `https://festa.onrender.com` |
| `DATA_DIR` | ./data | Dove salvare foto e dati |
| `MAX_GUESTS` | 60 | Limite iscrizioni |
| `STORAGE_LIMIT_MB` | 1024 | Spazio dell'archivio, per l'indicatore nel pannello |

## Provarlo sul computer
```bash
npm install
ADMIN_PIN=1234 npm start
# apri http://localhost:3000
```
La fotocamera dal vivo nel browser richiede HTTPS (o localhost). Per provarlo
dal telefono pubblicalo online; se il browser non dà accesso alla fotocamera
il pulsante apre la fotocamera nativa del telefono.

## Dove vengono salvate le foto

Due possibilità:

- **Archivio esterno gratuito (consigliato)** — se imposti le variabili `S3_*`, foto e dati
  vanno su uno spazio compatibile S3 (Supabase Storage, Cloudflare R2, Backblaze B2...).
  Il sito può restare sul piano **gratuito** di Render: anche se il server si riavvia non si perde niente.
- **Cartella locale** (`DATA_DIR`) — se le variabili `S3_*` mancano. Va bene per provare,
  ma sul piano gratuito di Render i file si cancellano a ogni riavvio.

| Variabile | Esempio (Supabase) |
|---|---|
| `S3_ENDPOINT` | `https://<id-progetto>.storage.supabase.co/storage/v1/s3` |
| `S3_REGION` | `eu-central-1` (quella indicata da Supabase) |
| `S3_BUCKET` | `foto` |
| `S3_ACCESS_KEY_ID` | dalla pagina S3 di Supabase |
| `S3_SECRET_ACCESS_KEY` | dalla pagina S3 di Supabase (segreta!) |
| `S3_PREFIX` | `fotocamera` (cartella dentro il bucket, facoltativa) |

### Configurare Supabase (gratis, 1 GB, senza carta)
1. Crea un account su supabase.com e un nuovo progetto (regione: Europa).
2. **Storage → New bucket**: nome `foto`, lascialo **privato** (non pubblico).
3. **Project Settings → Storage → S3 Connection**: copia *Endpoint* e *Region*,
   poi **New access key** e copia *Access key ID* e *Secret access key* (la secret si vede una volta sola).
4. Su Render: servizio → **Environment** → aggiungi le 5 variabili qui sopra → *Save, rebuild and deploy*.
5. Nei log di Render deve comparire `Archivio: archivio S3 (foto)`.

Se all'avvio l'archivio non risponde, il server si ferma apposta invece di ripartire vuoto
(così non rischia di sovrascrivere le foto già salvate): controlla le variabili nei log.

## Metterlo online (Render)
1. Carica questa cartella su un repository GitHub.
2. Su render.com → New → Web Service → scegli il repository (build `npm install`, start `npm start`).
3. Imposta `EVENT_NAME`, `ADMIN_PIN`, `PUBLIC_URL` e le variabili `S3_*`.
4. Apri `/stampa.html` e stampa i bigliettini.

Sul piano gratuito il server si addormenta dopo 15 minuti senza visite (il primo accesso
poi impiega ~30-50 s). Durante la festa puoi tenerlo sveglio con un ping (es. UptimeRobot
su `/api/event`), ma attenzione: le 750 ore gratuite al mese sono **per tutto l'account**,
quindi tieni sveglio un solo servizio alla volta, e solo quando serve.

Ogni foto è salvata alla qualità più alta che resta sotto ~1 MB (fino a 3000 px). 30 ospiti × 15 foto ≈ 450 MB: 1 GB basta. Con molti più ospiti abbassa `MAX_GUESTS` (es. 45 → ~700 MB al massimo).

## Ospitarlo sul proprio NAS con Docker (es. TerraMaster TOS 6)

Nel progetto ci sono `Dockerfile` e `docker-compose.yml`.

1. Copia la cartella del progetto sul NAS (es. `/Volume1/docker/fotocamera`).
2. In `docker-compose.yml` cambia almeno `ADMIN_PIN`.
3. TOS 6 → **Docker Manager** → **Progetto (Compose)** → crea un progetto puntando a quella cartella
   e avvialo. In alternativa, via SSH: `docker compose up -d --build`.
4. In casa il sito risponde su `http://IP-DEL-NAS:8090`.
5. Foto e dati finiscono nella sottocartella `data/` (lasciala fuori dai cestini/snapshot che cancellano).

Per farlo raggiungere dagli ospiti (che useranno i dati mobili) serve un indirizzo pubblico **HTTPS**:
senza HTTPS la fotocamera dentro la pagina non parte (resta solo quella nativa del telefono).
Strade possibili: Tailscale Funnel o Cloudflare Tunnel (niente porte da aprire sul router),
oppure port forwarding + DDNS + certificato. Imposta poi `PUBLIC_URL` con quell'indirizzo
**prima** di stampare i QR.

Banda: le foto caricate dagli ospiti usano il *download* di casa; dopo la rivelazione la galleria usa
l'*upload*. Il rullino scarica solo miniature (~40 KB l'una), la foto intera solo quando la si apre.

## Consigli per il giorno
- Fai una prova completa prima (scatto, "Svela subito", zip), poi nel pannello "Rimetti in attesa" e "Cancella foto e ospiti".
- Dopo l'evento scarica lo zip dal pannello: è il tuo backup.
- Il nome resta salvato nel telefono: se l'ospite riapre il link ritrova i suoi scatti rimasti.
