const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const T = require('./texts');
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const { ADMIN_PASSWORD, DATA_KEY, PORT = 3000 } = process.env;
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12 || !/^[0-9a-f]{64}$/i.test(DATA_KEY || '')) {
  console.error('Configuration manquante : lancez « npm run setup » (mot de passe de 12 caractères minimum).');
  process.exit(1);
}

/* ---------- Stockage chiffré (AES-256-GCM) ---------- */
const DIR = process.env.DATA_DIR || path.join(__dirname, 'data'), FILE = path.join(DIR, 'fiches.enc');
const KEY = Buffer.from(DATA_KEY, 'hex');
fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
function load() {
  if (!fs.existsSync(FILE)) return { stays: [] };
  const b = fs.readFileSync(FILE), d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString());
}
function save() {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const body = Buffer.concat([c.update(JSON.stringify(db)), c.final()]);
  fs.writeFileSync(FILE + '.tmp', Buffer.concat([iv, c.getAuthTag(), body]), { mode: 0o600 });
  fs.renameSync(FILE + '.tmp', FILE);
}
const db = load();

/* ---------- Suppression automatique après 6 mois ---------- */
function plusMonths(d, n) { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; }
function purge() {
  const before = JSON.stringify(db), now = new Date();
  for (const s of db.stays) s.guests = s.guests.filter(g => plusMonths(g.at, 6) > now);
  db.stays = db.stays.filter(s => s.guests.length || plusMonths(s.departure, 6) > now);
  if (JSON.stringify(db) !== before) save();
}
purge(); setInterval(purge, 3600e3).unref();

/* ---------- Outils ---------- */
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const token = () => crypto.randomBytes(18).toString('base64url');
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const today = () => new Date().toISOString().slice(0, 10);
const isDate = s => /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const fmt = (d, lang = 'fr') => new Date(d).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const CODES = 'AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI CV KH CM CA CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT VA HN HK HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KP KR XK KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG MK NO OM PK PW PS PA PG PY PE PH PL PT QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VE VN YE ZM ZW'.split(' ');
const country = (c, lang) => c === 'XX' ? T[lang].stateless : new Intl.DisplayNames([lang], { type: 'region' }).of(c);

function send(res, code, body, headers = {}) {
  res.writeHead(code, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...(BASE_URL.startsWith('https') ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}), ...headers });
  res.end(body);
}
const redirect = (res, to, headers) => send(res, 303, '', { Location: to, ...headers });
const page = (title, body, lang = 'fr') => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head><body>${body}</body></html>`;
const message = (title, text, lang) => page(title, `<main class="solo"><h1>${esc(title)}</h1><p>${esc(text)}</p></main>`, lang);
function readForm(req) {
  return new Promise((ok, ko) => {
    let n = 0; const parts = [];
    req.on('data', d => { n += d.length; if (n > 4e5) { ko(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else parts.push(d); });
    req.on('end', () => ok(Object.fromEntries(new URLSearchParams(Buffer.concat(parts).toString()))));
    req.on('error', ko);
  });
}

/* ---------- Page voyageur ---------- */
function guestPage(stay, lang, v = {}, errors = {}) {
  const t = T[lang];
  const field = (name, attrs = '', hint = '') => `<div class="field"><label for="${name}">${esc(t[name])}</label>${hint ? `<p class="hint" id="${name}-h">${esc(hint)}</p>` : ''}<input id="${name}" name="${name}" value="${esc(v[name])}" ${attrs} ${errors[name] ? 'aria-invalid="true"' : ''} aria-describedby="${name}-h ${name}-e">${errors[name] ? `<p class="error" id="${name}-e">${esc(errors[name])}</p>` : ''}</div>`;
  const options = CODES.map(c => [c, country(c, lang)]).sort((a, b) => a[1].localeCompare(b[1], lang)).concat([['XX', t.stateless]])
    .map(([c, n]) => `<option value="${c}" ${v.nationality === c ? 'selected' : ''}>${esc(n)}</option>`).join('');
  return page(`${t.title} · ${cfg.logement}`, `<div class="split"><aside><nav><a href="?lang=fr" ${lang === 'fr' ? 'aria-current="true"' : ''} lang="fr">Français</a><a href="?lang=en" ${lang === 'en' ? 'aria-current="true"' : ''} lang="en">English</a></nav>
