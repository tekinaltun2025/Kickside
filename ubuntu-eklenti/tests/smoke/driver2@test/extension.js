// YALNIZCA SINAMA İÇİN. Kurulu (sürümlü) düzende oturum kapatmadan yenilemeyi sürer, sonuçları results2.json'a yazar.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const UUID = 'sidekick-ai@tekinaltun';
const OUT = GLib.getenv('GN_TEST_OUT');
const SRC = GLib.getenv('SKA_SRC');
const DBUS_PATH = '/com/tekinaltun/SidekickAi';
const DBUS_IFACE = 'com.tekinaltun.SidekickAi';
const EXT_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions', UUID]);

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');
Gio._promisify(Gio.Subprocess.prototype, 'wait_async', 'wait_finish');

const sleep = ms => new Promise(res => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { res(); return GLib.SOURCE_REMOVE; }));

async function waitFor(cond, timeout = 4000, every = 100) {
    for (let t = 0; t < timeout; t += every) {
        try {
            if (cond()) return true;
        } catch (_e) {
            // henüz yok
        }
        await sleep(every);
    }
    return false;
}

function findAll(root, pred, acc = []) {
    if (pred(root)) acc.push(root);
    for (const c of root.get_children?.() ?? []) findAll(c, pred, acc);
    return acc;
}
const find = (root, name) => findAll(root, a => a.name === name)[0] ?? null;
const labels = root => findAll(root, a => a instanceof St.Label).map(l => l.text);

async function gdbus(method) {
    const p = Gio.Subprocess.new(['gdbus', 'call', '--session', '--dest', 'org.gnome.Shell', '--object-path',
        DBUS_PATH, '--method', `${DBUS_IFACE}.${method}`], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    const [out, err] = await p.communicate_utf8_async(null, null);
    return {ok: p.get_successful(), out: out ?? '', err: err ?? ''};
}
const version = async () => {
    const r = await gdbus('Version');
    return r.ok ? (r.out.match(/'([^']*)'/)?.[1] ?? null) : null;
};

const read = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);
const write = (p, t) => GLib.file_set_contents(p, t);
const srcFile = rel => GLib.build_filenamev([SRC, 'sidekick-ai@tekinaltun', rel]);

// Kaynak kopyasında bir dosyayı değiştirip kur.sh'ı verilen sürüm kimliğiyle çalıştırır.
async function install(id) {
    const l = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE});
    l.setenv('SIDEKICK_AI_VERSION_ID', id, true);
    const p = l.spawnv(['bash', GLib.build_filenamev([SRC, 'kur.sh'])]);
    const [, err] = await p.communicate_utf8_async(null, null);
    if (!p.get_successful()) throw new Error(`kur.sh başarısız: ${err}`);
}

const sheets = () => St.ThemeContext.get_for_stage(global.stage).get_theme().get_custom_stylesheets().map(f => f.get_path());
const buttons = () => findAll(Main.panel, a => a.accessible_name === 'Open or close Sidekick AI').length;
const notes = () => Main.messageTray.getSources().filter(s => s.title === 'Sidekick AI').flatMap(s => s.notifications.map(n => `${n.title}|${n.body}`));

export default class Driver2 extends Extension {
    enable() {
        if (globalThis.__gnDriver2Started) return;
        globalThis.__gnDriver2Started = true;
        this._results = {steps: [], finished: false};
        this._run().catch(e => {
            this._push('sürücü çöktü', false, `${e.message}\n${e.stack}`);
            this._finish();
        });
    }

    disable() {}

    _write() {
        GLib.file_set_contents(`${OUT}/results2.json`, JSON.stringify(this._results, null, 1));
    }

    _push(step, pass, detail = '') {
        this._results.steps.push({step, pass, detail});
        this._write();
        log(`[smoke2] ${pass ? 'ok  ' : 'FAIL'} ${step} ${pass ? '' : detail}`);
    }

