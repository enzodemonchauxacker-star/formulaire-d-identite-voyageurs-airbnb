// Import des réservations iCal vers les séjours, sans doublon et sans perdre les fiches.
const store = require('./store');
const { fetchIcal, parseIcal, classifyEvent, reservationLabel } = require('./ical');
const crypto = require('crypto');

const STALE_MS = 30 * 60 * 1000;
const token = () => crypto.randomBytes(18).toString('base64url');
const SOURCES = [
  { key: 'airbnb', field: 'airbnbUrl', name: 'Airbnb' },
  { key: 'booking', field: 'bookingUrl', name: 'Booking' }
];

function listingsOf(db) { return Array.isArray(db.listings) ? db.listings : []; }
function ignoredHas(listing, source, uid) {
  return (listing.ignored || []).some(x => x.source === source && x.uid === uid);
}
function stayKey(s) { return s.listingId && s.icalSource && s.icalUid ? `${s.listingId}:${s.icalSource}:${s.icalUid}` : ''; }
const AUTO_LABEL = /^(Réservation (Booking|Airbnb)|(Airbnb|Booking) · )/;
function isAutoLabel(label) { return !label || AUTO_LABEL.test(label); }
// Nom saisi par l’hôte, ou déjà distinct du libellé iCal : la synchro ne doit pas l’écraser.
function hasCustomName(stay) {
  if (!stay) return false;
  if (stay.nameLocked) return true;
  if (stay.label && stay.icalLabel && stay.label !== stay.icalLabel) return true;
  if (stay.label && !stay.icalLabel && stay.icalUid && !isAutoLabel(stay.label)) return true;
  return false;
}
function renameStay(db, id, label) {
  const stay = (db.stays || []).find(s => s.id === id);
  if (!stay) return false;
  stay.label = label;
  stay.nameLocked = true;
  return stay;
}

function isStale(db, now = Date.now()) {
  return listingsOf(db).some(l => (l.airbnbUrl || l.bookingUrl) && (!l.lastSync || now - Date.parse(l.lastSync) > STALE_MS));
}

function expiredDeparture(departure) {
  const x = new Date(departure);
  x.setUTCMonth(x.getUTCMonth() + 6);
  return x <= new Date();
}
function applyFeed(db, listing, source, events) {
  let added = 0, updated = 0;
  const seen = new Set();
  db.stays = db.stays || [];
  for (const ev of events) {
    if (classifyEvent(ev, source) !== 'booking') continue;
    seen.add(ev.uid);
    if (ignoredHas(listing, source, ev.uid)) continue;
    const label = reservationLabel(ev, source);
    const existing = db.stays.find(s => s.listingId === listing.id && s.icalSource === source && s.icalUid === ev.uid);
    if (!existing && expiredDeparture(ev.departure)) continue;
    if (existing) {
      let changed = false;
      if (existing.arrival !== ev.arrival) { existing.arrival = ev.arrival; changed = true; }
      if (existing.departure !== ev.departure) { existing.departure = ev.departure; changed = true; }
      if (existing.listingName !== listing.name) { existing.listingName = listing.name; changed = true; }
      const custom = hasCustomName(existing);
      if (existing.icalLabel !== label) existing.icalLabel = label;
      if (!custom && existing.label !== label) { existing.label = label; changed = true; }
      existing.source = source;
      if (changed) updated++;
    } else {
      db.stays.push({
        id: token(), token: token(), label, icalLabel: label,
        arrival: ev.arrival, departure: ev.departure, guests: [],
        source, listingId: listing.id, listingName: listing.name,
        icalUid: ev.uid, icalSource: source
      });
      added++;
    }
  }
  const keep = [];
  for (const s of db.stays) {
    if (s.listingId === listing.id && s.icalSource === source && s.icalUid && !seen.has(s.icalUid) && !(s.guests && s.guests.length)) continue;
    keep.push(s);
  }
  db.stays = keep;
  return { added, updated };
}

async function fetchListingFeeds(listing) {
  const feeds = [];
  for (const src of SOURCES) {
    const url = listing[src.field];
    if (!url) continue;
    try {
      const text = await fetchIcal(url);
      feeds.push({ source: src.key, name: src.name, events: parseIcal(text), error: '' });
    } catch (e) {
      feeds.push({ source: src.key, name: src.name, events: [], error: e.message || 'Lecture impossible.' });
    }
  }
  return feeds;
}

async function syncListings(listingId) {
  const snapshot = await store.load();
  const targets = listingsOf(snapshot).filter(l => (!listingId || l.id === listingId) && (l.airbnbUrl || l.bookingUrl));
  const fetched = [];
  for (const listing of targets) fetched.push({ id: listing.id, feeds: await fetchListingFeeds(listing) });
  return store.update(db => {
    const summary = { added: 0, updated: 0, errors: [], listings: 0 };
    const now = new Date().toISOString();
    for (const item of fetched) {
      const listing = listingsOf(db).find(l => l.id === item.id);
      if (!listing) continue;
      summary.listings++;
      const errors = [];
      let added = 0, updated = 0, ok = 0;
      for (const feed of item.feeds) {
        if (feed.error) { errors.push(`${feed.name} : ${feed.error}`); continue; }
        const r = applyFeed(db, listing, feed.source, feed.events);
        added += r.added; updated += r.updated; ok++;
      }
      listing.lastSync = now;
      listing.lastAdded = added;
      listing.lastUpdated = updated;
      listing.lastError = errors.join(' ');
      summary.added += added;
      summary.updated += updated;
      if (errors.length) summary.errors.push(`${listing.name} — ${errors.join(' ')}`);
      if (!ok && item.feeds.length) listing.lastError = errors.join(' ');
    }
    return summary;
  });
}

function rememberIgnored(db, stay) {
  if (!stay || !stay.listingId || !stay.icalUid || !stay.icalSource) return;
  const listing = listingsOf(db).find(l => l.id === stay.listingId);
  if (!listing) return;
  listing.ignored = listing.ignored || [];
  if (!ignoredHas(listing, stay.icalSource, stay.icalUid)) listing.ignored.push({ source: stay.icalSource, uid: stay.icalUid });
}

module.exports = { STALE_MS, isStale, applyFeed, syncListings, rememberIgnored, stayKey, hasCustomName, renameStay, isAutoLabel };
