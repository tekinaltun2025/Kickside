import {test, eq, ok, run} from './harness.js';
import * as M from '../../sidekick-ai@tekinaltun/lib/model.js';
import {parseQuick} from '../../sidekick-ai@tekinaltun/lib/parse.js';

const NOW = new Date(2026, 11, 12, 11, 40); // 12 Aralık 2026 Cumartesi 11:40
const at = (d, h, m) => new Date(2026, 11, d, h, m);
const add = (data, text, now = NOW) => M.addTask(data, parseQuick(text), now);

function sample() {
    const d = M.emptyData();
    add(d, 'Elektrik faturası 18:00 #ev').date = '2026-12-11';
    add(d, 'Sunum 14:00 #iş');
    const done = add(d, 'Notlar 09:30 #iş');
    add(d, 'Rapor 17:30 #iş');
    add(d, 'Kütüphane #ev');
    add(d, 'Kitaplık fiyatı #proje yarın');
    add(d, 'Prova 10:00 #iş').date = '2026-12-14';
    M.toggleDone(d, done.id, NOW);
    return d;
}

test('görev ekleme gerçek tarih ve hatırlatma kurar', () => {
    const d = M.emptyData();
    const t = add(d, 'Rapor 16:00 #iş yarın');
    eq([t.title, t.date, t.time, t.tag, t.remind, t.done], ['Rapor', '2026-12-13', '16:00', 'iş', true, false]);
    const u = add(d, 'Saatsiz');
    eq([u.date, u.remind], ['2026-12-12', false]);
    ok(t.id !== u.id);
});

test('gruplama: Overdue, Today, Tomorrow, İngilizce tarih etiketi', () => {
    const v = M.buildView(sample(), NOW);
    eq(v.groups.map(g => g.label), ['Overdue', 'Today', 'Tomorrow', 'Monday, Dec 14']);
    eq(v.groups[0].late, true);
    eq(v.groups[1].tasks.map(t => t.title), ['Sunum', 'Rapor', 'Kütüphane']); // saatsiz en sonda
});

test('"Şimdi" çizgisi ilk ileri saatli bugünkü görevin önüne girer', () => {
    const v = M.buildView(sample(), NOW);
    const today = v.groups[1];
    eq(today.nowBefore, 0); // Sunum 14:00 > 11:40
    eq(v.nowLabel, '11:40');
    const later = M.buildView(sample(), at(12, 15, 0));
    eq(later.groups[1].nowBefore, 1); // Rapor 17:30 ilk ileri saat
    const late2 = M.buildView(sample(), at(12, 20, 0));
    eq(late2.groups[1].nowBefore, -1); // hepsi geçmiş: çizgi yok
    eq(v.groups.filter(g => g.label !== 'Today').map(g => g.nowBefore), [-1, -1, -1]);
});

test('arama sırasında çizgi yok; başlık, etiket ve #etiket eşleşir', () => {
    const d = sample();
    const byTitle = M.buildView(d, NOW, 'sunum');
    eq(byTitle.groups.length, 1);
    eq(byTitle.groups[0].nowBefore, -1);
    eq(M.buildView(d, NOW, '#iş').groups.flatMap(g => g.tasks.map(t => t.title)), ['Sunum', 'Rapor', 'Prova']);
    eq(M.buildView(d, NOW, 'İŞ').openCount, 3);
    eq(M.buildView(d, NOW, 'yok böyle').openCount, 0);
});

test('Türkçe küçük harf: I/ı ve İ/i', () => {
    const d = M.emptyData();
    add(d, 'IŞIK al');
    add(d, 'İstanbul bileti');
    eq(M.buildView(d, NOW, 'ışık').openCount, 1);
    eq(M.buildView(d, NOW, 'istanbul').openCount, 1);
    eq(M.buildView(d, NOW, 'IŞIK').openCount, 1);
});

test('gecikmiş görev sayaca girer, biten ve ilerideki girmez', () => {
    const d = sample();
    // gecikmiş(1) + bugün açık(Sunum, Rapor, Kütüphane)=4; Notlar bitti; yarın ve 14. hariç
    eq(M.dueCount(d, NOW), 4);
    eq(M.dueCount(d, at(13, 8, 0)), 5);
    eq(M.dueCount(M.emptyData(), NOW), 0);
});