<div><p class="place">${esc(cfg.logement)}</p><p>${esc(cfg.adresse)}</p></div>
<dl><div><dt>${t.arrival}</dt><dd>${fmt(stay.arrival, lang)}</dd></div><div><dt>${t.departure}</dt><dd>${fmt(stay.departure, lang)}</dd></div></dl></aside>
<main><h1>${t.title}</h1><p class="lead">${t.lead}</p>
${Object.keys(errors).length ? `<p class="alert" role="alert">${t.fix}</p>` : ''}
<form method="post" action="?lang=${lang}" id="guest" novalidate>
<h2>${t.you}</h2><div class="grid">${field('last', 'autocomplete="family-name" maxlength="100" required')}${field('first', 'autocomplete="given-name" maxlength="150" required')}
<div class="field"><label for="nationality">${t.nationality}</label><select id="nationality" name="nationality" required ${errors.nationality ? 'aria-invalid="true"' : ''}><option value="">${t.choose}</option>${options}</select>${errors.nationality ? `<p class="error">${esc(errors.nationality)}</p>` : ''}</div>
${field('phone', 'type="tel" autocomplete="tel" maxlength="30" required')}</div>
<div id="foreign"><h2>${t.police}</h2><p class="hint">${t.policeHint}</p><div class="grid">
${field('birthDate', `type="date" autocomplete="bday" max="${today()}"`)}${field('birthPlace', 'maxlength="150"')}
${field('email', 'type="email" autocomplete="email" maxlength="200"')}${field('address', 'autocomplete="street-address" maxlength="300"')}</div>
<div class="field"><label for="children">${t.children}</label><p class="hint">${t.childrenHint}</p><textarea id="children" name="children" rows="3" maxlength="600">${esc(v.children)}</textarea></div>
<div class="field"><span class="label" id="sig-l">${t.signature}</span><p class="hint">${t.signatureHint}</p><canvas id="pad" width="1000" height="300" role="img" aria-labelledby="sig-l"></canvas><input type="hidden" name="signature" id="signature"><button type="button" class="link" id="clear">${t.clear}</button>${errors.signature ? `<p class="error">${esc(errors.signature)}</p>` : ''}</div></div>
<button class="primary">${t.submit}</button></form>
<section class="privacy"><h2>${t.privacy}</h2><p>${esc(t.privacyText(cfg.hote, cfg.contact))}</p></section></main></div>`, lang);
}
function validate(f, lang) {
  const t = T[lang], e = {}, g = {};
  const take = (k, max) => { g[k] = String(f[k] || '').trim().slice(0, max); if (!g[k]) e[k] = t.required; };
  take('last', 100); take('first', 150); take('phone', 30); take('nationality', 2);
  if (g.nationality && g.nationality !== 'XX' && !CODES.includes(g.nationality)) e.nationality = t.required;
  if (g.phone && !/^\+?[\d\s().-]{6,}$/.test(g.phone)) e.phone = t.badPhone;
  if (g.nationality !== 'FR') {
    take('birthDate', 10); take('birthPlace', 150); take('email', 200); take('address', 300);
    if (g.birthDate && (!isDate(g.birthDate) || g.birthDate > today() || g.birthDate < '1900-01-01')) e.birthDate = t.badDate;
    if (g.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g.email)) e.email = t.badEmail;
    g.children = String(f.children || '').trim().slice(0, 600);
    if (/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(f.signature || '') && f.signature.length < 3e5) g.signature = f.signature;
    else e.signature = t.needSignature;
  }
  return { g, e };
}

/* ---------- Espace hôte ---------- */
const sessions = new Map(), fails = new Map();
const sid = req => (/(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '') || [])[1];
const logged = req => (sessions.get(sid(req)) || 0) > Date.now();
const top = `<header class="bar"><a href="/admin"><strong>${esc(cfg.logement)}</strong></a><form method="post" action="/admin/logout"><button class="link">Se déconnecter</button></form></header>`;
const loginPage = err => page('Espace hôte', `<main class="solo"><h1>Espace hôte</h1><form method="post" action="/admin/login"><div class="field"><label for="p">Mot de passe</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus></div>${err ? `<p class="error" role="alert">${err}</p>` : ''}<button class="primary">Se connecter</button></form></main>`);
const adminPage = (err = '') => page('Séjours', `${top}<main class="wide"><h1>Séjours</h1>
<form method="post" action="/admin/stays" class="new"><div class="field"><label for="label">Réservation</label><input id="label" name="label" maxlength="80" placeholder="Ex. Famille Martin" required></div><div class="field"><label for="a">Arrivée</label><input id="a" type="date" name="arrival" required></div><div class="field"><label for="d">Départ</label><input id="d" type="date" name="departure" required></div><button class="primary">Créer le lien</button></form>${err ? `<p class="error" role="alert">${err}</p>` : ''}
${db.stays.length ? `<ul class="stays">${[...db.stays].sort((a, b) => b.arrival.localeCompare(a.arrival)).map(s => `<li><div><a href="/admin/stays/${s.id}"><strong>${esc(s.label)}</strong></a><p class="hint">${fmt(s.arrival)} au ${fmt(s.departure)}</p></div><span>${s.guests.length} fiche${s.guests.length > 1 ? 's' : ''}</span><button type="button" data-copy="${esc(BASE_URL)}/s/${s.token}">Copier le lien</button></li>`).join('')}</ul>` : '<p class="empty">Aucun séjour. Créez-en un ci-dessus, puis envoyez le lien à votre voyageur.</p>'}</main>`);
function stayPage(s) {
  const row = (k, v) => v ? `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>` : '';
  return page(s.label, `${top}<main class="wide"><p class="noprint"><a href="/admin">Tous les séjours</a></p><h1>${esc(s.label)}</h1><p>${fmt(s.arrival)} au ${fmt(s.departure)}</p>
