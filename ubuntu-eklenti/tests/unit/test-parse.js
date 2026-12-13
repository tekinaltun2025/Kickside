import {test, eq, run} from './harness.js';
import {parseQuick} from '../../sidekick-ai@tekinaltun/lib/parse.js';

test('saat, etiket ve yarın birlikte', () => {
    eq(parseQuick('Rapor 16:00 #iş yarın'), {title: 'Rapor', time: '16:00', tag: 'iş', dayOffset: 1});
});
test('yalnız başlık', () => {
    eq(parseQuick('Süt al'), {title: 'Süt al', time: '', tag: '', dayOffset: 0});
});
test('tek haneli saat ve nokta ayracı', () => {
    eq(parseQuick('Toplantı 9:30').time, '09:30');
    eq(parseQuick('Toplantı 9.30').time, '09:30');
    eq(parseQuick('Toplantı 23.05').time, '23:05');
});
test('geçersiz saat başlıkta kalır', () => {
    eq(parseQuick('Gelir 25:00 testi'), {title: 'Gelir 25:00 testi', time: '', tag: '', dayOffset: 0});
    eq(parseQuick('Oda 12:75').title, 'Oda 12:75');
});
test('saat ortada ve sonda olabilir', () => {
    eq(parseQuick('16:00 Rapor').title, 'Rapor');
    eq(parseQuick('Rapor 16:00 gönder').title, 'Rapor gönder');
});
test('etiket Türkçe harf ve rakam alır, küçük harfe çevrilir', () => {
    eq(parseQuick('Kitap #İŞ').tag, 'iş');
    eq(parseQuick('Kitap #Çalışma2').tag, 'çalışma2');
    eq(parseQuick('Kitap #ŞEKER').tag, 'şeker');
});
test('etiket başta ve ortada', () => {
    eq(parseQuick('#ev Çamaşır'), {title: 'Çamaşır', time: '', tag: 'ev', dayOffset: 0});
    eq(parseQuick('Çamaşır #ev yıka').title, 'Çamaşır yıka');
});
test('yarın büyük harfle ve Türkçe I/ı ile', () => {
    eq(parseQuick('Dişçi Yarın').dayOffset, 1);
    eq(parseQuick('Dişçi YARIN').dayOffset, 1);
});
test('yarın başka kelimenin parçasıysa dokunulmaz', () => {
    eq(parseQuick('Yarınlar kitabı'), {title: 'Yarınlar kitabı', time: '', tag: '', dayOffset: 0});
});
test('boş ve yalnız işaret girdisi reddedilir', () => {
    eq(parseQuick(''), null);
    eq(parseQuick('   '), null);
    eq(parseQuick('16:00'), null);
    eq(parseQuick('#iş yarın 10:00'), null);
    eq(parseQuick(null), null);
});
test('fazla boşluklar toparlanır', () => {
    eq(parseQuick('  Rapor    yaz   #iş  ').title, 'Rapor yaz');
});
test('yalnız ilk saat çıkarılır', () => {
    eq(parseQuick('Gece 10:00 11:00 arası'), {title: 'Gece 11:00 arası', time: '10:00', tag: '', dayOffset: 0});
});

test('tomorrow da yarın gibi çalışır (büyük harf dahil)', () => {
    eq(parseQuick('Report 16:00 #work tomorrow'), {title: 'Report', time: '16:00', tag: 'work', dayOffset: 1});
    eq(parseQuick('Call Tomorrow')?.dayOffset, 1);
    eq(parseQuick('tomorrowland')?.dayOffset, 0);
});

run('parse');