test('tamamla/geri aç, doneAt', () => {
    const d = M.emptyData();
    const t = add(d, 'X');
    M.toggleDone(d, t.id, NOW);
    eq([t.done, t.doneAt], [true, NOW.toISOString()]);
    M.toggleDone(d, t.id, NOW);
    eq([t.done, t.doneAt], [false, null]);
});

test('Biten listesi en son bitenden başlar ve 20 ile sınırlı', () => {
    const d = M.emptyData();
    for (let i = 0; i < 25; i++) {
        const t = add(d, `G${i}`);
        M.toggleDone(d, t.id, new Date(2026, 11, 12, 8, i));
    }
    const v = M.buildView(d, NOW);
    eq(v.done.length, 20);
    eq(v.done[0].title, 'G24');
    eq(d.tasks.length, 25); // hiçbiri silinmedi
});

test('saat, gün, hatırlat değişiklikleri', () => {
    const d = M.emptyData();
    const t = add(d, 'A');
    eq(M.setTime(d, t.id, '9.05'), true);
    eq(t.time, '09:05');
    eq(M.toggleRemind(d, t.id).remind, true);
    eq(M.setTime(d, t.id, 'abc'), false); // geçersiz: değişmez
    eq(t.time, '09:05');
    M.setDay(d, t.id, 'tomorrow', NOW);
    eq(t.date, '2026-12-13');
    M.setDay(d, t.id, 'today', NOW);
    eq(t.date, '2026-12-12');
    eq(M.setTime(d, t.id, ''), true);
    eq([t.time, t.remind], ['', false]);
    eq(M.toggleRemind(d, t.id).remind, false); // saatsizde açılmaz
});

test('silme ve geri alma aynı yere koyar', () => {
    const d = sample();
    const before = d.tasks.map(t => t.id);
    const id = d.tasks[2].id;
    const rec = M.deleteTask(d, id);
    eq(d.tasks.length, before.length - 1);
    ok(!d.tasks.some(t => t.id === id));
    M.restoreTask(d, rec);
    eq(d.tasks.map(t => t.id), before);
    eq(M.deleteTask(d, 'yok'), null);
});

test('not: ekle, başlık, güncelle, sıra', () => {
    const d = M.emptyData();
    const a = M.addNote(d, 'Birinci', at(12, 9, 0));
    const b = M.addNote(d, 'İkinci', at(12, 10, 0));
    eq(M.visibleNotes(d).map(n => M.noteTitle(n)), ['İkinci', 'Birinci']);
    M.updateNote(d, a.id, '# Birinci\n\nsatır **x**', at(12, 11, 0));
    eq(M.visibleNotes(d).map(n => n.id), [a.id, b.id]); // güncellenen öne çıkar
    eq(M.noteTitle(a), 'Birinci');
    eq(M.noteLine(a), 'satır x');
    eq(M.noteTitle({body: ''}), 'Untitled note');
    eq(M.noteTitle({body: '## Alt başlık'}), 'Alt başlık');
});

test('not onay kutusu çevirme veriyi günceller', () => {
    const d = M.emptyData();
    const n = M.addNote(d, 'Liste', NOW);
    M.updateNote(d, n.id, '# Liste\n- [ ] a\n- [ ] b', NOW);
    M.toggleNoteCheckbox(d, n.id, 1, at(12, 12, 0));
    eq(n.body, '# Liste\n- [ ] a\n- [x] b');
    eq(n.updatedAt, at(12, 12, 0).toISOString());
});

test('not sil ve geri al', () => {
    const d = M.emptyData();
    const a = M.addNote(d, 'A', at(12, 9, 0));
    M.addNote(d, 'B', at(12, 10, 0));
    const idx = d.notes.indexOf(a);
    const rec = M.deleteNote(d, a.id);
    eq(d.notes.length, 1);
    M.restoreNote(d, rec);
    eq(d.notes.indexOf(a), idx);
    eq(d.notes.length, 2);
});

test('not araması gövdede, Türkçe küçük harfle', () => {
    const d = M.emptyData();
    M.addNote(d, 'IŞIK listesi', NOW);
    M.addNote(d, 'Başka', at(12, 12, 0));
    eq(M.visibleNotes(d, 'ışık').length, 1);
    eq(M.visibleNotes(d, '').length, 2);
});

