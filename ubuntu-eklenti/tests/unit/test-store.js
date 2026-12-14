import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, eq, ok, run} from './harness.js';
import {Store} from '../../sidekick-ai@tekinaltun/lib/store.js';
import * as M from '../../sidekick-ai@tekinaltun/lib/model.js';
import {parseQuick} from '../../sidekick-ai@tekinaltun/lib/parse.js';

const root = GLib.dir_make_tmp('sidekick-ai-test-XXXXXX');
let n = 0;
// Gerçek ~/.local/share/gorev-not hiçbir testte okunmasın: özgün yol her zaman geçici klasörde.
const NOLEGACY = GLib.build_filenamev([root, 'yok', 'data.json']);
const fresh = () => new Store(GLib.build_filenamev([root, `s${n++}`, 'sidekick-ai']), {legacyPath: NOLEGACY});
const write = (store, text) => {
    GLib.mkdir_with_parents(store.dir, 0o700);
    GLib.file_set_contents(store.path, text);
};
const exists = p => Gio.File.new_for_path(p).query_exists(null);
const listDir = p => {
    const names = [];
    const en = Gio.File.new_for_path(p).enumerate_children('standard::name', 0, null);
    for (let i; (i = en.next_file(null));) names.push(i.get_name());
    return names.sort();
};
const read = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);

test('dosya yoksa boş veri, hata yok', () => {
    const s = fresh();
    const r = s.load();
    eq(r.recovered, false);
    eq(r.data, {version: 1, tasks: [], notes: [], settings: {theme: 'system', showMail: true, showCal: true, voiceReply: true, mailFilter: 'all', sizeLeft: 0, sizeRight: 0, listHeight: null, driveBackup: true}, importedLegacy: false});
    ok(!exists(s.path), 'yükleme dosya yaratmamalı');
});

test('kaydet ve yükle aynı veriyi verir', () => {
    const s = fresh();
    const d = M.emptyData();
    M.addTask(d, parseQuick('Rapor 16:00 #iş yarın'), new Date(2026, 11, 12, 9, 0));
    M.addNote(d, 'Not başlığı ğüşiöç', new Date(2026, 11, 12, 9, 0));
    s.save(d);
    const r = s.load();
    eq(r.recovered, false);
    eq(r.data, d);
});

test('üst üste kaydetme son hali bırakır, geçici dosya kalmaz', () => {
    const s = fresh();
    const d = M.emptyData();
    s.save(d);
    M.addTask(d, parseQuick('B'), new Date(2026, 11, 12, 9, 0));
    s.save(d);
    eq(s.load().data.tasks.length, 1);
    const names = [];
    const en = Gio.File.new_for_path(s.dir).enumerate_children('standard::name', 0, null);
    for (let i; (i = en.next_file(null));) names.push(i.get_name());
    // İkinci kayıt günlük yedeği (backups/) açar; geçici dosya kalmamalı.
    eq(names.sort(), ['backups', 'data.json']);
    eq(listDir(`${s.dir}/backups`).length, 1);
});

test('bozuk JSON data.json.bozuk olarak saklanır, boş başlanır, üzerine yazılmaz', () => {
    const s = fresh();
    write(s, '{"tasks": [ bozuk');
    const r = s.load();
    eq(r.recovered, true);
    eq(r.data.tasks.length, 0);
    ok(!exists(s.path), 'bozuk dosya yerinde kalmamalı');
    eq(read(`${s.path}.bozuk`), '{"tasks": [ bozuk');
    // sonraki kayıt bozuk kopyayı etkilemez
    s.save(r.data);
    eq(read(`${s.path}.bozuk`), '{"tasks": [ bozuk');
    eq(s.load().recovered, false);
});

test('yapısı yanlış JSON da bozuk sayılır; ikinci bozuk dosya öncekini ezmez', () => {
    const s = fresh();
    write(s, '[1,2,3]');
    eq(s.load().recovered, true);
    write(s, '{"tasks": 5}');
    eq(s.load().recovered, true);
    eq(read(`${s.path}.bozuk`), '[1,2,3]');
    eq(read(`${s.path}.bozuk.1`), '{"tasks": 5}');
});

