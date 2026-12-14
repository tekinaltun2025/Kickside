// DriveBackup sahte "rclone" betiğine karşı (düz gjs, kabuk yok, internet yok, gerçek Drive'a asla dokunmaz).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, eq, ok, run} from './harness.js';
import {sleep, until} from './helpers.js';
import {DriveBackup, FOLDER, REMOTE} from '../../sidekick-ai@tekinaltun/lib/drive-backup.js';

const FAKE = GLib.build_filenamev([GLib.path_get_dirname(GLib.path_get_dirname(import.meta.url.replace('file://', ''))), 'fake', 'rclone']);
const TMP = GLib.dir_make_tmp('ska-drive-XXXXXX');
let n = 0;

// Bayt bayt karşılaştırma için: Türkçe, satır sonları, sıfır bayt ve büyük bir gövde.
const DATA = new Uint8Array([...new TextEncoder().encode('{"tasks": ["çalış ğüşıöÇ", "\\n"]}\n'), 0, 1, 2, 255, ...new Uint8Array(150000).map((_, i) => i % 251)]);
const CHATS = new TextEncoder().encode(JSON.stringify({version: 1, chats: [{id: 'c1', messages: [{text: 'merhaba dünya'}]}]}, null, 1));
const read = p => GLib.file_get_contents(p)[1];
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const exists = p => GLib.file_test(p, GLib.FileTest.EXISTS);

function mk(scenario, o = {}) {
    const id = n++;
    const dir = `${TMP}/d${id}/sidekick-ai`;
    const store = `${TMP}/d${id}/uploaded`;
    GLib.mkdir_with_parents(dir, 0o700);
    GLib.file_set_contents(`${dir}/data.json`, DATA);
    GLib.file_set_contents(`${dir}/chats.json`, CHATS);
    const logs = [];
    const b = new DriveBackup({dir, binary: FAKE, timeoutMs: 8000, log: m => logs.push(m),
        env: {FAKE_RCLONE_SCENARIO: scenario, FAKE_RCLONE_DIR: store}, ...o});
    const calls = () => {
        try {
            return new TextDecoder().decode(read(`${store}/calls.jsonl`)).split('\n').filter(Boolean).map(JSON.parse).map(c => c.argv);
        } catch (_e) {
            return [];
        }
    };
    const events = [];
    b.onFailure = k => events.push(k);
    return {b, dir, store, logs, calls, events};
}
const stateFile = dir => JSON.parse(new TextDecoder().decode(read(`${dir}/backup-state.json`)));
const allowed = calls => calls.every(a => a[0] === 'listremotes' || (a[0] === 'rcat' && a.length === 2 && a[1].startsWith(`${REMOTE}:${FOLDER}/`)));

test('başarı: iki dosyanın baytları diskle aynı; argv yalnızca listremotes ve rcat; durum dosyası yazılır', async () => {
    const {b, dir, store, calls, logs} = mk('ok');
    const t0 = new Date().toISOString();
    eq(await b.backup(), true);
    ok(same(read(`${store}/data.json`), DATA), 'data.json baytları');
    ok(same(read(`${store}/chats.json`), CHATS), 'chats.json baytları');
    eq(calls(), [['listremotes'], ['rcat', 'gdrive:Sidekick AI Backup/data.json'], ['rcat', 'gdrive:Sidekick AI Backup/chats.json']]);
    ok(allowed(calls()));
    const st = b.state;
    eq([st.status, st.lastError, st.reason], ['idle', null, null]);
    ok(st.lastOkAt >= t0, 'son başarı zamanı');
    eq(stateFile(dir), {lastOkAt: st.lastOkAt, lastError: null});
    ok(logs.some(l => l.includes('drive backup ok files=2')));
    ok(logs.every(l => !l.includes('RAW-STDERR') && !l.includes('çalış') && !l.includes('merhaba')), 'günlükte içerik/stderr');
});

test('ikinci yedek dosyayı günceller (çift dosya yok), değişen bayt yansır; yerel dosyalar değişmez', async () => {
    const {b, dir, store} = mk('ok');
    await b.backup();
    const changed = new TextEncoder().encode('{"yeni": "içerik"}');
    GLib.file_set_contents(`${dir}/data.json`, changed);
    eq(await b.backup(), true);
    ok(same(read(`${store}/data.json`), changed));
    const names = [];
    const en = Gio.File.new_for_path(store).enumerate_children('standard::name', 0, null);
    for (let i; (i = en.next_file(null));) names.push(i.get_name());
    eq(names.filter(x => x.endsWith('.json')).sort(), ['chats.json', 'data.json']);
    ok(same(read(`${dir}/chats.json`), CHATS));
});

