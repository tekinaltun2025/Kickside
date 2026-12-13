import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, eq, ok, run} from './harness.js';
import {Store} from '../../sidekick-ai@tekinaltun/lib/store.js';
import * as M from '../../sidekick-ai@tekinaltun/lib/model.js';
import {parseQuick} from '../../sidekick-ai@tekinaltun/lib/parse.js';

const root = GLib.dir_make_tmp('sidekick-ai-test-XXXXXX');
let n = 0;
const fresh = () => new Store(GLib.build_filenamev([root, `s${n++}`, 'sidekick-ai']));
const write = (store, text) => {
    GLib.mkdir_with_parents(store.dir, 0o700);
    GLib.file_set_contents(store.path, text);
};
const exists = p => Gio.File.new_for_path(p).query_exists(null);
const read = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);

test('dosya yoksa boş veri, hata yok', () => {
    const s = fresh();
    const r = s.load();
    eq(r.recovered, false);
    eq(r.data, {version: 1, tasks: [], notes: [], settings: {theme: 'system', showMail: true, showCal: true, voiceReply: true, mailFilter: 'all'}});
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
    eq(names, ['data.json']);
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
    eq(s.load().data.settings, {theme: 'dark', showMail: false, showCal: true, voiceReply: true, mailFilter: 'all'});
    write(s, JSON.stringify({version: 1, tasks: [], notes: []}));
    const r = s.load();
    eq(r.recovered, false);
    eq(r.data.settings.theme, 'system');
});

run('store', () => GLib.spawn_command_line_sync(`rm -rf ${root}`));