test('geçersiz kayıtlar elenir ama dosya bozuk sayılmaz', () => {
    const s = fresh();
    write(s, JSON.stringify({version: 1, tasks: [{id: 'a'}], notes: []}));
    const r = s.load();
    eq(r.recovered, false);
    eq(r.data.tasks.length, 0);
});

test('ayarlar kaydedilir ve geri yüklenir; ayarsız eski dosya varsayılanla açılır', () => {
    const s = fresh();
    const d = M.emptyData();
    d.settings.theme = 'dark';
    d.settings.showMail = false;
    s.save(d);
    eq(s.load().data.settings, {theme: 'dark', showMail: false, showCal: true, voiceReply: true, mailFilter: 'all', sizeLeft: 0, sizeRight: 0, listHeight: null, driveBackup: true});
    write(s, JSON.stringify({version: 1, tasks: [], notes: []}));
    const r = s.load();
    eq(r.recovered, false);
    eq(r.data.settings.theme, 'system');
});

// ---- bilinmeyen alanlar, sürümler, yedekler -----------------------------------------------
const NOW = new Date(2026, 11, 12, 10, 15, 30);
const freshWith = opts => new Store(GLib.build_filenamev([root, `s${n++}`, 'sidekick-ai']), {legacyPath: NOLEGACY, ...opts});
const TASK = {id: 't1', title: 'A', date: '2026-12-12'};
const bak = s => `${s.dir}/backups`;

test('bilinmeyen alanlar dört düzeyde yükle-kaydet-yükle turunu aynen geçer', () => {
    const s = fresh();
    const doc = {
        version: 1, futureTop: {a: [1, 2]},
        settings: {theme: 'dark', futureSetting: 'x'},
        tasks: [{...TASK, futureTask: {k: 1}}],
        notes: [{id: 'n1', body: '# N', updatedAt: '2026-12-12T09:00:00.000Z', futureNote: [true]}],
    };
    write(s, JSON.stringify(doc));
    const d = s.load().data;
    s.save(d);
    const out = JSON.parse(read(s.path));
    eq(out.futureTop, {a: [1, 2]});
    eq(out.settings.futureSetting, 'x');
    eq(out.tasks[0].futureTask, {k: 1});
    eq(out.notes[0].futureNote, [true]);
    // ikinci tur aynı veriyi verir
    eq(s.load().data, d);
    // bilinen alanlar eskisi gibi doğrulanır
    write(s, JSON.stringify({tasks: [{...TASK, time: 'saçma', extra: 1}], notes: [], settings: {theme: 'mor', x: 1}}));
    const e = s.load().data;
    eq([e.tasks[0].time, e.tasks[0].extra, e.settings.theme, e.settings.x, e.version], ['', 1, 'system', 1, 1]);
});

test('yeni sürümden dosya: bozuk sayılmaz, salt okunur, kayıt denemelerinden sonra bayt bayt aynı', () => {
    const s = fresh();
    const text = JSON.stringify({version: 2, tasks: [TASK], notes: [], settings: {}, shiny: 1}, null, 3);
    write(s, text);
    const r = s.load();
    eq([r.recovered, r.readOnly, r.data.tasks.length], [false, 'newer', 1]);
    M.addTask(r.data, parseQuick('B'), NOW);
    eq(s.save(r.data), false);
    eq(s.save(r.data), false);
    eq(read(s.path), text);
    eq(listDir(s.dir), ['data.json']);
    // yapısı tanınmayan yeni dosya da bozuk sayılmaz
    const bad = JSON.stringify({version: 9, tasks: {x: 1}});
    write(s, bad);
    const r2 = s.load();
    eq([r2.recovered, r2.readOnly, r2.data.tasks.length], [false, 'newer', 0]);
    eq(read(s.path), bad);
    eq(listDir(s.dir), ['data.json']);
});

const rawV1 = JSON.stringify({tasks: [{...TASK, title: 'x'}], notes: [], settings: {}, keep: 'me'});
const steps = {
    1: raw => { raw.tasks.forEach(t => { t.title += '-a'; }); return raw; },
    2: raw => { raw.tasks.forEach(t => { t.title += '-b'; }); raw.migrated = true; return raw; },
};

