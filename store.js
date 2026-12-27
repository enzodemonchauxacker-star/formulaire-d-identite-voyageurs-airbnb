// Stockage chiffré (AES-256-GCM) : Vercel Blob privé en ligne, fichier local sinon.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const NAME = 'fiches.enc', KEY = Buffer.from(process.env.DATA_KEY || '', 'hex');
const useBlob = !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
if (process.env.VERCEL && !useBlob) throw new Error('Aucun espace Vercel Blob n’est connecté au projet.');

function decrypt(b) {
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString());
}
function encrypt(db) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const body = Buffer.concat([c.update(JSON.stringify(db)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}

const DIR = process.env.DATA_DIR || path.join(__dirname, 'data'), FILE = path.join(DIR, NAME);
const local = {
  async read() { return fs.existsSync(FILE) ? { bytes: fs.readFileSync(FILE) } : {}; },
  async write(bytes) {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(FILE + '.tmp', bytes, { mode: 0o600 });
    fs.renameSync(FILE + '.tmp', FILE);
  }
};
const bareEtag = e => String(e || '').trim().replace(/^W\//i, '').replace(/^"|"$/g, '');
const sameEtag = (a, b) => !!bareEtag(a) && bareEtag(a) === bareEtag(b);
const missingBlob = e => e && (e.name === 'BlobNotFoundError' || /does not exist|not found/i.test(e.message || ''));
const conflict = e => e && (e.name === 'BlobPreconditionFailedError' || /ETag mismatch|Precondition failed/i.test(e.message || ''));
function bypassBlobCache() {
  if (!useBlob || globalThis.__ficheBlobNoStore) return;
  globalThis.__ficheBlobNoStore = true;
  const nativeFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input, init) => {
    const url = String(typeof input === 'string' ? input : input && input.url || '');
    if (/\.blob\.vercel-storage\.com\//.test(url)) return nativeFetch(input, { ...init, cache: 'no-store' });
    return nativeFetch(input, init);
  };
}
bypassBlobCache();
const blobSdk = () => require('@vercel/blob');
async function blobHead() {
  try { return await blobSdk().head(NAME); }
  catch (e) { if (missingBlob(e)) return null; throw e; }
}
const blob = {
  async read() {
    bypassBlobCache();
    for (let i = 0; i < 4; i++) {
      const meta = await blobHead();
      const r = await blobSdk().get(NAME, {
        access: 'private', useCache: false,
        headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' }
      });
      if (!meta && !r) return {};
      if (!r) continue;
      const bytes = Buffer.from(await new Response(r.stream).arrayBuffer());
      const etag = (meta && meta.etag) || r.blob.etag;
      if (!meta || !r.blob.etag || sameEtag(meta.etag, r.blob.etag)) return { bytes, etag };
    }
    throw Object.assign(new Error('Lecture Blob incohérente, réessayez.'), { status: 503 });
  },
  // N’écrit que si personne n’a modifié le fichier depuis sa lecture.
  async write(bytes, etag) {
    await blobSdk().put(NAME, bytes, {
      access: 'private', contentType: 'application/octet-stream', cacheControlMaxAge: 60,
      addRandomSuffix: false,
      ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false })
    });
  }
};
const backend = useBlob ? blob : local;

const plusMonths = (d, n) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; };
function normalize(db) { // anciennes sauvegardes : uniquement des séjours manuels
  if (!db || typeof db !== 'object') db = {};
  if (!Array.isArray(db.stays)) db.stays = [];
  if (!Array.isArray(db.listings)) db.listings = [];
  for (const s of db.stays) {
    if (!s.source) s.source = 'manual';
    if (!Array.isArray(s.guests)) s.guests = [];
    if (s.nameLocked) s.nameLocked = true;
    else delete s.nameLocked;
  }
  for (const l of db.listings) {
    if (!Array.isArray(l.ignored)) l.ignored = [];
    l.airbnbUrl = l.airbnbUrl || '';
    l.bookingUrl = l.bookingUrl || '';
  }
  return db;
}
function dropExpired(db) { // conservation : 6 mois
  const now = new Date();
  for (const s of db.stays) s.guests = s.guests.filter(g => plusMonths(g.at, 6) > now);
  db.stays = db.stays.filter(s => s.guests.length || plusMonths(s.departure, 6) > now);
  return db;
}
async function read() {
  const { bytes, etag } = await backend.read();
  return { db: dropExpired(normalize(bytes ? decrypt(bytes) : { stays: [], listings: [] })), etag };
}
let queue = Promise.resolve();
// Applique fn(db) puis enregistre ; si fn renvoie false, rien n’est écrit.
function update(fn) {
  const run = async () => {
    for (let i = 0; ; i++) {
      const { db, etag } = await read(), result = fn(db);
      if (result === false) return false;
      try { await backend.write(encrypt(db), etag); return result; }
      catch (e) {
        if (i >= 5 || (!conflict(e) && e.status !== 503)) throw e;
        await new Promise(r => setTimeout(r, 100 * 2 ** i * (0.5 + Math.random())));
      }
    }
  };
  return (queue = queue.then(run, run));
}
module.exports = { load: async () => (await read()).db, update, conflict };
