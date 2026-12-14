import {test, eq, ok, run} from './harness.js';
import {AUTO_MAX_LIST, BASE_WIDTH, MAX_EXTRA, MAX_LIST, MIN_LIST, clampSize, dragSize, fitToWorkArea, menuAlign, totalWidth} from '../../sidekick-ai@tekinaltun/lib/size.js';

const S0 = {sizeLeft: 0, sizeRight: 0, listHeight: 200};

test('sağ tutamak: sağa genişletir, sol ek değişmez; aşağı yüksekliği artırır', () => {
    eq(dragSize(S0, 'r', 100, 80), {sizeLeft: 0, sizeRight: 100, listHeight: 280});
    eq(totalWidth(dragSize(S0, 'r', 100, 80)), 640);
});

test('sol tutamak: sola genişletir, sağ ek değişmez; geri sürüklemek küçültür', () => {
    eq(dragSize(S0, 'l', -60, 0), {sizeLeft: 60, sizeRight: 0, listHeight: 200});
    eq(dragSize({sizeLeft: 60, sizeRight: 40, listHeight: 300}, 'l', 30, -50), {sizeLeft: 30, sizeRight: 40, listHeight: 250});
    eq(dragSize({sizeLeft: 0, sizeRight: 50, listHeight: 300}, 'r', -80, 0).sizeRight, 0);
});

test('sabitler: taban 540, ek en çok 270 (810), liste 140-1080, otomatik en çok 720', () => {
    eq([BASE_WIDTH, MAX_EXTRA, MIN_LIST, MAX_LIST, AUTO_MAX_LIST], [540, 270, 140, 1080, 720]);
    eq(BASE_WIDTH + MAX_EXTRA, 810);
});

test('sınırlar: genişlik 540-810, toplam ek <= 270, liste 140-1080', () => {
    eq(dragSize(S0, 'r', 5000, 5000), {sizeLeft: 0, sizeRight: 270, listHeight: 1080});
    eq(dragSize(S0, 'l', -5000, -5000), {sizeLeft: 270, sizeRight: 0, listHeight: 140});
    eq(dragSize({sizeLeft: 100, sizeRight: 0, listHeight: 200}, 'r', 500, 0), {sizeLeft: 100, sizeRight: 170, listHeight: 200});
    eq(dragSize({sizeLeft: 0, sizeRight: 100, listHeight: 200}, 'l', -500, 0), {sizeLeft: 170, sizeRight: 100, listHeight: 200});
    for (const h of ['l', 'r'])
        for (const dx of [-900, -100, 0, 100, 900]) {
            const r = dragSize({sizeLeft: 40, sizeRight: 70, listHeight: 300}, h, dx, dx);
            ok(r.sizeLeft + r.sizeRight <= 270 && r.sizeLeft >= 0 && r.sizeRight >= 0, `ek ${JSON.stringify(r)}`);
            ok(r.listHeight >= 140 && r.listHeight <= 1080);
        }
});

test('clampSize: geçersizler varsayılana, aşırılar sınıra', () => {
    eq(clampSize({sizeLeft: 'a', sizeRight: null, listHeight: undefined}), {sizeLeft: 0, sizeRight: 0, listHeight: null});
    eq(clampSize({sizeLeft: 900, sizeRight: 900, listHeight: 9}), {sizeLeft: 270, sizeRight: 0, listHeight: 140});
});

test('menü hizası: taban 0.5; sol kenar kaynak merkezine (270 + sol) uzaklıkta kalır', () => {
    eq(menuAlign({sizeLeft: 0, sizeRight: 0}), 0.5);
    // margin = 0: (270 + sol) / genişlik
    eq(menuAlign({sizeLeft: 60, sizeRight: 100}), (270 + 60) / 700);
    eq(menuAlign({sizeLeft: 0, sizeRight: 270}), 270 / 810);
    eq(menuAlign({sizeLeft: 270, sizeRight: 0}), 540 / 810);
    // BoxPointer'ın gerçek formülü: sol = merkez - (margin/2 + (W - margin) * hiza)
    for (const m of [0, 89, 100]) {
        for (const [l, r] of [[0, 0], [0, 100], [60, 0], [60, 120], [270, 0], [0, 270]]) {
            const w = BASE_WIDTH + l + r;
            const left = -(m / 2 + (w - m) * menuAlign({sizeLeft: l, sizeRight: r}, m));
            ok(Math.abs(left - -(270 + l)) < 1e-9, `margin ${m} sol ${l} sağ ${r}: ${left}`);
        }
    }
});

test('ekrana sığdırma: genişlikte 16 piksel pay, önce sağ ek sonra sol ek kırpılır; kayıtlı değer değişmez', () => {
    const saved = {sizeLeft: 100, sizeRight: 200, listHeight: null};
    const copy = {...saved};
    // 800 geniş alan: 800 - 16 - 540 = 244 ek sığar
    eq(fitToWorkArea(saved, {width: 800, height: 2000}, 0), {sizeLeft: 100, sizeRight: 144, listHeight: null, listMin: 140, listMax: 720});
    eq(fitToWorkArea({sizeLeft: 270, sizeRight: 0, listHeight: null}, {width: 700, height: 2000}, 0).sizeLeft, 144);
    eq(fitToWorkArea(saved, {width: 1280, height: 2000}, 0).sizeRight, 200, 'geniş ekranda kırpma yok');
    eq(fitToWorkArea(saved, {width: 500, height: 2000}, 0).sizeLeft + fitToWorkArea(saved, {width: 500, height: 2000}, 0).sizeRight, 0, 'çok dar alan');
    eq(saved, copy, 'girdi değişmedi');
});

test('ekrana sığdırma: liste yüksekliği = alan - liste dışı kısım - 8; otomatik en çok 720', () => {
    const S = {sizeLeft: 0, sizeRight: 0};
    // 768 yüksek alan, liste dışı 150: 768 - 150 - 8 = 610
    eq(fitToWorkArea({...S, listHeight: null}, {width: 1280, height: 768}, 150), {sizeLeft: 0, sizeRight: 0, listHeight: null, listMin: 140, listMax: 610});
    eq(fitToWorkArea({...S, listHeight: 900}, {width: 1280, height: 768}, 150).listHeight, 610);
    eq(fitToWorkArea({...S, listHeight: 300}, {width: 1280, height: 768}, 150).listHeight, 300, 'sığan değer korunur');
    eq(fitToWorkArea({...S, listHeight: null}, {width: 1920, height: 1400}, 150).listMax, 720, 'otomatik tavan 720');
    eq(fitToWorkArea({...S, listHeight: 1080}, {width: 1920, height: 1400}, 150).listHeight, 1080);
    // alan çok kısaysa en az liste yüksekliği de küçülür
    const tiny = fitToWorkArea({...S, listHeight: null}, {width: 1280, height: 200}, 150);
    eq([tiny.listMin, tiny.listMax], [42, 42]);
    // pencere her durumda sığar: chrome + liste + 8 <= alan
    for (const h of [300, 500, 768, 1000, 1400])
        for (const lh of [null, 140, 500, 1080]) {
            const r = fitToWorkArea({...S, listHeight: lh}, {width: 1280, height: h}, 150);
            const list = r.listHeight ?? r.listMax;
            ok(150 + list + 8 <= h || list === 0, `h=${h} lh=${lh} -> ${list}`);
        }
});

run('size');
