import {test, eq, run} from './harness.js';
import {mailTimeLabel, unreadCount, unreadTotal, filterMail, mailEmptyText, buildAgenda} from '../../sidekick-ai@tekinaltun/lib/feeds.js';

const NOW = new Date(2026, 11, 12, 11, 40); // Saturday, Dec 12 2026 11:40
const iso = (d, h = 0, m = 0, y = 2026, mo = 11) => new Date(y, mo, d, h, m).toISOString();

test('mail zaman etiketi: saat, Yesterday, kısa tarih, başka yıl', () => {
    eq(mailTimeLabel(iso(12, 11, 12), NOW), '11:12');
    eq(mailTimeLabel(iso(12, 0, 5), NOW), '00:05');
    eq(mailTimeLabel(iso(11, 23, 59), NOW), 'Yesterday');
    eq(mailTimeLabel(iso(10, 9, 0), NOW), 'Dec 10');
    eq(mailTimeLabel(iso(3, 9, 0, 2026, 0), NOW), 'Jan 3');
    eq(mailTimeLabel(iso(30, 9, 0, 2025, 11), NOW), 'Dec 30, 2025');
    eq(mailTimeLabel('bozuk', NOW), '');
});

test('okunmamış sayısı: sağlayıcı toplamı varsa o, yoksa listedekiler', () => {
    eq(unreadCount([{unread: true}, {unread: false}, {unread: true}]), 2);
    eq(unreadTotal({items: [{unread: true}, {unread: false}]}), 1);
    eq(unreadTotal({items: [{unread: true}], unread: 137}), 137);
    eq(unreadTotal({items: [], unread: 0}), 0);
});

// uid ile en yeniden eskiye: 30 okunmuş/okunmamış karışık + 25'ten eski 3 okunmamış
const mk = (uid, unread) => ({uid, unread, from: `f${uid}`, subject: `s${uid}`, date: '', link: ''});
const newest = Array.from({length: 25}, (_, i) => mk(1000 - i, i % 5 === 0)); // 5 okunmamış
const older = [mk(500, true), mk(400, true), mk(300, true)];
const MAIL = [...newest, ...older];

test('süzgeç: All en yeni 25, Unread eski olanlar dahil okunmamışlar, Read okunmuşlar', () => {
    eq(filterMail(MAIL, 'all').map(m => m.uid), newest.map(m => m.uid));
    eq(filterMail(MAIL, 'unread').map(m => m.uid), [1000, 995, 990, 985, 980, 500, 400, 300]);
    eq(filterMail(MAIL, 'read').length, 20);
    eq(filterMail(MAIL, 'read').every(m => !m.unread), true);
    eq(filterMail(MAIL, 'bilinmeyen').length, 25); // bilinmeyen süzgeç = All
});

test('süzgeç: Unread en çok 20 ile sınırlı; boş sonuç metinleri', () => {
    const many = Array.from({length: 40}, (_, i) => mk(2000 - i, true));
    eq(filterMail(many, 'unread').length, 20);
    eq(filterMail(many, 'unread')[0].uid, 2000);
    eq(filterMail([], 'read'), []);
    eq([mailEmptyText('unread'), mailEmptyText('read'), mailEmptyText('all')], ['No unread mail.', 'No read mail.', 'Your inbox is empty.']);
});

const EVENTS = [
    {title: 'Çeyrek sunumu', start: iso(14, 10, 0), end: iso(14, 10, 45), allDay: false, location: 'Büyük salon'},
    {title: 'Diş hekimi', start: iso(13, 10, 0), end: iso(13, 11, 0), allDay: false, location: ''},
    {title: 'Annemin doğum günü', start: '2026-12-13', end: null, allDay: true, location: ''},
    {title: 'Sunum provası', start: iso(12, 15, 0), end: iso(12, 16, 0), allDay: false, location: 'Çevrim içi'},
    {title: 'Günlük kısa toplantı', start: iso(12, 9, 30), end: iso(12, 10, 0), allDay: false, location: ''},
    {title: 'Haftalık ekip toplantısı', start: iso(12, 13, 0), end: iso(12, 13, 30), allDay: false, location: 'Toplantı odası 2'},
    {title: 'Dünkü', start: iso(11, 9, 0), end: iso(11, 10, 0), allDay: false, location: ''},
];

