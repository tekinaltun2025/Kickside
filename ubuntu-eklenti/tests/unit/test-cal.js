import {test, eq, ok, run} from './harness.js';
import {eventsFromItems, mergeEvents} from '../../sidekick-ai@tekinaltun/lib/cal.js';

test('zamanlı etkinlik: başlık, anlar, yer', () => {
    const r = eventsFromItems([{status: 'confirmed', summary: 'Stand-up', location: 'Oda 2',
        start: {dateTime: '2026-12-12T09:30:00+03:00'}, end: {dateTime: '2026-12-12T10:00:00+03:00'}}]);
    eq(r.length, 1);
    eq([r[0].title, r[0].location, r[0].allDay, r[0].start, r[0].end],
        ['Stand-up', 'Oda 2', false, '2026-12-12T06:30:00.000Z', '2026-12-12T07:00:00.000Z']);
});

test('farklı saat dilimleri aynı ana çevrilir', () => {
    const r = eventsFromItems([
        {summary: 'a', start: {dateTime: '2026-12-12T10:00:00+09:00', timeZone: 'Asia/Tokyo'}, end: {dateTime: '2026-12-12T11:00:00+09:00'}},
        {summary: 'b', start: {dateTime: '2026-12-11T20:00:00-05:00', timeZone: 'America/New_York'}, end: {dateTime: '2026-12-11T21:00:00-05:00'}},
        {summary: 'c', start: {dateTime: '2026-12-12T01:00:00Z'}, end: {dateTime: '2026-12-12T02:00:00Z'}},
    ]);
    eq(r.map(e => e.start), ['2026-12-12T01:00:00.000Z', '2026-12-12T01:00:00.000Z', '2026-12-12T01:00:00.000Z']);
});

test('tüm gün: start.date, end.date dışlayıcı (son gün = end - 1)', () => {
    const one = eventsFromItems([{summary: 'Doğum günü', start: {date: '2026-12-13'}, end: {date: '2026-12-14'}}])[0];
    eq([one.allDay, one.start, one.end], [true, '2026-12-13', '2026-12-13']);
    const multi = eventsFromItems([{summary: 'Tatil', start: {date: '2026-12-30'}, end: {date: '2027-01-03'}}])[0];
    eq([multi.start, multi.end], ['2026-12-30', '2027-01-02']); // ay/yıl sınırını geçer
    const odd = eventsFromItems([{summary: 'x', start: {date: '2026-12-13'}, end: {}}])[0];
    eq(odd.end, '2026-12-13'); // end yok: tek gün
});

test('iptal edilenler ve reddedilenler atlanır; başkasının reddi atlatmaz', () => {
    const base = {start: {dateTime: '2026-12-12T09:30:00Z'}, end: {dateTime: '2026-12-12T10:00:00Z'}};
    const r = eventsFromItems([
        {...base, summary: 'iptal', status: 'cancelled'},
        {...base, summary: 'reddedildi', attendees: [{self: true, responseStatus: 'declined'}]},
        {...base, summary: 'başkası reddetti', attendees: [{responseStatus: 'declined'}, {self: true, responseStatus: 'accepted'}]},
        {...base, summary: 'belki', attendees: [{self: true, responseStatus: 'tentative'}]},
    ]);
    eq(r.map(e => e.title), ['başkası reddetti', 'belki']);
});

test('eksik/bozuk alanlar: başlıksız, başlangıcı geçersiz, liste değil', () => {
    const r = eventsFromItems([
        {start: {dateTime: '2026-12-12T09:30:00Z'}, end: {dateTime: '2026-12-12T10:00:00Z'}},
        {summary: 'x', start: {dateTime: 'bozuk'}},
        {summary: 'y'},
        null,
    ]);
    eq(r.map(e => e.title), ['(No title)']);
    eq(eventsFromItems(undefined), []);
    eq(eventsFromItems({}), []);
});

test('birleştirme: sıralı, tüm gün gün başında, aynı iCalUID tek kez', () => {
    const a = eventsFromItems([
        {summary: 'öğle', iCalUID: 'u1', start: {dateTime: '2026-12-12T12:00:00Z'}, end: {dateTime: '2026-12-12T13:00:00Z'}},
        {summary: 'sabah', iCalUID: 'u2', start: {dateTime: '2026-12-12T07:00:00Z'}, end: {dateTime: '2026-12-12T08:00:00Z'}},
    ]);
    const b = eventsFromItems([
        {summary: 'öğle (kopya)', iCalUID: 'u1', start: {dateTime: '2026-12-12T12:00:00Z'}, end: {dateTime: '2026-12-12T13:00:00Z'}},
        {summary: 'tüm gün', iCalUID: 'u3', start: {date: '2026-12-12'}, end: {date: '2026-12-13'}},
        {summary: 'uidsiz 1', start: {dateTime: '2026-12-12T15:00:00Z'}, end: {dateTime: '2026-12-12T16:00:00Z'}},
        {summary: 'uidsiz 2', start: {dateTime: '2026-12-12T15:00:00Z'}, end: {dateTime: '2026-12-12T16:00:00Z'}},
    ]);
    const m = mergeEvents([a, b]);
    eq(m.map(e => e.title), ['tüm gün', 'sabah', 'öğle', 'uidsiz 1', 'uidsiz 2']);
    ok(!('key' in m[0]), 'dahili anahtar sızmamalı');
});

run('cal');