    async _step(name, fn) {
        try {
            await fn();
            this._push(name, true);
        } catch (e) {
            this._push(name, false, String(e.message ?? e));
        }
    }

    _finish() {
        this._results.finished = true;
        this._write();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            global.context.terminate();
            return GLib.SOURCE_REMOVE;
        });
    }

    _ok(c, m) { if (!c) throw new Error(m); }
    _eq(a, b, m = '') { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} beklenen ${JSON.stringify(b)} gelen ${JSON.stringify(a)}`); }

    get _ext() { return Main.extensionManager.lookup(UUID); }
    get _app() { return this._ext.stateObj._app; }
    get _ind() { return Main.panel.statusArea[UUID]; }

    async _openMenu() {
        if (!this._ind.menu.isOpen) this._ind.menu.open(false);
        await sleep(350);
    }

    _data() {
        return JSON.parse(read(GLib.build_filenamev([GLib.get_user_data_dir(), 'sidekick-ai', 'data.json'])));
    }

    async _settingsLabels() {
        await this._openMenu();
        const popup = this._app.popup;
        popup.actor; // erişim
        find(popup.actor, 'ska-settings-btn').emit('clicked', 1);
        await waitFor(() => find(popup.actor, 'ska-back'));
        const L = labels(popup.actor);
        find(popup.actor, 'ska-back').emit('clicked', 1);
        await sleep(100);
        this._ind.menu.close(false);
        await sleep(200);
        return L;
    }

    // Açılışta enable sırasında ilk sürümün yüklenmesini bekler.
    async _run() {
        for (let i = 0; i < 100 && Main.layoutManager._startingUp; i++) await sleep(100);
        this._ok(await waitFor(() => this._ind && this._app, 15000), 'uygulama açılmadı');
        await sleep(500);

        let app1;
        await this._step('v1: D-Bus Version -> v1, tek panel düğmesi, kökte stylesheet/ui/lib yok', async () => {
            app1 = this._app;
            this._eq(await version(), 'v1');
            this._eq(buttons(), 1);
            for (const f of ['stylesheet.css', 'ui', 'lib'])
                this._ok(!GLib.file_test(GLib.build_filenamev([EXT_DIR, f]), GLib.FileTest.EXISTS), `kökte ${f} var`);
            this._eq(read(GLib.build_filenamev([EXT_DIR, 'current'])).trim(), 'v1');
        });

        await this._step('v1: menü açılır, görev eklenir; sürüm klasöründeki stylesheet etkin (genişlik 540)', async () => {
            await this._openMenu();
            this._ok(this._ind.menu.isOpen, 'menü açılmadı');
            const popup = this._app.popup;
            this._eq(Math.round(popup.actor.get_transformed_extents().size.width), 540, 'pencere genişliği');
            const v1sheet = GLib.build_filenamev([EXT_DIR, 'versions', 'v1', 'stylesheet.css']);
            this._ok(sheets().includes(v1sheet), `stylesheet yüklü değil: ${sheets()}`);
            const e = find(popup.actor, 'ska-entry');
            e.set_text('Persisted task 17:30');
            e.clutter_text.emit('activate');
            await sleep(200);
            this._ok(this._data().tasks.some(t => t.title === 'Persisted task'), 'görev kaydedilmedi');
            this._ind.menu.close(false);
            await sleep(200);
        });

        await this._step('v2: kaynakta işaret değişti, kur.sh yeniden; eklenti kapatılıp açılmadan Version -> v2, işaret yeni', async () => {
            const f = srcFile('ui/settingsView.js');
            write(f, read(f).replace("section('Backup')", "section('Backup MARK2')"));
            await install('v2');
            this._ok(await this._waitVersion('v2', 10000), `Version v2 olmadı: ${await version()}`);
            this._ok(this._ext.state === 1, 'eklenti etkin değil');
            this._ok(this._app !== app1, 'uygulama nesnesi yenilenmedi');
            this._eq(buttons(), 1, 'panel düğmesi sayısı');
            const L = await this._settingsLabels();
            this._ok(L.includes('Backup MARK2'), 'işaret yeni değil');
            this._ok(L.includes('Version v2'), `Settings sürüm satırı: ${L.filter(x => x.startsWith('Version'))}`);
        });

        await this._step('v2: D-Bus Open çalışıyor, görev verisi yerinde, stylesheet yeni sürümden, bildirim geldi', async () => {
            const r = await gdbus('Open');
            this._ok(r.ok, `Open başarısız: ${r.err}`);
            this._ok(await waitFor(() => this._ind.menu.isOpen, 3000), 'Open menüyü açmadı');
            this._eq(Math.round(this._app.popup.actor.get_transformed_extents().size.width), 540, 'genişlik');
            this._ok(labels(this._app.popup.actor).includes('Persisted task'), 'görev listede yok');
            this._ind.menu.close(false);
            await sleep(200);
            const sh = sheets().filter(p => p.includes('/sidekick-ai@tekinaltun/'));
            this._eq(sh.map(p => p.split('/versions/')[1]), ['v2/stylesheet.css'], 'yüklü stylesheet');
            this._ok(notes().includes('Sidekick AI|Updated to the latest version.'), `bildirim yok: ${notes()}`);
        });

        await this._step('v3: menü açıkken kurulur -> yenileme bekler; menü kapanınca v3 yüklenir', async () => {
            await this._openMenu();
            const f = srcFile('ui/settingsView.js');
            write(f, read(f).replace('Backup MARK2', 'Backup MARK3'));
            const appBefore = this._app;
            await install('v3');
            await sleep(7500); // izleyici 0.5 sn + en az bir 5 sn yeniden deneme turu
            this._eq(await version(), 'v2', 'menü açıkken sürüm değişti');
            this._ok(this._app === appBefore, 'menü açıkken uygulama yenilendi');
            this._ok(this._ind.menu.isOpen, 'menü kapanmış');
            this._ind.menu.close(false);
            this._ok(await this._waitVersion('v3', 10000), `menü kapanınca v3 olmadı: ${await version()}`);
            this._eq(buttons(), 1);
            this._ok((await this._settingsLabels()).includes('Backup MARK3'), 'işaret v3 değil');
        });

        await this._step('Art arda yenilemeler: stylesheet tek kopya (v3), eski sürüm kimliği yüklü değil', async () => {
            const sh = sheets().filter(p => p.includes('/sidekick-ai@tekinaltun/'));
            this._eq(sh.map(p => p.split('/versions/')[1]), ['v3/stylesheet.css']);
        });

        await this._step('v4 bozuk (ui/app.js sözdizimi hatası): Version v3 kalır, uygulama çalışır, "could not be loaded" bildirimi', async () => {
            const f = srcFile('ui/app.js');
            write(f, read(f) + '\n)(;\n');
            const app3 = this._app;
            await install('v4');
            this._ok(await waitFor(() => notes().some(n => n.includes('Update could not be loaded. Still running the previous version.')), 10000), `bildirim yok: ${notes()}`);
            this._eq(await version(), 'v3');
            this._ok(this._app === app3, 'uygulama nesnesi değişti');
            this._eq(buttons(), 1);
            const r = await gdbus('Open');
            this._ok(r.ok && await waitFor(() => this._ind.menu.isOpen, 3000), 'Open çalışmıyor');
            this._ind.menu.close(false);
            await sleep(200);
            // aynı bozuk kimlik yeniden denenmez: bir tur daha bekle, bildirim sayısı artmasın
            const n0 = notes().filter(n => n.includes('could not be loaded')).length;
            await sleep(6500);
            this._eq(notes().filter(n => n.includes('could not be loaded')).length, n0, 'bozuk sürüm yeniden denendi');
        });

        await this._step('v5 (kurucu hatası, yarım kurulum): önceki sürüm yeniden çalışır, tek düğme, D-Bus yeniden açık, stylesheet geri', async () => {
            const f = srcFile('ui/app.js');
            write(f, read(f).replace('\n)(;\n', '\n').replace('this._openService = new OpenService(this.indicator, this._versionId);',
                'this._openService = new OpenService(this.indicator, this._versionId);\n        throw new Error("boom");'));
            const app3 = this._app;
            await install('v5');
            // Yeni uygulama kendi bildirim kaynağını kurar (eskisi yıkılır): uygulama değişince bildirim yeni kaynakta olmalı.
            this._ok(await waitFor(() => this._app && this._app !== app3 && notes().some(n => n.includes('could not be loaded')), 10000), `bildirim yok: ${notes()}`);
            await sleep(300);
            this._eq(await version(), 'v3');
            this._ok(this._app && this._app !== app3, 'önceki sürümden yeni uygulama kurulmadı');
            this._eq(buttons(), 1, 'panel düğmesi sayısı');
            const sh = sheets().filter(p => p.includes('/sidekick-ai@tekinaltun/'));
            this._eq(sh.map(p => p.split('/versions/')[1]), ['v3/stylesheet.css'], 'stylesheet');
            const r = await gdbus('Open');
            this._ok(r.ok && await waitFor(() => this._ind.menu.isOpen, 3000), 'Open çalışmıyor');
            this._eq(Math.round(this._app.popup.actor.get_transformed_extents().size.width), 540, 'genişlik');
            this._ok(labels(this._app.popup.actor).includes('Persisted task'), 'görev yok');
            this._ind.menu.close(false);
            await sleep(200);
        });

        await this._step('v6 sağlam: bozuk sürümlerden sonra yeniden yenilenir (GType hatası yok)', async () => {
            const f = srcFile('ui/app.js');
            write(f, read(f).replace('\n        throw new Error("boom");', ''));
            const g = srcFile('ui/settingsView.js');
            write(g, read(g).replace('Backup MARK3', 'Backup MARK6'));
            await install('v6');
            this._ok(await this._waitVersion('v6', 10000), `v6 olmadı: ${await version()}`);
            this._eq(buttons(), 1);
            this._ok((await this._settingsLabels()).includes('Backup MARK6'), 'işaret v6 değil');
        });

        await this._step('devre dışı: izleyici/zamanlayıcı yok, uygulama yok, stylesheet kaldırıldı, sonraki kurulum bir şey yüklemez', async () => {
            const o = this._ext.stateObj;
            Main.extensionManager.disableExtension(UUID);
            await sleep(500);
            this._ok(o._monitor === null && o._debounceId === 0 && o._retryId === 0, `kalıntı: ${o._monitor} ${o._debounceId} ${o._retryId}`);
            this._ok(o._app === null, 'uygulama duruyor');
            this._eq(buttons(), 0, 'panel düğmesi');
            this._eq(sheets().filter(p => p.includes('/sidekick-ai@tekinaltun/')), [], 'stylesheet kaldırılmadı');
            this._eq(await version(), null, 'D-Bus hâlâ açık');
            await install('v7');
            await sleep(2500);
            this._eq(buttons(), 0, 'devre dışıyken yenileme çalıştı');
            this._eq(await version(), null);
        });

        await this._step('yeniden etkinleştir: current (v7) yüklenir', async () => {
            Main.extensionManager.enableExtension(UUID);
            this._ok(await this._waitVersion('v7', 10000), `v7 olmadı: ${await version()}`);
            this._eq(buttons(), 1);
        });

        this._finish();
    }

    async _waitVersion(id, timeout) {
        for (let t = 0; t < timeout; t += 250) {
            if (await version() === id) return true;
            await sleep(250);
        }
        return false;
    }
}
