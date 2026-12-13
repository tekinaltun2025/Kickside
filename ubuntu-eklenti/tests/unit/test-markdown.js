import {test, eq, ok, run} from './harness.js';
import {parseMarkdown, inlineMarkup, escapeMarkup, toggleCheckbox} from '../../sidekick-ai@tekinaltun/lib/markdown.js';

const body = '# Başlık\n\nDüz **kalın** ve *italik* ve `kod`.\n\n## Alt\n- madde\n- [x] bitti\n- [ ] açık\n- [ ] son';

test('bloklar ve türleri', () => {
    const b = parseMarkdown(body);
    eq(b.map(x => x.type), ['h1', 'p', 'h2', 'li', 'check', 'check', 'check']);
    eq(b[1].markup, 'Düz <b>kalın</b> ve <i>italik</i> ve <tt>kod</tt>.');
});
test('onay kutuları sıra ve durum taşır', () => {
    const c = parseMarkdown(body).filter(x => x.type === 'check');
    eq(c.map(x => [x.index, x.checked]), [[0, true], [1, false], [2, false]]);
});
test('< ve & kaçırılır', () => {
    eq(inlineMarkup('a < b & c > d'), 'a &lt; b &amp; c &gt; d');
    eq(parseMarkdown('# <b>x</b>')[0].markup, '&lt;b&gt;x&lt;/b&gt;');
    eq(escapeMarkup('"q"'), '&quot;q&quot;');
});
test('kod içinde biçim çözülmez, kaçış korunur', () => {
    eq(inlineMarkup('`a*b*<c>`'), '<tt>a*b*&lt;c&gt;</tt>');
});
test('iç içe yıldızlar geçerli işaretleme üretir', () => {
    const out = inlineMarkup('***x*** ve **a *b** c*');
    // her açılan etiket kapanmalı: basit denge kontrolü
    for (const t of ['b', 'i', 'tt']) {
        eq((out.match(new RegExp(`<${t}>`, 'g')) || []).length, (out.match(new RegExp(`</${t}>`, 'g')) || []).length, out);
    }
});
test('boş satırlar atlanır', () => {
    eq(parseMarkdown('\n\n').length, 0);
});
test('onay kutusunu çevirir (n. kutu)', () => {
    const r = toggleCheckbox(body, 1);
    ok(r.includes('- [x] açık'), r);
    ok(r.includes('- [x] bitti') && r.includes('- [ ] son'), r);
    eq(toggleCheckbox(r, 1), body);
    ok(toggleCheckbox(body, 0).includes('- [ ] bitti'));
});
test('olmayan kutu gövdeyi değiştirmez', () => {
    eq(toggleCheckbox(body, 9), body);
});
test('madde içindeki köşeli parantez kutuyu etkilemez', () => {
    const s = 'metin - [ ] değil\n- [ ] gerçek';
    eq(toggleCheckbox(s, 0), 'metin - [ ] değil\n- [x] gerçek');
});

run('markdown');
