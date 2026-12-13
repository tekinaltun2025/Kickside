// Gerçek CalendarProvider + gerçek Soup istemcisi, yerel sahte HTTP sunucusuna karşı (internet yok).
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
import {test, eq, ok, run} from './harness.js';
import {FakeTokens, hangingToken, sleep, until, ACCOUNT} from './helpers.js';
import {CalendarProvider} from '../../sidekick-ai@tekinaltun/lib/providers.js';

const NOW = new Date(2026, 11, 12, 11, 40);
const clock = {t: 0};

class FakeCalendar {
    // handlers: {list(msg, token), events(msg, token, calendarId)} -> [status, bodyObject] ya da 'hang'
    constructor(handlers) {
        this.h = handlers;
        this.requests = [];
        this.server = new Soup.Server();
        this.server.add_handler('/calendar/v3', (srv, msg, path, query) => {
            const auth = msg.get_request_headers().get_one('Authorization') ?? '';
            const token = auth.replace(/^Bearer /, '');
            this.requests.push({path, query: {...query}, token});
            const m = path.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events$/);
            const r = path === '/calendar/v3/users/me/calendarList'
                ? this.h.list(msg, token)
                : m ? this.h.events(msg, token, decodeURIComponent(m[1])) : [404, {}];
            if (r === 'hang') {
                srv.pause_message(msg);
                return;
            }
            msg.set_status(r[0], null);
            msg.set_response('application/json', Soup.MemoryUse.COPY, new TextEncoder().encode(JSON.stringify(r[1])));
        });
        this.server.listen_local(0, Soup.ServerListenOptions.IPV4_ONLY);
        this.port = this.server.get_uris()[0].get_port();
        this.base = `http://127.0.0.1:${this.port}/calendar/v3`;
    }

    stop() {
        this.server.disconnect();
    }
}

const timed = (summary, sh, sm, eh, em, extra = {}) => ({summary, iCalUID: `${summary}@x`,
    start: {dateTime: new Date(2026, 11, 12, sh, sm).toISOString()}, end: {dateTime: new Date(2026, 11, 12, eh, em).toISOString()}, ...extra});

const LIST = {items: [
    {id: 'primary@gmail.com', selected: true},
    {id: 'ekip@group.calendar.google.com', selected: true, hidden: false},
    {id: 'tatiller@group.v.calendar.google.com', selected: true, hidden: true},
    {id: 'kapali@group.calendar.google.com'},
]};
const EVENTS = {
    'primary@gmail.com': {items: [
        timed('Stand-up', 9, 30, 10, 0),
        timed('İptal', 12, 0, 13, 0, {status: 'cancelled'}),
        timed('Reddedilen', 12, 0, 13, 0, {attendees: [{self: true, responseStatus: 'declined'}]}),
        {summary: 'Doğum günü', iCalUID: 'bd@x', start: {date: '2026-12-13'}, end: {date: '2026-12-14'}},
    ]},
    'ekip@group.calendar.google.com': {items: [
        timed('Haftalık', 13, 0, 13, 30, {location: 'Oda 2'}),
        {summary: 'Tatil', iCalUID: 'h@x', start: {date: '2026-12-14'}, end: {date: '2026-12-17'}},
    ]},
};

function mk(srv, {tokens = new FakeTokens(), account = ACCOUNT, timeoutMs = 4000} = {}) {
    const p = new CalendarProvider({account: () => account, tokens, monotonic: () => clock.t, now: () => NOW,
        http: {base: srv.base, timeoutMs}});
    return {p, tokens};
}
const idle = p => until(() => !p.refreshing, 'yenileme bitsin');

