import GLib from 'gi://GLib';
import {test, eq, ok, run} from './harness.js';
import {decodeWords, parseHeaders, parseFrom, decodeSubject, b64decode} from '../../sidekick-ai@tekinaltun/lib/mime.js';

const enc = s => new TextEncoder().encode(s);
const b64 = bytes => GLib.base64_encode(bytes);

test('base64 çözümü ve geçersiz girdi', () => {
    eq(new TextDecoder().decode(b64decode('SGVsbG8=')), 'Hello');
    eq(new TextDecoder().decode(b64decode('SGVs\r\nbG8')), 'Hello'); // satır sonu/dolgu eksik
    eq(b64decode('!!!'), null);
    eq(b64decode('A'), null);
});

test('RFC 2047: B ve Q, UTF-8', () => {
    eq(decodeWords(`=?UTF-8?B?${b64(enc('Üniversite toplantısı'))}?=`), 'Üniversite toplantısı');
    eq(decodeWords('=?UTF-8?Q?=C3=9Cniversite_toplant=C4=B1s=C4=B1?='), 'Üniversite toplantısı');
    eq(decodeWords('=?utf-8?q?a_b?='), 'a b'); // küçük harf q ve utf-8
});

test('RFC 2047: ISO-8859-9 ve windows-1254 (Türkçe karakterler)', () => {
    eq(decodeWords('=?ISO-8859-9?Q?G=FCnayd=FDn_=DE=FD=F0?='), 'Günaydın Şığ');
    eq(decodeWords(`=?windows-1254?B?${b64(Uint8Array.from([0xdd, 0x73, 0x74, 0x61, 0x6e, 0x62, 0x75, 0x6c]))}?=`), 'İstanbul');
    eq(decodeWords('=?windows-1254?Q?=80_5?='), '€ 5'); // cp1254 0x80 = euro
    eq(decodeWords('=?iso-8859-1?Q?Caf=E9?='), 'Café');
});

test('RFC 2047: bitişik kodlu sözcükler arasındaki boşluk atılır, düz metin korunur', () => {
    eq(decodeWords('=?UTF-8?Q?a?= =?UTF-8?Q?b?='), 'ab');
    eq(decodeWords('=?UTF-8?Q?a?=\t =?UTF-8?Q?b?='), 'ab');
    eq(decodeWords('x =?UTF-8?Q?a?= y'), 'x a y');
    eq(decodeWords('=?UTF-8?Q?a?= düz =?UTF-8?Q?b?='), 'a düz b');
    eq(decodeWords('Düz ham başlık'), 'Düz ham başlık');
});

test('RFC 2047: bozuk girdi asla fırlatmaz, ham metin kalır', () => {
    eq(decodeWords('=?UTF-8?B?!!!?='), '=?UTF-8?B?!!!?=');
    eq(decodeWords('=?UTF-8?X?abc?='), '=?UTF-8?X?abc?=');
    eq(decodeWords('=?UTF-8?B?'), '=?UTF-8?B?');
    eq(decodeWords('=?UTF-8?Q?=ZZ?='), '=ZZ');
    eq(decodeWords('=?x-bilinmeyen?Q?abc_d?='), 'abc d'); // bilinmeyen küme: kayıplı UTF-8
    eq(decodeWords(''), '');
    eq(decodeWords(undefined), '');
    eq(decodeWords(null), '');
    eq(decodeWords('=?UTF-8*tr?Q?=C3=BC?='), 'ü'); // RFC 2231 dil eki
});

test('başlık katlaması açılır; ilk değer kazanır; alan adı küçük harf', () => {
    const h = parseHeaders('From: =?UTF-8?Q?Ay=C5=9Fe?=\r\n =?UTF-8?Q?_Kaya?= <a@b.c>\r\nSubject: uzun\r\n\tkonu\r\nsubject: ikinci\r\n\r\n');
    eq(h.from, '=?UTF-8?Q?Ay=C5=9Fe?= =?UTF-8?Q?_Kaya?= <a@b.c>');
    eq(h.subject, 'uzun konu');
    eq(parseHeaders('').from, undefined);
    eq(parseHeaders('satır iki nokta üst üste yok'), {});
});

test('From ayrıştırma: ad, adres, tırnak, virgül, kodlu ad', () => {
    eq(parseFrom('Ayşe Kaya <ayse@example.com>').display, 'Ayşe Kaya');
    eq(parseFrom('"Kaya, Ayşe" <ayse@example.com>').display, 'Kaya, Ayşe');
    eq(parseFrom('"O\\"Neil" <x@y.z>').display, 'O"Neil');
    eq(parseFrom('ayse@example.com').display, 'ayse@example.com');
    eq(parseFrom('<ayse@example.com>').display, 'ayse@example.com');
    eq(parseFrom('=?UTF-8?B?' + b64(enc('Zeynep Çelik')) + '?= <z@e.com>'), {name: 'Zeynep Çelik', address: 'z@e.com', display: 'Zeynep Çelik'});
    eq(parseFrom('"=?UTF-8?Q?=C3=9Cmit?=" <u@e.com>').display, 'Ümit');
    eq(parseFrom('Kütüphane').display, 'Kütüphane'); // adres yok
    eq(parseFrom('').display, '');
    eq(parseFrom(undefined).display, '');
    eq(parseFrom('Ad <a@b.c>').address, 'a@b.c');
});

test('konu: kodlu sözcükler çözülür, boşluklar sadeleşir', () => {
    eq(decodeSubject('=?UTF-8?Q?Pazartesi_sunumu?=   için  rakamlar'), 'Pazartesi sunumu için rakamlar');
    eq(decodeSubject(undefined), '');
    ok(typeof decodeSubject('=?UTF-8?B?/w==?=') === 'string'); // geçersiz UTF-8: kayıplı, fırlatmaz
});

run('mime');
