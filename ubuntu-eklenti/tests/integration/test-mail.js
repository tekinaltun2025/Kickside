// Gerçek MailProvider + gerçek IMAP istemcisi, yerel sahte IMAP sunucusuna karşı (TLS kapalı, internet yok).
import GLib from 'gi://GLib';
import {test, eq, ok, run} from './harness.js';
import {FakeImap, FakeTokens, hangingToken, mailbox, sleep, until, ACCOUNT} from './helpers.js';
import {MailProvider} from '../../sidekick-ai@tekinaltun/lib/providers.js';
import {filterMail} from '../../sidekick-ai@tekinaltun/lib/feeds.js';

const clock = {t: 0};
function mk(server, {tokens = new FakeTokens(), account = ACCOUNT, timeoutMs = 5000, enabled} = {}) {
    const events = [];
    const p = new MailProvider({account: () => account, tokens, monotonic: () => clock.t, enabled,
        imap: {host: '127.0.0.1', port: server?.port ?? 1, tls: false, timeoutMs}});
    p.onChange = () => events.push(p.state);
    return {p, tokens, events};
}
const idle = p => until(() => !p.refreshing, 'yenileme bitsin');

test('mutlu yol: 40 iletilik kutu; All en yeni 25, Unread eski okunmamışlar dahil, salt-okunur komutlar', async () => {
    // 40 ileti, her 4.sü okunmamış: seq 4,8,...,40 (10 adet); seq 4, 8, 12 son 25'in (16..40) dışında
    const box = mailbox(40, {unseenEvery: 4});
    box[27].split = true; // seq 28: başlık literali iki okumada
    box[27].subject = '=?UTF-8?B?' + GLib.base64_encode(new TextEncoder().encode('Üniversite toplantısı')) + '?=';
    box[27].from = '=?UTF-8?Q?Ay=C5=9Fe_Kaya?= <ayse@example.com>';
    const srv = new FakeImap(box);
    try {
        const {p, tokens} = mk(srv);
        eq(p.state, 'loading');
        p.refresh();
        await idle(p);
        eq(p.state, 'ready');
        eq(p.unread, 10, 'toplam okunmamış');
        eq(p.items.length, 25 + 3, '25 yeni + 25 dışında kalan 3 okunmamış (seq 4, 8, 12)');
        eq(p.items[0].uid > p.items[1].uid, true, 'en yeniden eskiye');
        eq(filterMail(p.items, 'all').length, 25);
        eq(filterMail(p.items, 'unread').length, 10);
        eq(filterMail(p.items, 'read').length, 18); // son 25 içinde 25 - 7
        const m28 = p.items.find(m => m.uid === 1027);
        eq([m28.from, m28.subject], ['Ayşe Kaya', 'Üniversite toplantısı']);
        eq(m28.link, 'https://mail.google.com/mail/?authuser=me%40gmail.com#inbox/' + (1234567890123456789n + 27n).toString(16));
        eq(m28.unread, true); // seq 28 = 4 ile bölünür -> okunmamış
        eq(p.items.find(m => m.uid === 1003).unread, true);
        ok(p.items.every(m => m.from && m.subject && m.link && m.date), 'tüm alanlar dolu');
        eq(tokens.calls, [false]);
        eq(srv.connections, 1);
        // yalnızca salt-okunur fiiller
        eq([...new Set(srv.commands)].sort(), ['AUTHENTICATE', 'EXAMINE', 'FETCH', 'LOGOUT', 'UID FETCH', 'UID SEARCH']);
        await until(() => srv.commands.includes('LOGOUT'), 'LOGOUT gelsin');
    } finally {
        srv.stop();
    }
});

test('boş kutu: ready, sıfır ileti, FETCH yok', async () => {
    const srv = new FakeImap([]);
    try {
        const {p} = mk(srv);
        p.refresh();
        await idle(p);
        eq([p.state, p.items.length, p.unread], ['ready', 0, 0]);
        ok(!srv.commands.includes('FETCH'));
    } finally {
        srv.stop();
    }
});

