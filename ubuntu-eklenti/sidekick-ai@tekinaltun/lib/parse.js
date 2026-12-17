// Hızlı ekleme ayrıştırıcısı (yarın / tomorrow). "Rapor 16:00 #iş yarın" -> {title, time, tag, dayOffset}.
// Saf modül: GNOME Shell ya da GLib gerektirmez.

const TAG_RE = /(^|\s)#([\p{L}\d]+)/u;
const TAG_WORD_RE = /^[\p{L}\d]+/u;
const TIME_RE = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/;

// Elle yazılan etiketi hızlı eklemedeki kuralla normalleştirir: baştaki # atılır, ilk sözcük küçük harfe çevrilir.
// Boş girdi '' (etiketi sil); geçerli sözcük yoksa null.
export function normTag(text) {
    const v = String(text ?? '').trim().replace(/^#+/, '').trim();
    if (!v)
        return '';
    const m = v.match(TAG_WORD_RE);
    return m ? m[0].toLocaleLowerCase('tr') : null;
}

export function parseQuick(input) {
    let v = String(input ?? '').trim();
    if (!v)
        return null;

    let tag = '';
    let time = '';
    let dayOffset = 0;

    const tm = v.match(TAG_RE);
    if (tm) {
        tag = tm[2].toLocaleLowerCase('tr');
        v = v.replace(tm[0], ' ');
    }

    const words = v.split(/\s+/).filter(Boolean);
    let sawDay = false;
    let sawTime = false;
    const rest = [];
    for (const w of words) {
        const lw = w.toLocaleLowerCase('tr');
        if (!sawDay && (lw === 'yarın' || lw === 'tomorrow')) {
            sawDay = true;
            dayOffset = 1;
            continue;
        }
        const m = !sawTime && w.match(TIME_RE);
        if (m) {
            sawTime = true;
            time = `${m[1].padStart(2, '0')}:${m[2]}`;
            continue;
        }
        rest.push(w);
    }

    const title = rest.join(' ').trim();
    if (!title)
        return null;
    return {title, time, tag, dayOffset};
}