// ---- hatırlatmalar ---------------------------------------------------------
function remindData(time = '14:00') {
    const d = M.emptyData();
    const t = add(d, `Toplantı ${time}`);
    return {d, t};
}

test('hatırlatma bitişten 10 dk önce tetiklenir', () => {
    const {d} = remindData('14:00');
    eq(M.dueReminders(d, at(12, 13, 49)).length, 0);
    eq(M.dueReminders(d, at(12, 13, 50)).length, 1);
    eq(M.dueReminders(d, at(12, 14, 30)).length, 1);
});

test('hatırlatma kapalı, bitmiş ya da saatsizse tetiklenmez', () => {
    const {d, t} = remindData('14:00');
    t.remind = false;
    eq(M.dueReminders(d, at(12, 15, 0)).length, 0);
    t.remind = true;
    t.done = true;
    eq(M.dueReminders(d, at(12, 15, 0)).length, 0);
    const d2 = M.emptyData();
    add(d2, 'Saatsiz');
    eq(M.dueReminders(d2, at(12, 15, 0)).length, 0);
});

test('bir bitiş için yalnız bir kez (yeniden başlatmadan sonra da)', () => {
    const {d, t} = remindData('14:00');
    M.markNotified(d, t.id);
    eq(t.notifiedFor, '2026-12-12T14:00');
    eq(M.dueReminders(d, at(12, 13, 55)).length, 0);
    const reloaded = JSON.parse(JSON.stringify(d)); // kayıt/yükleme benzetimi
    eq(M.dueReminders(reloaded, at(12, 14, 5)).length, 0);
});

test('saat değişirse yeni bitiş için yeniden kurulur', () => {
    const {d, t} = remindData('14:00');
    M.markNotified(d, t.id);
    M.setTime(d, t.id, '16:00');
    eq(M.dueReminders(d, at(12, 15, 0)).length, 0);
    eq(M.dueReminders(d, at(12, 15, 50)).length, 1);
});

test('açıkken kaçırılan hatırlatma girişte hemen gelir', () => {
    const {d} = remindData('09:00');
    eq(M.dueReminders(d, at(12, 11, 40)).length, 1); // bitiş geçmişte, hiç bildirilmedi
    const d2 = M.emptyData();
    add(d2, 'Dün 08:00').date = '2026-12-10';
    eq(M.dueReminders(d2, NOW).length, 1);
});

test('ertele: saat +10 dk, yeniden kurulur, bildirim bitişte tekrar gelir', () => {
    const {d, t} = remindData('14:00');
    M.markNotified(d, t.id); // 13:50'de bildirildi
    M.snooze(d, t.id, at(12, 13, 50));
    eq(t.time, '14:10');
    eq(t.notifiedFor, '2026-12-12T14:00'); // eski bitiş
    eq(M.dueReminders(d, at(12, 13, 59)).length, 0);
    eq(M.dueReminders(d, at(12, 14, 0)).length, 1);
    M.markNotified(d, t.id);
    eq(M.dueReminders(d, at(12, 14, 5)).length, 0);
});

test('geç ertelemede bildirim tikte yinelenmez', () => {
    const {d, t} = remindData('14:00');
    M.markNotified(d, t.id);
    M.snooze(d, t.id, at(12, 14, 30)); // bitişten 30 dk sonra ertelendi
    eq(M.dueReminders(d, at(12, 14, 30)).length, 0);
    eq(M.dueReminders(d, at(12, 14, 39)).length, 0);
    eq(M.dueReminders(d, at(12, 14, 40)).length, 1);
    eq(t.time, '14:50');
});

test('ertele gece yarısını aşarsa tarih ilerler', () => {
    const d = M.emptyData();
    const t = add(d, 'Geç 23:55');
    M.markNotified(d, t.id);
    M.snooze(d, t.id, at(12, 23, 45));
    eq([t.date, t.time], ['2026-12-13', '00:05']);
});

test('doğrulama: bozuk yapı reddedilir, geçersiz kayıtlar atılır', () => {
    eq(M.sanitize(null), null);
    eq(M.sanitize([]), null);
    eq(M.sanitize({tasks: {}, notes: []}), null);
    const s = M.sanitize({tasks: [{id: 'x', title: 'a', date: 'saçma'}, {id: 't1', title: 'ok', date: '2026-12-12', time: '9:05'}], notes: [{}, {id: 'n1', body: 'b'}]});
    eq(s.tasks.length, 1);
    eq(s.tasks[0].time, '09:05');
    eq(s.notes.length, 1);
});