test('olmayan dosya atlanır; hiç dosya yoksa yükleme ve başarı kaydı yok', async () => {
    const {b, dir, store, calls} = mk('ok');
    GLib.unlink(`${dir}/chats.json`);
    eq(await b.backup(), true);
    eq(calls().filter(a => a[0] === 'rcat'), [['rcat', 'gdrive:Sidekick AI Backup/data.json']]);
    ok(!exists(`${store}/chats.json`));
    const e = mk('ok');
    GLib.unlink(`${e.dir}/chats.json`);
    GLib.unlink(`${e.dir}/data.json`);
    eq(await e.b.backup(), false);
    eq(e.b.state.lastOkAt, null);
    ok(!exists(`${e.dir}/backup-state.json`));
});

test('yedeklenen kümede backup-state.json yok; durum dosyası yedeği tetiklemez', async () => {
    const {b, dir, calls} = mk('ok');
    await b.backup();
    ok(exists(`${dir}/backup-state.json`));
    ok(calls().every(a => a[0] === 'listremotes' || !a[1].endsWith('backup-state.json')));
});

test('başarısızlık: çıkış kodu 1 -> lastError failed, onFailure bir kez, durum dosyası, günlükte stderr yok', async () => {
    const {b, dir, events, logs} = mk('fail');
    eq(await b.backup(), false);
    eq(b.state.lastError, 'failed');
    eq(b.state.status, 'idle');
    eq(events, ['failed']);
    eq(stateFile(dir), {lastOkAt: null, lastError: 'failed'});
    ok(logs.some(l => l.includes('drive backup error=failed')));
    ok(logs.every(l => !l.includes('RAW-STDERR') && !l.includes('connect')), 'stderr sızdı');
    // sonra düzelir
    b._env.FAKE_RCLONE_SCENARIO = 'ok';
    eq(await b.backup(), true);
    eq([b.state.lastError, typeof b.state.lastOkAt], [null, 'string']);
    eq(stateFile(dir).lastError, null);
});

test('zaman aşımı: süreç öldürülür, lastError timeout, sonraki yedek çalışır', async () => {
    const {b, store, events, logs} = mk('timeout', {timeoutMs: 700});
    const t0 = GLib.get_monotonic_time();
    eq(await b.backup(), false);
    ok((GLib.get_monotonic_time() - t0) / 1000 < 5000, 'geç kaldı');
    eq([b.state.lastError, events], ['timeout', ['timeout']]);
    const pid = Number(new TextDecoder().decode(read(`${store}/rcat.pid`)));
    await until(() => !exists(`/proc/${pid}`), 'süreç gitmedi');
    ok(logs.some(l => l.includes('error=timeout')));
    b._env.FAKE_RCLONE_SCENARIO = 'ok';
    eq(await b.backup(), true);
});

test('uzak yok: listremotes gdrive göstermez -> unavailable/no-remote, hiçbir yükleme yok, onFailure yok', async () => {
    const {b, calls, events} = mk('no-remote');
    eq(await b.backup(), false);
    eq([b.state.status, b.state.reason], ['unavailable', 'no-remote']);
    eq(calls(), [['listremotes']]);
    eq(events, []);
    eq(b.state.lastError, null);
});

test('rclone yok: ikili bulunamaz -> unavailable/no-rclone, hiçbir süreç başlamaz', async () => {
    const {b, calls} = mk('ok', {binary: `${TMP}/yok/rclone`});
    eq(await b.backup(), false);
    eq([b.state.status, b.state.reason], ['unavailable', 'no-rclone']);
    eq(calls(), []);
    const noexec = `${TMP}/noexec`;
    GLib.file_set_contents(noexec, '#!/bin/sh\n');
    const {b: b2} = mk('ok', {binary: noexec});
    await b2.check();
    eq(b2.state.reason, 'no-rclone');
});

