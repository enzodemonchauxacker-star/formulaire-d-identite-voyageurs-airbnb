// Lecture des calendriers iCal (Airbnb, Booking.com) et téléchargement protégé contre le SSRF.
const dns = require('dns').promises, net = require('net');

const MAX_BYTES = 1.5e6, MAX_REDIRECTS = 3, TIMEOUT_MS = 15000;
const BLOCKED_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|metadata\.google\.internal)$/i;

function fail(message) { return Object.assign(new Error(message), { status: 422 }); }

function parseCalendarUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  if (!u.hostname) return null;
  return u;
}

function ipv4ToInt(ip) {
  return ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}
function inCidr4(ip, base, bits) {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}
function mappedV4(ip) {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return m ? m[1] : null;
}
function isBlockedAddress(ip) {
  const v4 = mappedV4(ip) || (net.isIP(ip) === 4 ? ip : null);
  if (v4) {
    return inCidr4(v4, '0.0.0.0', 8) || inCidr4(v4, '10.0.0.0', 8) || inCidr4(v4, '100.64.0.0', 10)
      || inCidr4(v4, '127.0.0.0', 8) || inCidr4(v4, '169.254.0.0', 16) || inCidr4(v4, '172.16.0.0', 12)
      || inCidr4(v4, '192.0.0.0', 24) || inCidr4(v4, '192.0.2.0', 24) || inCidr4(v4, '192.168.0.0', 16)
      || inCidr4(v4, '198.51.100.0', 24) || inCidr4(v4, '203.0.113.0', 24)
      || inCidr4(v4, '224.0.0.0', 4) || inCidr4(v4, '240.0.0.0', 4);
  }
  if (net.isIP(ip) !== 6) return true;
  const h = ip.toLowerCase();
  return h === '::' || h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')
    || h.startsWith('ff') || h.startsWith('2001:db8:');
}

async function assertPublicHost(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (BLOCKED_HOST.test(host) || host === '0.0.0.0') throw fail('Cette adresse de calendrier n’est pas autorisée.');
  if (net.isIP(host)) {
    if (isBlockedAddress(host)) throw fail('Cette adresse de calendrier n’est pas autorisée.');
    return;
  }
  let records;
  try { records = await dns.lookup(host, { all: true, verbatim: true }); }
  catch { throw fail('Impossible de joindre ce calendrier.'); }
  if (!records.length || records.some(r => isBlockedAddress(r.address))) {
    throw fail('Cette adresse de calendrier n’est pas autorisée.');
  }
}

async function fetchIcal(raw) {
  let url = parseCalendarUrl(raw);
  if (!url) throw fail('Indiquez une adresse de calendrier commençant par https://.');
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw fail('Cette adresse de calendrier n’est pas autorisée.');
    await assertPublicHost(url.hostname);
    let res;
    try {
      res = await fetch(url, {
        method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Accept: 'text/calendar, text/plain, */*', 'User-Agent': 'fiche-voyageur-ical/1.0' }
      });
    } catch (e) {
      throw fail(e.name === 'TimeoutError' || e.name === 'AbortError' ? 'Le calendrier met trop de temps à répondre.' : 'Impossible de joindre ce calendrier.');
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw fail('Impossible de joindre ce calendrier.');
      try { url = new URL(loc, url); } catch { throw fail('Cette adresse de calendrier n’est pas autorisée.'); }
      if (url.username || url.password) throw fail('Cette adresse de calendrier n’est pas autorisée.');
      continue;
    }
    if (!res.ok) throw fail('Le calendrier n’a pas pu être lu. Vérifiez le lien d’export.');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw fail('Le fichier de calendrier est trop volumineux.');
    const text = buf.toString('utf8').replace(/^\uFEFF/, '');
    if (!/BEGIN:VCALENDAR/i.test(text)) throw fail('Le fichier reçu n’est pas un calendrier iCal.');
    return text;
  }
  throw fail('Trop de redirections pour ce calendrier.');
}

function unfold(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
}
function unescapeText(v) {
  return String(v || '').replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}
function parseProp(line) {
  const i = line.indexOf(':');
  if (i < 0) return null;
  const left = line.slice(0, i), value = line.slice(i + 1);
  const [name, ...params] = left.split(';');
  const p = {};
  for (const part of params) {
    const eq = part.indexOf('=');
    if (eq > 0) p[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: name.toUpperCase(), params: p, value };
}
function ymd(y, m, d) {
  const s = `${y}-${m}-${d}`;
  return /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s ? s : null;
}
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function parseIcalDate(prop) {
  if (!prop) return null;
  const v = prop.value.trim();
  const dateOnly = prop.params.VALUE === 'DATE' || /^\d{8}$/.test(v);
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v);
  if (!m) return null;
  const day = ymd(m[1], m[2], m[3]);
  if (!day) return null;
  if (dateOnly || !m[4]) return { date: day, allDay: true };
  if (m[7] === 'Z') {
    const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
    return { date: dt.toISOString().slice(0, 10), allDay: false };
  }
  return { date: day, allDay: false };
}

