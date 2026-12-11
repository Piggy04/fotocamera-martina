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
| `ADMIN_PIN` | cambiami | PIN del pannello organizzatori |
| `PUBLIC_URL` | (indirizzo attuale) | URL nel QR code, es. `https://festa.onrender.com` |
| `DATA_DIR` | ./data | Dove salvare foto e dati |
| `MAX_GUESTS` | 60 | Limite iscrizioni |

## Provarlo sul computer
```bash
npm install
ADMIN_PIN=1234 npm start
# apri http://localhost:3000
```
La fotocamera dal vivo nel browser richiede HTTPS (o localhost). Per provarlo
dal telefono pubblicalo online; se il browser non dà accesso alla fotocamera
il pulsante apre la fotocamera nativa del telefono.

## Metterlo online (Render)
1. Carica questa cartella su un repository GitHub.
2. Su render.com → New → Blueprint → scegli il repository (usa `render.yaml`).
3. Modifica `EVENT_NAME` e `REVEAL_AT`; il PIN admin viene generato e lo trovi in *Environment*.
4. Dopo il primo deploy imposta `PUBLIC_URL` con l'indirizzo del sito.
5. Apri `/stampa.html` e stampa i bigliettini.

⚠️ Serve un **disco persistente** (piano Starter, ~7 $/mese + pochi centesimi
per 1 GB): sul piano gratuito i file vengono cancellati a ogni riavvio e le foto
andrebbero perse. Si può attivare solo per il mese dell'evento.
30 ospiti × 15 foto × ~600 KB ≈ 270 MB, quindi 1 GB basta.

Va bene anche qualsiasi VPS o hosting Node con disco (Railway, Fly.io, ecc.).

## Consigli per il giorno
- Fai una prova completa il giorno prima (scatto, rivelazione con "Svela subito", zip), poi cancella la cartella dati o riavvia con un nuovo `DATA_DIR`.
- Dopo l'evento scarica lo zip dal pannello: è il tuo backup.
- Il nome resta salvato nel telefono: se l'ospite riapre il link ritrova i suoi scatti rimasti.
