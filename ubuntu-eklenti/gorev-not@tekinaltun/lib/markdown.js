// Not gövdesi -> bloklar. Satır içi biçimler Pango işaretlemesine çevrilir.
// Desteklenen alt küme: # / ## başlık, "- " madde, "- [ ]" / "- [x]" onay kutusu,
// **kalın**, *italik*, `kod`.

export function escapeMarkup(s) {
    return String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
}

function emphasis(escaped) {
    return escaped
        .replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>')
        .replace(/\*([^*]+?)\*/g, '<i>$1</i>');
}

export function inlineMarkup(src) {
    return String(src)
        .split(/(`[^`]+`)/)
        .map(part => /^`[^`]+`$/.test(part)
            ? `<tt>${escapeMarkup(part.slice(1, -1))}</tt>`
            : emphasis(escapeMarkup(part)))
        .join('');
}

export const CHECK_RE = /^(\s*- \[)( |x)(\] )(.*)$/;

export function parseMarkdown(src) {
    const blocks = [];
    let k = 0;
    let m;
    for (const line of String(src).split('\n')) {
        if ((m = line.match(CHECK_RE))) {
            blocks.push({type: 'check', index: k++, checked: m[2] === 'x', markup: inlineMarkup(m[4])});
        } else if ((m = line.match(/^\s*- (.*)/))) {
            blocks.push({type: 'li', markup: inlineMarkup(m[1])});
        } else if ((m = line.match(/^## (.*)/))) {
            blocks.push({type: 'h2', markup: inlineMarkup(m[1])});
        } else if ((m = line.match(/^# (.*)/))) {
            blocks.push({type: 'h1', markup: inlineMarkup(m[1])});
        } else if (line.trim()) {
            blocks.push({type: 'p', markup: inlineMarkup(line)});
        }
    }
    return blocks;
}

// n'inci "- [ ]" satırının durumunu çevirir; yeni gövdeyi döndürür.
export function toggleCheckbox(body, n) {
    let k = -1;
    return String(body).split('\n').map(line => {
        const m = line.match(CHECK_RE);
        if (!m || ++k !== n)
            return line;
        return `${m[1]}${m[2] === 'x' ? ' ' : 'x'}${m[3]}${m[4]}`;
    }).join('\n');
}
