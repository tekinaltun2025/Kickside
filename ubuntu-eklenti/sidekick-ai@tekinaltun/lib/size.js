// Pencere boyutu hesapları. Saf modül (arayüz bilgisi yok).
// Taban genişlik 540; sol ve sağ ek genişlik toplamı en çok 270. Liste alanı yüksekliği 140-1080 ya da otomatik (null);
// otomatik yükseklik en çok 720 olur.
export const BASE_WIDTH = 540;
export const MAX_EXTRA = 270;
export const MIN_LIST = 140;
export const MAX_LIST = 1080;
export const AUTO_MAX_LIST = 720;
// Ekrana sığdırma payları: genişlikte 16, yükseklikte 8 piksel.
export const FIT_MARGIN_W = 16;
export const FIT_MARGIN_H = 8;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// {sizeLeft, sizeRight, listHeight} -> sınırlı kopya. Sayı olmayan/tam sayı olmayan değer varsayılana (0 / null) döner.
export function clampSize({sizeLeft, sizeRight, listHeight}) {
    const left = Number.isInteger(sizeLeft) ? clamp(sizeLeft, 0, MAX_EXTRA) : 0;
    const right = Number.isInteger(sizeRight) ? clamp(sizeRight, 0, MAX_EXTRA - left) : 0;
    return {
        sizeLeft: left,
        sizeRight: right,
        listHeight: Number.isInteger(listHeight) ? clamp(listHeight, MIN_LIST, MAX_LIST) : null,
    };
}

export const totalWidth = ({sizeLeft, sizeRight}) => BASE_WIDTH + sizeLeft + sizeRight;

// Sürükleme: start = {sizeLeft, sizeRight, listHeight (sürükleme başındaki gerçek yükseklik)}, handle 'l' | 'r'.
// Sağ tutamak sağa, sol tutamak sola büyütür; aşağı hareket yüksekliği artırır.
export function dragSize(start, handle, dx, dy) {
    let {sizeLeft, sizeRight} = start;
    if (handle === 'r')
        sizeRight = clamp(Math.round(start.sizeRight + dx), 0, MAX_EXTRA - sizeLeft);
    else
        sizeLeft = clamp(Math.round(start.sizeLeft - dx), 0, MAX_EXTRA - sizeRight);
    return clampSize({sizeLeft, sizeRight, listHeight: Math.round(start.listHeight + dy)});
}

// Çalışma alanına sığdırma (yalnızca uygulanan değerler; kayıtlı ayara dokunulmaz).
// work: {width, height} panel düğmesinin monitöründeki çalışma alanı; chrome: pencerenin liste dışı yüksekliği.
// Genişlikte önce sağ ek, sonra sol ek kırpılır. Yükseklikte kullanılabilir liste yüksekliği = alan - chrome - 8.
// Dönüş: {sizeLeft, sizeRight, listHeight (açık değer ya da null), listMin, listMax}.
export function fitToWorkArea({sizeLeft, sizeRight, listHeight}, work, chrome) {
    const maxExtra = Math.max(0, Math.floor(work.width - FIT_MARGIN_W - BASE_WIDTH));
    const left = Math.min(sizeLeft, maxExtra);
    const right = Math.min(sizeRight, maxExtra - left);
    const avail = Math.max(0, Math.floor(work.height - chrome - FIT_MARGIN_H));
    const fixed = listHeight === null ? null : Math.min(listHeight, avail);
    return {
        sizeLeft: left,
        sizeRight: right,
        listHeight: fixed,
        listMin: Math.min(MIN_LIST, avail),
        listMax: Math.min(AUTO_MAX_LIST, avail),
    };
}

// BoxPointer yatay konumu: sol kenar = kaynakMerkez - (margin/2 + (W - margin) * hiza).
// Sol kenarın kaynak merkezine uzaklığı (BASE_WIDTH / 2 + sizeLeft) olsun diye hiza buradan çıkar.
// margin = 0 ise (BASE_WIDTH / 2 + sizeLeft) / W; gerçek kabukta margin = 4*yarıçap + çizgi + ok tabanı.
export function menuAlign({sizeLeft, sizeRight}, margin = 0) {
    const w = totalWidth({sizeLeft, sizeRight});
    return (BASE_WIDTH / 2 + sizeLeft - margin / 2) / (w - margin);
}