test('kimlik doğrulama başarısız: EnsureCredentials ile bir kez yeniden dener, sonra hazır', async () => {
    const srv = new FakeImap(mailbox(3, {unseenEvery: 2}), {goodTokens: ['good']});
    try {
        const tokens = new FakeTokens(ensure => (ensure ? 'good' : 'stale'));
        const {p} = mk(srv, {tokens});
        p.refresh();
        await idle(p);
        eq(p.state, 'ready');
        eq(tokens.calls, [false, true]);
        eq(srv.tokensSeen, ['stale', 'good']);
        eq(srv.connections, 2);
    } finally {
        srv.stop();
    }
});

test('kimlik doğrulama sürekli başarısız: tek yeniden deneme, sonra hata; AttentionNeeded ise "sign in again" + Manage account', async () => {
    const srv = new FakeImap(mailbox(3), {goodTokens: []});
    try {
        const tokens = new FakeTokens(() => 'bad');
        const {p} = mk(srv, {tokens});
        p.refresh();
        await idle(p);
        eq([p.state, p.error, p.action], ['error', 'Could not sign in to Google. Try again.', 'retry']);
        eq(tokens.calls, [false, true], 'yalnızca bir kez yeniden deneme');
        eq(srv.connections, 2);
        const att = mk(srv, {tokens: new FakeTokens(() => 'bad'), account: {...ACCOUNT, attentionNeeded: true}});
        att.p.refresh();
        await idle(att.p);
        eq([att.p.state, att.p.error, att.p.action], ['error', 'Your Google account needs you to sign in again.', 'manage']);
    } finally {
        srv.stop();
    }
});

test('zaman aşımı: sunucu yanıt vermez -> timeout hatası, kısa sürede', async () => {
    const srv = new FakeImap(mailbox(3), {hang: true});
    try {
        const {p} = mk(srv, {timeoutMs: 400});
        const t0 = GLib.get_monotonic_time();
        p.refresh();
        await idle(p);
        const ms = (GLib.get_monotonic_time() - t0) / 1000;
        eq([p.state, p.error, p.action], ['error', 'Gmail took too long to answer.', 'retry']);
        ok(ms >= 350 && ms < 2500, `süre ${ms}`);
        await until(() => srv.clientClosed === 1, 'zaman aşımında bağlantı kapansın');
    } finally {
        srv.stop();
    }
});

test('iptal: yenileme sürerken destroy() bağlantıyı keser, olay/durum yaymaz', async () => {
    const srv = new FakeImap(mailbox(3), {hang: true});
    try {
        const {p, events} = mk(srv, {timeoutMs: 8000});
        p.refresh();
        await until(() => srv.connections === 1, 'bağlansın');
        await sleep(100);
        const before = events.length;
        const t0 = GLib.get_monotonic_time();
        p.destroy();
        await until(() => srv.clientClosed === 1, 'iptalde bağlantı kapansın');
        ok((GLib.get_monotonic_time() - t0) / 1000 < 1500, 'iptal hızlı olmalı');
        await sleep(200);
        eq(events.length, before, 'destroy sonrası olay yayıldı');
        eq(p.onChange, null);
    } finally {
        srv.stop();
    }
});

test('iptal: belirteç alınırken (D-Bus asılı) destroy() isteği keser', async () => {
    const srv = new FakeImap(mailbox(3));
    try {
        const tokens = new FakeTokens(hangingToken);
        const {p, events} = mk(srv, {tokens});
        p.refresh();
        await sleep(100);
        eq(srv.connections, 0, 'belirteç yokken bağlanılmamalı');
        p.destroy();
        await sleep(200);
        eq([p.refreshing, events.length], [false, 1]); // yalnızca başlangıçtaki "loading" olayı
    } finally {
        srv.stop();
    }
});