test('eski sürüm: adımlar sırayla çalışır, önce özgün baytların yedeği alınır, sürüm yükselir', () => {
    const s = freshWith({now: () => NOW, currentVersion: 3, migrations: steps});
    write(s, rawV1);
    const r = s.load();
    eq([r.recovered, r.readOnly], [false, null]);
    eq([r.data.version, r.data.tasks[0].title, r.data.migrated, r.data.keep], [3, 'x-a-b', true, 'me']);
    eq(listDir(bak(s)), ['data-v1-20261212-101530.json']);
    eq(read(`${bak(s)}/data-v1-20261212-101530.json`), rawV1);
    eq(read(s.path), rawV1, 'yükleme dosyaya yazmamalı');
    s.save(r.data);
    eq(JSON.parse(read(s.path)).version, 3);
    // v2 dosyası yalnızca ikinci adımı çalıştırır
    const s2 = freshWith({now: () => NOW, currentVersion: 3, migrations: steps});
    write(s2, JSON.stringify({version: 2, tasks: [{...TASK, title: 'y'}], notes: []}));
    eq(s2.load().data.tasks[0].title, 'y-b');
    ok(listDir(bak(s2))[0].startsWith('data-v2-'));
});

test('yükseltme adımı fırlatırsa dosya olduğu gibi kalır, salt okunur açılır', () => {
    const boom = {1: () => { throw new Error('boom'); }};
    for (const migrations of [boom, {}]) {   // ikincisi: adım eksik
        const s = freshWith({now: () => NOW, currentVersion: 2, migrations});
        write(s, rawV1);
        const r = s.load();
        eq([r.recovered, r.readOnly, r.data.tasks[0].title], [false, 'migration', 'x']);
        eq(s.save(r.data), false);
        eq(read(s.path), rawV1);
        ok(!exists(`${s.path}.bozuk`));
    }
});

test('yükseltme öncesi yedek yazılamazsa yükseltilmez, dosya olduğu gibi kalır', () => {
    const s = freshWith({now: () => NOW, currentVersion: 2, migrations: {1: raw => raw}});
    write(s, rawV1);
    GLib.file_set_contents(`${s.dir}/backups`, 'dosya');
    const r = s.load();
    eq(r.readOnly, 'migration');
    s.save(r.data);
    eq(read(s.path), rawV1);
});

test('günlük yedek: günün ilk kaydı diskteki önceki hali yedekler, aynı gün ikincisi yedeklemez, ertesi gün yine alır', () => {
    let now = NOW;
    const s = freshWith({now: () => now});
    const d = M.emptyData();
    s.save(d);                                   // dosya henüz yok: yedek yok
    ok(!exists(bak(s)), 'ilk kayıtta yedek olmamalı');
    const first = read(s.path);
    M.addTask(d, parseQuick('B'), NOW);
    s.save(d);
    eq(listDir(bak(s)), ['data-2026-12-12.json']);
    eq(read(`${bak(s)}/data-2026-12-12.json`), first);
    const second = read(s.path);
    M.addTask(d, parseQuick('C'), NOW);
    s.save(d);
    eq(read(`${bak(s)}/data-2026-12-12.json`), first, 'aynı gün ikinci kayıt yedeği ezmemeli');
    const third = read(s.path);
    ok(second !== third);
    now = new Date(2026, 11, 13, 0, 5, 0);
    s.save(d);
    eq(listDir(bak(s)), ['data-2026-12-12.json', 'data-2026-12-13.json']);
    eq(read(`${bak(s)}/data-2026-12-13.json`), third);
});

test('yedek saklama: en yeni 14 günlük kalır; data-v* ve *-before-cleanup* silinmez', () => {
    const s = freshWith({now: () => NOW});
    GLib.mkdir_with_parents(bak(s), 0o700);
    const days = [];
    for (let i = 1; i <= 20; i++) days.push(`data-2026-11-${String(i).padStart(2, '0')}.json`);
    const keepers = ['data-v1-20250101-000000.json', 'data-20250101-000000-before-cleanup.json', 'baska.txt'];
    for (const f of [...days, ...keepers]) GLib.file_set_contents(`${bak(s)}/${f}`, 'x');
    write(s, JSON.stringify({tasks: [], notes: []}));
    s.save(M.emptyData());
    const left = listDir(bak(s));
    const daily = left.filter(f => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(f));
    eq(daily.length, 14);
    eq(daily[daily.length - 1], 'data-2026-12-12.json');
    eq(daily[0], 'data-2026-11-08.json');        // 20 eski + bugün = 21; en eski 7 gitti
    for (const k of keepers) ok(left.includes(k), `silindi: ${k}`);
});

