const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseIcal, classifyEvent, reservationLabel, parseCalendarUrl, isBlockedAddress, unfold, fetchIcal } = require('./ical');

const airbnb = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
DTSTART;VALUE=DATE:20260615
DTEND;VALUE=DATE:20260618
UID:abc123@airbnb.com
SUMMARY:Reserved
DESCRIPTION:Reservation URL: https://www.airbnb.com/reservation/itinerary
 ?code=HMRD5FE4UZ\\nPhone Number (Last 4 Digits): 5228
END:VEVENT
BEGIN:VEVENT
DTSTART;VALUE=DATE:20260620
DTEND;VALUE=DATE:20260622
UID:block1@airbnb.com
SUMMARY:Airbnb (Not available)
END:VEVENT
BEGIN:VEVENT
DTSTART;VALUE=DATE:20260701
DTEND;VALUE=DATE:20260703
UID:cancel1@airbnb.com
SUMMARY:Reserved
STATUS:CANCELLED
END:VEVENT
BEGIN:VEVENT
DTSTART;VALUE=DATE:20260710
DTEND;VALUE=DATE:20260712
UID:named@airbnb.com
SUMMARY:Famille Martin
END:VEVENT
END:VCALENDAR`;

const booking = `BEGIN:VCALENDAR
BEGIN:VEVENT
DTSTART;VALUE=DATE:20260528
DTEND;VALUE=DATE:20260531
UID:a1b2c3d4e5f6001122334455667706@booking.com
SUMMARY:CLOSED - Not available
END:VEVENT
BEGIN:VEVENT
DTSTART;VALUE=DATE:20260701
DTEND;VALUE=DATE:20260702
UID:blocked_20260701@booking.com
SUMMARY:Not available
END:VEVENT
END:VCALENDAR`;

describe('parseIcal', () => {
  it('déplie les lignes et lit les séjours Airbnb', () => {
    assert.match(unfold(airbnb), /itinerary\?code=HMRD5FE4UZ/);
    const events = parseIcal(airbnb);
    assert.equal(events.length, 4);
    assert.equal(events[0].uid, 'abc123@airbnb.com');
    assert.equal(events[0].arrival, '2026-06-15');
    assert.equal(events[0].departure, '2026-06-18');
    assert.match(events[0].description, /HMRD5FE4UZ/);
  });
  it('ignore les dates invalides et accepte DTEND manquant', () => {
    const events = parseIcal(`BEGIN:VCALENDAR
BEGIN:VEVENT
UID:one-night
DTSTART;VALUE=DATE:20260801
SUMMARY:Reserved
END:VEVENT
END:VCALENDAR`);
    assert.equal(events[0].departure, '2026-08-02');
  });
});

describe('classifyEvent', () => {
  it('importe les réservations Airbnb et ignore les nuits bloquées', () => {
    const events = parseIcal(airbnb);
    assert.equal(classifyEvent(events[0], 'airbnb'), 'booking');
    assert.equal(classifyEvent(events[1], 'airbnb'), 'skip');
    assert.equal(classifyEvent(events[2], 'airbnb'), 'skip');
    assert.equal(classifyEvent(events[3], 'airbnb'), 'booking');
  });
  it('importe les séjours Booking.com malgré le libellé CLOSED', () => {
    const events = parseIcal(booking);
    assert.equal(classifyEvent(events[0], 'booking'), 'booking');
    assert.equal(classifyEvent(events[1], 'booking'), 'skip');
  });
});

describe('reservationLabel', () => {
  it('utilise le code, les 4 chiffres ou le nom du voyageur', () => {
    const events = parseIcal(airbnb);
    assert.equal(reservationLabel(events[0], 'airbnb'), 'Airbnb · HMRD5FE4UZ');
    assert.equal(reservationLabel(events[3], 'airbnb'), 'Famille Martin');
    assert.equal(reservationLabel(parseIcal(booking)[0], 'booking'), 'Réservation Booking');
  });
});

describe('SSRF', () => {
  it('n’accepte que les URL HTTP(S) sans identifiants', () => {
    assert.equal(parseCalendarUrl('https://www.airbnb.com/calendar/ical/1.ics?s=x').hostname, 'www.airbnb.com');
    assert.equal(parseCalendarUrl('javascript:alert(1)'), null);
    assert.equal(parseCalendarUrl('https://user:pass@evil.test/x.ics'), null);
    assert.equal(parseCalendarUrl('file:///etc/passwd'), null);
  });
  it('bloque les adresses privées et locales', () => {
    for (const ip of ['127.0.0.1', '10.0.0.8', '192.168.1.1', '169.254.169.254', '172.16.0.1', '::1', 'fc00::1']) {
      assert.equal(isBlockedAddress(ip), true, ip);
    }
    assert.equal(isBlockedAddress('8.8.8.8'), false);
    assert.equal(isBlockedAddress('1.1.1.1'), false);
  });
  it('refuse de télécharger un calendrier local', async () => {
    await assert.rejects(() => fetchIcal('http://127.0.0.1/calendar.ics'), /pas autorisée/);
    await assert.rejects(() => fetchIcal('http://localhost/calendar.ics'), /pas autorisée|joindre/);
  });
});
