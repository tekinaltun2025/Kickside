// Sohbet kaydı: aynı Store mekanizması, chats.json dosyası.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {test, eq, ok, run} from './harness.js';
import {Store} from '../../sidekick-ai@tekinaltun/lib/store.js';
import * as C from '../../sidekick-ai@tekinaltun/lib/chats.js';

const root = GLib.dir_make_tmp('sidekick-ai-chats-XXXXXX');
let n = 0;
const KIT = {sanitize: C.sanitizeChats, empty: () => C.emptyChats(new Date(2026, 11, 12))};
const opts = extra => ({file: 'chats.json', currentVersion: C.CHATS_VERSION, migrations: C.CHATS_MIGRATIONS, kit: KIT, ...extra});
const fresh = extra => new Store(GLib.build_filenamev([root, `s${n++}`, 'sidekick-ai']), opts(extra));
const exists = p => Gio.File.new_for_path(p).query_exists(null);
const read = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);
const write = (store, text) => {
    GLib.mkdir_with_parents(store.dir, 0o700);
    GLib.file_set_contents(store.path, text);
};
const listDir = p => {
    const names = [];
    const en = Gio.File.new_for_path(p).enumerate_children('standard::name', 0, null);
    for (let i; (i = en.next_file(null));) names.push(i.get_name());
    return names.sort();
};
const T = new Date(2026, 11, 12, 9, 0);

test('dosya adı chats.json; yoksa tek boş sohbetle başlar, yükleme dosya yaratmaz', () => {
    const s = fresh();
    ok(s.path.endsWith('/chats.json'));
    const r = s.load();
    eq([r.recovered, r.readOnly, r.existed], [false, null, false]);
    eq(r.data.chats.length, 1);
    ok(!exists(s.path));
});

test('kaydet-yükle turu: sekmeler, etkin sohbet, mesajlar, oturum kimliği aynen geri gelir', () => {
    const s = fresh();
    const d = C.emptyChats(T);
    const a = d.activeId;
    C.addMessage(d, a, {role: 'user', text: 'Hello çok güzel', voice: true}, T);
    C.addMessage(d, a, {role: 'assistant', text: 'Hi!', stopped: true}, T);
    C.setSessionId(d, a, 'sess-abc');
    const b = C.addChat(d, T).id;
    C.addMessage(d, b, {role: 'user', text: 'Second chat'}, T);
    C.selectChat(d, a);
    ok(s.save(d));
    const r = s.load();
    eq(r.data, d);
    eq(r.data.activeId, a);
    eq(r.data.chats.map(c => c.title), ['Hello çok güzel', 'Second chat']);
});

test('chats.json atomik yazılır: geçici dosya kalmaz; ikinci kayıtta chats-<tarih>.json günlük yedeği açılır', () => {
    const s = fresh();
    const d = C.emptyChats(T);
    s.save(d);
    C.addMessage(d, d.activeId, {role: 'user', text: 'x'}, T);
    s.save(d);
    eq(listDir(s.dir), ['backups', 'chats.json']);
    const b = listDir(`${s.dir}/backups`);
    eq(b.length, 1);
    ok(/^chats-\d{4}-\d{2}-\d{2}\.json$/.test(b[0]), b[0]);
});

test('bozuk dosya chats.json.bozuk olarak saklanır, boş başlanır, recovered true', () => {
    const s = fresh();
    write(s, '{"version": 1, "chats": [');
    const r = s.load();
    eq([r.recovered, r.data.chats.length], [true, 1]);
    ok(!exists(s.path));
    eq(read(`${s.path}.bozuk`), '{"version": 1, "chats": [');
    // ikinci bozulma üst üste yazmaz
    write(s, '[1,2]');
    s.load();
    ok(exists(`${s.path}.bozuk`) && exists(`${s.path}.bozuk.1`));
});

test('yapısı bozuk (chats dizisi yok) dosya da bozuk sayılır', () => {
    const s = fresh();
    write(s, '{"version": 1, "chats": "x"}');
    eq(s.load().recovered, true);
});

test('daha yeni sürümlü dosya salt okunur açılır, üzerine yazılmaz, bayt bayt aynı kalır', () => {
    const s = fresh();
    const text = JSON.stringify({version: 9, activeId: 'c1', yeniAlan: 1, chats: [{id: 'c1', title: 'Gelecek', sessionId: null, createdAt: 'a', updatedAt: 'b', messages: []}]});
    write(s, text);
    const r = s.load();
    eq(r.readOnly, 'newer');
    eq(r.data.chats[0].title, 'Gelecek');
    eq(s.save(r.data), false);
    eq(read(s.path), text);
    eq(listDir(s.dir), ['chats.json'], 'yedek bile açılmadı');
});

test('tanınmayan alanlar yükle-kaydet turunda korunur', () => {
    const s = fresh();
    write(s, JSON.stringify({version: 1, activeId: 'c1', yeniAlan: {x: 1}, chats: [
        {id: 'c1', title: 't', sessionId: null, createdAt: 'a', updatedAt: 'b', rozet: 'altin', messages: [
            {role: 'user', text: 'merhaba', at: 't', tepki: 1}]}]}));
    const r = s.load();
    s.save(r.data);
    const back = JSON.parse(read(s.path));
    eq(back.yeniAlan, {x: 1});
    eq(back.chats[0].rozet, 'altin');
    eq(back.chats[0].messages[0].tepki, 1);
});

test('geçersiz kayıt düşünce temizlik yedeği alınır (chats-...-before-cleanup.json), geçerli kısım kalır', () => {
    const s = fresh();
    write(s, JSON.stringify({version: 1, activeId: 'c1', chats: [
        {id: 'c1', title: 't', messages: [{role: 'user', text: 'a', at: 'x'}, {role: 'robot', text: 'b'}]}]}));
    const r = s.load();
    eq(r.data.chats[0].messages.length, 1);
    s.save(r.data);
    ok(listDir(`${s.dir}/backups`).some(f => /^chats-\d{8}-\d{6}-before-cleanup\.json$/.test(f)), 'temizlik yedeği yok');
});

test('data.json deposu etkilenmez: aynı klasörde iki dosya birbirinin yedeğini karıştırmaz', async () => {
    const dir = GLib.build_filenamev([root, 'ortak', 'sidekick-ai']);
    const chats = new Store(dir, opts());
    const data = new Store(dir, {legacyPath: GLib.build_filenamev([root, 'yok', 'data.json'])});
    const M = await import('../../sidekick-ai@tekinaltun/lib/model.js');
    data.save(M.emptyData());
    data.save(M.emptyData());
    chats.save(C.emptyChats(T));
    chats.save(C.emptyChats(T));
    eq(listDir(dir), ['backups', 'chats.json', 'data.json']);
    const b = listDir(`${dir}/backups`);
    eq(b.length, 2);
    ok(b.some(f => f.startsWith('data-')) && b.some(f => f.startsWith('chats-')));
});

run('chatstore', () => {
    GLib.spawn_command_line_sync(`rm -rf ${root}`);
});