// ---- alt görevler ----------------------------------------------------------
test('alt görev: ekle, işaretle; üst görev ve rozet etkilenmez', () => {
    const d = M.emptyData();
    const t = add(d, 'Üst');
    const a = M.addSubtask(d, t.id, '  Birinci ');
    const b = M.addSubtask(d, t.id, 'İkinci');
    eq([a.id, b.id, a.title, a.done], ['s1', 's2', 'Birinci', false]);
    eq(M.addSubtask(d, t.id, '   '), null);
    eq(M.addSubtask(d, 'yok', 'x'), null);
    M.toggleSubtask(d, t.id, a.id);
    M.toggleSubtask(d, t.id, b.id);
    eq(t.subtasks.map(s => s.done), [true, true]);
    eq(t.done, false, 'hepsi bitince üst görev kendiliğinden bitmez');
    eq(M.dueCount(d, NOW), 1);
    M.toggleDone(d, t.id, NOW);
    eq(t.subtasks.map(s => s.done), [true, true], 'üst görev alt görevleri değiştirmez');
    M.toggleSubtask(d, t.id, a.id);
    eq(t.subtasks[0].done, false);
    eq(M.toggleSubtask(d, t.id, 'zz'), null);
});

test('alt görev: sil ve geri al aynı sıraya döner; kimlik çakışırsa yenilenir', () => {
    const d = M.emptyData();
    const t = add(d, 'Üst');
    for (const x of ['A', 'B', 'C']) M.addSubtask(d, t.id, x);
    const rec = M.deleteSubtask(d, t.id, 's2');
    eq(t.subtasks.map(s => s.title), ['A', 'C']);
    eq([rec.taskId, rec.index, rec.item.title], [t.id, 1, 'B']);
    ok(M.restoreSubtask(d, rec));
    eq(t.subtasks.map(s => s.title), ['A', 'B', 'C']);
    eq(M.deleteSubtask(d, t.id, 'zz'), null);
    // son öğeyi sil, yenisini ekle (aynı kimlik verilir), sonra geri al
    const last = M.deleteSubtask(d, t.id, 's3');
    M.addSubtask(d, t.id, 'D');
    M.restoreSubtask(d, last);
    eq(t.subtasks.map(s => s.title), ['A', 'B', 'C', 'D']);
    eq(new Set(t.subtasks.map(s => s.id)).size, 4, 'kimlikler benzersiz');
    // üst görev yoksa geri koyulamaz
    const r2 = M.deleteSubtask(d, t.id, 's1');
    M.deleteTask(d, t.id);
    eq(M.restoreSubtask(d, r2), false);
});

test('üst görev sil + geri al alt görevleri korur', () => {
    const d = M.emptyData();
    const t = add(d, 'Üst');
    M.addSubtask(d, t.id, 'A');
    M.addSubtask(d, t.id, 'B');
    M.toggleSubtask(d, t.id, 's1');
    const rec = M.deleteTask(d, t.id);
    eq(d.tasks.length, 0);
    M.restoreTask(d, rec);
    eq(d.tasks[0].subtasks, [{id: 's1', title: 'A', done: true}, {id: 's2', title: 'B', done: false}]);
});

test('matchTask: alt görev başlığı üst görevi eşleştirir; buildView bulur', () => {
    const d = M.emptyData();
    const t = add(d, 'Taşınma');
    add(d, 'Başka');
    M.addSubtask(d, t.id, 'Koliler İÇİN bant al');
    ok(M.matchTask(t, 'bant'));
    ok(M.matchTask(t, 'için'));
    ok(!M.matchTask(t, 'yok'));
    eq(M.buildView(d, NOW, 'koliler').groups[0].tasks.map(x => x.title), ['Taşınma']);
});