test('gündem: gruplar, sıra, etiketler, geçmiş gün elenir', () => {
    const a = buildAgenda(EVENTS, NOW);
    eq(a.groups.map(g => g.label), ['Today', 'Tomorrow', 'Monday, Dec 14']);
    eq(a.groups[0].events.map(e => e.title), ['Günlük kısa toplantı', 'Haftalık ekip toplantısı', 'Sunum provası']);
    eq(a.groups[1].events.map(e => e.title), ['Annemin doğum günü', 'Diş hekimi']); // tüm gün başta
    eq(a.groups[1].events[0].timeLabel, 'All day');
    eq(a.groups[1].events[1].timeLabel, '10:00 – 11:00');
    eq(a.groups[2].events[0].location, 'Büyük salon');
    eq(a.nowLabel, '11:40');
});

test('gündem: Şimdi çizgisi ilk ileri etkinliğin önüne girer, geçmiş bugünkü soluk', () => {
    const a = buildAgenda(EVENTS, NOW);
    eq(a.groups[0].nowBefore, 1);
    eq(a.groups[0].events.map(e => e.past), [true, false, false]);
    eq(a.groups[1].nowBefore, -1);
    eq(a.groups[1].events.every(e => !e.past), true);
});

test('gündem: bugün ileri etkinlik yoksa çizgi yok; gün sonunda hepsi geçmiş', () => {
    const late = new Date(2026, 11, 12, 20, 0);
    const a = buildAgenda(EVENTS, late);
    eq(a.groups[0].nowBefore, -1);
    eq(a.groups[0].events.map(e => e.past), [true, true, true]);
});

test('gündem: biten etkinlik tam bitiş anında geçmiş sayılır, bitişi olmayan değil', () => {
    const ev = [{title: 'a', start: iso(12, 11, 0), end: iso(12, 11, 40), allDay: false},
        {title: 'b', start: iso(12, 11, 0), end: null, allDay: false}];
    const a = buildAgenda(ev, NOW);
    eq(a.groups[0].events.map(e => e.past), [true, false]);
    eq(a.groups[0].events[1].timeLabel, '11:00');
});

test('gündem: bugünkü tüm gün etkinliği çizgiyi etkilemez, boş liste boş gündem', () => {
    const a = buildAgenda([{title: 'x', start: '2026-12-12', end: null, allDay: true}], NOW);
    eq([a.groups[0].label, a.groups[0].nowBefore, a.groups[0].events[0].past], ['Today', -1, false]);
    eq(buildAgenda([], NOW).groups, []);
    eq(buildAgenda([{title: 'başlangıçsız', start: null, end: null, allDay: false}], NOW).groups, []);
});

test('gündem: çok günlük tüm gün etkinliği her güne açılır, geçmiş günler atlanır', () => {
    const ev = [{title: 'Tatil', start: '2026-12-11', end: '2026-12-13', allDay: true, location: ''}]; // 11-13 (dahil)
    const a = buildAgenda(ev, NOW);
    eq(a.groups.map(g => g.label), ['Today', 'Tomorrow']);
    eq(a.groups.map(g => g.events[0].timeLabel), ['All day', 'All day']);
});

test('gündem: dünden süren zamanlı etkinlik bugünün grubunda "Until"', () => {
    const ev = [{title: 'Gece', start: iso(11, 22, 0), end: iso(12, 13, 0), allDay: false, location: ''}];
    const a = buildAgenda(ev, NOW);
    eq([a.groups[0].label, a.groups[0].events[0].timeLabel, a.groups[0].events[0].past], ['Today', 'Until 13:00', false]);
    eq(buildAgenda(ev, new Date(2026, 11, 12, 14, 0)).groups, []);
});

run('feeds');
