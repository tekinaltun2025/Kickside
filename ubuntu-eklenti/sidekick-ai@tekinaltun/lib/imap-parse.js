// IMAP yanıtlarının saf ayrıştırması: yanıt sınırı (literaller dahil), değer ağacı, FETCH/SEARCH,
// XOAUTH2 dizgisi, Gmail bağlantısı. GNOME Shell gerektirmez. Mail içeriği hiçbir yere yazılmaz.
import GLib from 'gi://GLib';

import {NetError} from './net.js';
import {decodeSubject, parseFrom, parseHeaders} from './mime.js';

export const MAX_RESPONSE = 8 * 1024 * 1024;

const dec = new TextDecoder('utf-8');
const latin1 = bytes => dec.decode(bytes); // atomlar ve sayılar ASCII; spread yığın taşırır

export const ImapError = NetError;

function indexOfCRLF(buf, from) {
    for (let i = from; i + 1 < buf.length; i++) {
        if (buf[i] === 0x0d && buf[i + 1] === 0x0a)
            return i;
    }
    return -1;
}

// Tamponun `from` konumundan başlayan tek bir tam yanıtın bitiş konumu (CRLF dahil sonrası).
// Yanıt eksikse -1. Satır sonundaki {n} literalleri n bayt boyunca atlanır (içinde CRLF olabilir).
export function findResponseEnd(buf, from = 0) {
    let pos = from;
    for (;;) {
        const crlf = indexOfCRLF(buf, pos);
        if (crlf < 0) {
            if (buf.length - from > MAX_RESPONSE)
                throw new ImapError('protocol', 'response too large');
            return -1;
        }
        const tail = latin1(buf.subarray(Math.max(pos, crlf - 16), crlf));
        const m = tail.match(/\{(\d+)\+?\}$/);
        if (!m)
            return crlf + 2;
        const n = Number(m[1]);
        if (n > MAX_RESPONSE)
            throw new ImapError('protocol', 'literal too large');
        const end = crlf + 2 + n;
        if (buf.length < end)
            return -1;
        pos = end;
    }
}

class Cursor {
    constructor(bytes, pos = 0) {
        this.b = bytes;
        this.pos = pos;
    }

    skipSpace() {
        while (this.pos < this.b.length && (this.b[this.pos] === 0x20 || this.b[this.pos] === 0x09))
            this.pos++;
    }

    peek() {
        return this.b[this.pos];
    }

    get done() {
        return this.pos >= this.b.length;
    }
}

// Değer: liste -> dizi, "tırnaklı"/atom -> string, {n} literal -> Uint8Array, NIL -> null.
function readValue(c, depth = 0) {
    if (depth > 16)
        throw new ImapError('protocol', 'nesting');
    c.skipSpace();
    if (c.done)
        throw new ImapError('protocol', 'unexpected end');
    const ch = c.peek();
    if (ch === 0x28) { // (
        c.pos++;
        const list = [];
        for (;;) {
            c.skipSpace();
            if (c.done)
                throw new ImapError('protocol', 'unterminated list');
            if (c.peek() === 0x29) {
                c.pos++;
                return list;
            }
            list.push(readValue(c, depth + 1));
        }
    }
    if (ch === 0x22) { // "
        c.pos++;
        const out = [];
        for (;;) {
            if (c.done)
                throw new ImapError('protocol', 'unterminated string');
            const x = c.b[c.pos++];
            if (x === 0x22)
                break;
            if (x === 0x5c && !c.done)
                out.push(c.b[c.pos++]);
            else
                out.push(x);
        }
        return dec.decode(Uint8Array.from(out));
    }
    if (ch === 0x7b) { // {
        const close = c.b.indexOf(0x7d, c.pos);
        const n = Number(latin1(c.b.subarray(c.pos + 1, close)).replace('+', ''));
        if (close < 0 || !Number.isInteger(n) || c.b[close + 1] !== 0x0d || c.b[close + 2] !== 0x0a)
            throw new ImapError('protocol', 'bad literal');
        const start = close + 3;
        if (start + n > c.b.length)
            throw new ImapError('protocol', 'short literal');
        c.pos = start + n;
        return c.b.slice(start, start + n);
    }
    // atom; köşeli parantez içi (BODY[HEADER.FIELDS (FROM SUBJECT)]) boşluk ve parantez içerebilir
    const start = c.pos;
    let bracket = 0;
    while (!c.done) {
        const x = c.peek();
        if (x === 0x5b)
            bracket++;
        else if (x === 0x5d && bracket > 0)
            bracket--;
        else if (bracket === 0 && (x === 0x20 || x === 0x28 || x === 0x29 || x === 0x0d || x === 0x0a))
            break;
        c.pos++;
    }
    const atom = latin1(c.b.subarray(start, c.pos));
    if (!atom)
        throw new ImapError('protocol', 'empty token');
    return atom.toUpperCase() === 'NIL' ? null : atom;
}

