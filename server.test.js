const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fiches-rename-'));
process.env.ADMIN_PASSWORD = 'motdepasse-test';
process.env.DATA_KEY = 'ab'.repeat(32);
process.env.DATA_DIR = DATA_DIR;
process.env.BASE_URL = 'http://127.0.0.1';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.BLOB_STORE_ID;
delete process.env.VERCEL;

const app = require('./server');
const store = require('./store');
const { applyFeed } = require('./sync');

function listen() {
  const server = http.createServer(app);
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}
function request(server, { method = 'GET', path: p, headers = {}, body } = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: p, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
function cookieOf(res) {
  const raw = [].concat(res.headers['set-cookie'] || []).join(';');
  const m = /(?:^|;\s*)sid=([^;]+)/.exec(raw);
  return m ? `sid=${m[1]}` : '';
}

describe('renommage des séjours', () => {
  let server, origin, cookie;
  before(async () => {
    server = await listen();
    origin = `http://127.0.0.1:${server.address().port}`;
    const login = await request(server, {
      method: 'POST', path: '/admin/login',
      headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'password=motdepasse-test'
    });
    assert.equal(login.status, 303);
    cookie = cookieOf(login);
    assert.ok(cookie);
  });
  after(() => {
    server.close();
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it('refuse le renommage sans session hôte', async () => {
    const res = await request(server, {
      method: 'PATCH', path: '/api/stays/aaaaaaaaaaaaaaaaaaaaaaaa',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Mathias Pesses' })
    });
    assert.equal(res.status, 401);
  });

  it('renomme un séjour via PATCH /api/stays/:id et conserve le nom après resynchronisation', async () => {
    const listing = { id: 'listingrename00000000001', name: 'Studio centre', ignored: [] };
    await store.update(db => {
      db.listings.push(listing);
      applyFeed(db, listing, 'booking', [{
        uid: 'book-1', arrival: '2027-08-10', departure: '2027-08-14',
        summary: 'CLOSED - Not available', description: '', status: '', transp: ''
      }]);
    });
    const stay = (await store.load()).stays.find(s => s.icalUid === 'book-1');
    assert.equal(stay.label, 'Réservation Booking');

    const renamed = await request(server, {
      method: 'PATCH', path: `/api/stays/${stay.id}`,
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Montrone Marco' })
    });
    assert.equal(renamed.status, 200);
    assert.deepEqual(JSON.parse(renamed.body), { ok: true, id: stay.id, label: 'Montrone Marco' });

    const page = await request(server, { path: `/admin/stays/${stay.id}`, headers: { Cookie: cookie } });
    assert.equal(page.status, 200);
    assert.match(page.body, /Montrone Marco/);
    assert.match(page.body, /Nom du voyageur/);
    assert.match(page.body, /Enregistrer/);

    await store.update(db => {
      applyFeed(db, listing, 'booking', [{
        uid: 'book-1', arrival: '2027-08-11', departure: '2027-08-15',
        summary: 'CLOSED - Not available', description: '', status: '', transp: ''
      }]);
    });
    const after = (await store.load()).stays.find(s => s.id === stay.id);
    assert.equal(after.label, 'Montrone Marco');
    assert.equal(after.nameLocked, true);
    assert.equal(after.arrival, '2027-08-11');
    assert.equal(after.departure, '2027-08-15');
  });

  it('enregistre le nom depuis le formulaire de la page séjour', async () => {
    await store.update(db => {
      db.stays.push({
        id: 'stayform0000000000000001', token: 'tokenform000000000000001',
        label: 'Airbnb · HMRD5FE4UZ', icalLabel: 'Airbnb · HMRD5FE4UZ',
        arrival: '2027-09-01', departure: '2027-09-03', guests: [],
        source: 'airbnb', listingId: 'listingrename00000000001', listingName: 'Studio centre',
        icalUid: 'air-1', icalSource: 'airbnb'
      });
    });
    const empty = await request(server, {
      method: 'POST', path: '/admin/stays/stayform0000000000000001',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'label='
    });
    assert.equal(empty.status, 422);
    assert.match(empty.body, /Indiquez le nom du voyageur/);

    const saved = await request(server, {
      method: 'POST', path: '/admin/stays/stayform0000000000000001',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'label=Mathias+Pesses'
    });
    assert.equal(saved.status, 303);
    assert.equal(saved.headers.location, '/admin/stays/stayform0000000000000001?ok=1');

    const page = await request(server, { path: '/admin/stays/stayform0000000000000001?ok=1', headers: { Cookie: cookie } });
    assert.match(page.body, /Nom enregistré/);
    assert.match(page.body, /Mathias Pesses/);

    const admin = await request(server, { path: '/admin', headers: { Cookie: cookie } });
    assert.match(admin.body, /Mathias Pesses/);
  });
});