test('check(): kullanılabilirliği yoklar, yükleme yapmaz; durum değişince onChange', async () => {
    const {b, calls} = mk('ok');
    let changes = 0;
    b.onChange = () => changes++;
    await b.check();
    eq([b.state.status, calls()], ['idle', [['listremotes']]]);
    eq(changes, 0, 'değişmedi');
    b._env.FAKE_RCLONE_SCENARIO = 'no-remote';
    await b.check();
    eq([b.state.status, b.state.reason, changes], ['unavailable', 'no-remote', 1]);
    b._env.FAKE_RCLONE_SCENARIO = 'ok';
    await b.check();
    eq([b.state.status, b.state.reason], ['idle', null]);
});

test('kapalıyken hiçbir yükleme ve yoklama yok; zamanlayıcı kurulmaz', async () => {
    const {b, calls} = mk('ok', {enabled: () => false});
    eq(await b.backup(), false);
    b.noteSaved();
    b.scheduleStartup();
    eq(b._timer, 0);
    eq(calls(), []);
});

test('aynı anda tek yedek: çalışırken ikinci çağrı yok sayılır; durum running -> idle', async () => {
    const {b, calls} = mk('ok');
    const states = [];
    b.onChange = () => states.push(b.state.status);
    const p1 = b.backup();
    const p2 = b.backup();
    eq(await p2, false);
    eq(await p1, true);
    eq(calls().filter(a => a[0] === 'listremotes').length, 1);
    eq(states[0], 'running');
    eq(states.at(-1), 'idle');
});

test('durum dosyası kalıcı: yeni örnek son başarıyı ve hatayı okur; bozuk dosya yok sayılır', async () => {
    const {b, dir} = mk('ok');
    await b.backup();
    const b2 = new DriveBackup({dir, binary: FAKE, log: () => {}});
    eq(b2.state.lastOkAt, b.state.lastOkAt);
    GLib.file_set_contents(`${dir}/backup-state.json`, '{bozuk');
    const b3 = new DriveBackup({dir, binary: FAKE, log: () => {}});
    eq([b3.state.lastOkAt, b3.state.lastError], [null, null]);
});

test('zamanlama: kayıt sonrası zamanlayıcı kurulur, kapatınca ve destroy ile temizlenir; açılışta yeni dosya varsa kurulur', async () => {
    const {b, dir} = mk('ok');
    eq(b._timer, 0);
    b.noteSaved();
    ok(b._timer !== 0, 'kurulmadı');
    const first = b._firstPending;
    b.noteSaved();
    eq(b._firstPending, first, 'ilk bekleyen değişiklik korunur');
    b._enabled = () => false;
    b.enabledChanged();
    eq([b._timer, b._firstPending], [0, null]);
    b._enabled = () => true;
    b.scheduleStartup(); // hiç yedek yok, dosyalar var
    ok(b._timer !== 0, 'açılış zamanlayıcısı yok');
    b.destroy();
    eq(b._timer, 0);
    // son yedek dosyalardan yeniyse açılışta kurulmaz
    const c = new DriveBackup({dir, binary: FAKE, log: () => {}});
    c._lastOkAt = new Date(Date.now() + 3600000).toISOString();
    c.scheduleStartup();
    eq(c._timer, 0);
    c.destroy();
});

test('destroy çalışan süreci öldürür ve söz çözülür', async () => {
    const {b, store} = mk('timeout');
    const p = b.backup();
    await until(() => exists(`${store}/rcat.pid`), 'rcat başlamadı');
    const pid = Number(new TextDecoder().decode(read(`${store}/rcat.pid`)));
    b.destroy();
    eq(await p, false);
    await until(() => !exists(`/proc/${pid}`), 'süreç gitmedi');
    eq(await b.backup(), false, 'yok edilmiş örnek çalışmaz');
});

test('tüm testlerde çağrılan alt komutlar yalnızca listremotes ve rcat', () => {
    let seen = 0;
    for (let i = 0; i < n; i++) {
        const p = `${TMP}/d${i}/uploaded/calls.jsonl`;
        if (!exists(p))
            continue;
        const calls = new TextDecoder().decode(read(p)).split('\n').filter(Boolean).map(l => JSON.parse(l).argv);
        ok(allowed(calls), `d${i}: ${JSON.stringify(calls)}`);
        seen += calls.length;
    }
    ok(seen > 5);
});

await run('drive-backup', () => {
    GLib.spawn_command_line_sync(`rm -rf ${TMP}`);
});