test('yedek hatası kaydı engellemez', () => {
    const s = freshWith({now: () => NOW});
    GLib.mkdir_with_parents(s.dir, 0o700);
    GLib.file_set_contents(`${s.dir}/backups`, 'klasör değil');
    const d = M.emptyData();
    s.save(d);
    M.addTask(d, parseQuick('B'), NOW);
    s.save(d);
    eq(s.load().data.tasks.length, 1);
    eq(read(`${s.dir}/backups`), 'klasör değil');
});

test('elenen geçersiz kayıt: ilk kayıttan önce özgün baytlarla before-cleanup yedeği alınır, bir kez', () => {
    const s = freshWith({now: () => NOW});
    const text = JSON.stringify({version: 1, tasks: [TASK, {id: 'bad'}, 5], notes: [{id: 'n'}], settings: {}});
    write(s, text);
    const r = s.load();
    eq(r.data.tasks.length, 1);
    ok(!exists(bak(s)), 'yükleme yedek yazmamalı');
    s.save(r.data);
    const f = 'data-20261212-101530-before-cleanup.json';
    eq(listDir(bak(s)).includes(f), true);
    eq(read(`${bak(s)}/${f}`), text);
    // sonraki kayıt ikinci bir temizlik yedeği açmaz
    s.save(r.data);
    eq(listDir(bak(s)).filter(x => x.includes('before-cleanup')), [f]);
    // geçersiz kayıt yoksa temizlik yedeği de yok
    const c = freshWith({now: () => NOW});
    write(c, JSON.stringify({tasks: [TASK], notes: []}));
    c.save(c.load().data);
    eq(listDir(bak(c)).filter(x => x.includes('before-cleanup')), []);
});

test('alt görevler kaydet-yükle turunda aynen korunur; geçersiz alt görev temizlik yedeği tetikler', () => {
    const s = freshWith({now: () => NOW});
    const d = M.emptyData();
    const t = M.addTask(d, parseQuick('Üst 16:00'), NOW);
    M.addSubtask(d, t.id, 'Birinci ğüş');
    M.addSubtask(d, t.id, 'İkinci');
    M.toggleSubtask(d, t.id, 's2');
    s.save(d);
    const back = s.load().data;
    eq(back, d);
    eq(back.tasks[0].subtasks, [{id: 's1', title: 'Birinci ğüş', done: false}, {id: 's2', title: 'İkinci', done: true}]);
    // yalnızca alt görev geçersiz: ilk kayıttan önce özgün baytlarla yedek
    const c = freshWith({now: () => NOW});
    const text = JSON.stringify({version: 1, tasks: [{...TASK, subtasks: [{id: 's1', title: 'iyi'}, {id: 's2', title: ''}]}], notes: []});
    write(c, text);
    const r = c.load();
    eq(r.data.tasks[0].subtasks, [{id: 's1', title: 'iyi', done: false}]);
    c.save(r.data);
    const f = 'data-20261212-101530-before-cleanup.json';
    eq(read(`${bak(c)}/${f}`), text);
});

test('bozuk dosya davranışı aynı: .bozuk, boş başlangıç, salt okunur değil, yedek klasörü açılmaz', () => {
    const s = freshWith({now: () => NOW});
    write(s, '{bozuk');
    const r = s.load();
    eq([r.recovered, r.readOnly, r.data.tasks.length], [true, null, 0]);
    eq(read(`${s.path}.bozuk`), '{bozuk');
    ok(!exists(bak(s)));
    eq(s.save(r.data), true);
});

test('CURRENT_VERSION 1; sürümsüz dosya 1 sayılır ve taşınmadan açılır', () => {
    eq(M.CURRENT_VERSION, 1);
    const s = fresh();
    write(s, JSON.stringify({tasks: [], notes: []}));
    const r = s.load();
    eq([r.readOnly, r.data.version], [null, 1]);
    ok(!exists(bak(s)));
});