<div class="actions noprint"><button type="button" data-copy="${esc(BASE_URL)}/s/${s.token}">Copier le lien voyageur</button>${s.guests.length ? '<button type="button" id="print">Imprimer les fiches</button>' : ''}<form method="post" action="/admin/stays/${s.id}/delete" data-confirm="Supprimer ce séjour et toutes ses fiches ?"><button class="danger">Supprimer le séjour</button></form></div>
${s.guests.map(g => `<article><h2>${esc(g.last)} ${esc(g.first)}</h2><dl>${row('Nationalité', country(g.nationality, 'fr'))}${row('Date de naissance', g.birthDate && fmt(g.birthDate))}${row('Lieu de naissance', g.birthPlace)}${row('Domicile habituel', g.address)}${row('Téléphone', g.phone)}${row('E-mail', g.email)}${row('Arrivée', fmt(s.arrival))}${row('Départ prévu', fmt(s.departure))}${row('Enfants de moins de 15 ans', g.children)}</dl>${g.signature ? `<p class="hint">Signature, le ${fmt(g.at)}</p><img src="${esc(g.signature)}" alt="Signature">` : ''}<form class="noprint" method="post" action="/admin/stays/${s.id}/guests/${g.id}/delete" data-confirm="Supprimer cette fiche ?"><button class="link">Supprimer la fiche</button></form></article>`).join('') || '<p class="empty">Aucune fiche reçue pour ce séjour.</p>'}</main>`);
}

/* ---------- Routes ---------- */
const FILES = { '/style.css': 'text/css', '/app.js': 'text/javascript' };
async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname, post = req.method === 'POST';
  if (!post && req.method !== 'GET') return send(res, 405, '');
  if (FILES[p]) return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', p)), { 'Content-Type': FILES[p] + '; charset=utf-8' });
  if (post) { // protection CSRF
    let host; try { host = new URL(req.headers.origin).host; } catch {}
    if (host !== req.headers.host && host !== new URL(BASE_URL).host) return send(res, 403, message('Requête refusée', 'Rechargez la page puis réessayez.'));
  }
  let m;
  if ((m = /^\/s\/([\w-]{24})$/.exec(p))) {
    const lang = ['fr', 'en'].includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : /^fr/i.test(req.headers['accept-language'] || '') ? 'fr' : 'en', t = T[lang];
    const stay = db.stays.find(s => s.token === m[1]);
    if (!stay || stay.departure < today()) return send(res, 404, message(t.expired, t.expiredText, lang));
    if (url.searchParams.has('ok')) return send(res, 200, page(t.thanks, `<main class="solo"><h1>${t.thanks}</h1><p>${t.thanksText}</p><a class="primary" href="?lang=${lang}">${t.another}</a></main>`, lang));
    if (!post) return send(res, 200, guestPage(stay, lang));
    const f = await readForm(req), { g, e } = validate(f, lang);
    if (Object.keys(e).length) return send(res, 422, guestPage(stay, lang, f, e));
    if (stay.guests.length >= 30) return send(res, 429, message(t.expired, t.expiredText, lang));
    stay.guests.push({ id: token(), at: new Date().toISOString(), ...g }); save();
    return redirect(res, `${p}?lang=${lang}&ok=1`);
  }
  if (p === '/admin/login' && post) {
    const ip = req.socket.remoteAddress, f = fails.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) return send(res, 429, loginPage('Trop d’essais. Réessayez dans 15 minutes.'));
    const { password } = await readForm(req);
    if (!crypto.timingSafeEqual(sha(password), sha(ADMIN_PASSWORD))) {
      fails.set(ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 9e5 });
      return send(res, 401, loginPage('Mot de passe incorrect.'));
    }
    fails.delete(ip); const id = token(); sessions.set(id, Date.now() + 8 * 3600e3);
    return redirect(res, '/admin', { 'Set-Cookie': `sid=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${BASE_URL.startsWith('https') ? '; Secure' : ''}` });
  }
  if (p === '/admin' || p.startsWith('/admin/')) {
    if (!logged(req)) return send(res, 401, loginPage());
    if (p === '/admin' && !post) return send(res, 200, adminPage());
    if (p === '/admin/logout' && post) { sessions.delete(sid(req)); return redirect(res, '/admin'); }
    if (p === '/admin/stays' && post) {
      const f = await readForm(req), label = String(f.label || '').trim().slice(0, 80);
      if (!label || !isDate(f.arrival) || !isDate(f.departure) || f.departure <= f.arrival) return send(res, 422, adminPage('Indiquez un nom et une date de départ postérieure à l’arrivée.'));
      db.stays.push({ id: token(), token: token(), label, arrival: f.arrival, departure: f.departure, guests: [] }); save();
      return redirect(res, '/admin');
    }
    m = /^\/admin\/stays\/([\w-]{24})(?:\/guests\/([\w-]{24}))?(\/delete)?$/.exec(p);
    const s = m && db.stays.find(x => x.id === m[1]);
    if (s && !post && !m[2] && !m[3]) return send(res, 200, stayPage(s));
    if (s && post && m[3]) {
      if (m[2]) s.guests = s.guests.filter(g => g.id !== m[2]); else db.stays = db.stays.filter(x => x !== s);
      save(); return redirect(res, m[2] ? `/admin/stays/${s.id}` : '/admin');
    }
  }
  if (p === '/') return send(res, 200, message(cfg.logement, 'Pour remplir votre fiche, ouvrez le lien envoyé par votre hôte. / To check in, open the link your host sent you.'));
  send(res, 404, message('Page introuvable', 'Vérifiez l’adresse du lien.'));
}
http.createServer((req, res) => handle(req, res).catch(e => {
  if (!e.status) console.error(e.message); // jamais de données voyageur dans les journaux
  if (!res.headersSent && !res.destroyed) send(res, e.status || 500, message('Erreur', 'Réessayez dans un instant.'));
})).listen(PORT, () => console.log(`Site prêt : ${BASE_URL}/admin`));
