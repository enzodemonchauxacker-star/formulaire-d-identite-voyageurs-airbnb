const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { applyFeed, rememberIgnored } = require('./sync');

const listing = { id: 'list1', name: 'Studio centre', ignored: [] };
const booking = (uid, arrival, departure, summary = 'Reserved', description = '') =>
  ({ uid, arrival, departure, summary, description, status: '', transp: '' });

describe('applyFeed', () => {
  it('crée un séjour avec jeton, puis met à jour les dates sans perdre les fiches', () => {
    const db = { stays: [], listings: [listing] };
    const first = applyFeed(db, listing, 'airbnb', [booking('u1', '2027-06-15', '2027-06-18', 'Reserved', 'Reservation URL: https://www.airbnb.com/reservation/itinerary?code=HMRD5FE4UZ')]);
    assert.equal(first.added, 1);
    assert.equal(db.stays.length, 1);
    assert.equal(db.stays[0].source, 'airbnb');
    assert.equal(db.stays[0].listingName, 'Studio centre');
    assert.ok(db.stays[0].token);
    db.stays[0].guests.push({ id: 'g1', last: 'Martin' });
    const second = applyFeed(db, listing, 'airbnb', [booking('u1', '2027-06-16', '2027-06-19', 'Reserved', 'Reservation URL: https://www.airbnb.com/reservation/itinerary?code=HMRD5FE4UZ')]);
    assert.equal(second.added, 0);
    assert.equal(second.updated, 1);
    assert.equal(db.stays.length, 1);
    assert.equal(db.stays[0].arrival, '2027-06-16');
    assert.equal(db.stays[0].guests[0].last, 'Martin');
  });
  it('ne recrée pas un séjour supprimé et conserve un séjour disparu s’il a des fiches', () => {
    const db = { stays: [], listings: [{ ...listing, ignored: [] }] };
    applyFeed(db, db.listings[0], 'airbnb', [booking('keep', '2027-07-01', '2027-07-03'), booking('gone', '2027-07-10', '2027-07-12')]);
    db.stays.find(s => s.icalUid === 'keep').guests.push({ id: 'g1' });
    rememberIgnored(db, db.stays.find(s => s.icalUid === 'gone'));
    db.stays = db.stays.filter(s => s.icalUid !== 'gone');
    applyFeed(db, db.listings[0], 'airbnb', [booking('gone', '2027-07-10', '2027-07-12')]);
    assert.equal(db.stays.some(s => s.icalUid === 'gone'), false);
    applyFeed(db, db.listings[0], 'airbnb', []);
    assert.equal(db.stays.length, 1);
    assert.equal(db.stays[0].icalUid, 'keep');
  });
  it('n’importe pas les nuits bloquées Airbnb', () => {
    const db = { stays: [], listings: [listing] };
    applyFeed(db, listing, 'airbnb', [booking('b1', '2027-08-01', '2027-08-03', 'Airbnb (Not available)')]);
    assert.equal(db.stays.length, 0);
  });
  it('n’importe pas un séjour déjà hors délai de conservation', () => {
    const db = { stays: [], listings: [listing] };
    applyFeed(db, listing, 'booking', [booking('old', '2025-01-01', '2025-01-05', 'CLOSED - Not available')]);
    assert.equal(db.stays.length, 0);
  });
});
