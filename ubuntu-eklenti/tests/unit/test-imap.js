import GLib from 'gi://GLib';
import {test, eq, ok, run} from './harness.js';
import {
    findResponseEnd, parseResponse, parseSearch, parseFetch, parseInternalDate, thridToHex,
    xoauth2, gmailLink, toMailItem,
} from '../../sidekick-ai@tekinaltun/lib/imap-parse.js';

const enc = s => new TextEncoder().encode(s);
const dec = b => new TextDecoder().decode(b);
const HDR = 'From: =?UTF-8?Q?Ay=C5=9Fe_Kaya?= <ayse@example.com>\r\nSubject: =?UTF-8?Q?Pazartesi_sunumu?=\r\n for you\r\nDate: Sat, 12 Dec 2026 11:12:00 +0300\r\n\r\n';
const fetchLine = (n, extra = '', hdr = HDR) =>
    enc(`* ${n} FETCH (UID ${1000 + n} FLAGS (\\Seen $Important) INTERNALDATE "13-Dec-2026 11:12:01 +0300" X-GM-THRID 1234567890123456789 ${extra}BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {${enc(hdr).length}}\r\n${hdr})\r\n`);

test('yanıt sınırı: tek satır, eksik satır', () => {
    eq(findResponseEnd(enc('* 3 EXISTS\r\n'), 0), 12);
    eq(findResponseEnd(enc('* 3 EXISTS\r'), 0), -1);
    eq(findResponseEnd(enc('* 3 EXISTS\r\nA2 OK done\r\n'), 0), 12); // yalnızca ilk yanıt
    eq(findResponseEnd(enc('* 3 EXISTS\r\nA2 OK done\r\n'), 12), 24);
});

test('yanıt sınırı: literal içindeki CRLF bitiş sayılmaz; bayt sayısı doğru (çok baytlı)', () => {
    const buf = fetchLine(1);
    eq(findResponseEnd(buf, 0), buf.length);
    // literalde Türkçe karakter: karakter sayısı değil bayt sayısı kullanılmalı
    const tr = fetchLine(2, '', 'Subject: üğşçö\r\n\r\n');
    eq(findResponseEnd(tr, 0), tr.length);
});

test('yanıt sınırı: literal okumalar arasında bölünürse bekler, tamamlanınca bulur', () => {
    const buf = fetchLine(1);
    for (const cut of [10, 60, buf.length - 20, buf.length - 3, buf.length - 1])
        eq(findResponseEnd(buf.subarray(0, cut), 0), -1, `kesim ${cut}`);
    eq(findResponseEnd(buf, 0), buf.length);
});

test('yanıt sınırı: aşırı büyük literal protokol hatası', () => {
    let err = null;
    try {
        findResponseEnd(enc('* 1 FETCH (BODY[] {99999999999}\r\n'), 0);
    } catch (e) {
        err = e;
    }
    eq(err?.cls, 'protocol');
});

test('yanıt türleri: etiketli, etiketsiz, devam', () => {
    eq(parseResponse(enc('A1 OK AUTHENTICATE completed\r\n')), {kind: 'tagged', tag: 'A1', status: 'OK', text: 'AUTHENTICATE completed'});
    eq(parseResponse(enc('A1 NO [AUTHENTICATIONFAILED] Invalid credentials\r\n')).status, 'NO');
    eq(parseResponse(enc('+ eyJzdGF0dXMiOiI0MDEifQ==\r\n')), {kind: 'continuation'});
    const r = parseResponse(enc('* 12 EXISTS\r\n'));
    eq([r.kind, r.num, r.name], ['untagged', 12, 'EXISTS']);
    const g = parseResponse(enc('* OK Gimap ready\r\n'));
    eq([g.num, g.name], [null, 'OK']);
});

test('SEARCH sonuçları', () => {
    eq(parseSearch(parseResponse(enc('* SEARCH 4 9 15\r\n'))), [4, 9, 15]);
    eq(parseSearch(parseResponse(enc('* SEARCH\r\n'))), []);
    const big = Array.from({length: 60000}, (_, i) => i + 1);
    const r = parseResponse(enc(`* SEARCH ${big.join(' ')}\r\n`)); // 300 KB tek satır
    eq(parseSearch(r).length, 60000);
});

test('FETCH: tek satır, FLAGS, INTERNALDATE, UID, THRID, literal başlık', () => {
    const f = parseFetch(parseResponse(fetchLine(7)));
    eq([f.seq, f.uid, f.flags, f.thrid], [7, 1007, ['\\Seen', '$Important'], '112210f47de98115']);
    eq(f.internalDate.toISOString(), '2026-12-13T08:12:01.000Z');
    ok(dec(f.header).startsWith('From: =?UTF-8?Q?Ay'), 'başlık literali');
    eq(dec(f.header), HDR);
});