// ---- özgün Sidekick verisini içe aktarma ---------------------------------------------------
const legacyDoc = (extra = {}) => ({
    version: 1,
    settings: {theme: 'dark', showMail: false},
    tasks: [{...TASK, id: 't1', title: 'L1', legacyKeep: 1}, {...TASK, id: 't2', title: 'L2'}],
    notes: [{id: 'n1', body: '# LN', updatedAt: '2026-12-01T00:00:00.000Z'}],
    ...extra,
});
const mkLegacy = text => {
    const dir = GLib.build_filenamev([root, `leg${n++}`, 'gorev-not']);
    GLib.mkdir_with_parents(dir, 0o700);
    const path = `${dir}/data.json`;
    if (text !== null) GLib.file_set_contents(path, typeof text === 'string' ? text : JSON.stringify(text, null, 2));
    return {dir, path};
};
const mkApp = (legacy, opts = {}) => freshWith({legacyPath: legacy.path, ...opts});
// açılış sırası: yükle, içe aktar
const boot = s => {
    const r = s.load();
    const imported = r.readOnly ? null : s.importLegacy(r.data, r.existed);
    return {r, imported};
};
const fileOk = (s, text) => eq(read(s.path), text);

test('içe aktarma: görevler ve notlar gelir, işaret konur, ayarlar da gelir (dosya yoktu), özgün dosya bayt bayt aynı', () => {
    const leg = mkLegacy(legacyDoc());
    const legBytes = read(leg.path);
    const s = mkApp(leg);
    const {r, imported} = boot(s);
    eq(imported, {tasks: 2, notes: 1});
    eq(r.data.tasks.map(t => t.title), ['L1', 'L2']);
    eq(r.data.importedLegacy, true);
    eq(r.data.settings.theme, 'dark');
    eq(r.data.settings.showMail, false);
    // diske yazıldı; bilinmeyen alan korundu
    const out = JSON.parse(read(s.path));
    eq([out.importedLegacy, out.tasks.length, out.notes.length, out.tasks[0].legacyKeep, out.settings.theme], [true, 2, 1, 1, 'dark']);
    // özgün dosya ve klasörü hiç değişmedi
    eq(read(leg.path), legBytes);
    eq(listDir(leg.dir), ['data.json']);
    // yeniden başlatma: ikinci içe aktarma yok
    const again = boot(new Store(s.dir, {legacyPath: leg.path}));
    eq(again.imported, null);
});

test('içe aktarma: özgün verideki alt görevler (ve bilinmeyen alanları) korunur; özgün dosya değişmez', () => {
    const subs = [{id: 's1', title: 'Alt bir', done: true, keep: 7}, {id: 's2', title: 'Alt iki', done: false}];
    const leg = mkLegacy(legacyDoc({tasks: [{...TASK, id: 't1', title: 'L1', subtasks: subs}, {...TASK, id: 't2', title: 'L2'}]}));
    const legBytes = read(leg.path);
    const s = mkApp(leg);
    const {r, imported} = boot(s);
    eq(imported, {tasks: 2, notes: 1});
    eq(r.data.tasks[0].subtasks, subs);
    eq(r.data.tasks[1].subtasks, []);
    eq(JSON.parse(read(s.path)).tasks[0].subtasks, subs, 'diske yazılan');
    eq(read(leg.path), legBytes);
});

test('içe aktarma: bu uygulamanın veri dosyası vardıysa kendi ayarları kalır', () => {
    const leg = mkLegacy(legacyDoc());
    const s = mkApp(leg);
    write(s, JSON.stringify({version: 1, tasks: [], notes: [], settings: {theme: 'light'}}));
    const {r, imported} = boot(s);
    eq(imported, {tasks: 2, notes: 1});
    eq([r.data.settings.theme, r.data.settings.showMail], ['light', true]);
    eq(JSON.parse(read(s.path)).settings.theme, 'light');
});

test('içe aktarma yok: bu uygulamada görev ya da not varsa, ya da işaret varsa', () => {
    const leg = mkLegacy(legacyDoc());
    const legBytes = read(leg.path);
    for (const own of [
        {tasks: [TASK], notes: []},
        {tasks: [], notes: [{id: 'n', body: 'b'}]},
        {tasks: [], notes: [], importedLegacy: true},
    ]) {
        const s = mkApp(leg);
        const text = JSON.stringify({version: 1, settings: {}, ...own});
        write(s, text);
        const {r, imported} = boot(s);
        eq(imported, null);
        eq(r.data.tasks.length + r.data.notes.length, own.tasks.length + own.notes.length);
        fileOk(s, text);
    }
    eq(read(leg.path), legBytes);
});