test('mutlu yol: yalnızca seçili ve gizli olmayan takvimler, doğru zaman aralığı ve alanlar, birleşik sıralı liste', async () => {
    const srv = new FakeCalendar({list: () => [200, LIST], events: (_m, _t, id) => [200, EVENTS[id] ?? {items: []}]});
    try {
        const {p} = mk(srv);
        p.refresh();
        await idle(p);
        eq(p.state, 'ready');
        eq(p.calendars, 2);
        eq(p.items.map(e => e.title), ['Stand-up', 'Haftalık', 'Doğum günü', 'Tatil']);
        eq(p.items.filter(e => e.allDay).length, 2);
        eq(p.items.find(e => e.title === 'Haftalık').location, 'Oda 2');
        const tatil = p.items.find(e => e.title === 'Tatil');
        eq([tatil.start, tatil.end], ['2026-12-14', '2026-12-16']); // dışlayıcı 17 -> son gün 16
        // istekler
        const reqs = srv.requests;
        eq(reqs.map(r => r.token), ['tok', 'tok', 'tok']);
        eq(reqs[0].path, '/calendar/v3/users/me/calendarList');
        const evReqs = reqs.slice(1);
        eq(evReqs.map(r => r.path).sort(), [
            '/calendar/v3/calendars/ekip@group.calendar.google.com/events',
            '/calendar/v3/calendars/primary@gmail.com/events',
        ].sort(), 'yalnızca seçili+gizli olmayan takvimler');
        const q = evReqs[0].query;
        eq(q.timeMin, new Date(2026, 11, 12).toISOString());
        eq(q.timeMax, new Date(2026, 11, 19).toISOString());
        eq([q.singleEvents, q.orderBy], ['true', 'startTime']);
        ok(q.fields.includes('summary') && q.fields.includes('start') && !q.fields.includes('description'), `fields: ${q.fields}`);
    } finally {
        srv.stop();
    }
});

test('401: EnsureCredentials ile belirteç yenilenir, bir kez yeniden denenir, hazır olur', async () => {
    const srv = new FakeCalendar({
        list: (_m, t) => (t === 'fresh' ? [200, LIST] : [401, {error: {code: 401}}]),
        events: (_m, t) => (t === 'fresh' ? [200, {items: [timed('x', 9, 0, 10, 0)]}] : [401, {}]),
    });
    try {
        const tokens = new FakeTokens(ensure => (ensure ? 'fresh' : 'expired'));
        const {p} = mk(srv, {tokens});
        p.refresh();
        await idle(p);
        eq(p.state, 'ready');
        eq(tokens.calls, [false, true]);
        eq(srv.requests[0].token, 'expired');
        ok(srv.requests.slice(1).every(r => r.token === 'fresh'));
        eq(p.items.length, 1); // iki takvimde de aynı iCalUID: tek kez
    } finally {
        srv.stop();
    }
});

test('401 sürerse: tek yeniden deneme sonra hata; AttentionNeeded metni', async () => {
    const srv = new FakeCalendar({list: () => [401, {}], events: () => [401, {}]});
    try {
        const tokens = new FakeTokens(() => 'x');
        const {p} = mk(srv, {tokens});
        p.refresh();
        await idle(p);
        eq([p.state, p.error, p.action], ['error', 'Could not sign in to Google. Try again.', 'retry']);
        eq(tokens.calls, [false, true]);
        const a = mk(srv, {tokens: new FakeTokens(() => 'x'), account: {...ACCOUNT, attentionNeeded: true}});
        a.p.refresh();
        await idle(a.p);
        eq([a.p.error, a.p.action], ['Your Google account needs you to sign in again.', 'manage']);
    } finally {
        srv.stop();
    }
});

test('hata yolu: 500 -> kısa İngilizce ileti + Try again; sunucu düzelince yeniden denemek hazır yapar', async () => {
    let healthy = false;
    const srv = new FakeCalendar({
        list: () => (healthy ? [200, LIST] : [500, {error: 'x'}]),
        events: () => [200, {items: [timed('Etkinlik', 9, 0, 10, 0)]}],
    });
    try {
        const {p} = mk(srv);
        p.refresh();
        await idle(p);
        eq([p.state, p.error, p.action], ['error', 'Google Calendar refused the request.', 'retry']);
        healthy = true;
        p.refresh(); // "Try again"
        await idle(p);
        eq([p.state, p.error, p.items.length > 0], ['ready', '', true]);
    } finally {
        srv.stop();
    }
});