test('bağlantı reddedildi: network hatası ve metni', async () => {
    const {p} = mk(null, {timeoutMs: 3000}); // 1 numaralı port: kimse dinlemiyor
    p.refresh();
    await idle(p);
    eq([p.state, p.error], ['error', 'Could not reach Gmail. Check your connection.']);
});

test('tek istek: sürerken ikinci refresh() yeni bağlantı açmaz; yenilerken eski liste görünür kalır', async () => {
    const srv = new FakeImap(mailbox(5, {unseenEvery: 2}));
    try {
        const {p} = mk(srv);
        p.refresh();
        p.refresh();
        p.refresh();
        await idle(p);
        eq(srv.connections, 1);
        const first = p.items.length;
        ok(first > 0);
        p.refresh();
        eq([p.state, p.refreshing, p.items.length], ['ready', true, first], 'yenilerken liste ve ready korunmalı');
        await idle(p);
        eq(srv.connections, 2);
    } finally {
        srv.stop();
    }
});

test('yenileme ilkesi: açılışta 2 dakikadan eskiyse; yeni veri varken değil; arka plan yoklaması yok', async () => {
    const srv = new FakeImap(mailbox(3));
    try {
        clock.t = 1000;
        const {p} = mk(srv);
        p.onOpen(); // hiç okunmadı
        await idle(p);
        eq(srv.connections, 1);
        clock.t += 119000;
        p.onOpen();
        await sleep(100);
        eq(srv.connections, 1, '2 dakikadan yeni: yenilenmemeli');
        clock.t += 2000;
        p.onOpen();
        await idle(p);
        eq(srv.connections, 2);
        await sleep(300);
        eq(srv.connections, 2, 'kendiliğinden yoklama olmamalı');
    } finally {
        srv.stop();
    }
});

test('durumlar: hesap yok, servis kapalı (unavailable), sekme gizli; hesap değişince yeniden okunur', async () => {
    const srv = new FakeImap(mailbox(3));
    try {
        let acc = null;
        const p = new MailProvider({account: () => acc, tokens: new FakeTokens(), monotonic: () => clock.t,
            imap: {host: '127.0.0.1', port: srv.port, tls: false, timeoutMs: 3000}});
        eq(p.state, 'no-account');
        p.refresh();
        await sleep(100);
        eq(srv.connections, 0);
        acc = {...ACCOUNT, mailDisabled: true};
        p.accountChanged();
        eq([p.state, p.error, p.action], ['unavailable', "Mail is turned off for this account in Ubuntu's Online Accounts.", 'manage']);
        await sleep(100);
        eq(srv.connections, 0, 'kapalıyken bağlanılmamalı');
        acc = {...ACCOUNT};
        p.accountChanged(); // hesap göründü/değişti: otomatik okur
        await idle(p);
        eq([p.state, srv.connections], ['ready', 1]);
        acc = null;
        p.accountChanged();
        eq([p.state, p.items.length], ['no-account', 0]);
        // gizli sekme: refresh etmez
        const hidden = mk(srv, {enabled: () => false});
        hidden.p.refresh();
        hidden.p.onOpen();
        await sleep(100);
        eq(srv.connections, 1);
    } finally {
        srv.stop();
    }
});

test('Türkçe karakterler: ham UTF-8 başlık ve ISO-8859-9 kodlu konu', async () => {
    const box = mailbox(2);
    box[0].subject = '=?ISO-8859-9?Q?G=FCnayd=FDn_=DE=FD=F0?=';
    box[1].from = '"Çelik, Şule" <s@example.com>';
    const srv = new FakeImap(box);
    try {
        const {p} = mk(srv);
        p.refresh();
        await idle(p);
        eq(p.items.find(m => m.uid === 1000).subject, 'Günaydın Şığ');
        eq(p.items.find(m => m.uid === 1001).from, 'Çelik, Şule');
    } finally {
        srv.stop();
    }
});

await run('integration-mail');
