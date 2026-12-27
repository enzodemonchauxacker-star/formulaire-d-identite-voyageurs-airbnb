const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const T = require('./texts'), cfg = require('./config.json');
const { ADMIN_PASSWORD, DATA_KEY, CRON_SECRET, VERCEL_PROJECT_PRODUCTION_URL: VURL, PORT = 3000 } = process.env;
const BASE_URL = (process.env.BASE_URL || (VURL ? `https://${VURL}` : `http://localhost:${PORT}`)).replace(/\/$/, '');
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12 || !/^[0-9a-f]{64}$/i.test(DATA_KEY || '')) {
  throw new Error('Configuration manquante : lancez « npm run setup » (mot de passe de 12 caractères minimum).');
}
const store = require('./store');
const { parseCalendarUrl, assertPublicHost } = require('./ical');
const sync = require('./sync');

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
const sendJson = (res, code, body) => send(res, code, JSON.stringify(body), { 'Content-Type': 'application/json; charset=utf-8' });
const page = (title, body, lang = 'fr') => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/style.css"><script src="/app.js" defer></script></head><body>${body}</body></html>`;
const message = (title, text, lang) => page(title, `<main class="solo"><h1>${esc(title)}</h1><p>${esc(text)}</p></main>`, lang);
function readBody(req) {
  return new Promise((ok, ko) => {
    let n = 0; const parts = [];
    req.on('data', d => { n += d.length; if (n > 4e5) { ko(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else parts.push(d); });
    req.on('end', () => ok(Buffer.concat(parts).toString()));
    req.on('error', ko);
  });
}
function readForm(req) {
  return readBody(req).then(s => Object.fromEntries(new URLSearchParams(s)));
}
function readJson(req) {
  return readBody(req).then(s => {
    if (!String(s || '').trim()) return {};
    try { return JSON.parse(s); }
    catch { throw Object.assign(new Error('json'), { status: 400 }); }
  });
}
const stayLabel = v => String(v || '').trim().slice(0, 80);
async function readStayLabel(req) {
  const type = String(req.headers['content-type'] || '');
  const f = type.includes('application/json') ? await readJson(req) : await readForm(req);
  return stayLabel(f && (f.label || f.name));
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
// Session signée dans le cookie : fonctionne même si plusieurs serveurs répondent.
const SIGN = crypto.createHmac('sha256', Buffer.from(DATA_KEY, 'hex')).update('session:' + ADMIN_PASSWORD).digest();
const sign = v => crypto.createHmac('sha256', SIGN).update(v).digest('base64url');
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const fails = new Map();
const cookie = (v, age) => ({ 'Set-Cookie': `sid=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${BASE_URL.startsWith('https') ? '; Secure' : ''}` });
const logged = req => {
  const m = /(?:^|;\s*)sid=(\d+)\.([\w-]+)/.exec(req.headers.cookie || '');
  return !!m && same(m[2], sign(m[1])) && +m[1] > Date.now();
};
const top = `<header class="bar"><a href="/admin"><strong>${esc(cfg.logement)}</strong></a><form method="post" action="/admin/logout"><button class="link">Se déconnecter</button></form></header>`;
const loginPage = err => page('Espace hôte', `<main class="solo"><h1>Espace hôte</h1><form method="post" action="/admin/login"><div class="field"><label for="p">Mot de passe</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus></div>${err ? `<p class="error" role="alert">${err}</p>` : ''}<button class="primary">Se connecter</button></form></main>`);
const sourceName = s => s.source === 'airbnb' ? 'Airbnb' : s.source === 'booking' ? 'Booking' : 'Manuel';
const stayMeta = s => `${sourceName(s)}${s.listingName ? ' · ' + s.listingName : ''} · ${fmt(s.arrival)} au ${fmt(s.departure)}`;
const fmtWhen = iso => iso ? new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }) : '';
const platforms = l => [l.airbnbUrl && 'Airbnb', l.bookingUrl && 'Booking.com'].filter(Boolean).join(' · ') || 'Aucun calendrier';
const icalHint = `<div class="ical-hint"><p class="hint">Collez le lien d’export iCal. Ces adresses sont privées : ne les partagez pas.</p>
<p class="hint"><strong>Airbnb</strong> : Calendrier → Disponibilités → Associer des calendriers → copiez le lien du calendrier Airbnb.</p>
<p class="hint"><strong>Booking.com</strong> : Extranet → Tarifs et disponibilités → Synchroniser les calendriers → Ajouter une connexion au calendrier → Ignorer pour passer à l’exportation, puis copiez le lien. Booking.com n’indique pas le nom du voyageur ; si l’extranet le propose, exportez uniquement les dates réservées.</p></div>`;
const listingFields = (l = {}) => `<div class="field"><label for="name">Nom de l’annonce</label><input id="name" name="name" maxlength="80" value="${esc(l.name)}" placeholder="Ex. Studio centre" required></div>
<div class="field"><label for="airbnbUrl">Lien iCal Airbnb</label><input id="airbnbUrl" name="airbnbUrl" type="url" maxlength="500" value="${esc(l.airbnbUrl)}" placeholder="https://www.airbnb.com/calendar/ical/…"></div>
<div class="field"><label for="bookingUrl">Lien iCal Booking.com</label><input id="bookingUrl" name="bookingUrl" type="url" maxlength="500" value="${esc(l.bookingUrl)}" placeholder="https://ical.booking.com/v1/export?t=…"></div>`;
function syncNotice(r) {
  if (!r) return '';
  const n = (c, one, many) => `${c} ${c > 1 ? many : one}`;
  const bits = [r.added || r.updated ? `${n(r.added, 'séjour ajouté', 'séjours ajoutés')}, ${n(r.updated, 'mis à jour', 'mis à jour')}.` : 'Aucun nouveau séjour.'];
  if (r.errors && r.errors.length) bits.push(r.errors.join(' '));
  return bits.join(' ');
}
async function readListingForm(req) {
  const f = await readForm(req);
  const name = String(f.name || '').trim().slice(0, 80);
  const airbnbUrl = String(f.airbnbUrl || '').trim().slice(0, 500);
  const bookingUrl = String(f.bookingUrl || '').trim().slice(0, 500);
  const draft = { name, airbnbUrl, bookingUrl };
  if (!name) return { ...draft, error: 'Indiquez le nom de l’annonce.' };
  if (!airbnbUrl && !bookingUrl) return { ...draft, error: 'Ajoutez au moins un lien iCal Airbnb ou Booking.com.' };
  for (const [label, url] of [['Airbnb', airbnbUrl], ['Booking.com', bookingUrl]]) {
    if (!url) continue;
    const parsed = parseCalendarUrl(url);
    if (!parsed) return { ...draft, error: `Le lien ${label} doit être une adresse http(s) valide.` };
    try { await assertPublicHost(parsed.hostname); }
    catch { return { ...draft, error: `Le lien ${label} n’est pas autorisé.` }; }
  }
  return draft;
}
const adminPage = (db, err = '', notice = '', draft = null) => {
  const listings = db.listings || [];
  const last = listings.map(l => l.lastSync).filter(Boolean).sort().at(-1);
  return page('Séjours', `${top}<main class="wide"><h1>Séjours</h1>
<form method="post" action="/admin/stays" class="new"><div class="field"><label for="label">Réservation</label><input id="label" name="label" maxlength="80" placeholder="Ex. Famille Martin" required></div><div class="field"><label for="a">Arrivée</label><input id="a" type="date" name="arrival" required></div><div class="field"><label for="d">Départ</label><input id="d" type="date" name="departure" required></div><button class="primary">Créer le lien</button></form>
${listings.some(l => l.airbnbUrl || l.bookingUrl) ? `<div class="syncbar"><form method="post" action="/admin/sync"><button class="primary">Synchroniser</button></form><p class="hint">${last ? `Dernière synchronisation : ${esc(fmtWhen(last))}` : 'Pas encore synchronisé.'}</p></div>` : ''}
${notice ? `<p class="notice" role="status">${esc(notice)}</p>` : ''}${err && !draft ? `<p class="error" role="alert">${esc(err)}</p>` : ''}
${db.stays.length ? `<ul class="stays">${[...db.stays].sort((a, b) => b.arrival.localeCompare(a.arrival)).map(s => `<li><div><a href="/admin/stays/${s.id}"><strong>${esc(s.label)}</strong></a><p class="hint">${esc(stayMeta(s))}</p></div><span>${s.guests.length} fiche${s.guests.length > 1 ? 's' : ''}</span><button type="button" data-copy="${esc(BASE_URL)}/s/${s.token}">Copier le lien</button></li>`).join('')}</ul>` : '<p class="empty">Aucun séjour. Créez-en un ci-dessus, ou connectez une annonce pour importer les réservations.</p>'}
<h2>Annonces connectées</h2>${icalHint}
${draft && err ? `<p class="error" role="alert">${esc(err)}</p>` : ''}
<form method="post" action="/admin/listings" class="listing-form">${listingFields(draft || {})}<div><button class="primary">Ajouter l’annonce</button></div></form>
${listings.length ? `<ul class="stays listings">${listings.map(l => `<li><div><a href="/admin/listings/${l.id}"><strong>${esc(l.name)}</strong></a><p class="hint">${esc(platforms(l))}${l.lastSync ? ` · synchronisé le ${fmtWhen(l.lastSync)} · ${l.lastAdded || 0} ajouté${(l.lastAdded || 0) > 1 ? 's' : ''}, ${l.lastUpdated || 0} mis à jour` : ' · jamais synchronisé'}</p>${l.lastError ? `<p class="error">${esc(l.lastError)}</p>` : ''}</div><form method="post" action="/admin/listings/${l.id}/sync"><button>Synchroniser</button></form><a href="/admin/listings/${l.id}">Modifier</a></li>`).join('')}</ul>` : '<p class="empty">Aucune annonce connectée. Ajoutez un lien iCal pour importer les réservations Airbnb ou Booking.com.</p>'}</main>`);
};
function listingPage(l, err = '', draft = l, stays = []) {
  const rows = [...stays].sort((a, b) => b.arrival.localeCompare(a.arrival));
  return page(l.name, `${top}<main class="wide"><p><a href="/admin">Tous les séjours</a></p><h1>${esc(l.name)}</h1>${icalHint}
${err ? `<p class="error" role="alert">${esc(err)}</p>` : ''}
<form method="post" action="/admin/listings/${l.id}" class="listing-form">${listingFields(draft)}<div class="actions"><button class="primary">Enregistrer</button></div></form>
<form method="post" action="/admin/listings/${l.id}/delete" data-confirm="Retirer cette annonce ? Les séjours déjà importés et leurs fiches seront conservés."><button class="danger">Supprimer l’annonce</button></form>
<h2>Séjours de cette annonce</h2>
${rows.length ? `<ul class="stays">${rows.map(s => `<li><div><a href="/admin/stays/${s.id}"><strong>${esc(s.label)}</strong></a><p class="hint">${esc(stayMeta(s))}</p></div><span>${s.guests.length} fiche${s.guests.length > 1 ? 's' : ''}</span><a href="/admin/stays/${s.id}">Renommer</a></li>`).join('')}</ul>` : '<p class="empty">Aucun séjour importé pour cette annonce.</p>'}</main>`);
}
function syncRedirect(r) {
  const q = new URLSearchParams({ ajoute: String(r.added || 0), maj: String(r.updated || 0) });
  if (r.errors && r.errors.length) q.set('err', '1');
  return '/admin?' + q;
}
function stayPage(s, err = '', notice = '', draft = s.label) {
  const row = (k, v) => v ? `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>` : '';
  return page(s.label, `${top}<main class="wide"><p class="noprint"><a href="/admin">Tous les séjours</a></p><h1>${esc(s.label)}</h1><p>${esc(stayMeta(s))}</p>
${notice ? `<p class="notice noprint" role="status">${esc(notice)}</p>` : ''}${err ? `<p class="error noprint" role="alert">${esc(err)}</p>` : ''}
<form method="post" action="/admin/stays/${s.id}" class="rename noprint"><div class="field"><label for="label">Nom du voyageur</label><p class="hint" id="label-h">Les calendriers Airbnb et Booking.com n’indiquent souvent pas le vrai nom. Indiquez-le ici pour retrouver le séjour. Les prochaines synchronisations conserveront ce nom.</p><input id="label" name="label" maxlength="80" value="${esc(draft)}" placeholder="Ex. Mathias Pesses" required aria-describedby="label-h"${err ? ' aria-invalid="true"' : ''}></div><button class="primary">Enregistrer</button></form>
<div class="actions noprint"><button type="button" data-copy="${esc(BASE_URL)}/s/${s.token}">Copier le lien voyageur</button>${s.guests.length ? '<button type="button" id="print">Imprimer les fiches</button>' : ''}<form method="post" action="/admin/stays/${s.id}/delete" data-confirm="Supprimer ce séjour et toutes ses fiches ?"><button class="danger">Supprimer le séjour</button></form></div>
${s.guests.map(g => `<article><h2>${esc(g.last)} ${esc(g.first)}</h2><dl>${row('Nationalité', country(g.nationality, 'fr'))}${row('Date de naissance', g.birthDate && fmt(g.birthDate))}${row('Lieu de naissance', g.birthPlace)}${row('Domicile habituel', g.address)}${row('Téléphone', g.phone)}${row('E-mail', g.email)}${row('Arrivée', fmt(s.arrival))}${row('Départ prévu', fmt(s.departure))}${row('Enfants de moins de 15 ans', g.children)}</dl>${g.signature ? `<p class="hint">Signature, le ${fmt(g.at)}</p><img src="${esc(g.signature)}" alt="Signature">` : ''}<form class="noprint" method="post" action="/admin/stays/${s.id}/guests/${g.id}/delete" data-confirm="Supprimer cette fiche ?"><button class="link">Supprimer la fiche</button></form></article>`).join('') || '<p class="empty">Aucune fiche reçue pour ce séjour.</p>'}</main>`);
}

/* ---------- Routes ---------- */
const FILES = { '/style.css': 'text/css', '/app.js': 'text/javascript' };
async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname, post = req.method === 'POST', patch = req.method === 'PATCH';
  if (!post && !patch && req.method !== 'GET') return send(res, 405, '');
  if (FILES[p]) return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', p)), { 'Content-Type': FILES[p] + '; charset=utf-8' });
  if (post || patch) { // protection CSRF
    let host; try { host = new URL(req.headers.origin).host; } catch {}
    if (host !== req.headers.host && host !== new URL(BASE_URL).host) {
      if (p.startsWith('/api/')) return sendJson(res, 403, { error: 'Requête refusée. Rechargez la page puis réessayez.' });
      return send(res, 403, message('Requête refusée', 'Rechargez la page puis réessayez.'));
    }
  }
  let m;
  if ((m = /^\/s\/([\w-]{24})$/.exec(p))) {
    const lang = ['fr', 'en'].includes(url.searchParams.get('lang')) ? url.searchParams.get('lang') : /^fr/i.test(req.headers['accept-language'] || '') ? 'fr' : 'en', t = T[lang];
    const find = db => db.stays.find(s => s.token === m[1] && s.departure >= today());
    const stay = find(await store.load());
    if (!stay) return send(res, 404, message(t.expired, t.expiredText, lang));
    if (url.searchParams.has('ok')) return send(res, 200, page(t.thanks, `<main class="solo"><h1>${t.thanks}</h1><p>${t.thanksText}</p><a class="primary" href="?lang=${lang}">${t.another}</a></main>`, lang));
    if (!post) return send(res, 200, guestPage(stay, lang));
    const f = await readForm(req), { g, e } = validate(f, lang);
    if (Object.keys(e).length) return send(res, 422, guestPage(stay, lang, f, e));
    const saved = await store.update(db => {
      const s = find(db);
      if (!s || s.guests.length >= 30) return false;
      s.guests.push({ id: token(), at: new Date().toISOString(), ...g });
    });
    if (saved === false) return send(res, 409, message(t.expired, t.expiredText, lang));
    return redirect(res, `${p}?lang=${lang}&ok=1`);
  }
  if (p === '/admin/login' && post) {
    const ip = (process.env.VERCEL && req.headers['x-real-ip']) || req.socket.remoteAddress, f = fails.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) return send(res, 429, loginPage('Trop d’essais. Réessayez dans 15 minutes.'));
    const { password } = await readForm(req);
    if (!same(password, ADMIN_PASSWORD)) {
      fails.set(ip, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 9e5 });
      return send(res, 401, loginPage('Mot de passe incorrect.'));
    }
    fails.delete(ip); const exp = String(Date.now() + 8 * 3600e3);
    return redirect(res, '/admin', cookie(`${exp}.${sign(exp)}`, 28800));
  }
  if (p === '/api/purge') { // appelée chaque jour par Vercel
    if (!CRON_SECRET || !same(req.headers.authorization, `Bearer ${CRON_SECRET}`)) return send(res, 401, '');
    await store.update(() => {}); return send(res, 200, 'ok');
  }
  if (p === '/api/sync') { // import iCal périodique
    if (!CRON_SECRET || !same(req.headers.authorization, `Bearer ${CRON_SECRET}`)) return send(res, 401, '');
    await sync.syncListings(); return send(res, 200, 'ok');
  }
  m = /^\/api\/stays\/([\w-]{24})$/.exec(p);
  if (m) {
    if (!logged(req)) return sendJson(res, 401, { error: 'Connexion requise.' });
    if (!patch && !post) return sendJson(res, 405, { error: 'Méthode non autorisée.' });
    const stay = (await store.load()).stays.find(x => x.id === m[1]);
    if (!stay) return sendJson(res, 404, { error: 'Séjour introuvable.' });
    let label;
    try { label = await readStayLabel(req); }
    catch (e) { return sendJson(res, e.status || 400, { error: 'Requête invalide.' }); }
    if (!label) return sendJson(res, 422, { error: 'Indiquez le nom du voyageur.' });
    const saved = await store.update(db => sync.renameStay(db, stay.id, label));
    if (saved === false) return sendJson(res, 404, { error: 'Séjour introuvable.' });
    return sendJson(res, 200, { ok: true, id: stay.id, label });
  }
  if (p === '/admin' || p.startsWith('/admin/')) {
    if (!logged(req)) return send(res, 401, loginPage());
    if (p === '/admin' && !post) {
      let db = await store.load(), notice = '';
      if (url.searchParams.has('ajoute')) {
        notice = syncNotice({
          added: Number(url.searchParams.get('ajoute')) || 0,
          updated: Number(url.searchParams.get('maj')) || 0,
          errors: url.searchParams.has('err') ? ['Un calendrier n’a pas pu être lu. Le détail figure sous l’annonce.'] : []
        });
      } else if (sync.isStale(db)) {
        try { notice = syncNotice(await sync.syncListings()); db = await store.load(); }
        catch { notice = 'La synchronisation automatique a échoué. Réessayez avec le bouton Synchroniser.'; db = await store.load(); }
      }
      return send(res, 200, adminPage(db, '', notice));
    }
    if (p === '/admin/logout' && post) return redirect(res, '/admin', cookie('', 0));
    if (p === '/admin/stays' && post) {
      const f = await readForm(req), label = String(f.label || '').trim().slice(0, 80);
      if (!label || !isDate(f.arrival) || !isDate(f.departure) || f.departure <= f.arrival) return send(res, 422, adminPage(await store.load(), 'Indiquez un nom et une date de départ postérieure à l’arrivée.'));
      await store.update(db => { db.stays.push({ id: token(), token: token(), label, arrival: f.arrival, departure: f.departure, guests: [], source: 'manual' }); });
      return redirect(res, '/admin');
    }
    if (p === '/admin/sync' && post) {
      try { return redirect(res, syncRedirect(await sync.syncListings())); }
      catch { return send(res, 502, adminPage(await store.load(), 'La synchronisation a échoué. Réessayez dans un instant.')); }
    }
    if (p === '/admin/listings' && post) {
      const f = await readListingForm(req);
      if (f.error) return send(res, 422, adminPage(await store.load(), f.error, '', f));
      await store.update(db => { db.listings.push({ id: token(), name: f.name, airbnbUrl: f.airbnbUrl, bookingUrl: f.bookingUrl, ignored: [] }); });
      try { return redirect(res, syncRedirect(await sync.syncListings())); } catch { return redirect(res, '/admin'); }
    }
    m = /^\/admin\/listings\/([\w-]{24})(?:\/(sync|delete))?$/.exec(p);
    if (m) {
      const db = await store.load();
      const listing = db.listings.find(x => x.id === m[1]);
      if (!listing) return send(res, 404, message('Page introuvable', 'Vérifiez l’adresse du lien.'));
      const listingStays = db.stays.filter(s => s.listingId === listing.id);
      if (!post && !m[2]) return send(res, 200, listingPage(listing, '', listing, listingStays));
      if (post && m[2] === 'sync') {
        try { return redirect(res, syncRedirect(await sync.syncListings(listing.id))); }
        catch { return send(res, 502, adminPage(await store.load(), 'La synchronisation a échoué. Réessayez dans un instant.')); }
      }
      if (post && m[2] === 'delete') {
        await store.update(db => { db.listings = db.listings.filter(x => x.id !== listing.id); });
        return redirect(res, '/admin');
      }
      if (post && !m[2]) {
        const f = await readListingForm(req);
        if (f.error) return send(res, 422, listingPage(listing, f.error, f, listingStays));
        await store.update(db => {
          const x = db.listings.find(l => l.id === listing.id);
          if (!x) return false;
          x.name = f.name; x.airbnbUrl = f.airbnbUrl; x.bookingUrl = f.bookingUrl;
          for (const s of db.stays) if (s.listingId === x.id) s.listingName = x.name;
        });
        try { return redirect(res, syncRedirect(await sync.syncListings(listing.id))); } catch { return redirect(res, '/admin'); }
      }
    }
    m = /^\/admin\/stays\/([\w-]{24})(?:\/guests\/([\w-]{24}))?(\/delete)?$/.exec(p);
    const s = m && (await store.load()).stays.find(x => x.id === m[1]);
    if (s && !post && !m[2] && !m[3]) return send(res, 200, stayPage(s, '', url.searchParams.has('ok') ? 'Nom enregistré.' : ''));
    if (s && post && !m[2] && !m[3]) {
      const f = await readForm(req), label = stayLabel(f.label);
      if (!label) return send(res, 422, stayPage(s, 'Indiquez le nom du voyageur.', '', String(f.label || '')));
      const saved = await store.update(db => sync.renameStay(db, s.id, label));
      if (saved === false) return send(res, 404, message('Page introuvable', 'Vérifiez l’adresse du lien.'));
      return redirect(res, `/admin/stays/${s.id}?ok=1`);
    }
    if (s && post && m[3]) {
      await store.update(db => {
        const x = db.stays.find(x => x.id === s.id);
        if (!x) return false;
        if (m[2]) x.guests = x.guests.filter(g => g.id !== m[2]);
        else { sync.rememberIgnored(db, x); db.stays = db.stays.filter(y => y !== x); }
      });
      return redirect(res, m[2] ? `/admin/stays/${s.id}` : '/admin');
    }
  }
  if (p === '/') return send(res, 200, message(cfg.logement, 'Pour remplir votre fiche, ouvrez le lien envoyé par votre hôte. / To check in, open the link your host sent you.'));
  send(res, 404, message('Page introuvable', 'Vérifiez l’adresse du lien.'));
}
const app = (req, res) => handle(req, res).catch(e => {
  if (!e.status) console.error(e.message); // jamais de données voyageur dans les journaux
  if (!res.headersSent && !res.destroyed) send(res, e.status || 500, message('Erreur', 'Réessayez dans un instant.'));
});
module.exports = app;
if (require.main === module) {
  http.createServer(app).listen(PORT, () => console.log(`Site prêt : ${BASE_URL}/admin`));
  const purge = () => store.update(() => {}).catch(e => console.error(e.message));
  purge(); setInterval(purge, 24 * 3600e3).unref();
  const pull = () => sync.syncListings().catch(e => console.error(e.message));
  pull(); setInterval(pull, 30 * 60e3).unref();
}
