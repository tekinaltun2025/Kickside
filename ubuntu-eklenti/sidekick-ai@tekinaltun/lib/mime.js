// Mail başlığı çözümleme: katlama açma, RFC 2047 kodlu sözcükler, From ayrıştırma.
// Saf modül: GNOME Shell gerektirmez. Hiçbir giriş istisna fırlatmaz.

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Base64 -> bayt dizisi. Geçersiz karakterde null.
export function b64decode(s) {
    const clean = String(s).replace(/\s+/g, '').replace(/=+$/, '');
    if (/[^A-Za-z0-9+/]/.test(clean) || clean.length % 4 === 1)
        return null;
    const out = [];
    let acc = 0;
    let bits = 0;
    for (const ch of clean) {
        acc = (acc << 6) | B64.indexOf(ch);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push((acc >> bits) & 0xff);
            acc &= (1 << bits) - 1;
        }
    }
    return Uint8Array.from(out);
}

// "Q" kodlaması: _ boşluktur, =XX bayttır.
function qdecode(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (c === '_') {
            out.push(0x20);
        } else if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
            out.push(parseInt(s.slice(i + 1, i + 3), 16));
            i += 2;
        } else {
            for (const b of new TextEncoder().encode(c))
                out.push(b);
        }
    }
    return Uint8Array.from(out);
}

// Bilinmeyen ya da desteklenmeyen karakter kümesinde UTF-8'e (kayıplı) düşer; asla fırlatmaz.
export function decodeCharset(bytes, charset) {
    const cs = String(charset || 'utf-8').toLowerCase().replace(/^"|"$/g, '');
    const label = {'us-ascii': 'utf-8', ascii: 'utf-8', latin5: 'iso-8859-9', 'ks_c_5601-1987': 'euc-kr'}[cs] ?? cs;
    try {
        return new TextDecoder(label).decode(bytes);
    } catch (_e) {
        return new TextDecoder('utf-8').decode(bytes);
    }
}

const WORD = /=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g;

// "=?UTF-8?B?...?=" kodlu sözcükleri çözer. Yalnızca kodlu sözcükler arasındaki boşluk atılır.
export function decodeWords(input) {
    const s = String(input ?? '');
    let out = '';
    let last = 0;
    let prevWasWord = false;
    for (const m of s.matchAll(WORD)) {
        const between = s.slice(last, m.index);
        let text = null;
        try {
            const bytes = m[2].toLowerCase() === 'b' ? b64decode(m[3]) : qdecode(m[3]);
            if (bytes)
                text = decodeCharset(bytes, m[1].split('*')[0]); // RFC 2231 dil eki: charset*lang
        } catch (_e) {
            text = null;
        }
        if (text === null) {
            out += between + m[0];
            prevWasWord = false;
        } else {
            out += (prevWasWord && /^\s*$/.test(between) ? '' : between) + text;
            prevWasWord = true;
        }
        last = m.index + m[0].length;
    }
    return out + s.slice(last);
}

// "A: x\r\n  devam\r\nB: y" -> {a: 'x devam', b: 'y'} (alan adları küçük harf, ilk değer kazanır)
export function parseHeaders(text) {
    const unfolded = String(text ?? '').replace(/\r?\n[ \t]+/g, ' ');
    const out = {};
    for (const line of unfolded.split(/\r?\n/)) {
        const i = line.indexOf(':');
        if (i <= 0)
            continue;
        const name = line.slice(0, i).trim().toLowerCase();
        if (!(name in out))
            out[name] = line.slice(i + 1).trim();
    }
    return out;
}

// From başlığından görünen ad. Ad yoksa adres. Yalnızca ilk adres kullanılır.
// {name, address, display}
export function parseFrom(value) {
    const raw = String(value ?? '').trim();
    let name = '';
    let address = '';
    const angle = raw.match(/<([^<>]*)>\s*$/);
    if (angle) {
        address = angle[1].trim();
        name = raw.slice(0, angle.index).trim();
    } else if (/^[^\s"<>]+@[^\s"<>]+$/.test(raw)) {
        address = raw;
    } else {
        name = raw;
    }
    // Tırnaklı ad: "Soyad, Ad" ve \" kaçışları
    const q = name.match(/^"((?:[^"\\]|\\.)*)"$/);
    if (q)
        name = q[1].replace(/\\(.)/g, '$1');
    name = decodeWords(name).replace(/\s+/g, ' ').trim();
    if (name.length > 1 && name.startsWith('"') && name.endsWith('"'))
        name = name.slice(1, -1).trim();
    return {name, address, display: name || address};
}

// Konu satırı: kodlu sözcükleri çözer, boşlukları sadeleştirir.
export const decodeSubject = value => decodeWords(value).replace(/\s+/g, ' ').trim();