test('bozuk JSON: protocol hatası; tek takvim 404 ise diğerleri yine gösterilir', async () => {
    const srv = new FakeCalendar({list: () => [200, LIST], events: (_m, _t, id) => (id.startsWith('primary') ? [404, {}] : [200, EVENTS[id]])});
    try {
        const {p} = mk(srv);
        p.refresh();
        await idle(p);
        eq(p.state, 'ready');
        ok(p.items.some(e => e.title === 'Haftalık'));
        ok(!p.items.some(e => e.title === 'Stand-up'));
    } finally {
        srv.stop();
    }
    const bad = new FakeCalendar({list: () => [200, LIST], events: () => [200, {items: []}]});
    bad.h.list = () => [200, LIST];
    // gövdeyi bozmak için ham yanıt: JSON dışı metin
    bad.server.remove_handler('/calendar/v3');
    bad.server.add_handler('/calendar/v3', (_s, msg) => {
        msg.set_status(200, null);
        msg.set_response('application/json', Soup.MemoryUse.COPY, new TextEncoder().encode('<html>not json'));
    });
    try {
        const {p} = mk(bad);
        p.refresh();
        await idle(p);
        eq([p.state, p.error], ['error', 'Google Calendar sent an unexpected reply.']);
    } finally {
        bad.stop();
    }
});

test('ağ hatası ve zaman aşımı', async () => {
    const srv = new FakeCalendar({list: () => [200, LIST], events: () => 'hang'});
    try {
        const {p} = mk(srv, {timeoutMs: 400});
        const t0 = GLib.get_monotonic_time();
        p.refresh();
        await idle(p);
        const ms = (GLib.get_monotonic_time() - t0) / 1000;
        eq([p.state, p.error], ['error', 'Google Calendar took too long to answer.']);
        ok(ms >= 350 && ms < 3000, `süre ${ms}`);
    } finally {
        srv.stop();
    }
    const dead = {base: 'http://127.0.0.1:1/calendar/v3'};
    const {p} = mk(dead, {timeoutMs: 3000});
    p.refresh();
    await idle(p);
    eq([p.state, p.error], ['error', 'Could not reach Google Calendar. Check your connection.']);
});

test('iptal: istek sürerken destroy() sonuç/olay yaymaz', async () => {
    const srv = new FakeCalendar({list: () => 'hang', events: () => [200, {items: []}]});
    try {
        const {p} = mk(srv, {timeoutMs: 8000});
        const ev = [];
        p.onChange = () => ev.push(p.state);
        p.refresh();
        await until(() => srv.requests.length === 1, 'istek gitsin');
        const before = ev.length;
        p.destroy();
        await sleep(300);
        eq(ev.length, before);
        eq(p.refreshing, false);
        // belirteç asılıyken de
        const {p: p2} = mk(srv, {tokens: new FakeTokens(hangingToken)});
        p2.refresh();
        await sleep(100);
        p2.destroy();
        await sleep(150);
        eq(p2.refreshing, false);
    } finally {
        srv.stop();
    }
});

test('durumlar: calendarDisabled -> unavailable ve istek yok; hesap yok', async () => {
    const srv = new FakeCalendar({list: () => [200, LIST], events: () => [200, {items: []}]});
    try {
        const {p} = mk(srv, {account: {...ACCOUNT, calendarDisabled: true}});
        p.refresh();
        p.onOpen();
        await sleep(100);
        eq([p.state, p.error, p.action, srv.requests.length],
            ['unavailable', "Calendar is turned off for this account in Ubuntu's Online Accounts.", 'manage', 0]);
        const none = mk(srv, {account: null});
        eq(none.p.state, 'no-account');
    } finally {
        srv.stop();
    }
});

await run('integration-cal');