const readAtom = c => {
    c.skipSpace();
    const start = c.pos;
    while (!c.done && ![0x20, 0x0d, 0x0a].includes(c.peek()))
        c.pos++;
    return latin1(c.b.subarray(start, c.pos));
};

// Tek bir tam yanıt -> {kind, ...}
//   continuation: {kind:'continuation'}
//   tagged:       {kind:'tagged', tag, status:'OK'|'NO'|'BAD', text}
//   untagged:     {kind:'untagged', num|null, name, cursor}  (cursor: ayrıştırmaya devam için)
export function parseResponse(bytes) {
    if (!bytes.length)
        throw new ImapError('protocol', 'empty response');
    if (bytes[0] === 0x2b)
        return {kind: 'continuation'};
    const c = new Cursor(bytes);
    if (bytes[0] === 0x2a) {
        c.pos = 1;
        const first = readAtom(c);
        if (/^\d+$/.test(first))
            return {kind: 'untagged', num: Number(first), name: readAtom(c).toUpperCase(), cursor: c};
        return {kind: 'untagged', num: null, name: first.toUpperCase(), cursor: c};
    }
    const tag = readAtom(c);
    const status = readAtom(c).toUpperCase();
    return {kind: 'tagged', tag, status, text: latin1(bytes.subarray(c.pos)).trim()};
}

// "* SEARCH 3 9 12" -> [3, 9, 12]
export function parseSearch(resp) {
    const rest = latin1(resp.cursor.b.subarray(resp.cursor.pos)).trim();
    return rest ? rest.split(/\s+/).map(Number).filter(n => Number.isInteger(n) && n >= 0) : [];
}

const MONTHS = {jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11};

// "13-Dec-2026 11:12:01 +0300" -> Date (geçersizse null)
export function parseInternalDate(s) {
    const m = String(s ?? '').trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/);
    if (!m || !(m[2].toLowerCase() in MONTHS))
        return null;
    const utc = Date.UTC(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6]));
    const off = (Number(m[8]) * 60 + Number(m[9])) * 60000 * (m[7] === '-' ? -1 : 1);
    const d = new Date(utc - off);
    return isNaN(d.getTime()) ? null : d;
}

// X-GM-THRID ondalık (64 bit; Number'a sığmaz) -> küçük harf onaltılık
export function thridToHex(dec64) {
    if (!/^\d{1,20}$/.test(String(dec64 ?? '')))
        return '';
    try {
        return BigInt(dec64).toString(16);
    } catch (_e) {
        return '';
    }
}

// "* 12 FETCH (UID 5 FLAGS (\Seen) ...)" -> {seq, uid, flags, internalDate, thrid, header}
export function parseFetch(resp) {
    const list = readValue(resp.cursor);
    if (!Array.isArray(list))
        throw new ImapError('protocol', 'FETCH without list');
    const out = {seq: resp.num, uid: 0, flags: [], internalDate: null, thrid: '', header: new Uint8Array(0)};
    for (let i = 0; i + 1 < list.length; i += 2) {
        const key = String(list[i]).toUpperCase();
        const val = list[i + 1];
        if (key === 'UID')
            out.uid = Number(val) || 0;
        else if (key === 'FLAGS')
            out.flags = Array.isArray(val) ? val.map(String) : [];
        else if (key === 'INTERNALDATE')
            out.internalDate = parseInternalDate(val);
        else if (key === 'X-GM-THRID')
            out.thrid = thridToHex(val);
        else if (key.startsWith('BODY[') || key.startsWith('BODY.PEEK['))
            out.header = val instanceof Uint8Array ? val : new TextEncoder().encode(String(val ?? ''));
    }
    return out;
}

// SASL XOAUTH2 başlangıç yanıtı (base64)
export function xoauth2(user, token) {
    return GLib.base64_encode(new TextEncoder().encode(`user=${user}\x01auth=Bearer ${token}\x01\x01`));
}

// Gmail konuşma bağlantısı. Biçim doğrulanamadı: tek yerde dursun.
export function gmailLink(email, thridHex) {
    if (!email || !thridHex)
        return '';
    return `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#inbox/${thridHex}`;
}

// FETCH sonucu -> arayüz öğesi {uid, from, subject, date (ISO), unread, link}
export function toMailItem(f, email) {
    const h = parseHeaders(dec.decode(f.header));
    const date = f.internalDate ?? (h.date ? new Date(h.date) : null);
    return {
        uid: f.uid,
        from: parseFrom(h.from).display,
        subject: decodeSubject(h.subject),
        date: date && !isNaN(date.getTime()) ? date.toISOString() : '',
        unread: !f.flags.some(x => x.toLowerCase() === '\\seen'),
        link: gmailLink(email, f.thrid),
    };
}