test('cleanTask: subtasks dizi değilse [], geçersiz öğe düşer ve sayıma girer, bilinmeyen alan korunur', () => {
    const base = {id: 't1', title: 'a', date: '2026-12-12'};
    for (const bad of [undefined, null, 'x', 5, {}])
        eq(M.sanitize({tasks: [{...base, subtasks: bad}], notes: []}).tasks[0].subtasks, []);
    const r = M.sanitizeReport({tasks: [{...base, subtasks: [
        {id: 's1', title: 'iyi', done: 1, gelecek: {x: 1}},
        {id: 's2', title: ''}, {id: 's3', title: '   '}, {id: 5, title: 'x'}, {title: 'idsiz'}, null, 'metin', 7, {id: 's9', title: 9},
        {id: 's4', title: 'iki', done: false},
    ]}, {id: 't2', title: 'b', date: '2026-12-12'}, {id: 'bad'}], notes: [{}]});
    eq(r.data.tasks[0].subtasks, [{id: 's1', title: 'iyi', done: true, gelecek: {x: 1}}, {id: 's4', title: 'iki', done: false}]);
    eq(r.data.tasks[1].subtasks, []);
    eq(r.dropped, 8 + 1 + 1, 'düşen alt görev + görev + not');
});

test('addTask yeni görevde boş subtasks üretir', () => {
    eq(add(M.emptyData(), 'X').subtasks, []);
});

test('görev adı düzenleme: kırpar, olduğu gibi yazar; boş, yalnızca boşluk ve bilinmeyen kimlik reddedilir', () => {
    const d = M.emptyData();
    const t = add(d, 'Eski ad 10:00 #iş');
    ok(M.setTitle(d, t.id, '  Yeni ad 16:00 #ev yarın  '));
    eq([t.title, t.time, t.tag, t.date], ['Yeni ad 16:00 #ev yarın', '10:00', 'iş', '2026-12-12'], 'parseQuick çalışmamalı');
    for (const bad of ['', '   ', null, undefined]) {
        eq(M.setTitle(d, t.id, bad), false);
        eq(t.title, 'Yeni ad 16:00 #ev yarın', 'reddedilen ad değişiklik yapmamalı');
    }
    eq(M.setTitle(d, 'yok', 'x'), false);
});

test('etiket düzenleme: baştaki # atılır, küçük harf, boş etiketi siler, geçersiz reddedilir', () => {
    const d = M.emptyData();
    const t = add(d, 'Görev #iş');
    ok(M.setTag(d, t.id, ' #ÇALIŞMA '));
    eq(t.tag, 'çalışma');
    ok(M.setTag(d, t.id, '##Ev2 diğer'));
    eq(t.tag, 'ev2', 'ilk sözcük, parse.js kuralı');
    eq(M.setTag(d, t.id, '!!!'), false);
    eq(M.setTag(d, 'yok', 'x'), false);
    eq(t.tag, 'ev2', 'reddedilen etiket değişiklik yapmamalı');
    ok(M.setTag(d, t.id, '  # '));
    eq(t.tag, '', 'boş etiket siler');
    ok(M.setTag(d, t.id, ''));
    eq(t.tag, '');
});

test('alt görev adı düzenleme: kırpar; boş ve bilinmeyen kimlik reddedilir', () => {
    const d = M.emptyData();
    const t = add(d, 'Üst');
    const a = M.addSubtask(d, t.id, 'Birinci');
    ok(M.setSubtaskTitle(d, t.id, a.id, '  Yeni #ev 10:00 '));
    eq(a.title, 'Yeni #ev 10:00');
    eq(M.setSubtaskTitle(d, t.id, a.id, '  '), false);
    eq(M.setSubtaskTitle(d, t.id, 'zz', 'x'), false);
    eq(M.setSubtaskTitle(d, 'yok', a.id, 'x'), false);
    eq(a.title, 'Yeni #ev 10:00');
});

test('düzenleme tanınmayan alanları ve diğer alanları korur', () => {
    const raw = {tasks: [{id: 't1', title: 'a', date: '2026-12-12', time: '09:00', tag: 'iş', remind: true, gelecek: {x: 1},
        subtasks: [{id: 's1', title: 'b', done: true, not: 'n'}]}], notes: []};
    const d = M.sanitize(raw);
    M.setTitle(d, 't1', 'a2');
    M.setTag(d, 't1', '#yeni');
    M.setSubtaskTitle(d, 't1', 's1', 'b2');
    eq(d.tasks[0], {id: 't1', title: 'a2', date: '2026-12-12', time: '09:00', tag: 'yeni', remind: true, done: false, doneAt: null,
        notifiedFor: '', subtasks: [{id: 's1', title: 'b2', done: true, not: 'n'}], gelecek: {x: 1}});
});

run('model');
