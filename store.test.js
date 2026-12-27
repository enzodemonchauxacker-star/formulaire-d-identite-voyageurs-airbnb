const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const crypto = require('crypto');

process.env.DATA_KEY = 'cd'.repeat(32);
process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test_token';
delete process.env.BLOB_STORE_ID;
delete process.env.VERCEL;
delete process.env.DATA_DIR;

const KEY = Buffer.from(process.env.DATA_KEY, 'hex');
function encrypt(db) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const body = Buffer.concat([c.update(JSON.stringify(db)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
function decrypt(b) {
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString());
}
function mismatch() {
  return Object.assign(new Error('Vercel Blob: Precondition failed: ETag mismatch.'), { name: 'BlobPreconditionFailedError' });
}

const state = {
  bytes: encrypt({ stays: [{ id: 'stayblob0000000000000001', label: 'Réservation Booking', arrival: '2027-08-10', departure: '2027-08-14', guests: [] }], listings: [] }),
  etag: '"v1"',
  staleGets: 0,
  failPuts: 0,
  puts: []
};
const sdk = {
  async head() { return { etag: state.etag, url: 'https://store.private.blob.vercel-storage.com/fiches.enc' }; },
  async get() {
    const stale = state.staleGets > 0;
    if (stale) state.staleGets--;
    const etag = stale ? '"stale"' : state.etag;
    const bytes = stale ? encrypt({ stays: [], listings: [] }) : state.bytes;
    return { stream: new Response(bytes).body, blob: { etag } };
  },
  async put(_name, bytes, opts) {
    state.puts.push({ ifMatch: opts.ifMatch, allowOverwrite: opts.allowOverwrite, addRandomSuffix: opts.addRandomSuffix });
    if (state.failPuts > 0) {
      state.failPuts--;
      state.etag = `"v${state.puts.length + 1}"`;
      throw mismatch();
    }
    if (opts.ifMatch && opts.ifMatch !== state.etag) throw mismatch();
    state.bytes = Buffer.from(bytes);
    state.etag = `"v${state.puts.length + 1}"`;
    return { etag: state.etag };
  }
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@vercel/blob') return sdk;
  return origLoad.call(this, request, parent, isMain);
};

describe('stockage Blob et ETag', () => {
  let store;
  before(() => { store = require('./store'); });
  after(() => { Module._load = origLoad; });

  it('relit le blob si get() renvoie un ETag CDN périmé, puis écrit avec l’ETag de head()', async () => {
    state.staleGets = 1;
    state.puts = [];
    const db = await store.load();
    assert.equal(db.stays[0].label, 'Réservation Booking');
    await store.update(data => { data.stays[0].label = 'Montrone Marco'; data.stays[0].nameLocked = true; });
    assert.equal(state.puts.length, 1);
    assert.equal(state.puts[0].ifMatch, '"v1"');
    assert.equal(state.puts[0].allowOverwrite, true);
    assert.equal(state.puts[0].addRandomSuffix, false);
    assert.equal(decrypt(state.bytes).stays[0].label, 'Montrone Marco');
  });

  it('réessaie après un ETag mismatch et conserve la mise à jour concurrente', async () => {
    state.failPuts = 1;
    state.puts = [];
    const before = state.etag;
    await store.update(data => { data.stays[0].label = 'Mathias Pesses'; data.stays[0].nameLocked = true; });
    assert.ok(state.puts.length >= 2);
    assert.equal(state.puts[0].ifMatch, before);
    assert.equal(decrypt(state.bytes).stays[0].label, 'Mathias Pesses');
    assert.equal(decrypt(state.bytes).stays[0].nameLocked, true);
  });
});