function parseIcal(text) {
  const lines = unfold(text).split('\n');
  const events = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (!line) continue;
    const prop = parseProp(line);
    if (!prop) continue;
    if (prop.name === 'BEGIN' && prop.value.toUpperCase() === 'VEVENT') { cur = {}; continue; }
    if (prop.name === 'END' && prop.value.toUpperCase() === 'VEVENT') {
      if (cur) events.push(finishEvent(cur));
      cur = null; continue;
    }
    if (!cur) continue;
    if (prop.name === 'UID') cur.uid = unescapeText(prop.value).trim();
    else if (prop.name === 'DTSTART') cur.start = parseIcalDate(prop);
    else if (prop.name === 'DTEND') cur.end = parseIcalDate(prop);
    else if (prop.name === 'DURATION') cur.duration = prop.value.trim();
    else if (prop.name === 'SUMMARY') cur.summary = unescapeText(prop.value).trim();
    else if (prop.name === 'DESCRIPTION') cur.description = unescapeText(prop.value).trim();
    else if (prop.name === 'STATUS') cur.status = prop.value.trim().toUpperCase();
    else if (prop.name === 'TRANSP') cur.transp = prop.value.trim().toUpperCase();
  }
  return events.filter(e => e && e.uid && e.arrival && e.departure && e.departure > e.arrival);
}

function durationDays(s) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(s || '');
  if (!m) return 0;
  return (+m[1] || 0) + ((+m[2] || 0) || (+m[3] || 0) || (+m[4] || 0) ? 1 : 0);
}
function finishEvent(cur) {
  if (!cur.start) return null;
  let departure;
  if (cur.end) departure = cur.end.allDay || cur.end.date > cur.start.date ? cur.end.date : addDays(cur.start.date, 1);
  else if (cur.duration) departure = addDays(cur.start.date, Math.max(1, durationDays(cur.duration)));
  else departure = addDays(cur.start.date, 1);
  return {
    uid: cur.uid, arrival: cur.start.date, departure,
    summary: cur.summary || '', description: cur.description || '',
    status: cur.status || '', transp: cur.transp || ''
  };
}

const GENERIC = /^(reserved|réservé|reservation|réservation|busy|occupé)$/i;
const BLOCKED = /not available|unavailable|airbnb \(not available\)|blocked|fermé|indisponible|closed(?!\s*-\s*not available)/i;
const BOOKING_CLOSED = /^closed\s*-\s*not available$/i;

function classifyEvent(ev, source) {
  if (!ev || ev.status === 'CANCELLED' || ev.transp === 'TRANSPARENT') return 'skip';
  const summary = (ev.summary || '').trim();
  const uid = ev.uid || '';
  if (/^blocked[_-]/i.test(uid)) return 'skip';
  // Booking.com libelle presque toutes les réservations « CLOSED - Not available ».
  if (source === 'booking' && BOOKING_CLOSED.test(summary)) return 'booking';
  if (BLOCKED.test(summary) || /^not available$/i.test(summary)) return 'skip';
  return 'booking';
}

function reservationCode(description) {
  const text = description || '';
  const m = /[?&]code=([A-Z0-9]{8,12})/i.exec(text) || /reservations\/details\/([A-Z0-9]{8,12})/i.exec(text);
  return m ? m[1].toUpperCase() : '';
}
function phoneTail(description) {
  const m = /(?:last 4 digits|4 derniers)[^\d]*(\d{4})/i.exec(description || '');
  return m ? m[1] : '';
}
function reservationLabel(ev, source) {
  const summary = (ev.summary || '').trim();
  if (summary && !GENERIC.test(summary) && !BOOKING_CLOSED.test(summary) && !BLOCKED.test(summary)) {
    return summary.slice(0, 80);
  }
  const code = reservationCode(ev.description);
  if (code) return `${source === 'booking' ? 'Booking' : 'Airbnb'} · ${code}`;
  const tail = phoneTail(ev.description);
  if (tail) return `${source === 'booking' ? 'Booking' : 'Airbnb'} · •••• ${tail}`;
  return source === 'booking' ? 'Réservation Booking' : 'Réservation Airbnb';
}

module.exports = {
  parseCalendarUrl, isBlockedAddress, assertPublicHost, fetchIcal,
  parseIcal, classifyEvent, reservationLabel, unfold
};