test('kullanıcı listeyi boşaltınca işaret ikinci içe aktarmayı engeller', () => {
    const leg = mkLegacy(legacyDoc());
    const s = mkApp(leg);
    const {r} = boot(s);
    r.data.tasks.length = 0;
    r.data.notes.length = 0;
    s.save(r.data);
    const s2 = new Store(s.dir, {legacyPath: leg.path});
    const again = boot(s2);
    eq(again.imported, null);
    eq([again.r.data.tasks.length, again.r.data.notes.length, again.r.data.importedLegacy], [0, 0, true]);
});

test('içe aktarma yok, bildirim yok, işaret yok: özgün dosya yok / boş / bozuk / yeni sürüm / yapısı yanlış', () => {
    const cases = {
        'yok': null,
        'boş liste': legacyDoc({tasks: [], notes: []}),
        'yalnız geçersiz kayıtlar': legacyDoc({tasks: [{id: 'x'}], notes: [{}]}),
        'bozuk': '{bozuk',
        'yapı': '[1,2]',
        'yeni sürüm': legacyDoc({version: 2}),
    };
    for (const [name, text] of Object.entries(cases)) {
        const leg = mkLegacy(text);
        const before = text === null ? null : read(leg.path);
        const s = mkApp(leg);
        const {r, imported} = boot(s);
        eq(imported, null, name);
        eq([r.data.tasks.length, r.data.importedLegacy], [0, false], name);
        ok(!exists(s.path), `${name}: dosya yaratılmamalı`);
        eq(listDir(leg.dir), before === null ? [] : ['data.json'], `${name}: özgün klasör değişti`);
        if (before !== null) eq(read(leg.path), before, name);
    }
});

test('içe aktarma özgün dosyayı aynı doğrulama ve yükseltmeden geçirir; özgün klasörüne yedek yazılmaz', () => {
    const doc = legacyDoc({tasks: [{...TASK, id: 't1', title: 'L1', time: 'saçma'}, {id: 'bad'}]});
    const leg = mkLegacy(doc);
    const legBytes = read(leg.path);
    const s = mkApp(leg, {currentVersion: 2, migrations: {1: raw => { raw.tasks.forEach(t => { t.title += '!'; }); return raw; }}});
    const {r, imported} = boot(s);
    eq(imported, {tasks: 1, notes: 1});
    eq([r.data.tasks[0].title, r.data.tasks[0].time, r.data.version], ['L1!', '', 2]);
    eq(JSON.parse(read(s.path)).version, 2);
    eq(read(leg.path), legBytes);
    eq(listDir(leg.dir), ['data.json']);
});

test('içe aktarma: salt okunur oturumda yapılmaz; kayıt başarısızsa veri değişmez', () => {
    const leg = mkLegacy(legacyDoc());
    const s = mkApp(leg);
    const text = JSON.stringify({version: 9, tasks: [], notes: []});
    write(s, text);
    eq(boot(s).imported, null);
    fileOk(s, text);
    // veri klasörü yaratılamaz: ebeveyn düz dosya
    const base = GLib.build_filenamev([root, `blk${n++}`]);
    GLib.file_set_contents(base, 'x');
    const s2 = new Store(`${base}/sidekick-ai`, {legacyPath: leg.path});
    const d = M.emptyData();
    eq(s2.importLegacy(d, false), null);
    eq([d.tasks.length, d.importedLegacy], [0, false]);
});

test('importedLegacy: varsayılan false, yalnızca true değeri geçerli, alan korunur', () => {
    eq(M.emptyData().importedLegacy, false);
    eq(M.sanitize({tasks: [], notes: []}).importedLegacy, false);
    eq(M.sanitize({tasks: [], notes: [], importedLegacy: 'evet'}).importedLegacy, false);
    eq(M.sanitize({tasks: [], notes: [], importedLegacy: true}).importedLegacy, true);
});

run('store', () => GLib.spawn_command_line_sync(`rm -rf ${root}`));