test('FETCH: öğe sırası serbest, çok satırlı yanıt (literal sonrası devam), NIL başlık', () => {
    const buf = enc('* 5 FETCH (BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {16}\r\nSubject: x\r\n\r\n\r\n FLAGS () UID 77 X-GM-THRID 5)\r\n');
    eq(findResponseEnd(buf, 0), buf.length);
    const f = parseFetch(parseResponse(buf));
    eq([f.uid, f.flags, f.thrid], [77, [], '5']);
    eq(dec(f.header), 'Subject: x\r\n\r\n\r\n'.slice(0, 16));
    const nil = parseFetch(parseResponse(enc('* 6 FETCH (UID 9 FLAGS (\\Seen) BODY[HEADER.FIELDS (FROM)] NIL)\r\n')));
    eq([nil.uid, nil.header.length], [9, 0]);
    const q = parseFetch(parseResponse(enc('* 6 FETCH (UID 9 BODY[HEADER.FIELDS (FROM)] "From: a@b.c\\r\\n")\r\n')));
    ok(q.header.length > 0);
});

test('FETCH: bozuk yanıt protokol hatası fırlatır (başka tür değil)', () => {
    for (const bad of ['* 1 FETCH (UID 5 FLAGS (\\Seen\r\n', '* 1 FETCH UID 5\r\n', '* 1 FETCH (UID 5 BODY[] {10}\r\nkisa)\r\n']) {
        let e = null;
        try {
            parseFetch(parseResponse(enc(bad)));
        } catch (x) {
            e = x;
        }
        eq(e?.cls, 'protocol', bad);
    }
});

test('INTERNALDATE: ayrıştırma, eksi ofset, geçersiz', () => {
    eq(parseInternalDate('01-Jan-2027 00:30:00 +0000').toISOString(), '2027-01-01T00:30:00.000Z');
    eq(parseInternalDate(' 5-Mar-2026 10:00:00 -0500').toISOString(), '2026-03-05T15:00:00.000Z');
    eq(parseInternalDate('13-Dec-2026 11:12:01 +0530').toISOString(), '2026-12-13T05:42:01.000Z');
    eq(parseInternalDate('32-Foo-2026 11:12:01 +0300'), null);
    eq(parseInternalDate(undefined), null);
});

test('X-GM-THRID ondalık -> küçük harf onaltılık (64 bit güvenli)', () => {
    eq(thridToHex('1234567890123456789'), '112210f47de98115');
    eq(thridToHex('18446744073709551615'), 'ffffffffffffffff');
    eq(thridToHex('255'), 'ff');
    eq(thridToHex('0'), '0');
    eq(thridToHex('abc'), '');
    eq(thridToHex(''), '');
    eq(thridToHex(undefined), '');
});

test('XOAUTH2 dizgisi', () => {
    const s = xoauth2('a@b.com', 'tok123');
    eq(dec(GLib.base64_decode(s)), 'user=a@b.com\x01auth=Bearer tok123\x01\x01');
});

test('Gmail bağlantı kurucusu', () => {
    eq(gmailLink('a@b.com', '112210f47de98115'), 'https://mail.google.com/mail/?authuser=a%40b.com#inbox/112210f47de98115');
    eq(gmailLink('a@b.com', ''), '');
    eq(gmailLink('', 'ff'), '');
});

test('FETCH -> arayüz öğesi: gönderen, konu, tarih, okunmamış, bağlantı', () => {
    const item = toMailItem(parseFetch(parseResponse(fetchLine(1))), 'me@gmail.com');
    eq(item, {uid: 1001, from: 'Ayşe Kaya', subject: 'Pazartesi sunumu for you', date: '2026-12-13T08:12:01.000Z', unread: false,
        link: 'https://mail.google.com/mail/?authuser=me%40gmail.com#inbox/112210f47de98115'});
    const unseen = enc('* 2 FETCH (UID 5 FLAGS () INTERNALDATE "13-Dec-2026 11:12:01 +0300" BODY[HEADER.FIELDS (FROM)] {26}\r\nFrom: only@example.com\r\n\r\n)\r\n');
    const u = toMailItem(parseFetch(parseResponse(unseen)), 'me@gmail.com');
    eq([u.unread, u.from, u.subject, u.link], [true, 'only@example.com', '', '']);
    const upper = toMailItem(parseFetch(parseResponse(enc('* 3 FETCH (UID 6 FLAGS (\\SEEN) BODY[HEADER.FIELDS (FROM)] {2}\r\n\r\n)\r\n'))), 'x@y.z');
    eq(upper.unread, false);
});

run('imap');
