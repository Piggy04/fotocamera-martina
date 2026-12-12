// Dove finiscono foto e dati.
// - Se S3_BUCKET è impostata: archivio esterno compatibile S3
//   (Supabase Storage, Cloudflare R2, Backblaze B2...). Sopravvive ai riavvii.
// - Altrimenti: cartella locale DATA_DIR (va bene in prova o con un disco persistente).

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

function localStorage(dataDir) {
  const photoDir = path.join(dataDir, 'photos');
  const dbFile = path.join(dataDir, 'db.json');
  fs.mkdirSync(photoDir, { recursive: true });
  const photoPath = id => path.join(photoDir, id + '.jpg');
  return {
    kind: 'disco locale (' + dataDir + ')',
    async loadDb() {
      return fs.existsSync(dbFile) ? JSON.parse(fs.readFileSync(dbFile, 'utf8')) : null;
    },
    async saveDb(json) {
      fs.writeFileSync(dbFile + '.tmp', json);
      fs.renameSync(dbFile + '.tmp', dbFile);
    },
    async putPhoto(id, buffer) { fs.writeFileSync(photoPath(id), buffer); },
    async getPhoto(id) {
      const f = photoPath(id);
      return fs.existsSync(f) ? fs.createReadStream(f) : null;
    },
    async deletePhoto(id) { fs.rmSync(photoPath(id), { force: true }); },
  };
}

function s3Storage(env) {
  const { S3Client, GetObjectCommand, PutObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION || 'auto',
    forcePathStyle: true, // richiesto da Supabase e dagli emulatori
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  });
  const Bucket = env.S3_BUCKET;
  const prefix = (env.S3_PREFIX || 'fotocamera').replace(/\/+$/, '') + '/';
  // "file non trovato" va bene (es. db.json alla prima partenza); "bucket non trovato" no
  const noBucket = e => e?.name === 'NoSuchBucket' || e?.Code === 'NoSuchBucket';
  const notFound = e => !noBucket(e) && (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404);

  async function get(Key) {
    try { return (await client.send(new GetObjectCommand({ Bucket, Key }))).Body; }
    catch (e) {
      if (notFound(e)) return null;
      if (noBucket(e)) throw new Error(`Il bucket "${Bucket}" non esiste: controlla il nome in Supabase (Storage → Files) e la variabile S3_BUCKET.`);
      throw e;
    }
  }
  return {
    kind: 'archivio S3 (' + Bucket + ')',
    async loadDb() {
      const body = await get(prefix + 'db.json');
      return body ? JSON.parse(await body.transformToString()) : null;
    },
    async saveDb(json) {
      await client.send(new PutObjectCommand({ Bucket, Key: prefix + 'db.json', Body: json, ContentType: 'application/json' }));
    },
    async putPhoto(id, buffer) {
      await client.send(new PutObjectCommand({ Bucket, Key: prefix + 'photos/' + id + '.jpg', Body: buffer, ContentType: 'image/jpeg' }));
    },
    async getPhoto(id) {
      const body = await get(prefix + 'photos/' + id + '.jpg');
      return body ? (body instanceof Readable ? body : Readable.fromWeb(body)) : null;
    },
    async deletePhoto(id) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: prefix + 'photos/' + id + '.jpg' }));
    },
  };
}

module.exports = function createStorage(env, dataDir) {
  return env.S3_BUCKET ? s3Storage(env) : localStorage(dataDir);
};
