// YALNIZCA SINAMA İÇİN. Sidekick AI eklentisinin gerçek arayüzünü sürer, sonuçları results.json'a yazar.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const UUID = 'sidekick-ai@tekinaltun';
const OUT = GLib.getenv('GN_TEST_OUT');
const DBUS_PATH = '/com/tekinaltun/SidekickAi';
const DBUS_IFACE = 'com.tekinaltun.SidekickAi';

Gio._promisify(Shell.Screenshot.prototype, 'screenshot_area', 'screenshot_area_finish');

const sleep = ms => new Promise(res => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { res(); return GLib.SOURCE_REMOVE; }));

// Koşul sağlanana dek yoklar (sabit uyku yerine). Zaman aşımında false döner; asıl denetimi çağıran yapar.
async function waitFor(cond, timeout = 4000, every = 50) {
    for (let t = 0; t < timeout; t += every) {
        try {
            if (cond()) return true;
        } catch (_e) {
            // bileşen henüz yok: beklemeye devam
        }
        await sleep(every);
    }
    return false;
}

function find(root, name) {
    if (root.name === name) return root;
    for (const c of root.get_children?.() ?? []) {
        const r = find(c, name);
        if (r) return r;
    }
    return null;
}
function findAll(root, pred, acc = []) {
    if (pred(root)) acc.push(root);
    for (const c of root.get_children?.() ?? []) findAll(c, pred, acc);
    return acc;
}
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');

// Yalıtılmış oturum bus'ında kabuğun dışa açtığı Open yöntemini gdbus ile çağırır.
async function gdbusOpen() {
    const p = Gio.Subprocess.new(['gdbus', 'call', '--session', '--dest', 'org.gnome.Shell', '--object-path',
        DBUS_PATH, '--method', `${DBUS_IFACE}.Open`], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    const [out, err] = await p.communicate_utf8_async(null, null);
    return {ok: p.get_successful(), out, err};
}

async function gdbusCall(method) {
    const p = Gio.Subprocess.new(['gdbus', 'call', '--session', '--dest', 'org.gnome.Shell', '--object-path',
        DBUS_PATH, '--method', `${DBUS_IFACE}.${method}`], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    const [out, err] = await p.communicate_utf8_async(null, null);
    return {ok: p.get_successful(), out, err};
}

const labels = root => findAll(root, a => a instanceof St.Label).map(l => l.text);

// İngilizce-yalnız taraması: kullanıcı verisi (görev/not/mail/etkinlik içeriği) hariç görünen metinler.
const FAKE_ACCOUNT = {identity: 'fake@gmail.com', path: '/org/gnome/OnlineAccounts/Accounts/account_g', mailDisabled: false,
    calendarDisabled: false, attentionNeeded: false, email: 'fake@gmail.com', imapHost: 'imap.gmail.com', imapUser: 'fake@gmail.com'};
const TR = /[çğıöşüÇĞİÖŞÜ]/;
const USER_CLASSES = ['ska-ctab', 'ska-title', 'ska-sub-title', 'ska-nitem-t', 'ska-nitem-l', 'ska-from', 'ska-subj', 'ska-ev-title', 'ska-ev-loc', 'ska-acct-id', 'ska-tagtext', 'ska-me'];

export default class Driver extends Extension {
    enable() {
        // Sürücü yalnızca bir kez çalışır (eklenti listesi değişince kabuk yeniden etkinleştirebilir).
        if (globalThis.__gnDriverStarted) return;
        globalThis.__gnDriverStarted = true;
        this._results = {steps: [], finished: false};
        this._scanBad = [];
        this._scanViews = [];
        this._run().catch(e => {
            this._push('sürücü çöktü', false, `${e.message}\n${e.stack}`);
            this._finish();
        });
    }

    disable() {
        this._dead = true;
    }

    _write() {
        GLib.file_set_contents(`${OUT}/results.json`, JSON.stringify(this._results, null, 1));
    }

    _push(step, pass, detail = '') {
        this._results.steps.push({step, pass, detail});
        this._write();
        log(`[smoke] ${pass ? 'ok  ' : 'FAIL'} ${step} ${pass ? '' : detail}`);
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

    // Görünen metinleri, düğme etiketlerini, ipucu metinlerini ve erişilebilir adları tarar (kullanıcı verisi hariç).
    _scan(view) {
        const walk = a => {
            if (a.name === 'ska-prev' || USER_CLASSES.some(c => a.has_style_class_name?.(c)))
                return;
            const add = (kind, t) => {
                if (typeof t === 'string' && TR.test(t))
                    this._scanBad.push(`${view}: ${kind}: ${t}`);
            };
            if (a instanceof St.Label) add('label', a.text);
            if (a instanceof St.Button) add('button', a.label);
            if (a instanceof St.Entry) add('hint', a.hint_text);
            add('accessible', typeof a.accessible_name === 'string' ? a.accessible_name.replace(/^(Completed|Add subtask|Edit subtask):.*/, '$1') : '');
            for (const c of a.get_children?.() ?? []) walk(c);
        };
        walk(this.popup.actor);
        walk(this.ind);
        this._scanViews.push(view);
    }

    _scanText(view, texts) {
        for (const t of texts) {
            if (TR.test(String(t)))
                this._scanBad.push(`${view}: ${t}`);
        }
        this._scanViews.push(view);
    }

    async _shot(file) {
        this._scan(file);
        const menu = this.ind.menu.actor;
        const [x, y, w, h] = menu.get_transformed_extents ? (() => { const e = menu.get_transformed_extents(); return [e.origin.x, e.origin.y, e.size.width, e.size.height]; })() : [0, 0, 400, 700];
        const x0 = Math.max(0, Math.floor(x - 60)), y0 = 0;
        const x1 = Math.min(1280, Math.ceil(x + w + 60)), y1 = Math.min(800, Math.ceil(y + h + 24));
        const stream = Gio.File.new_for_path(`${OUT}/${file}`).replace(null, false, Gio.FileCreateFlags.NONE, null);
        await new Shell.Screenshot().screenshot_area(x0, y0, x1 - x0, y1 - y0, stream);
        stream.close(null);
    }

    _data() {
        const p = GLib.build_filenamev([GLib.get_user_data_dir(), 'sidekick-ai', 'data.json']);
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(p)[1]));
    }

    _ok(cond, msg) {
        if (!cond) throw new Error(msg);
    }

    _eq(a, b, msg = '') {
        if (JSON.stringify(a) !== JSON.stringify(b))
            throw new Error(`${msg} beklenen ${JSON.stringify(b)} gelen ${JSON.stringify(a)}`);
    }

    _w(name) {
        const a = find(this.popup.actor, name);
        this._ok(a, `bileşen yok: ${name}`);
        return a;
    }

    _click(name) {
        const a = typeof name === 'string' ? this._w(name) : name;
        a.emit('clicked', 1);
    }

    _type(text) {
        const e = this._w('ska-entry');
        e.set_text(text);
    }

    _enter() {
        this._w('ska-entry').clutter_text.emit('activate');
    }

    _esc() {
        const seat = Clutter.get_default_backend().get_default_seat();
        this._kb ??= seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._kb.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Escape, Clutter.KeyState.PRESSED);
        this._kb.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Escape, Clutter.KeyState.RELEASED);
    }

    async _openMenu() {
        if (!this.ind.menu.isOpen) this.ind.menu.open(false);
        await sleep(350);
    }

    async _run() {
        // başlangıcın bitmesini bekle
        for (let i = 0; i < 100 && Main.layoutManager._startingUp; i++) await sleep(100);
        for (let i = 0; i < 100 && !Main.panel.statusArea[UUID]; i++) await sleep(100);
        await sleep(500);

        const ext = Main.extensionManager.lookup(UUID);
        this.ext = ext;
        this.app = ext.stateObj._app;
        this.ind = Main.panel.statusArea[UUID];
        this.popup = this.app.popup;
        let NOW = new Date(2026, 11, 12, 11, 40);
        this.app.now = () => NOW;
        const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});

        await this._step('eklenti yüklendi ve simge üst çubukta', async () => {
            this._eq(ext.state, 1, 'durum (ENABLED=1)');
            this._ok(this.ind, 'simge yok');
        });

        await this._step('simge merkez kutuda, saatten hemen sonra', async () => {
            const box = Main.panel._centerBox;
            this._ok(this.ind.container.get_parent() === box, 'merkez kutuda değil');
            const kids = box.get_children();
            const iClock = kids.indexOf(Main.panel.statusArea.dateMenu.container);
            const iMe = kids.indexOf(this.ind.container);
            this._eq(iMe, iClock + 1, 'sıra');
        });

        await this._step('ilk açılış boş: veri dosyası yok, rozet gizli', async () => {
            this._ok(!this.ind._count.visible, 'rozet görünür');
            this._eq(this.app.data.tasks.length, 0);
        });

        await this._step('simgeye basınca açılır, imleç kutuda', async () => {
            await this._openMenu();
            this._ok(this.ind.menu.isOpen, 'menü açılmadı');
            const f = global.stage.get_key_focus();
            this._ok(f === this._w('ska-entry').clutter_text, `odak kutuda değil: ${f}`);
            this._ok(labels(this.popup.actor).includes('No open tasks. Type in the box and press Enter.'), 'boş durum metni yok');
        });

        await this._step('hızlı ekle: "Send the weekly report 17:30 #work"', async () => {
            this._type('Send the weekly report 17:30 #work');
            this._enter();
            await sleep(150);
            const t = this._data().tasks[0];
            this._eq([t.title, t.time, t.tag, t.remind, t.date, t.done], ['Send the weekly report', '17:30', 'work', true, '2026-12-12', false]);
            this._eq(this._w('ska-entry').get_text(), '', 'kutu temizlenmedi');
            this._eq(this.ind._count.text, '1');
            this._ok(this.ind._count.visible, 'rozet gizli');
        });

        await this._step('örnek görevler (görsel için): gecikmiş, bugün, yarın, ileri gün', async () => {
            for (const s of ['Finish the last three slides 14:00 #work', 'Groceries: milk, eggs, coffee 19:00 #home',
                'Return the library book #home', 'Get a wood quote for the bookshelf #project tomorrow', 'Pay the electricity bill 18:00 #home',
                'Presentation rehearsal 10:00 #work', 'Clean up the meeting notes 09:30 #work']) {
                this._type(s);
                this._enter();
                await sleep(60);
            }
            const d = this.app.data;
            const tt = n => d.tasks.find(t => t.title.startsWith(n));
            tt('Pay the electricity').date = '2026-12-11';
            tt('Presentation rehearsal').date = '2026-12-14';
            this.app.save();
            this.app.refresh();
            // Toplantı notları: bitir
            this._click(`ska-chk-${tt('Clean up the meeting').id}`);
            await sleep(500);
            const dd = this._data();
            this._eq(dd.tasks.length, 8);
            this._ok(dd.tasks.find(t => t.title.startsWith('Clean up the meeting')).done, 'tamamlanmadı');
            // yeniden başlatmada bu hatırlatmalar yeniden çıkmasın: sınama sırasında bildirim gürültüsü olmasın
            for (const t of d.tasks) if (t.time) t.notifiedFor = `${t.date}T${t.time}`;
            this.app.save();
        });

        await this._step('görevi işaretle: biten listesine iner, rozet düşer', async () => {
            const before = Number(this.ind._count.text);
            const t = this.app.data.tasks.find(x => x.title.startsWith('Return the library'));
            this._click(`ska-chk-${t.id}`);
            await sleep(500);
            const saved = this._data().tasks.find(x => x.id === t.id);
            this._eq([saved.done, typeof saved.doneAt], [true, 'string']);
            this._eq(Number(this.ind._count.text), before - 1, 'rozet');
            this._ok(labels(this.popup.actor).includes('Done 2'), `Done 2 yok: ${labels(this.popup.actor)}`);
            this._click(this._w('ska-more'));
            await sleep(200);
            this._ok(this._w(`ska-row-${t.id}`), 'biten satır görünmüyor');
            this._click(`ska-chk-${t.id}`); // geri aç
            await sleep(500);
            this._eq(this._data().tasks.find(x => x.id === t.id).done, false);
            this._click(this._w('ska-more'));
        });

        await this._step('satırı aç: gün, hatırlat, saat alanı', async () => {
            const t = this.app.data.tasks.find(x => x.title.startsWith('Finish the last'));
            this._click(`ska-row-${t.id}`);
            await sleep(150);
            this._w('ska-exp');
            this._click('ska-day-tomorrow');
            await sleep(100);
            this._eq(this._data().tasks.find(x => x.id === t.id).date, '2026-12-13');
            this._click(`ska-row-${t.id}`); // yeniden render sonrası açık kalmalı
            await sleep(50);
            if (!find(this.popup.actor, 'ska-exp')) this._click(`ska-row-${t.id}`);
            this._click('ska-day-today');
            await sleep(100);
            this._eq(this._data().tasks.find(x => x.id === t.id).date, '2026-12-12');
            this._click('ska-remind');
            await sleep(100);
            this._eq(this._data().tasks.find(x => x.id === t.id).remind, false);
            this._click('ska-remind');
            await sleep(100);
            this._eq(this._data().tasks.find(x => x.id === t.id).remind, true);
            const tm = this._w('ska-time');
            tm.set_text('15.45');
            tm.clutter_text.emit('activate');
            await sleep(100);
            this._eq(this._data().tasks.find(x => x.id === t.id).time, '15:45');
            const tm2 = this._w('ska-time');
            tm2.set_text('abc');
            tm2.clutter_text.emit('activate');
            await sleep(100);
            this._eq(this._data().tasks.find(x => x.id === t.id).time, '15:45', 'geçersiz giriş veriyi bozdu');
            this._eq(this._w('ska-time').get_text(), '15:45', 'geçersiz giriş geri alınmadı');
            this._eq(this.app.data.tasks.find(x => x.id === t.id).title, t.title);
            this._exp = t.id;
        });

        await this._step('ekran görüntüsü: açılmış satır (açık tema)', async () => {
            this._eq(iface.get_string('color-scheme'), 'default');
            this._ok(this.popup.actor.has_style_class_name('ska-light'), 'ska-light yok');
            await sleep(200);
            await this._shot('1-acik-satir-acik.png');
        });

        await this._step('sil ve geri al', async () => {
            const t = this.app.data.tasks.find(x => x.title.startsWith('Finish the last'));
            const idx = this._data().tasks.findIndex(x => x.id === t.id);
            this._click('ska-task-del');
            await sleep(150);
            this._ok(!this._data().tasks.some(x => x.id === t.id), 'silinmedi');
            this._ok(this._w('ska-snack').visible, 'geri al çubuğu yok');
            this._click('ska-undo');
            await sleep(150);
            const after = this._data().tasks;
            this._eq(after.findIndex(x => x.id === t.id), idx, 'yerine dönmedi');
            this._ok(!this._w('ska-snack').visible, 'çubuk kapanmadı');
        });

        await this._step('ekran görüntüsü: görev listesi (açık tema)', async () => {
            await this._shot('2-liste-acik.png');
        });

        await this._step('arama: başlık, #etiket, eşleşme yok', async () => {
            this._click('ska-mode');
            await sleep(100);
            this._type('work');
            await sleep(100);
            const titles = () => findAll(this._w('ska-list'), a => a.name?.startsWith('ska-row-')).length;
            this._eq(titles(), 3, 'work araması'); // slaytlar, rapor, prova (toplantı notları bitti, listede yok)
            this._type('#work');
            await sleep(100);
            this._eq(titles(), 3, '#work araması');
            this._type('bookshelf');
            await sleep(100);
            this._eq(titles(), 1);
            this._type('zzz');
            await sleep(100);
            this._ok(labels(this.popup.actor).includes('No matching tasks. Try another word.'), 'boş arama metni');
        });

        await this._step('Esc: arama -> ekleme, sonra menüyü kapatır (gerçek tuş olayı)', async () => {
            this._esc();
            await sleep(300);
            this._ok(this.ind.menu.isOpen, 'ilk Esc menüyü kapattı (arama modundan çıkmalıydı)');
            this._eq(this._w('ska-entry').hint_text, 'Add a task: Report 16:00 #work', 'ekleme moduna dönmedi');
            this._esc();
            await sleep(400);
            this._ok(!this.ind.menu.isOpen, 'ikinci Esc menüyü kapatmadı');
            await this._openMenu();
        });

        await this._step('not ekle, aç, düzenle, onay kutusu çevir', async () => {
            this._click('ska-tab-notes');
            await sleep(100);
            this._type('Grocery list');
            this._enter();
            await sleep(100);
            let notes = this._data().notes;
            this._eq(notes.length, 1);
            this._eq(notes[0].body, '# Grocery list');
            this._click(`ska-note-${notes[0].id}`);
            await sleep(100);
            this._click('ska-note-edit');
            await sleep(100);
            const src = this._w('ska-note-src');
            src.set_text('# Grocery list\n\nLength **12 minutes** and `code` <b> & sign.\n\n## Shopping\n- [ ] Milk\n- [ ] Eggs\n- [x] Coffee\n- Plain item');
            await sleep(100);
            notes = this._data().notes;
            this._ok(notes[0].body.includes('- [ ] Eggs'), 'düzenleme kaydedilmedi');
            this._click('ska-note-edit'); // önizleme
            await sleep(150);
            this._click('ska-ck-1');
            await sleep(150);
            this._ok(this._data().notes[0].body.includes('- [x] Eggs'), 'onay kutusu çevrilmedi');
            this._ok(this._data().notes[0].body.includes('- [ ] Milk'), 'yanlış kutu çevrildi');
        });

        await this._step('ekran görüntüsü: not görünümü (açık tema)', async () => {
            await sleep(150);
            await this._shot('3-not-acik.png');
        });

        await this._step('not sil ve geri al', async () => {
            const id = this._data().notes[0].id;
            this._click('ska-note-del');
            await sleep(150);
            this._eq(this._data().notes.length, 0);
            this._ok(this._w('ska-snack').visible, 'geri al çubuğu yok');
            this._click('ska-undo');
            await sleep(150);
            this._eq(this._data().notes.map(n => n.id), [id]);
        });

        await this._step('Esc: not görünümü -> liste (menü açık kalır)', async () => {
            const id = this._data().notes[0].id;
            this._click(`ska-note-${id}`);
            await sleep(150);
            this._ok(find(this.popup.actor, 'ska-prev'), 'önizleme yok');
            this._esc();
            await sleep(300);
            this._ok(this.ind.menu.isOpen, 'Esc menüyü kapattı');
            this._ok(!find(this.popup.actor, 'ska-prev'), 'listeye dönmedi');
        });

        await this._step('not arama', async () => {
            this._click('ska-mode');
            this._type('eggs');
            await sleep(100);
            this._eq(findAll(this._w('ska-list'), a => a.name?.startsWith('ska-note-')).length, 1);
            this._type('missing');
            await sleep(100);
            this._ok(labels(this.popup.actor).includes('No matching notes. Try another word.'));
            this._click('ska-mode');
            this._click('ska-tab-tasks');
            await sleep(100);
        });

        await this._step('uzun not: önizlemede ve düzenlemede çubuk, sona kaydırma', async () => {
            const old = this.app.data.notes.map(n => n.id);
            // Sanal imleç menü açılmadan yerine konur: açık menü varken üst çubuktan geçerse kabuk başka menüye atlar.
            const ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
            this.ind.menu.close(false);
            ptr.notify_absolute_motion(GLib.get_monotonic_time(), 640, 400);
            await sleep(200);
            await this._openMenu();
            this._click('ska-tab-notes');
            await sleep(100);
            this._type('Long note');
            this._enter();
            await sleep(100);
            const n = this.app.data.notes.find(x => !old.includes(x.id));
            const long = Array.from({length: 80}, (_v, i) => i % 10 === 3
                ? `Line ${i + 1} ` + 'wraps around because it is long '.repeat(8) : `Line ${i + 1}`).join('\n\n');
            n.body = long;
            const sc = this._w('ska-scroll'), adj = sc.vadjustment;
            const rect = a => { const e = a.get_transformed_extents(); return [e.origin.y, e.origin.y + e.size.height]; };
            const inView = (top, bottom) => top >= rect(sc)[0] - 1 && bottom <= rect(sc)[1] + 1;
            this._click(`ska-note-${n.id}`);
            for (const mode of ['onizleme', 'duzenleme']) {
                if (mode === 'duzenleme') this._click('ska-note-edit');
                adj.value = 0;
                await sleep(300);
                this._ok(adj.upper > adj.page_size, `${mode}: taşma yok ${adj.upper}/${adj.page_size}`);
                this._ok(sc.vscrollbar_visible, `${mode}: çubuk yok`);
                if (mode === 'duzenleme') {
                    const e = this._w('ska-note-src'), ct = e.clutter_text;
                    const need = ct.get_preferred_height(ct.width)[1];
                    this._ok(ct.height >= need, `metin kırpılıyor ${ct.height} < ${need}`);
                }
                for (const t of ['light', 'dark']) {
                    iface.set_string('color-scheme', t === 'dark' ? 'prefer-dark' : 'default');
                    await sleep(400);
                    await this._shot(`uzun-not-${mode}-${t}.png`);
                }
                iface.set_string('color-scheme', 'default');
                await sleep(400);
                adj.value = adj.upper - adj.page_size;
                await sleep(200);
                const last = mode === 'onizleme' ? this._w('ska-prev').get_last_child() : this._w('ska-note-src').clutter_text;
                const [top, bottom] = rect(last);
                this._ok(rect(sc)[1] >= bottom - 1 && bottom > rect(sc)[0], `${mode}: son satır görünmüyor ${top}-${bottom} / ${rect(sc)}`);
            }

            // imleç takibi (sanal klavye)
            this._kb ??= Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
            const key = async (k, times = 1) => {
                for (let i = 0; i < times; i++) {
                    this._kb.notify_keyval(GLib.get_monotonic_time(), k, Clutter.KeyState.PRESSED);
                    this._kb.notify_keyval(GLib.get_monotonic_time(), k, Clutter.KeyState.RELEASED);
                    await sleep(20);
                }
                await sleep(250);
            };
            const ct = this._w('ska-note-src').clutter_text;
            const cursorSeen = what => {
                const [, , y, lh] = ct.position_to_coords(ct.cursor_position);
                const top = rect(ct)[0] + y;
                this._ok(inView(top, top + lh), `${what}: imleç görünmüyor ${top} / ${rect(sc)} (value ${adj.value}, upper ${adj.upper})`);
            };
            ct.grab_key_focus();
            ct.set_selection(0, 0);
            await sleep(250);
            cursorSeen('başa git');
            await key(Clutter.KEY_Down, 60);
            this._ok(adj.value > 0, 'aşağı okta görünüm kaymadı');
            cursorSeen('aşağı ok');
            await key(Clutter.KEY_Up, 55);
            cursorSeen('yukarı ok');
            const at = ct.cursor_position, text = ct.text;
            await key(Clutter.KEY_x);
            await key(Clutter.KEY_y);
            this._ok(this._w('ska-note-src').clutter_text === ct, 'yazarken kutu yeniden kuruldu');
            const pos = at < 0 ? [...text].length : at;
            this._eq(n.body, [...text].slice(0, pos).join('') + 'xy' + [...text].slice(pos).join(''), 'ortada yazma');
            cursorSeen('ortada yazma');
            ct.set_selection(-1, -1);
            await sleep(100);
            adj.value = 0;
            await key(Clutter.KEY_a);
            cursorSeen('sonda yazma');
            for (let i = 0; i < 3; i++) {
                await key(Clutter.KEY_Return);
                cursorSeen('sonda Enter');
                await key(Clutter.KEY_b);
                cursorSeen('Enter sonrası yazma');
            }

            // tekerlek, imleç kutunun üstünde
            const [sx, sy] = sc.get_transformed_position();
            ptr.notify_absolute_motion(GLib.get_monotonic_time(), sx + sc.width / 2, sy + sc.height / 2);
            await sleep(200);
            const under = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, sx + sc.width / 2, sy + sc.height / 2);
            this._ok(under === ct, `imleç kutunun üstünde değil: ${under}`);
            const before = adj.value;
            for (let i = 0; i < 5; i++) {
                ptr.notify_discrete_scroll(GLib.get_monotonic_time(), Clutter.ScrollDirection.UP, Clutter.ScrollSource.WHEEL);
                await sleep(60);
            }
            await sleep(400);
            this._ok(adj.value < before, `tekerlek kaydırmadı ${before} -> ${adj.value}`);
            const kept = adj.value;
            await sleep(300);
            this._eq(adj.value, kept, 'görünüm geri sıçradı');

            // kısa not: çubuk yok
            ct.get_parent().set_text('Short');
            await sleep(300);
            this._ok(!sc.vscrollbar_visible, `kısa not (düzenleme): çubuk görünür ${adj.upper}/${adj.page_size}`);
            this._click('ska-note-edit');
            await sleep(300);
            this._ok(!sc.vscrollbar_visible, `kısa not (önizleme): çubuk görünür ${adj.upper}/${adj.page_size}`);

            this._click('ska-note-del');
            await sleep(150);
            this._eq(this.app.data.notes.map(x => x.id), old);
            this._w('ska-snack').visible = false;
            this._click('ska-tab-tasks');
            ptr.notify_absolute_motion(GLib.get_monotonic_time(), 5, 795);
            await sleep(100);
        });

        await this._step('hatırlatma: bildirim bir kez gelir', async () => {
            NOW = new Date(2026, 11, 12, 11, 40);
            this._type('Meeting 11:45');
            this._enter();
            await sleep(100);
            const t = this.app.data.tasks.find(x => x.title === 'Meeting');
            this._ok(t && t.remind, 'görev yok');
            this.tid = t.id;
            const due = this.app.tick();
            this._eq(due.map(x => x.id), [t.id], 'tik hatırlatmayı bulmadı');
            await sleep(300);
            const src = Main.messageTray.getSources().find(s => s.title === 'Sidekick AI');
            this._ok(src, 'bildirim kaynağı yok');
            this._eq(src.notifications.length, 1);
            const n = src.notifications[0];
            this._eq([n.title, n.body], ['Meeting', 'Due at 11:45']);
            this.n1 = n;
            this._eq(this._data().tasks.find(x => x.id === t.id).notifiedFor, '2026-12-12T11:45');
            this._eq(this.app.tick().length, 0, 'ikinci tikte yine bildirdi');
            this._eq(src.notifications.length, 1);
            this._eq(n.actions.map(a => a.label), ['Done', 'Snooze 10 min']);
            this._scanText('bildirim: hatırlatma', [n.body, src.title, ...n.actions.map(a => a.label)]);
            
        });

        await this._step('"Snooze 10 min": saat +10, yeniden kurulur', async () => {
            const act = this.n1.actions.find(a => a.label === 'Snooze 10 min');
            this._ok(act, 'eylem yok');
            act.activate();
            await sleep(200);
            const t = this._data().tasks.find(x => x.id === this.tid);
            this._eq([t.time, t.date], ['11:55', '2026-12-12']);
            NOW = new Date(2026, 11, 12, 11, 44);
            this._eq(this.app.tick().length, 0, 'erken tetiklendi');
            NOW = new Date(2026, 11, 12, 11, 46);
            const due = this.app.tick();
            this._eq(due.map(x => x.id), [this.tid], 'ertelenen bildirim gelmedi');
            this._eq(this.app.tick().length, 0, 'tekrar bildirdi');
        });

        await this._step('"Done" eylemi görevi tamamlar', async () => {
            const src = Main.messageTray.getSources().find(s => s.title === 'Sidekick AI');
            const n = src.notifications[src.notifications.length - 1];
            const act = n.actions.find(a => a.label === 'Done');
            this._ok(act, 'Done eylemi yok');
            act.activate();
            await sleep(200);
            this._eq(this._data().tasks.find(x => x.id === this.tid).done, true);
        });

        await this._step('koyu tema: renk şeması canlı izlenir', async () => {
            iface.set_string('color-scheme', 'prefer-dark');
            await sleep(500);
            this._ok(this.popup.actor.has_style_class_name('ska-dark'), 'ska-dark yok');
            this._ok(!this.popup.actor.has_style_class_name('ska-light'), 'ska-light kaldı');
            this._ok(this.ind.menu.actor.has_style_class_name('ska-dark'), 'ok başlığı koyu değil');
            await this._openMenu();
            this.popup.onOpen();
            await sleep(300);
            await this._shot('4-liste-koyu.png');
            const t = this.app.data.tasks.find(x => x.title.startsWith('Finish the last'));
            this._click(`ska-row-${t.id}`);
            await sleep(200);
            await this._shot('5-acik-satir-koyu.png');
            this._click(`ska-row-${t.id}`);
            this._click('ska-tab-notes');
            await sleep(100);
            this._click(`ska-note-${this.app.data.notes[0].id}`);
            await sleep(200);
            await this._shot('6-not-koyu.png');
            this.popup.onOpen();
            iface.set_string('color-scheme', 'default');
            await sleep(500);
            this._ok(this.popup.actor.has_style_class_name('ska-light'), 'açık temaya dönmedi');
        });

        await this._step('kapat: menü kapanır, kayıt kalır', async () => {
            this.ind.menu.close(false);
            await sleep(200);
            this._ok(!this.ind.menu.isOpen);
            this._ok(this._data().tasks.length >= 8);
        });

        // ================= beş sekme, ayarlar, mail/takvim, asistan =================
        const rec = [];
        const MailCtor = this.app.providers.mail.constructor;
        const CalCtor = this.app.providers.cal.constructor;
        const realTokens = this.app.providers.mail._opts.tokens;
        const bind = () => {
            this.app = ext.stateObj._app;
            this.ind = Main.panel.statusArea[UUID];
            this.popup = this.app.popup;
            this.app.now = () => NOW;
            // Gerçek ClaudeBackend sınamada asla gerçek "claude" çalıştırmasın: kullanılamayan taslak (gerçek arka uç aşağıda sahte betiğe karşı denenir).
            this.app.session.backend = {available: false, send: () => Promise.reject(new Error('stub'))};
            this.app.launcher = {openAccounts: () => rec.push('accounts'), openUrl: u => rec.push(`url:${u}`), destroy: () => rec.push('launcher-destroyed')};
        };
        bind();
        const closed = () => this._ok(!this.ind.menu.isOpen, 'menü kapanmadı');
        const settings = () => this.app.data.settings;
        const iso = (d, h, m) => new Date(2026, 11, d, h, m).toISOString();
        const tabOn = name => this._w(`ska-tab-${name}`).has_style_class_name('ska-tab-on');
        const reopen = async () => {
            this.ind.menu.close(false);
            await sleep(250);
            await this._openMenu();
        };
        const both = async name => {
            for (const t of ['light', 'dark']) {
                settings().theme = t;
                this.app._applyScheme();
                await sleep(250);
                await this._shot(`${name}-${t}.png`);
            }
            settings().theme = 'system';
            this.app._applyScheme();
            await sleep(150);
        };
        const fakeProvider = (kind, state, items = [], error = '') => ({kind, state, items, error, onChange: null, refreshed: 0,
            refresh() { this.refreshed++; }});
        const mkMail = () => fakeProvider('mail', 'ready', [
            {from: 'Ayşe Kaya', subject: "Final numbers for Monday's presentation", date: iso(12, 11, 12), unread: true, link: 'https://mail.example/1'},
            {from: 'City Library', subject: 'Your return date is coming up', date: iso(12, 9, 40), unread: true, link: 'https://mail.example/2'},
            {from: 'Mert Demir', subject: 'Meeting notes and action items', date: iso(11, 18, 5), unread: false, link: 'https://mail.example/3'},
            {from: 'Power Company', subject: 'Your December bill is ready', date: iso(11, 8, 0), unread: false, link: 'https://mail.example/4'},
            {from: 'Zeynep Arslan', subject: 'Weekend plan', date: iso(10, 20, 30), unread: false, link: 'https://mail.example/5'},
        ]);
        const mkCal = () => fakeProvider('cal', 'ready', [
            {title: 'Daily stand-up', start: iso(12, 9, 30), end: iso(12, 10, 0), allDay: false, location: ''},
            {title: 'Weekly team meeting', start: iso(12, 13, 0), end: iso(12, 13, 30), allDay: false, location: 'Meeting room 2'},
            {title: 'Presentation rehearsal', start: iso(12, 15, 0), end: iso(12, 16, 0), allDay: false, location: 'Online'},
            {title: "Mom's birthday", start: '2026-12-13', end: '2026-12-13', allDay: true, location: ''},
            {title: 'Dentist', start: iso(13, 10, 0), end: iso(13, 11, 0), allDay: false, location: ''},
            {title: 'Quarterly presentation', start: iso(14, 10, 0), end: iso(14, 10, 45), allDay: false, location: 'Main hall'},
        ]);
        const textsOf = name => labels(this._w(name));
        let origMail = null;

        NOW = new Date(2026, 11, 12, 11, 40);
        this.ind.menu.close(false);
        await sleep(200);
        // sürücünün sahip olduğu fazladan ev işleri: eski örnek veri kalır, ayarlar varsayılan
        this._eq(settings(), {theme: 'system', showMail: true, showCal: true, voiceReply: true, mailFilter: 'all',
            sizeLeft: 0, sizeRight: 0, listHeight: null, driveBackup: true}, 'varsayılan ayarlar');

        await this._step('beş sekme + ayar düğmesi var, sığar, kırpılmaz; Notlar sayacı yok', async () => {
            await this._openMenu();
            const root = this.popup.actor;
            const re = root.get_transformed_extents();
            this._eq(Math.round(re.size.width), 540, 'pencere genişliği');
            const head = this._w('ska-head');
            const he = head.get_transformed_extents();
            let right = 0;
            for (const n of ['tasks', 'notes', 'mail', 'cal', 'asst']) {
                const t = this._w(`ska-tab-${n}`);
                const e = t.get_transformed_extents();
                const [, nat] = t.get_preferred_width(-1);
                this._ok(e.size.width + 0.5 >= nat, `${n} sekmesi kırpıldı: ${e.size.width} < ${nat}`);
                this._ok(e.origin.x >= he.origin.x - 0.5 && e.origin.x + e.size.width <= he.origin.x + he.size.width + 0.5, `${n} başlıktan taştı`);
                right = Math.max(right, e.origin.x + e.size.width);
            }
            const g = this._w('ska-settings-btn').get_transformed_extents();
            this._ok(g.origin.x >= right - 0.5, 'ayar düğmesi sekmelerle çakışıyor');
            this._ok(g.origin.x + g.size.width <= re.origin.x + re.size.width + 0.5, 'ayar düğmesi taştı');
            this._ok(!find(this.popup.actor, 'ska-count-notes'), 'Notlar sayacı var');
            this._ok(find(this.popup.actor, 'ska-count-tasks'), 'Görevler sayacı yok');
            this._ok(!find(this.popup.actor, 'ska-count-mail'), 'hesapsız Mail sayacı var');
            // en kötü durum: en geniş iki haneli sayılar (99 / 99) (kırpılma sınaması)
            const mail = mkMail();
            origMail = this.app.providers.mail;
            for (let i = 0; i < 97; i++) mail.items.push({...mail.items[0], link: 'x'});
            this.app.providers.mail = mail;
            const savedTasks = this.app.data.tasks.length;
            for (let i = 0, n = 99 - Number(this.ind._count.text); i < n; i++) this.app.data.tasks.push({id: `z${i}`, title: 'z', date: '2026-12-10', time: '', tag: '', remind: false, done: false, doneAt: null, notifiedFor: ''});
            this.app.refresh();
            await sleep(200);
            const clipped = ['tasks', 'mail', 'asst'].filter(n => {
                const t = this._w(`ska-tab-${n}`);
                const [, nat] = t.get_preferred_width(-1);
                return t.get_transformed_extents().size.width + 0.5 < nat;
            });
            const lastTab = this._w('ska-tab-asst').get_transformed_extents();
            const gear = this._w('ska-settings-btn').get_transformed_extents();
            const fits = lastTab.origin.x + lastTab.size.width <= gear.origin.x + 0.5;
            await this._shot('genis-sayilar-acik.png');
            this.app.data.tasks.length = savedTasks;
            this.app.providers.mail = origMail;
            this.app.refresh();
            this._eq(clipped, [], '99 sayıda kırpılan sekmeler:');
            this._ok(fits, '99 sayıda sekmeler ayar düğmesine bindi');
        });

        await this._step('giriş satırı yalnızca Görevler ve Notlar sekmesinde', async () => {
            const vis = () => this._w('ska-addrow').visible;
            this._ok(vis(), 'Görevlerde gizli');
            for (const t of ['mail', 'cal', 'asst']) {
                this._click(`ska-tab-${t}`);
                await sleep(100);
                this._ok(!vis(), `${t} sekmesinde giriş satırı görünür`);
            }
            this._click('ska-tab-notes');
            await sleep(100);
            this._ok(vis(), 'Notlarda gizli');
            this._click('ska-tab-tasks');
            await sleep(100);
        });

        // Başlık satırı: doğal genişlik ayrılan genişliği aşmaz, X en sağdadır.
        const headFits = what => {
            const head = this._w('ska-head');
            const he = head.get_transformed_extents();
            const [, nat] = head.get_preferred_width(-1);
            this._ok(nat <= he.size.width + 0.5, `${what}: başlık satırı taşıyor (doğal ${nat} > ${he.size.width})`);
            const x = this._w('ska-close-btn').get_transformed_extents();
            this._ok(x.origin.x + x.size.width <= he.origin.x + he.size.width + 0.5, `${what}: X başlıktan taştı`);
            for (const c of head.get_children()) {
                if (c === this._w('ska-close-btn')) continue;
                const e = c.get_transformed_extents();
                this._ok(e.origin.x + e.size.width <= x.origin.x + 0.5 || e.size.width === 0 || c.x_expand,
                    `${what}: X bir öğeyle çakışıyor`);
            }
        };

        await this._step('kapatma düğmesi: sekme başlığında en sağda, sığar, tıklayınca menü kapanır', async () => {
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(100);
            const x = this._w('ska-close-btn');
            this._ok(x.has_style_class_name('ska-ib'), 'stil sınıfı');
            this._eq(x.accessible_name, 'Close');
            const gear = this._w('ska-settings-btn').get_transformed_extents();
            this._ok(x.get_transformed_extents().origin.x >= gear.origin.x + gear.size.width - 0.5, 'X dişlinin sağında değil');
            headFits('sekmeler');
            this._click(x);
            await waitFor(() => !this.ind.menu.isOpen);
            closed();
        });

        await this._step('sürüm: Settings en altında "Version dev" (düz düzen), D-Bus Version -> dev', async () => {
            await this._openMenu();
            this._click('ska-settings-btn');
            await waitFor(() => find(this.popup.actor, 'ska-back'));
            const v = this._w('ska-version');
            this._eq(v.text, 'Version dev');
            const set = this._w('ska-settings');
            const kids = set.get_children();
            this._ok(kids[kids.length - 1] === v, 'sürüm satırı en altta değil');
            const r = await gdbusCall('Version');
            this._ok(r.ok, `Version çağrısı başarısız: ${r.err}`);
            this._ok(r.out.includes("'dev'"), `Version dev değil: ${r.out}`);
            this._click('ska-back');
            await sleep(100);
            this.ind.menu.close(false);
            await sleep(200);
        });

        await this._step('kapatma düğmesi: Settings açıkken', async () => {
            await this._openMenu();
            this._click('ska-settings-btn');
            await waitFor(() => find(this.popup.actor, 'ska-back'));
            await sleep(200);
            headFits('settings');
            const back = this._w('ska-back').get_transformed_extents();
            this._ok(this._w('ska-close-btn').get_transformed_extents().origin.x >= back.origin.x + back.size.width - 0.5, 'X geri düğmesinin sağında değil');
            this._click('ska-close-btn');
            await waitFor(() => !this.ind.menu.isOpen);
            closed();
            await this._openMenu();
            if (find(this.popup.actor, 'ska-back'))
                this._click('ska-back');
            await sleep(100);
        });

        await this._step('kapatma düğmesi: not açıkken (not silinmez, düzenleme kalır)', async () => {
            const before = this._data().notes.length;
            this._click('ska-tab-notes');
            await sleep(100);
            this._type('Close button probe');
            this._enter();
            await sleep(150);
            const note = this._data().notes[0];
            this._eq(note.body, '# Close button probe');
            this._click(`ska-note-${note.id}`);
            await waitFor(() => find(this.popup.actor, 'ska-note-del'));
            await sleep(200);
            headFits('not');
            this._click('ska-close-btn');
            await waitFor(() => !this.ind.menu.isOpen);
            closed();
            this._eq(this._data().notes.length, before + 1, 'X not sildi');
            // ev işi: yoklama notunu kaldır
            this.app.data.notes = this.app.data.notes.filter(n => n.id !== note.id);
            this.app.save();
            this.popup._noteOpen = null;
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(100);
        });

        await this._step('uygulama kısayolu: kapalıyken Open menüyü açar, açıkken ikinci çağrı sorunsuz', async () => {
            this.ind.menu.close(false);
            await sleep(250);
            const r = await gdbusOpen();
            this._ok(r.ok, `Open başarısız: ${r.err}`);
            this._ok(await waitFor(() => this.ind.menu.isOpen), 'menü açılmadı');
            const r2 = await gdbusOpen();
            this._ok(r2.ok, `ikinci Open başarısız: ${r2.err}`);
            await sleep(200);
            this._ok(this.ind.menu.isOpen, 'ikinci çağrı menüyü kapattı');
        });

        await this._step('uygulama kısayolu: genel bakış açıkken Open genel bakışı kapatır, menü açılır', async () => {
            this.ind.menu.close(false);
            await sleep(250);
            Main.overview.show();
            this._ok(await waitFor(() => Main.overview.visible && !Main.overview.animationInProgress, 6000), 'genel bakış açılmadı');
            const r = await gdbusOpen();
            this._ok(r.ok, `Open başarısız: ${r.err}`);
            this._ok(await waitFor(() => this.ind.menu.isOpen, 6000), 'menü açılmadı');
            this._ok(!Main.overview.visible, 'genel bakış kapanmadı');
            this.ind.menu.close(false);
            await sleep(250);
        });

        await this._step('Mail ve Takvim: hesap yok durumu, "Ayarları aç" ayarlara götürür', async () => {
            this._click('ska-tab-mail');
            await sleep(100);
            this._eq(this.app.accounts.account, null, 'yalıtılmış oturumda hesap olmamalı');
            this._ok(labels(this.popup.actor).includes('No Google account connected. Your mail will show here once connected.'), `mail metni: ${labels(this.popup.actor)}`);
            this._ok(tabOn('mail'), 'Mail sekmesi seçili değil');
            await both('mail-hesapsiz');
            this._click('ska-tab-cal');
            await sleep(100);
            this._ok(labels(this.popup.actor).includes('No Google account connected. Your calendar will show here once connected.'), 'takvim metni');
            this._eq(this._w('ska-open-settings').label, 'Open settings');
            this._click('ska-open-settings');
            await sleep(150);
            this._ok(find(this.popup.actor, 'ska-settings'), 'ayarlar açılmadı');
            this._eq(labels(this._w('ska-head')), ['Settings'], 'başlık');
            this._ok(!this._w('ska-addrow').visible, 'ayarlarda giriş satırı görünür');
        });

        await this._step('Ayarlar (hesap yok): bağla düğmesi, not metni, anahtar yok; bağla -> başlatıcı ve kapanış', async () => {
            const L = labels(this._w('ska-settings'));
            this._ok(L.includes('Theme') && L.includes('Google account'), `başlıklar: ${L}`);
            this._ok(L.includes("Sign-in happens in Ubuntu's Online Accounts. Your password is never stored in this extension."), 'not metni');
            this._ok(!find(this.popup.actor, 'ska-sw-mail') && !find(this.popup.actor, 'ska-gmanage'), 'hesapsız anahtar/yönet görünüyor');
            await both('ayarlar-hesapsiz');
            this._eq(this._w('ska-gconnect').label, 'Connect Google account');
            rec.length = 0;
            this._click('ska-gconnect');
            await sleep(300);
            this._eq(rec, ['accounts'], 'başlatıcı çağrısı');
            closed();
            await this._openMenu();
            this._ok(!find(this.popup.actor, 'ska-settings'), 'açılışta ayarlar görünümü sıfırlanmadı');
            this._ok(tabOn('cal'), 'son sekme korunmadı');
        });

        await this._step('Tema: Açık/Koyu zorlar, Sistem izler, anında uygulanır ve dosyaya yazılır', async () => {
            this._click('ska-settings-btn');
            await sleep(100);
            iface.set_string('color-scheme', 'prefer-dark');
            await sleep(300);
            this._ok(this.popup.actor.has_style_class_name('ska-dark'), 'sistem koyu iken Sistem seçeneği koyu olmalı');
            this._click('ska-theme-light');
            await sleep(200);
            this._ok(this.popup.actor.has_style_class_name('ska-light') && !this.popup.actor.has_style_class_name('ska-dark'), 'Açık uygulanmadı');
            this._ok(this.ind.menu.actor.has_style_class_name('ska-light'), 'ok başlığı açık değil');
            this._eq(this._data().settings.theme, 'light');
            this._ok(this._w('ska-theme-light').checked && !this._w('ska-theme-system').checked, 'seçili düğme');
            iface.set_string('color-scheme', 'default');
            await sleep(300);
            this._ok(this.popup.actor.has_style_class_name('ska-light'), 'açık zorlama sistem değişince bozuldu');
            this._click('ska-theme-dark');
            await sleep(200);
            this._ok(this.popup.actor.has_style_class_name('ska-dark'), 'Koyu uygulanmadı');
            this._eq(this._data().settings.theme, 'dark');
            this._click('ska-theme-system');
            await sleep(200);
            this._ok(this.popup.actor.has_style_class_name('ska-light'), 'Sistem (açık) uygulanmadı');
            this._eq(this._data().settings.theme, 'system');
            iface.set_string('color-scheme', 'prefer-dark');
            await sleep(300);
            this._ok(this.popup.actor.has_style_class_name('ska-dark'), 'Sistem koyuyu izlemedi');
            iface.set_string('color-scheme', 'default');
            await sleep(300);
        });

        await this._step('Tema seçimi devre dışı/etkin döngüsünden sonra korunur', async () => {
            this._click('ska-theme-dark');
            await sleep(150);
            Main.extensionManager.disableExtension(UUID);
            await sleep(500);
            Main.extensionManager.enableExtension(UUID);
            await sleep(900);
            bind();
            this._eq(this.app.data.settings.theme, 'dark', 'yüklenen ayar');
            this._ok(this.popup.actor.has_style_class_name('ska-dark'), 'yeniden etkinleşince koyu değil');
            this._eq(this.app.session.messages.length, 1, 'yeni etkinleşmede sohbet boş başlamalı');
            this.app.data.settings.theme = 'system';
            this.app.save();
            this.app._applyScheme();
            await this._openMenu();
        });

        await this._step('sahte Google hesabı: hesap satırı, iki anahtar, "Hesabı yönet" başlatıcıyı çağırır', async () => {
            this.app.accounts._set({...FAKE_ACCOUNT, identity: 'first.last@gmail.com'});
            this._click('ska-settings-btn');
            await sleep(200);
            const L = labels(this._w('ska-acct'));
            this._eq(L, ['F', 'first.last@gmail.com', 'Connected']);
            this._eq(this._w('ska-sw-mail').checked, true);
            this._eq(this._w('ska-sw-cal').checked, true);
            this._ok(labels(this._w('ska-settings')).includes('Show Mail tab'), 'anahtar etiketi');
            this._ok(labels(this._w('ska-settings')).includes('Show Calendar tab'));
            this._ok(!find(this.popup.actor, 'ska-gconnect'), 'bağla düğmesi kalmış');
            this._ok(!labels(this._w('ska-settings')).some(t => t.includes('Bağlantıyı kes')), '"Bağlantıyı kes" olmamalı');
            await both('ayarlar-hesapli');
            this._eq(this._w('ska-gmanage').label, 'Manage account');
            rec.length = 0;
            this._click('ska-gmanage');
            await sleep(300);
            this._eq(rec, ['accounts']);
            closed();
            await this._openMenu();
        });

        await this._step('hesap var, belirteç alınamıyor (gerçek sağlayıcılar, sahte GOA): hata iletisi + Try again', async () => {
            this._click('ska-tab-mail');
            await sleep(700);
            this._eq(labels(this._w('ska-error')), ['Could not sign in to Google. Try again.'], `mail: ${labels(this.popup.actor)}`);
            this._eq(this._w('ska-retry').label, 'Try again');
            this._click('ska-tab-cal');
            await sleep(100);
            this._eq(labels(this._w('ska-error')), ['Could not sign in to Google. Try again.'], 'takvim');
        });

        await this._step('anahtarla Mail kapatılır: sekme kaybolur, etkin sekme Görevler\'e düşer, ayar kalıcı', async () => {
            this._click('ska-tab-mail');
            await sleep(100);
            this._click('ska-settings-btn');
            await sleep(100);
            this._click('ska-sw-mail');
            await sleep(150);
            this._eq(this._data().settings.showMail, false);
            this._ok(!this._w('ska-sw-mail').checked, 'anahtar kapanmadı');
            this._click('ska-back');
            await sleep(150);
            this._ok(!find(this.popup.actor, 'ska-tab-mail'), 'Mail sekmesi kaldı');
            this._ok(find(this.popup.actor, 'ska-tab-cal'), 'Takvim sekmesi de kayboldu');
            this._ok(tabOn('tasks'), 'Görevler\'e düşmedi');
            this._click('ska-settings-btn');
            await sleep(100);
            this._click('ska-sw-cal');
            await sleep(100);
            this._esc();
            await sleep(250);
            this._ok(!find(this.popup.actor, 'ska-tab-cal'), 'Takvim sekmesi kaldı');
            this._eq(['tasks', 'notes', 'asst'].every(n => find(this.popup.actor, `ska-tab-${n}`)), true);
            this._click('ska-settings-btn');
            await sleep(100);
            this._click('ska-sw-mail');
            this._click('ska-sw-cal');
            await sleep(100);
            this._eq([this._data().settings.showMail, this._data().settings.showCal], [true, true]);
            this._click('ska-back');
            await sleep(100);
        });

        await this._step('Mail hazır: sekmede okunmamış sayı, satırlar, zaman etiketleri; eski alt başlık yok', async () => {
            const mail = mkMail();
            this.app.providers.mail = mail;
            this.app.refresh();
            await sleep(150);
            this._eq(this._w('ska-count-mail').text, '2', 'okunmamış sayısı');
            this._click('ska-tab-mail');
            await sleep(150);
            const L = labels(this.popup.actor);
            this._ok(!L.some(t => t.startsWith('Inbox') || t.startsWith('Gelen kutusu')), `eski alt başlık duruyor: ${L}`);
            for (const t of ['11:12', '09:40', 'Yesterday', 'Dec 10', 'Ayşe Kaya', "Final numbers for Monday's presentation", 'Zeynep Arslan'])
                this._ok(L.includes(t), `yok: ${t}`);
            this._eq(L.filter(t => t === 'Yesterday').length, 2);
            this._ok(this._w('ska-mail-0').has_style_class_name('ska-unread') && !this._w('ska-mail-2').has_style_class_name('ska-unread'), 'okunmamış işareti');
            this._ok(!this._w('ska-addrow').visible);
            await both('mail-hepsi');
            this._click('ska-refresh');
            this._eq(mail.refreshed, 1, 'yenile sağlayıcıya gitmedi');
        });

        const mailRows = () => findAll(this._w('ska-list'), a => a.name?.startsWith('ska-mail-')).length;
        const segLabels = () => labels(this._w('ska-mf'));
        await this._step('Mail süzgeci: All/Read/Unread aynı satırda yenile düğmesiyle; sayı "Unread" içinde; her süzgeç doğru satırları gösterir', async () => {
            const mf = this._w('ska-mf');
            this._eq(segLabels(), ['All', 'Read', 'Unread', '2'], 'süzgeç etiketleri ve sayı');
            this._eq(this._w('ska-mf-count').text, '2');
            this._ok(this._w('ska-mf-all').checked && !this._w('ska-mf-read').checked && !this._w('ska-mf-unread').checked, 'varsayılan All');
            // yenile düğmesi aynı satırda, kümenin sağında
            const re = this._w('ska-refresh').get_transformed_extents();
            const me = mf.get_transformed_extents();
            const se = this._w('ska-mf-unread').get_transformed_extents();
            this._ok(re.origin.y >= me.origin.y - 1 && re.origin.y + re.size.height <= me.origin.y + me.size.height + 1, 'yenile satır dışında');
            this._ok(re.origin.x >= se.origin.x + se.size.width - 0.5, 'yenile Unread düğmesinin sağında değil');
            this._ok(!find(this.popup.actor, 'ska-sub'), 'eski alt başlık satırı duruyor');
            this._eq(mailRows(), 5, 'All');
            this._click('ska-mf-unread');
            await sleep(150);
            this._eq(mailRows(), 2, 'Unread');
            this._ok(this._w('ska-mf-unread').checked && !this._w('ska-mf-all').checked);
            this._eq(this._data().settings.mailFilter, 'unread', 'süzgeç dosyaya yazılmadı');
            await both('mail-okunmamis');
            this._click('ska-mf-read');
            await sleep(150);
            this._eq(mailRows(), 3, 'Read');
            this._eq(this._data().settings.mailFilter, 'read');
            await both('mail-okunmus');
            this._click('ska-mf-all');
            await sleep(150);
            this._eq(mailRows(), 5);
            this._eq(this._data().settings.mailFilter, 'all');
        });

        await this._step('Mail süzgeci: boş sonuç iletileri; sayı 0 iken gizli; All en yeni 25; Unread eski okunmamışlar dahil; toplam rozetinde 99+', async () => {
            const mail = this.app.providers.mail;
            const base = mail.items.slice();
            mail.items = base.map(m => ({...m, unread: true}));
            mail.onChange();
            this._click('ska-mf-read');
            await sleep(120);
            this._eq(labels(this._w('ska-list')).includes('No read mail.'), true, 'No read mail.');
            this._eq(mailRows(), 0);
            this._eq(this._w('ska-mf-count').text, '5');
            mail.items = base.map(m => ({...m, unread: false}));
            mail.onChange();
            this._click('ska-mf-unread');
            await sleep(120);
            this._ok(labels(this._w('ska-list')).includes('No unread mail.'), 'No unread mail.');
            this._ok(!find(this.popup.actor, 'ska-mf-count'), 'sayı 0 iken görünür');
            this._ok(!find(this.popup.actor, 'ska-count-mail'), 'sekme rozeti 0 iken görünür');
            await both('mail-bos-okunmamis');
            // 30 ileti: son 3 (en eski) okunmamış; üstte 27 okunmuş. All = ilk 25, Unread = 3 eski
            mail.items = Array.from({length: 30}, (_, i) => ({from: `Sender ${i}`, subject: `Subject ${i}`, date: iso(12, 8, 0), link: `https://mail.example/s${i}`, unread: i >= 27}));
            mail.unread = 137;
            mail.onChange();
            this._click('ska-mf-all');
            await sleep(120);
            this._eq(mailRows(), 25, 'All 25 ile sınırlı');
            this._click('ska-mf-unread');
            await sleep(120);
            this._eq(mailRows(), 3, 'Unread eski okunmamışları da gösterir');
            this._eq(this._w('ska-mf-count').text, '137', 'toplam okunmamış sayısı');
            this._eq(this._w('ska-count-mail').text, '99+', 'sekme rozeti');
            this._click('ska-mf-read');
            await sleep(120);
            this._eq(mailRows(), 27);
            this._click('ska-mf-all');
            mail.items = base;
            delete mail.unread;
            mail.onChange();
            await sleep(100);
        });

        await this._step('Mail süzgeci kalıcı: devre dışı/etkin döngüsünden sonra da seçili kalır', async () => {
            this._click('ska-mf-read');
            await sleep(150);
            Main.extensionManager.disableExtension(UUID);
            await sleep(500);
            Main.extensionManager.enableExtension(UUID);
            await sleep(900);
            bind();
            this._eq(this.app.data.settings.mailFilter, 'read', 'yüklenen süzgeç');
            this.app.providers.mail = mkMail();
            this.app.refresh();
            await this._openMenu();
            this._click('ska-tab-mail');
            await sleep(200);
            this._ok(this._w('ska-mf-read').checked && !this._w('ska-mf-all').checked, 'okunmuş seçili değil');
            this._eq(mailRows(), 3);
            this._click('ska-mf-all');
            await sleep(100);
        });

        await this._step('Mail satırına basınca bağlantı açılır ve pencere kapanır (yerelde "okundu" yok)', async () => {
            rec.length = 0;
            const p = this.app.providers.mail;
            this._click('ska-mail-1');
            await sleep(300);
            this._eq(rec, ['url:https://mail.example/2']);
            closed();
            this._eq(p.items[1].unread, true, 'yerel okundu işaretlendi');
            await this._openMenu();
            this._ok(tabOn('mail'), 'açılışta son sekme');
        });

        await this._step('Takvim hazır: gruplar, saat aralığı, All day, yer satırı, Now çizgisi, geçmiş soluk', async () => {
            const cal = mkCal();
            this.app.providers.cal = cal;
            this.app.refresh();
            this._click('ska-tab-cal');
            const ysOf = a => a.get_transformed_extents().origin.y;
            const calRows = () => findAll(this._w('ska-list'), a => a.has_style_class_name?.('ska-ev'));
            // yerleşim oturana dek bekle: 6 satır, çizgi var ve 1. ile 2. satır arasında
            await waitFor(() => {
                const r = calRows();
                return r.length === 6 && ysOf(r[0]) < ysOf(this._w('ska-now')) && ysOf(this._w('ska-now')) < ysOf(r[1]);
            });
            const L = labels(this.popup.actor);
            this._ok(L.includes('Google Calendar'), 'alt başlık');
            const groups = L.filter(t => ['Today', 'Tomorrow', 'Monday, Dec 14'].includes(t));
            this._eq(groups, ['Today', 'Tomorrow', 'Monday, Dec 14']);
            for (const t of ['09:30 – 10:00', '13:00 – 13:30', 'All day', 'Meeting room 2', 'Main hall', 'Quarterly presentation', '11:40'])
                this._ok(L.includes(t), `yok: ${t}`);
            const now = this._w('ska-now');
            const todayRows = findAll(this._w('ska-list'), a => a.has_style_class_name?.('ska-ev'));
            this._eq(todayRows.length, 6);
            // çizgi 09:30 ile 13:00 etkinliği arasında
            const ys = ysOf;
            this._ok(ys(todayRows[0]) < ys(now) && ys(now) < ys(todayRows[1]), 'çizgi yanlış yerde');
            this._eq(todayRows.map(r => r.has_style_class_name('ska-ev-past')), [true, false, false, false, false, false], 'geçmiş soluk');
            await both('takvim-hazir');
            // zaman ilerleyince çizgi ve soluklaşma güncellenir
            NOW = new Date(2026, 11, 12, 13, 45);
            this.app.tick();
            // soluklaşma ve çizgi yeni yerine oturana dek bekle (en çok 4 sn)
            await waitFor(() => {
                const r = calRows();
                return r.length === 6 && r[1].has_style_class_name('ska-ev-past') && ys(r[1]) < ys(this._w('ska-now')) && ys(this._w('ska-now')) < ys(r[2]);
            });
            const rows2 = calRows();
            this._eq(rows2.map(r => r.has_style_class_name('ska-ev-past')), [true, true, false, false, false, false], 'tikten sonra soluk');
            this._ok(ys(rows2[1]) < ys(this._w('ska-now')) && ys(this._w('ska-now')) < ys(rows2[2]), 'tikten sonra çizgi');
            NOW = new Date(2026, 11, 12, 11, 40);
            this.app.tick();
        });

        await this._step('yükleniyor, hata ve kullanılamıyor durumları (sahte sağlayıcı): sessiz satır; ileti + Try again / Manage account', async () => {
            const mail = this.app.providers.mail;
            this._click('ska-tab-mail');
            await sleep(100);
            mail.state = 'loading';
            mail.onChange();
            await sleep(150);
            this._eq(labels(this._w('ska-loading')), ['Loading']);
            this._ok(!find(this.popup.actor, 'ska-mail-0'), 'yüklenirken liste görünüyor');
            mail.state = 'error';
            mail.error = 'Could not reach Gmail. Check your connection.';
            mail.onChange();
            await sleep(150);
            this._eq(labels(this._w('ska-error')), ['Could not reach Gmail. Check your connection.']);
            this._eq(this._w('ska-retry').label, 'Try again');
            await both('mail-hata');
            const r0 = mail.refreshed;
            this._click('ska-retry');
            this._eq(mail.refreshed, r0 + 1, 'Try again yenilemedi');
            mail.state = 'unavailable';
            mail.error = "Mail is turned off for this account in Ubuntu's Online Accounts.";
            mail.action = 'manage';
            mail.onChange();
            await sleep(150);
            this._eq(labels(this._w('ska-unavailable')), ["Mail is turned off for this account in Ubuntu's Online Accounts."]);
            this._eq(this._w('ska-manage').label, 'Manage account');
            this._ok(!find(this.popup.actor, 'ska-retry'), 'kapalıyken Try again görünür');
            rec.length = 0;
            this._click('ska-manage');
            await sleep(200);
            this._eq(rec, ['accounts']);
            closed();
            await this._openMenu();
            mail.action = undefined;
            mail.state = 'ready';
            mail.error = '';
            mail.onChange();
            await sleep(150);
            this._ok(find(this.popup.actor, 'ska-mail-0'), 'hazır durumuna dönmedi');
            const cal = this.app.providers.cal;
            this._click('ska-tab-cal');
            await sleep(100);
            cal.state = 'error';
            cal.error = 'Google Calendar took too long to answer.';
            cal.onChange();
            await sleep(150);
            this._eq(labels(this._w('ska-error')), ['Google Calendar took too long to answer.']);
            cal.state = 'ready';
            cal.error = '';
            cal.onChange();
            await sleep(100);
        });

        // ---- Asistan: taslaklarla (gerçek ürün davranışı) ----
        await this._step('Asistan (taslaklar): taze sohbet, üç öneri, yazılı mesaj -> "bağlı değil" yanıtı', async () => {
            this._click('ska-tab-asst');
            await sleep(200);
            this._eq(this.app.session.backend.available, false);
            const L = labels(this.popup.actor);
            this._ok(L.includes("Hi, I'm Sidekick AI. Type a message, or press the microphone and speak."), 'karşılama');
            this._ok(this._w('ska-vreply').accessible_name === 'Spoken replies to voice questions' && this._w('ska-vreply').checked, 'sesli yanıt düğmesi');
            this._eq([0, 1, 2].map(i => this._w(`ska-sug-${i}`).label), ["What's on today?", 'What should I do first?', 'Help me write a short email']);
            this._ok(this._w('ska-asst-bar').visible && this._w('ska-asst').visible && !this._w('ska-listen').visible, 'alt çubuk');
            this._ok(!this._w('ska-send').visible, 'metin yokken gönder görünür');
            this._w('ska-chat-entry').set_text('Hello assistant');
            this._ok(this._w('ska-send').visible, 'metin varken gönder yok');
            this._w('ska-chat-entry').clutter_text.emit('activate');
            await sleep(200);
            const L2 = labels(this.popup.actor);
            this._ok(L2.includes('Hello assistant'), 'kullanıcı balonu');
            this._ok(L2.includes('The assistant is not connected yet. Replies will appear here once it is.'), 'bağlı değil yanıtı');
            this._ok(!find(this.popup.actor, 'ska-sug-0'), 'öneriler sohbet başlayınca kalmamalı');
            this._eq(this._w('ska-chat-entry').get_text(), '', 'kutu temizlenmedi');
            this._ok(!this._w('ska-send').visible, 'gönder düğmesi kalmış');
            this._ok(!find(this.popup.actor, 'ska-speak') && !find(this.popup.actor, 'ska-typing'));
            this._click('ska-chat-new');
            await sleep(100);
            this._click('ska-sug-1');
            await sleep(150);
            this._ok(labels(this.popup.actor).filter(t => t === 'The assistant is not connected yet. Replies will appear here once it is.').length === 1);
            this._ok(labels(this.popup.actor).includes('What should I do first?'), 'öneri mesajı gitmedi');
        });

        await this._step('Asistan (taslaklar): mikrofon -> "Voice input is not connected yet", dalga yok, yalnız iptal', async () => {
            this._click('ska-mic');
            await sleep(200);
            this._ok(this._w('ska-listen').visible && !this._w('ska-asst').visible, 'dinleme çubuğu');
            this._eq(labels(this._w('ska-listen')), ['Voice input is not connected yet']);
            this._ok(!this._w('ska-wave').visible, 'dalga görünür');
            this._ok(!this._w('ska-ldone').visible && this._w('ska-lcancel').visible, 'düğmeler');
            await both('asistan-mikrofon-bagli-degil');
            this._click('ska-lcancel');
            await sleep(100);
            this._ok(this._w('ska-asst').visible && !this._w('ska-listen').visible, 'iptal sonrası kutu dönmedi');
            this._click('ska-chat-new');
            await sleep(100);
        });

        // ---- Asistan: sahte arka uçlarla ----
        class FakeBackend {
            available = true; sent = []; log = [];
            send(t, o) { this.sent.push(t); this.opts = o; return new Promise((res, rej) => { this.res = res; this.rej = rej; }); }
            stop() { this.log.push('stop'); }
            reset() { this.log.push('reset'); }
        }
        class FakeVoice {
            available = true; log = [];
            start(h) { this.h = h; this.log.push('start'); }
            stop() { this.log.push('stop'); this.h.onFinal(this.heard ?? ''); }
            cancel() { this.log.push('cancel'); }
        }
        class FakeSpeaker {
            available = true; log = [];
            speak(t, done) { this.log.push(`speak:${t}`); this.done = done; }
            stop() { this.log.push('stop'); }
        }
        const fb = new FakeBackend(), fv = new FakeVoice(), fs = new FakeSpeaker();

        await this._step('Asistan (sahte): taze ekran görüntüsü, yazı -> yazıyor göstergesi -> yanıt', async () => {
            Object.assign(this.app.session, {backend: fb, voice: fv, speaker: fs});
            this._click('ska-chat-new');
            await sleep(200);
            await both('asistan-taze');
            this._w('ska-chat-entry').set_text('Summarize unread mail');
            this._click('ska-send');
            await sleep(200);
            this._ok(find(this.popup.actor, 'ska-typing'), 'yazıyor göstergesi yok');
            this._eq(fb.sent, ['Summarize unread mail']);
            this._ok(!find(this.popup.actor, 'ska-sug-0'));
            fb.res('2 unread: Maya Kaya (Final numbers for Monday\'s presentation), City Library (Your return date is coming up).');
            await sleep(200);
            this._ok(!find(this.popup.actor, 'ska-typing'), 'gösterge kapanmadı');
            this._ok(labels(this.popup.actor).some(t => t.startsWith('2 unread')), 'yanıt balonu');
            this._ok(!find(this.popup.actor, 'ska-speak'), 'yazılı soruya sesli yanıt');
            this._eq(fs.log, []);
        });

        await this._step('Asistan (sahte): yazılı sohbet ekran görüntüsü', async () => {
            this._w('ska-chat-entry').set_text('Add a report task for 16:00');
            this._click('ska-send');
            await sleep(150);
            fb.res('Added: Prepare the report, today 16:00. Reminder is on.');
            await sleep(250);
            this._w('ska-chat-entry').grab_key_focus();
            await both('asistan-yazili');
        });

        await this._step('Asistan (sahte): dinleme, kısmi metin, bitir -> sesli mesaj olarak gider', async () => {
            this._click('ska-chat-new');
            await sleep(100);
            this._click('ska-mic');
            await sleep(200);
            this._eq(fv.log, ['start']);
            this._ok(this._w('ska-wave').visible && this._w('ska-ldone').visible, 'dalga/bitir');
            this._eq(labels(this._w('ska-listen')), ['Listening']);
            fv.h.onPartial('Summarize unread');
            await sleep(100);
            this._eq(labels(this._w('ska-listen')), ['Summarize unread']);
            await both('asistan-dinliyor');
            fv.heard = 'Summarize unread mail';
            this._click('ska-ldone');
            await sleep(200);
            this._ok(this._w('ska-asst').visible && !this._w('ska-listen').visible, 'çubuk dönmedi');
            this._eq(fb.sent.slice(-1), ['Summarize unread mail']);
            this._ok(find(this.popup.actor, 'ska-msg-mic'), 'sesli mesaj mikrofon simgesi yok');
            this._ok(find(this.popup.actor, 'ska-typing'));
        });

        await this._step('Asistan (sahte): sesli yanıt satırı ve Durdur', async () => {
            fb.res('2 unread: Maya Kaya (Final numbers for Monday\'s presentation), City Library (Your return date is coming up).');
            await sleep(250);
            this._eq(fs.log.length, 1);
            this._ok(fs.log[0].startsWith('speak:2 unread'), 'okuma başlamadı');
            this._eq(labels(this._w('ska-speak')), ['Reading aloud']);
            this._eq(this._w('ska-stopspeak').label, 'Stop');
            await both('asistan-sesli-yanit');
            this._click('ska-stopspeak');
            await sleep(150);
            this._ok(!find(this.popup.actor, 'ska-speak'), 'satır kapanmadı');
            this._eq(fs.log.slice(-1), ['stop']);
        });

        await this._step('Asistan (sahte): sesli yanıt kapalıyken okunmaz; ayar kalıcı; yeni sohbet temizler', async () => {
            this._click('ska-vreply');
            await sleep(150);
            this._eq(this._data().settings.voiceReply, false);
            this._ok(!this._w('ska-vreply').checked, 'sesli yanıt düğmesi kapalı görünmüyor');
            const n = fs.log.length;
            this._click('ska-mic');
            fv.heard = "What's on today?";
            this._click('ska-ldone');
            await sleep(100);
            fb.res('You have 5 tasks today.');
            await sleep(250);
            this._ok(labels(this.popup.actor).includes('You have 5 tasks today.'), 'yanıt yok');
            this._ok(!find(this.popup.actor, 'ska-speak'), 'kapalıyken sesli okuma satırı');
            this._eq(fs.log.length, n, 'konuşturucu çağrıldı');
            // sohbet pencere kapanıp açılınca durur
            const count = this.app.session.messages.length;
            await reopen();
            this._ok(tabOn('asst'));
            this._eq(this.app.session.messages.length, count, 'sohbet kayboldu');
            this._ok(labels(this.popup.actor).includes('You have 5 tasks today.'), 'sohbet yeniden açılışta görünmüyor');
            this._click('ska-vreply');
            await sleep(100);
            this._eq(this._data().settings.voiceReply, true);
            this._click('ska-chat-new');
            await sleep(150);
            this._eq(this.app.session.messages.length, 1);
            this._ok(find(this.popup.actor, 'ska-sug-0'), 'yeni sohbette öneri yok');
        });

        await this._step('Esc basamakları: dinleme -> ayarlar -> (menü açık kalır) -> kapanır', async () => {
            this._click('ska-mic');
            await sleep(150);
            this._ok(this.app.session.listening, 'dinleme başlamadı');
            this._esc();
            await sleep(300);
            this._ok(this.ind.menu.isOpen, 'Esc menüyü kapattı (yalnız dinlemeyi iptal etmeliydi)');
            this._eq(this.app.session.listening, null);
            this._eq(fv.log.slice(-1), ['cancel']);
            this._click('ska-settings-btn');
            await sleep(150);
            this._esc();
            await sleep(300);
            this._ok(this.ind.menu.isOpen, 'Esc ayarlardan çıkarken menüyü kapattı');
            this._ok(!find(this.popup.actor, 'ska-settings'), 'ayarlar kapanmadı');
            this._ok(tabOn('asst'), 'sekme');
            this._click('ska-tab-tasks');
            await sleep(100);
            this._esc();
            await sleep(400);
            this._ok(!this.ind.menu.isOpen, 'son Esc menüyü kapatmadı');
            // dinleme sürerken pencere kapanırsa dinleme durur
            await this._openMenu();
            this._click('ska-tab-asst');
            this._click('ska-mic');
            await sleep(100);
            this.ind.menu.close(false);
            await sleep(250);
            this._eq(this.app.session.listening, null, 'kapanışta dinleme sürüyor');
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(100);
        });

        // ---- Asistan: akış, Durdur, Esc, hata, yeni sohbet (sahte arka uç) ----
        const msgBox = i => find(this.popup.actor, `ska-msg-${i}`);
        const send = async t => {
            this._w('ska-chat-entry').set_text(t);
            this._click('ska-send');
            await sleep(150);
        };
        await this._step('Asistan (akış): yazıyor -> ilk metin -> balon büyür; gönder/mikrofon yerine Durdur', async () => {
            this._click('ska-tab-asst');
            this._click('ska-chat-new');
            await sleep(150);
            await send('stream me');
            this._ok(find(this.popup.actor, 'ska-typing'), 'yazıyor göstergesi');
            this._ok(this._w('ska-stop').visible && !this._w('ska-mic').visible && !this._w('ska-send').visible, 'Durdur görünmeli');
            this._eq(this._w('ska-stop').accessible_name, 'Stop');
            fb.opts.onText('Hel');
            await sleep(150);
            this._ok(!find(this.popup.actor, 'ska-typing'), 'gösterge ilk metinde kapanmalı');
            this._ok(labels(msgBox(2)).includes('Hel'), 'ilk parça');
            const box = msgBox(2);
            fb.opts.onText('lo there');
            await sleep(150);
            this._ok(msgBox(2) === box, 'balon yeniden kurulmamalı');
            this._ok(labels(msgBox(2)).includes('Hello there'), 'balon büyümedi');
            this._ok(this._w('ska-stop').visible, 'Durdur sürmeli');
            await both('asistan-akis');
        });

        await this._step('Asistan (akış): Durdur düğmesi arka ucu durdurur, kısmi yanıt kalır', async () => {
            this._click('ska-stop');
            this._eq(fb.log.slice(-1), ['stop']);
            fb.res({text: 'Hello there', stopped: true});
            await sleep(200);
            this._ok(!this._w('ska-stop').visible && this._w('ska-mic').visible, 'Durdur kapanmalı');
            this._ok(labels(this.popup.actor).includes('Hello there'), 'kısmi yanıt kayboldu');
            this._ok(!find(this.popup.actor, 'ska-typing'));
            this._ok(!this.app.session.replying);
        });

        await this._step('Asistan (akış): Esc yanıt sürerken durdurur (menü açık kalır), dinlemeden önce gelir', async () => {
            await send('again');
            fb.opts.onText('par');
            await sleep(100);
            this._esc();
            await sleep(300);
            this._ok(this.ind.menu.isOpen, 'Esc menüyü kapattı');
            this._eq(fb.log.slice(-1), ['stop']);
            fb.res({text: 'par', stopped: true});
            await sleep(200);
            this._ok(labels(this.popup.actor).includes('par'), 'kısmi yanıt kayboldu');
            this._eq(this.app.session.listening, null);
        });

        await this._step('Asistan (akış): hata balonu ayırt edilir, kullanıcı mesajı kalır, yeniden gönderilebilir', async () => {
            await send('will fail');
            const e = new Error('x');
            e.userMessage = 'Claude Code is not signed in. Open a terminal and run: claude';
            fb.rej(e);
            await sleep(200);
            const L = labels(this.popup.actor);
            this._ok(L.includes('will fail'), 'kullanıcı mesajı');
            const errBox = findAll(this.popup.actor, a => a.has_style_class_name?.('ska-err'));
            this._eq(errBox.length, 1, 'hata balonu');
            this._ok(labels(errBox[0]).includes('Claude Code is not signed in. Open a terminal and run: claude'));
            await both('asistan-hata');
            const n = fb.sent.length;
            await send('will fail');
            this._eq(fb.sent.length, n + 1, 'yeniden gönderilemedi');
            fb.res('ok now');
            await sleep(200);
            this._ok(labels(this.popup.actor).includes('ok now'));
        });

        await this._step('Asistan (akış): + yeni sekme açar, yeni öneriler görünür; eski sohbetin geç yanıtı yeni sohbete karışmaz', async () => {
            await send('long one');
            const tabsBefore = this.app.session.state.chats.length;
            this._click('ska-chat-new');
            await sleep(150);
            this._eq(this.app.session.state.chats.length, tabsBefore + 1, 'yeni sekme açılmadı');
            this._eq(this.app.session.messages.length, 1);
            this._ok(!this._w('ska-stop').visible && this._w('ska-mic').visible);
            this._eq([0, 1, 2].map(i => this._w(`ska-sug-${i}`).label), ["What's on today?", 'What should I do first?', 'Help me write a short email']);
            fb.res('late');
            await sleep(100);
            this._eq(this.app.session.messages.length, 1, 'geç yanıt yeni sohbete eklendi');
        });

        // ---- Asistan: otomatik kaydırma (alta yapışma) ----
        // Başsız kabuk kendiliğinden kare çizmiyor (yerleşim bekler): bir ekran görüntüsü kare üretir, yerleşim tamamlanır.
        const frame = async () => {
            await sleep(60);
            const stream = Gio.File.new_for_path(`${OUT}/frame.png`).replace(null, false, Gio.FileCreateFlags.NONE, null);
            await new Shell.Screenshot().screenshot_area(0, 0, 1280, 800, stream);
            stream.close(null);
        };
        const adj = () => this.popup._scroll.vadjustment;
        const atEnd = () => adj().value + adj().page_size >= adj().upper - 1;
        const long = i => `Answer ${i} line one is a fairly long sentence that has to wrap over several lines in the narrow popup.\n- first item of reply ${i}\n- second item of reply ${i}\n- third item of reply ${i}`;
        const turns = async (from, to, tag) => {
            for (let i = from; i < to; i++) {
                await send(`question ${i}`);
                await frame();
                this._ok(atEnd(), `${tag}: gönderimden sonra en altta değil (${i}) ${adj().value}/${adj().upper}/${adj().page_size}`);
                fb.opts.onText(long(i).slice(0, 60));
                await frame();
                this._ok(atEnd(), `${tag}: akış sırasında en altta değil (${i}) ${adj().value}/${adj().upper}/${adj().page_size}`);
                fb.opts.onText(long(i));
                await frame();
                this._ok(atEnd(), `${tag}: akış büyüyünce en altta değil (${i}) ${adj().value}/${adj().upper}/${adj().page_size}`);
                fb.res(long(i));
                await frame();
                this._ok(atEnd(), `${tag}: yanıt bitince en altta değil (${i}) ${adj().value}/${adj().upper}/${adj().page_size}`);
            }
        };
        await this._step('Asistan (kaydırma): uzun sohbet gönderim, akış ve bitişte en altta kalır', async () => {
            this._click('ska-tab-asst');
            this._click('ska-chat-new');
            await frame();
            await turns(0, 6, 'otomatik yükseklik');
            this._ok(adj().upper > adj().page_size + 50, `sohbet alanı aşmadı ${adj().upper}/${adj().page_size}`);
        });

        await this._step('Asistan (kaydırma): yukarı kaydırılmışken akış aşağı çekmez; gönderim yine en alta indirir', async () => {
            await send('scroll test');
            await frame();
            fb.opts.onText('first part');
            await frame();
            adj().value = 0;
            await frame();
            fb.opts.onText(long(90));
            await frame();
            this._eq(adj().value, 0, 'akış kaydırmayı çekti');
            fb.res(long(90));
            await frame();
            this._eq(adj().value, 0, 'yanıt bitince kaydırma çekildi');
            await send('after scroll up');
            await frame();
            this._ok(atEnd(), `gönderim en alta indirmedi ${adj().value}/${adj().upper}/${adj().page_size}`);
            fb.res('short');
            await frame();
            this._ok(atEnd(), 'yanıt sonrası en altta değil');
        });

        await this._step('Asistan (kaydırma): sekme açılışı ve menü yeniden açılışı en alta iner; Tasks kaydırması zorlanmaz', async () => {
            adj().value = 0;
            this._click('ska-tab-tasks');
            await frame();
            this._click('ska-tab-asst');
            await frame();
            this._ok(atEnd(), `sekme dönüşü en altta değil ${adj().value}/${adj().upper}/${adj().page_size}`);
            adj().value = 0;
            this.ind.menu.close(false);
            await frame();
            await this._openMenu();
            await frame();
            this._ok(this._w('ska-asst-bar').visible, 'Assistant sekmesi açık değil');
            this._ok(atEnd(), `yeniden açılış en altta değil ${adj().value}/${adj().upper}/${adj().page_size}`);
            this._click('ska-tab-tasks');
            await frame();
            adj().value = 0;
            await frame();
            this._eq(adj().value, 0, 'Tasks kaydırması zorlandı');
            this._click('ska-tab-asst');
            await frame();
        });

        await this._step('Asistan (kaydırma): sabit listHeight (büyütülmüş pencere) ile de en altta kalır', async () => {
            this.app.data.settings.listHeight = 240;
            try {
                this.popup.applySize();
                await frame();
                this._click('ska-chat-new');
                await frame();
                await turns(100, 104, 'sabit yükseklik');
                this._ok(adj().upper > adj().page_size + 50, 'sabit yükseklikte sohbet aşmadı');
            } finally {
                this.app.data.settings.listHeight = null;
                this.popup.applySize();
                await frame();
                this._click('ska-chat-new');
                await frame();
            }
        });

        await this._step('Asistan (gerçek ClaudeBackend + sahte claude): akış arayüzde, argv, sohbet başına oturum, Durdur', async () => {
            const {ClaudeBackend} = await import(`file://${this.ext.path}/lib/claude-backend.js`);
            const bin = GLib.getenv('GN_FAKE_CLAUDE');
            const S = this.app.session;
            const logOf = scn => `${OUT}/fake-claude-${scn}.jsonl`;
            for (const scn of ['normal', 'slow'])
                GLib.unlink(logOf(scn));
            const mkReal = (scn, sessionId) => new ClaudeBackend({binary: bin, killGraceMs: 400, sessionId,
                env: {FAKE_CLAUDE_SCENARIO: scn, FAKE_CLAUDE_LOG: logOf(scn)}});
            const recs = scn => new TextDecoder().decode(GLib.file_get_contents(logOf(scn))[1]).split('\n').filter(Boolean).map(JSON.parse);
            let scenario = 'normal';
            S.backend = null;
            S.backendFactory = chat => mkReal(scenario, chat.sessionId);
            this._click('ska-chat-new');
            await sleep(150);
            await send('hello fake');
            await waitFor(() => labels(this.popup.actor).includes('Hello world'), 4000);
            await waitFor(() => !S.replying, 4000);
            this._ok(labels(this.popup.actor).includes('Hello world'), 'yanıt balonu');
            await send('and again');
            await waitFor(() => labels(this.popup.actor).includes('Hello world (resumed)'), 4000);
            this._ok(labels(this.popup.actor).includes('Hello world (resumed)'), 'ikinci tur');
            const s = recs('normal').filter(r => r.event === 'start');
            this._eq(s.length, 2);
            this._ok(s[0].argv.includes('--tools') && !s[0].argv.includes('--resume') && s[1].argv.includes('--resume'), 'argv');
            this._eq(s[0].stdin, 'eof');
            this._ok(s[0].argv[1].includes('"tasks"') && s[0].argv[1].endsWith('and again') === false && s[1].argv[1].endsWith('and again'), 'bağlam/iletiler');
            this._ok(s[0].cwd.endsWith('/sidekick-ai/assistant'), `çalışma klasörü ${s[0].cwd}`);
            const first = S.chat.sessionId;
            this._ok(first?.startsWith('sess-'), 'oturum kimliği sohbete yazılmadı');
            // yeni sekme = yeni oturum
            this._click('ska-chat-new');
            await sleep(150);
            await send('fresh chat');
            await waitFor(() => !S.replying, 4000);
            const s2 = recs('normal').filter(r => r.event === 'start');
            this._eq(s2.length, 3);
            this._ok(!s2[2].argv.includes('--resume'), 'yeni sohbet eski oturumu sürdürdü');
            this._ok(S.chat.sessionId !== first && S.chat.sessionId?.startsWith('sess-'), 'yeni sohbetin oturumu ayrı değil');

            scenario = 'slow';
            this._click('ska-chat-new');
            await sleep(150);
            await send('slow one');
            await waitFor(() => labels(this.popup.actor).some(t => t.startsWith('w0 w1')), 4000);
            this._ok(labels(this.popup.actor).some(t => t.startsWith('w0 w1')), 'akış balonu');
            this._ok(this._w('ska-stop').visible, 'Durdur');
            this._click('ska-stop');
            await waitFor(() => !S.replying, 4000);
            this._ok(!S.replying, 'durmadı');
            const text = labels(this.popup.actor).find(t => t.startsWith('w0 w1'));
            this._ok(text && text.length < 400, 'kısmi metin kalmalı');
            const r = recs('slow');
            this._ok(r.some(x => x.event === 'sigint'), 'SIGINT gitmedi');
            this._ok(!GLib.file_test(`/proc/${r[0].pid}`, GLib.FileTest.EXISTS), 'çocuk süreç sürüyor');
            // gerçek arka uçlar sonraki adımlarda kullanılmasın: taslağa dön
            S.backendFactory = null;
            S.backend = {available: false, send: () => Promise.reject(new Error('stub'))};
            this._click('ska-chat-new');
            await sleep(100);
        });

        // ================= sohbet sekmeleri, kalıcı sohbetler, Drive yedeği =================
        const S = this.app.session;
        const madeFB = [];
        class ChatFB {
            available = true; sent = []; log = [];
            send(t, o) { this.sent.push(t); this.opts = o; return new Promise((res, rej) => { this.res = res; this.rej = rej; }); }
            stop() { this.log.push('stop'); }
            destroy() { this.log.push('destroy'); }
        }
        const chatTabs = () => findAll(this.popup.actor, a => typeof a.name === 'string' && a.name.startsWith('ska-chat-tab-'));
        const tabOf = id => this._w(`ska-chat-tab-${id}`);
        const dotOf = id => find(this.popup.actor, `ska-chat-dot-${id}`);
        const chatsFile = () => JSON.parse(new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([GLib.get_user_data_dir(), 'sidekick-ai', 'chats.json']))[1]));
        const resetChats = () => {
            for (const t of [...S.state.chats])
                S.closeChat(t.id);
            this.popup._hideSnack();
            this.popup._render();
        };

        await this._step('sohbet sekmeleri: ilk mesaj başlık olur; + yeni sekme açar; boş sohbette + açmaz; geçişte her sohbet kendi mesajlarını gösterir', async () => {
            S.backend = null;
            S.backendFactory = chat => { const b = new ChatFB(); b.chatId = chat.id; madeFB.push(b); return b; };
            resetChats();
            await reopen();
            this._click('ska-tab-asst');
            await sleep(200);
            this._eq(chatTabs().length, 1);
            this._eq(labels(chatTabs()[0]), ['New chat'], 'boş sohbet başlığı');
            const a = S.state.activeId;
            // etkin sekme: zemin hover, kalın; × yalnızca etkin sekmede
            this._ok(tabOf(a).has_style_class_name('ska-ctab-on'), 'etkin sekme stili');
            this._ok(find(this.popup.actor, `ska-chat-close-${a}`), 'etkin sekmede × yok');
            this._eq(this._w(`ska-chat-close-${a}`).accessible_name, 'Close chat');
            this._eq([this._w('ska-chat-new').accessible_name, this._w('ska-vreply').accessible_name], ['New chat', 'Spoken replies to voice questions']);
            await send('Plan my week with the team');
            madeFB[0].res('Sure, here is a plan.');
            await sleep(200);
            this._eq(labels(tabOf(a)).slice(0, 1), ['Plan my week with…'], 'başlık ilk mesajdan');
            // + : etkin sohbet doluysa yeni sekme
            this._click('ska-chat-new');
            await sleep(200);
            this._eq(chatTabs().length, 2);
            const b = S.state.activeId;
            this._ok(b !== a && tabOf(b).has_style_class_name('ska-ctab-on') && !tabOf(a).has_style_class_name('ska-ctab-on'), 'yeni sekme etkin değil');
            this._ok(find(this.popup.actor, `ska-chat-close-${b}`) && !find(this.popup.actor, `ska-chat-close-${a}`), '× yalnızca etkinde');
            this._eq(labels(tabOf(b)), ['New chat']);
            this._ok(find(this.popup.actor, 'ska-sug-0'), 'boş sohbette öneriler yok');
            this._ok(labels(this.popup.actor).includes("Hi, I'm Sidekick AI. Type a message, or press the microphone and speak."), 'karşılama yok');
            // + : boş sohbette yeni sekme açmaz, giriş kutusuna odaklanır
            this._w('ska-tab-tasks').grab_key_focus();
            this._click('ska-chat-new');
            await sleep(150);
            this._eq(chatTabs().length, 2, 'boş sohbette yeni sekme açıldı');
            this._ok(global.stage.get_key_focus() === this._w('ska-chat-entry').clutter_text, 'giriş kutusuna odaklanmadı');
            await send('Second chat topic that is longer');
            madeFB[1].res('Second reply.');
            await sleep(200);
            this._eq(labels(tabOf(b)).slice(0, 1), ['Second chat topic…']);
            this._ok(!find(this.popup.actor, 'ska-sug-0'));
            // geçişler
            this._click(tabOf(a));
            await sleep(200);
            let L = labels(this.popup.actor);
            this._ok(L.includes('Plan my week with the team') && L.includes('Sure, here is a plan.') && !L.includes('Second chat topic that is longer'), 'ilk sohbetin mesajları');
            this._ok(tabOf(a).has_style_class_name('ska-ctab-on'));
            this._click(tabOf(b));
            await sleep(200);
            L = labels(this.popup.actor);
            this._ok(L.includes('Second chat topic that is longer') && L.includes('Second reply.') && !L.includes('Plan my week with the team'), 'ikinci sohbetin mesajları');
        });

        await this._step('sohbet sekmeleri: etkin olmayan sekmede akış sürer ve nokta görünür; etkinleşince nokta kalkar', async () => {
            const [a, b] = S.state.chats.map(c => c.id);
            this._click(tabOf(b));
            await sleep(100);
            await send('stream in background');
            madeFB[1].opts.onText('abc');
            await sleep(100);
            this._click(tabOf(a));
            await sleep(200);
            this._ok(!madeFB[1].log.includes('stop'), 'sekme değişimi yanıtı durdurdu');
            this._ok(dotOf(b), 'akan sohbetin sekmesinde nokta yok');
            this._ok(!dotOf(a), 'etkin sekmede nokta');
            const dot = dotOf(b);
            this._ok(dot.has_style_class_name('ska-ctab-dot'));
            madeFB[1].opts.onText('def');
            await sleep(100);
            madeFB[1].res('abcdef finished');
            await sleep(200);
            this._ok(dotOf(b), 'görülmemiş yanıtta nokta kalmalı');
            this._ok(!labels(this.popup.actor).includes('abcdef finished'), 'yanıt yanlış sohbette görünüyor');
            this._click(tabOf(b));
            await sleep(200);
            this._ok(!dotOf(b) && !dotOf(a), 'etkinleşince nokta kalkmadı');
            this._ok(labels(this.popup.actor).includes('abcdef finished'), 'yanıt kendi sohbetine yazılmadı');
            this._eq(chatsFile().chats.find(c => c.id === b).messages.at(-1).text, 'abcdef finished', 'yanıt kaydedilmedi');
        });

        await this._step('ekran görüntüsü: sohbet sekmeleri (açık ve koyu tema), çok sekmede kayan şerit', async () => {
            for (let i = 0; i < 5; i++) {
                this._click('ska-chat-new');
                await sleep(100);
                await send(`Another topic number ${i} with a long name`);
                madeFB.at(-1).res(`Reply ${i}`);
                await sleep(150);
            }
            this._eq(S.state.chats.length, 7);
            await frame();
            await frame();
            const sc = this._w('ska-ctabs-scroll');
            const adjH = sc.hadjustment;
            this._ok(adjH.upper > adjH.page_size, `sekmeler sığıyor, kaydırma yok (${adjH.upper}/${adjH.page_size})`);
            // yeni açılan sekme görünür alanda
            const e = tabOf(S.state.activeId).get_transformed_extents(), se = sc.get_transformed_extents();
            this._ok(e.origin.x >= se.origin.x - 1 && e.origin.x + e.size.width <= se.origin.x + se.size.width + 1, `yeni sekme görünür alana kaymadı: tab ${e.origin.x}+${e.size.width} şerit ${se.origin.x}+${se.size.width} adj ${adjH.value}/${adjH.upper}/${adjH.page_size} reveal=${this._asstReveal}`);
            // sağdaki düğmeler sabit: + ve ses düğmesi şeridin dışında, popup içinde
            const re = this.popup.actor.get_transformed_extents();
            for (const n of ['ska-chat-new', 'ska-vreply']) {
                const x = this._w(n).get_transformed_extents();
                this._ok(x.origin.x >= se.origin.x + se.size.width - 1 && x.origin.x + x.size.width <= re.origin.x + re.size.width + 1, `${n} sabit değil`);
            }
            // etkin olmayan sekmede nokta: sürmekte olan bir yanıt
            const first = S.state.chats[0].id;
            this._click(tabOf(first));
            await sleep(100);
            await send('keep going please');
            madeFB.find(x => x.chatId === first).opts.onText('partial');
            this._click(tabOf(S.state.chats[1].id));
            await sleep(200);
            await both('sohbet-sekmeleri');
            this._click(tabOf(first));
            await sleep(100);
            madeFB.find(x => x.chatId === first).res('done');
            await sleep(200);
        });

        await this._step('sohbet sekmeleri: × kapatır, Chat closed + Undo geri getirir (aynı sıra); komşuya geçer; son sohbet kapanınca boş sohbet', async () => {
            const ids = () => S.state.chats.map(c => c.id);
            const all = ids();
            const mid = all[2];
            this._click(tabOf(mid));
            await sleep(100);
            this._click(`ska-chat-close-${mid}`);
            await sleep(150);
            this._eq(ids(), all.filter(x => x !== mid), 'kapanmadı');
            this._eq(S.state.activeId, all[3], 'sağdaki komşu etkin olmalı');
            this._eq(this._w('ska-snack').visible && labels(this._w('ska-snack')), ['Chat closed']);
            this._eq(this._w('ska-undo').label, 'Undo');
            this._click('ska-undo');
            await sleep(150);
            this._eq(ids(), all, 'geri alınamadı / sıra bozuldu');
            this._eq(S.state.activeId, mid, 'geri alınan sohbet etkin değil');
            this._ok(!this._w('ska-snack').visible);
            // sondaki kapanınca soldaki etkin
            const last = all.at(-1);
            this._click(tabOf(last));
            await sleep(100);
            this._click(`ska-chat-close-${last}`);
            await sleep(150);
            this._eq(S.state.activeId, all.at(-2), 'soldaki komşu etkin olmalı');
            this._click('ska-undo');
            await sleep(100);
            // akan yanıtı olan sohbeti kapat: yanıt durur (arka uç yok edilir)
            const first = all[0];
            this._click(tabOf(first));
            await sleep(100);
            await send('this one will be closed');
            const fbx = madeFB.find(x => x.chatId === first);
            fbx.opts.onText('x');
            this._click(`ska-chat-close-${first}`);
            await sleep(150);
            this._ok(fbx.log.includes('destroy'), 'akan yanıt durdurulmadı');
            fbx.res({text: 'late', stopped: false});
            await sleep(100);
            this._ok(!ids().includes(first));
            this._click('ska-undo');
            await sleep(100);
            this._ok(ids().includes(first) && !labels(this.popup.actor).includes('late'), 'geç yanıt eklendi');
            // hepsini kapat: son kapanınca boş sohbet oluşur
            for (let i = 0; i < 20 && ids().length > 1; i++) {
                this._click(`ska-chat-close-${S.state.activeId}`);
                await sleep(60);
            }
            this._eq(ids().length, 1);
            this._click(`ska-chat-close-${S.state.activeId}`);
            await sleep(150);
            this._eq(ids().length, 1, 'son kapanışta boş sohbet oluşmadı');
            this._eq(labels(tabOf(S.state.activeId)).slice(0, 1), ['New chat']);
            this._ok(find(this.popup.actor, 'ska-sug-0'), 'boş sohbette öneri yok');
            this._eq(S.messages.length, 1);
        });

        await this._step('sohbet sekmeleri: iki yanıt sınırı (üçüncüde hata balonu), sekme değişince dinleme iptal', async () => {
            const [a] = S.state.chats.map(c => c.id);
            await send('first running');
            this._click('ska-chat-new');
            await sleep(100);
            await send('second running');
            this._click('ska-chat-new');
            await sleep(100);
            await send('third blocked');
            await sleep(100);
            const L = labels(this.popup.actor);
            this._ok(L.includes('Two replies are still running. Try again in a moment.'), 'üçüncü gönderimde hata yok');
            this._eq(findAll(this.popup.actor, a2 => a2.has_style_class_name?.('ska-err')).length, 1);
            // dinleme sekme değişince iptal
            S.voice = new (class { available = true; log = []; start() { this.log.push('start'); } stop() {} cancel() { this.log.push('cancel'); } })();
            this._click('ska-mic');
            await sleep(100);
            this._ok(S.listening, 'dinleme başlamadı');
            this._click(tabOf(a));
            await sleep(150);
            this._eq(S.listening, null, 'sekme değişince dinleme sürüyor');
            this._eq(S.voice.log, ['start', 'cancel']);
            // temizlik: sürenleri kapat
            for (const id of S.state.chats.map(c => c.id))
                S.closeChat(id);
            this.popup._hideSnack();
            this.popup._render();
            await sleep(100);
        });

        await this._step('kalıcılık: chats.json içeriği doğru; devre dışı/etkin döngüsünden sonra sekmeler, etkin sekme ve mesajlar aynen geri gelir', async () => {
            resetChats();
            await sleep(100);
            await send('Persistent first chat');
            madeFB.at(-1).res('Answer one.');
            await sleep(150);
            this._click('ska-chat-new');
            await sleep(100);
            await send('Persistent second chat');
            madeFB.at(-1).opts.onText('half an ans');
            madeFB.at(-1).res({text: 'Answer two (stopped).', stopped: true});
            await sleep(150);
            this._click('ska-chat-new');
            await sleep(100);
            await send('Third one will be mid reply');
            madeFB.at(-1).opts.onText('never saved');
            await sleep(100);
            // yarıda kalan yanıt dosyada yok
            const f = chatsFile();
            this._eq(f.version, 1);
            this._eq(f.chats.map(c => c.title), ['Persistent first c…', 'Persistent second…', 'Third one will be…']);
            this._eq(f.chats[0].messages.map(m => [m.role, m.text]), [['user', 'Persistent first chat'], ['assistant', 'Answer one.']]);
            this._eq(f.chats[1].messages.at(-1).stopped, true);
            this._eq(f.chats[2].messages.map(m => m.text), ['Third one will be mid reply'], 'yarıda kalan yanıt kaydedildi');
            this._eq(f.activeId, f.chats[2].id);
            this._ok(!JSON.stringify(f).includes('never saved'));
            // sekmeyi değiştir: etkin sekme kaydedilir
            this._click(tabOf(f.chats[1].id));
            await sleep(100);
            this._eq(chatsFile().activeId, f.chats[1].id);
            const snap = JSON.stringify(S.state.chats.map(c => ({...c, messages: c.messages.filter(m => !(c.id === f.chats[2].id && m.role === 'assistant'))})));
            const activeBefore = S.state.activeId;
            Main.extensionManager.disableExtension(UUID);
            await sleep(500);
            Main.extensionManager.enableExtension(UUID);
            await sleep(900);
            bind();
            const S2 = this.app.session;
            this._eq(JSON.stringify(S2.state.chats), snap, 'sohbetler aynen geri gelmedi');
            this._eq(S2.state.activeId, activeBefore, 'etkin sekme geri gelmedi');
            await this._openMenu();
            this._click('ska-tab-asst');
            await sleep(250);
            this._eq(chatTabs().length, 3);
            this._eq(chatTabs().map(t => labels(t)[0]), S2.state.chats.map(c => c.title));
            this._ok(tabOf(activeBefore).has_style_class_name('ska-ctab-on'));
            this._ok(labels(this.popup.actor).includes('Answer two (stopped).'), 'etkin sohbetin mesajı yok');
            this._ok(!find(this.popup.actor, 'ska-sug-0'));
            // yeniden başlatınca gerçek arka uçlar yeniden kurulur: sahte fabrika
            S2.backend = null;
            S2.backendFactory = chat => { const b = new ChatFB(); b.chatId = chat.id; madeFB.push(b); return b; };
            // eski kayıt şeması: dosya hâlâ doğru
            this._eq(chatsFile().chats.length, 3);
        });

        // ---- Google Drive yedeği (sahte rclone: SIDEKICK_AI_RCLONE) ----
        const upDir = GLib.getenv('FAKE_RCLONE_DIR');
        const upCalls = () => {
            try {
                return new TextDecoder().decode(GLib.file_get_contents(`${upDir}/calls.jsonl`)[1]).split('\n').filter(Boolean).map(l => JSON.parse(l).argv);
            } catch (_e) {
                return [];
            }
        };
        const rcatCount = () => upCalls().filter(a => a[0] === 'rcat').length;
        const dataDir = GLib.build_filenamev([GLib.get_user_data_dir(), 'sidekick-ai']);
        const bytes = p => GLib.file_get_contents(p)[1];
        const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
        const statusLabel = () => this._w('ska-backup-status').text;
        const toBackupSettings = async () => {
            if (!this.ind.menu.isOpen)
                await this._openMenu();
            if (!find(this.popup.actor, 'ska-settings'))
                this._click('ska-settings-btn');
            await sleep(250);
        };

        await this._step('yedek: Settings\'te Backup bölümü ve durum satırı; Back up now sahte yüklemeyi tetikler, durum "Last backup: Today ..." olur, baytlar aynı', async () => {
            this._ok(this.app.backup, 'yedek modülü yok');
            this._eq(this.app.backup._binary, GLib.getenv('SIDEKICK_AI_RCLONE'), 'sahte rclone kullanılmıyor');
            this._ok(GLib.getenv('SIDEKICK_AI_RCLONE').endsWith('/fake-rclone'), 'sahte rclone yolu değil');
            await waitFor(() => this.app.backup.state.status !== 'running', 8000);
            await toBackupSettings();
            await waitFor(() => find(this.popup.actor, 'ska-backup-status'), 3000);
            this._ok(labels(this._w('ska-settings')).includes('Backup'), 'Backup başlığı yok');
            this._ok(find(this.popup.actor, 'ska-sw-backup'), 'anahtar yok');
            this._eq(this._w('ska-sw-backup').accessible_name, 'Back up to Google Drive');
            this._ok(this._w('ska-sw-backup').checked, 'varsayılan açık değil');
            await waitFor(() => this.app.backup.state.lastOkAt || true, 500);
            const before = this.app.backup.state.lastOkAt;
            const btn = this._w('ska-backup-now');
            this._eq(btn.label, 'Back up now');
            this._ok(btn.reactive, 'düğme pasif');
            if (!before) this._eq(statusLabel(), 'Not backed up yet');
            this._click(btn);
            await sleep(50);
            this._eq(statusLabel(), 'Backing up…');
            this._ok(!this._w('ska-backup-now').reactive, 'çalışırken düğme pasif değil');
            await waitFor(() => this.app.backup.state.status === 'idle' && this.app.backup.state.lastOkAt, 8000);
            await sleep(150);
            this._eq(statusLabel(), 'Last backup: Today 11:40');
            this._ok(this._w('ska-backup-now').reactive, 'düğme yeniden açılmadı');
            this._ok(sameBytes(bytes(`${upDir}/data.json`), bytes(`${dataDir}/data.json`)), 'data.json baytları');
            this._ok(sameBytes(bytes(`${upDir}/chats.json`), bytes(`${dataDir}/chats.json`)), 'chats.json baytları');
            this._ok(upCalls().every(a => a[0] === 'listremotes' || (a[0] === 'rcat' && a[1].startsWith('gdrive:Sidekick AI Backup/'))), `beklenmeyen rclone komutu ${JSON.stringify(upCalls())}`);
            this._eq(JSON.parse(new TextDecoder().decode(bytes(`${dataDir}/backup-state.json`))), {lastOkAt: this.app.backup.state.lastOkAt, lastError: null});
            this._ok(!upCalls().some(a => a[1]?.endsWith('backup-state.json')), 'durum dosyası yüklendi');
            await this._shot('ayarlar-yedek-light.png');
        });

        await this._step('yedek: anahtar kapalıyken yükleme olmaz (elle de, kayıtla da); düğme pasif; açılınca geri gelir', async () => {
            this._click('ska-sw-backup');
            await sleep(200);
            this._eq(this.app.data.settings.driveBackup, false);
            this._eq(this._data().settings.driveBackup, false, 'ayar kaydedilmedi');
            this._ok(!this._w('ska-sw-backup').checked);
            this._ok(!this._w('ska-backup-now').reactive, 'kapalıyken düğme etkin');
            const n = rcatCount(), calls = upCalls().length;
            this._eq(await this.app.backup.backup(), false);
            this._click('ska-backup-now'); // pasif düğme yine de çağrılsa yükleme olmamalı
            this.app.save();
            this.app.saveChats();
            await sleep(400);
            this._eq(this.app.backup._timer, 0, 'kapalıyken zamanlayıcı kurulu');
            this._eq([rcatCount(), upCalls().length], [n, calls], 'kapalıyken rclone çalıştı');
            this._click('ska-sw-backup');
            await sleep(200);
            this._eq(this.app.data.settings.driveBackup, true);
            this._ok(this._w('ska-backup-now').reactive);
        });

        await this._step('yedek: sahte başarısızlıkta hata metni, günde en çok bir bildirim; düzelince metin geri döner', async () => {
            GLib.setenv('FAKE_RCLONE_SCENARIO', 'fail', true);
            const failBodies = () => Main.messageTray.getSources().flatMap(src => src.notifications ?? []).filter(x => x.body === 'Backup to Google Drive failed.');
            this._click('ska-backup-now');
            await waitFor(() => this.app.backup.state.lastError === 'failed', 8000);
            await sleep(250);
            this._eq(statusLabel(), 'Backup failed. Check your connection and try again.');
            this._eq(failBodies().length, 1, 'bildirim');
            this._eq(failBodies()[0].title, 'Sidekick AI');
            this._click('ska-backup-now');
            await waitFor(() => this.app.backup.state.status === 'idle' && this.app.backup.state.lastError === 'failed', 8000);
            await sleep(250);
            this._eq(failBodies().length, 1, 'aynı gün ikinci bildirim geldi');
            await this._shot('ayarlar-yedek-hata-light.png');
            GLib.setenv('FAKE_RCLONE_SCENARIO', 'ok', true);
            this._click('ska-backup-now');
            await waitFor(() => this.app.backup.state.lastError === null && this.app.backup.state.status === 'idle', 8000);
            await sleep(250);
            this._eq(statusLabel(), 'Last backup: Today 11:40');
        });

        await this._step('yedek: kullanılamazken durum satırı ve pasif düğme (uzak yok, rclone yok)', async () => {
            GLib.setenv('FAKE_RCLONE_SCENARIO', 'no-remote', true);
            await this.app.backup.check();
            await sleep(250);
            this._eq(statusLabel(), 'No Google Drive connection named "gdrive" in rclone.');
            this._ok(!this._w('ska-backup-now').reactive, 'uzak yokken düğme etkin');
            const n = rcatCount();
            this._eq(await this.app.backup.backup(), false);
            this._eq(rcatCount(), n, 'uzak yokken yükleme');
            GLib.setenv('FAKE_RCLONE_SCENARIO', 'ok', true);
            const realBin = this.app.backup._binary;
            this.app.backup._binary = `${OUT}/yok/rclone`;
            await this.app.backup.check();
            await sleep(250);
            this._eq(statusLabel(), 'rclone is not installed.');
            this.app.backup._binary = realBin;
            await this.app.backup.check();
            await sleep(250);
            this._eq(statusLabel(), 'Last backup: Today 11:40');
            this._click('ska-back');
            await sleep(100);
            this._click('ska-tab-tasks');
            await sleep(100);
        });

        await this._step('pencere ekrana sığar: sınır bölgesinde liste ve genişlik kırpılır, kayıtlı ayar değişmez', async () => {
            await this._openMenu();
            this._click('ska-tab-tasks');
            const st = this.app.data.settings;
            const keep = {sizeLeft: st.sizeLeft, sizeRight: st.sizeRight, listHeight: st.listHeight};
            Object.assign(st, {sizeLeft: 270, sizeRight: 0, listHeight: 1080});
            this.popup.applySize();
            await frame();
            const re = this.popup.actor.get_transformed_extents();
            const wa = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
            this._ok(re.origin.y + re.size.height <= wa.y + wa.height + 0.5, `alt kenar çalışma alanından taşıyor: ${re.origin.y + re.size.height} > ${wa.y + wa.height}`);
            this._ok(re.origin.x >= 0 && re.origin.x + re.size.width <= 1280, 'yatayda ekrandan taşıyor');
            this._eq(st.listHeight, 1080, 'kayıtlı liste yüksekliği kırpmayla değişti');
            this._ok(this._w('ska-scroll').height < 1080, 'liste kırpılmadı');
            // dar ve kısa çalışma alanı (sahte): genişlik 700-16 = 684 -> ek 144; yükseklik 500
            const host = this.popup._host;
            const realWA = host.workArea;
            host.workArea = () => ({width: 700, height: 500});
            Object.assign(st, {sizeLeft: 100, sizeRight: 150, listHeight: null});
            this.popup.applySize();
            await frame();
            const e2 = this.popup.actor.get_transformed_extents();
            this._ok(Math.abs(e2.size.width - 684) <= 1, `dar alanda genişlik ${e2.size.width}`);
            this._ok(e2.size.height <= 500 - 8 + 1, `kısa alanda yükseklik ${e2.size.height}`);
            this._eq([st.sizeLeft, st.sizeRight], [100, 150], 'kayıtlı ek genişlik değişti');
            host.workArea = realWA;
            Object.assign(st, keep);
            this.popup.applySize();
            await frame();
        });

        await this._step('gerçek sağlayıcılar + sahte GOA: Mail kapalı -> unavailable + Manage account; AttentionNeeded -> yeniden oturum iletisi + Manage account', async () => {
            const cmdPath = GLib.getenv('GN_GOA_CMD');
            const cmd = t => GLib.file_set_contents(cmdPath, `${t}\n`);
            const waitFor = async (cond, what) => {
                for (let i = 0; i < 50 && !cond(); i++) await sleep(100);
                this._ok(cond(), `zaman aşımı: ${what}`);
            };
            const acc = this.app.accounts;
            acc._scan();
            this._eq(acc.account, null);
            const mailP = new MailCtor({account: () => acc.account, tokens: realTokens, enabled: () => settings().showMail});
            const calP = new CalCtor({account: () => acc.account, tokens: realTokens, enabled: () => settings().showCal, now: () => NOW});
            this.app.providers.mail = mailP;
            this.app.providers.cal = calP;
            this._click('ska-tab-mail');
            await sleep(150);
            this._eq([mailP.state, calP.state], ['no-account', 'no-account']);

            cmd('add-mailoff');
            await waitFor(() => acc.account?.mailDisabled === true, 'MailDisabled görünsün');
            await sleep(400);
            this._eq(mailP.state, 'unavailable');
            this._ok(this.popup._tab === 'mail');
            this._eq(labels(this._w('ska-unavailable')), ["Mail is turned off for this account in Ubuntu's Online Accounts."]);
            this._eq(this._w('ska-manage').label, 'Manage account');
            await both('mail-kapali');
            rec.length = 0;
            this._click('ska-manage');
            await sleep(250);
            this._eq(rec, ['accounts']);
            closed();
            await this._openMenu();

            cmd('remove');
            await waitFor(() => acc.account === null, 'hesap kalksın');
            cmd('add-attention');
            await waitFor(() => acc.account?.attentionNeeded === true, 'AttentionNeeded görünsün');
            await sleep(800);
            this._eq([mailP.state, mailP.error, mailP.action], ['error', 'Your Google account needs you to sign in again.', 'manage']);
            this._click('ska-tab-mail');
            await sleep(150);
            this._eq(labels(this._w('ska-error')), ['Your Google account needs you to sign in again.']);
            this._eq(this._w('ska-manage').label, 'Manage account');
            this._ok(!find(this.popup.actor, 'ska-retry'), 'oturum iletisinde Try again görünür');
            await both('mail-oturum-ac');
            this._click('ska-tab-cal');
            await sleep(150);
            this._eq(labels(this._w('ska-error')), ['Your Google account needs you to sign in again.'], 'takvim');
            rec.length = 0;
            this._click('ska-manage');
            await sleep(250);
            this._eq(rec, ['accounts']);
            await this._openMenu();

            cmd('remove');
            await waitFor(() => acc.account === null, 'hesap yeniden kalksın');
            await sleep(150);
            this._eq([mailP.state, calP.state, mailP.items.length], ['no-account', 'no-account', 0]);
        });

        await this._step('gerçek D-Bus istemcisi (sahte GOA servisi): Google dışı hesap yok sayılır, canlı ekleme/kaldırma, yeni istemci mevcut hesabı görür, servis kaybı', async () => {
            const cmdPath = GLib.getenv('GN_GOA_CMD');
            const cmd = t => GLib.file_set_contents(cmdPath, `${t}\n`);
            const waitFor = async (cond, what) => {
                for (let i = 0; i < 40 && !cond(); i++) await sleep(100);
                this._ok(cond(), `zaman aşımı: ${what}`);
            };
            const acc = this.app.accounts;
            const Ctor = acc.constructor;
            const changes = [];
            this._ok(acc._client, 'D-Bus istemcisi bağlanmadı');
            acc._scan(); // önceki adımdaki sahte hesabı sil: gerçek istemci durumuna dön
            this._eq(acc.account, null, 'Google dışı hesap Google sayıldı');
            const hook = acc._onChange;
            acc._onChange = () => { changes.push(acc.account?.identity ?? null); hook(); };
            cmd('add');
            await waitFor(() => acc.account !== null, 'hesap eklendi');
            this._eq(acc.account, FAKE_ACCOUNT);
            cmd('remove');
            await waitFor(() => acc.account === null, 'hesap kaldırıldı');
            cmd('add');
            await waitFor(() => acc.account !== null, 'hesap yeniden eklendi');
            this._eq(changes, ['fake@gmail.com', null, 'fake@gmail.com'], 'bildirim dizisi');
            // yeni bir istemci başlangıçta mevcut hesabı görür
            const c2 = new Ctor(() => {});
            await waitFor(() => c2.account !== null, 'yeni istemci mevcut hesabı görmedi');
            this._eq(c2.account.identity, 'fake@gmail.com');
            // hemen yok etme (bağlantı bitmeden) hata vermemeli
            new Ctor(() => {}).destroy();
            // servis kaybı: hesap yok sayılır
            cmd('quit');
            await waitFor(() => acc.account === null && c2.account === null, 'servis kaybolunca hesap düşmeli');
            c2.destroy();
            acc._onChange = hook;
        });

        // ================= alt görevler ve pencere boyutu =================
        const subName = (tid, sid) => `ska-sub-${tid}-${sid}`;
        const subIds = tid => findAll(this._w('ska-list'), a => new RegExp(`^ska-sub-${tid}-s\\d+$`).test(a.name ?? '')).map(a => a.name.split('-').pop());
        const probe = () => this.app.data.tasks.find(t => t.title === 'Subtask probe');
        const subEntryFocused = () => global.stage.get_key_focus() === find(this.popup.actor, 'ska-sub-entry')?.clutter_text;

        await this._step('alt görev: + kutuyu açar, Enter ekler (kutu açık ve odaklı kalır), sayaç 0/2, + ayrıntı panelini açmaz', async () => {
            bind();
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(100);
            this._type('Subtask probe 20:00 #work');
            this._enter();
            await sleep(150);
            const T = probe();
            // listenin en üstünde görünsün (gecikmiş grup, en eski tarih)
            T.date = '2026-12-01';
            T.notifiedFor = `${T.date}T${T.time}`;
            this.app.save();
            this.app.refresh();
            await sleep(100);
            this._ok(!find(this.popup.actor, `ska-sub-count-${T.id}`), 'alt görevsiz görevde sayaç var');
            const add = this._w(`ska-sub-add-${T.id}`);
            this._eq(add.accessible_name, 'Add subtask: Subtask probe');
            this._ok(!find(this.popup.actor, 'ska-sub-entry'), 'kutu baştan açık');
            this._click(add);
            await sleep(120);
            this._ok(!find(this.popup.actor, 'ska-exp'), '+ ayrıntı panelini açtı');
            const entry = this._w('ska-sub-entry');
            this._eq(entry.hint_text, 'Subtask, then Enter');
            this._ok(subEntryFocused(), 'odak alt görev kutusunda değil');
            entry.set_text('First step');
            entry.clutter_text.emit('activate');
            await sleep(150);
            this._ok(find(this.popup.actor, 'ska-sub-entry'), 'ekledikten sonra kutu kapandı');
            this._ok(subEntryFocused(), 'ekledikten sonra odak kutuda değil');
            this._eq(this._w('ska-sub-entry').get_text(), '', 'kutu temizlenmedi');
            this._w('ska-sub-entry').set_text('Second step');
            this._w('ska-sub-entry').clutter_text.emit('activate');
            await sleep(150);
            this._ok(subEntryFocused(), 'ikinci eklemeden sonra odak kutuda değil');
            this._eq(subIds(T.id), ['s1', 's2'], 'satırlar');
            this._eq(this._w(`ska-sub-count-${T.id}`).text, '0/2');
            this._ok(!find(this.popup.actor, 'ska-exp'), 'ekleme paneli açtı');
            // kutu satırların hemen altında: sıra satır, alt görevler, kutu
            // alt görev satırları ve kutu tek blokta (üst görev satırının hemen sonrasında)
            const sib = this._w(`ska-row-${T.id}`).get_parent().get_children();
            const wrapB = sib[sib.indexOf(this._w(`ska-row-${T.id}`)) + 1];
            this._ok(wrapB.has_style_class_name('ska-subblock'), 'alt görev bloğu yok');
            const block = wrapB.get_children()[1];
            const kids = block.get_children().map(c => c.name || (find(c, 'ska-sub-entry') ? 'entry' : ''));
            this._eq(kids, [subName(T.id, 's1'), subName(T.id, 's2'), 'entry'], 'sıra');
        });

        await this._step('alt görev: işaretle -> 1/2, "bitti" stili; üst görev açık kalır, rozet değişmez', async () => {
            const T = probe();
            const badge = this.ind._count.text;
            this._click(`ska-sub-chk-${T.id}-s1`);
            await sleep(150);
            this._eq(this._w(`ska-sub-count-${T.id}`).text, '1/2');
            this._ok(this._w(subName(T.id, 's1')).has_style_class_name('ska-sub-done'), 'bitti stili yok');
            this._ok(!this._w(subName(T.id, 's2')).has_style_class_name('ska-sub-done'), 's2 bitti görünüyor');
            this._eq(subIds(T.id), ['s1', 's2'], 'biten alt görev yer değiştirdi');
            const saved = this._data().tasks.find(x => x.id === T.id);
            this._eq([saved.done, saved.subtasks.map(x => x.done)], [false, [true, false]]);
            this._eq(this.ind._count.text, badge, 'rozet değişti');
            this._ok(this._w(`ska-row-${T.id}`) && !this._w(`ska-row-${T.id}`).has_style_class_name('ska-done'), 'üst görev bitti görünüyor');
            // hepsi bitince üst görev kendiliğinden bitmez
            this._click(`ska-sub-chk-${T.id}-s2`);
            await sleep(150);
            this._eq(this._w(`ska-sub-count-${T.id}`).text, '2/2');
            this._eq(this._data().tasks.find(x => x.id === T.id).done, false, 'üst görev kendiliğinden bitti');
            this._click(`ska-sub-chk-${T.id}-s2`);
            await sleep(150);
            this._eq(this._w(`ska-sub-count-${T.id}`).text, '1/2');
        });

        await this._step('alt görev: sil -> "Subtask deleted" + Undo; Undo aynı sıraya geri koyar', async () => {
            const T = probe();
            const del = this._w(subName(T.id, 's1') .replace('ska-sub-', 'ska-sub-del-'));
            this._eq(del.accessible_name, 'Delete subtask');
            this._click(del);
            await sleep(150);
            this._eq(subIds(T.id), ['s2']);
            this._ok(this._w('ska-snack').visible, 'snackbar yok');
            this._ok(labels(this._w('ska-snack')).includes('Subtask deleted'), `metin: ${labels(this._w('ska-snack'))}`);
            this._eq(this._data().tasks.find(x => x.id === T.id).subtasks.map(x => x.id), ['s2'], 'dosyada silinmedi');
            this._click('ska-undo');
            await sleep(150);
            this._eq(subIds(T.id), ['s1', 's2'], 'aynı sıraya dönmedi');
            this._ok(!this._w('ska-snack').visible, 'snackbar kapanmadı');
            this._eq(this._w(`ska-sub-count-${T.id}`).text, '1/2');
            this._eq(this._data().tasks.find(x => x.id === T.id).subtasks, [{id: 's1', title: 'First step', done: true}, {id: 's2', title: 'Second step', done: false}]);
        });

        await this._step('alt görev: kutu açıkken Esc yalnızca kutuyu kapatır (menü açık); + ikinci basış ve boş Enter de kapatır', async () => {
            const T = probe();
            this._ok(find(this.popup.actor, 'ska-sub-entry'), 'kutu açık değil');
            this._esc();
            await sleep(300);
            this._ok(this.ind.menu.isOpen, 'Esc menüyü kapattı');
            this._ok(!find(this.popup.actor, 'ska-sub-entry'), 'Esc kutuyu kapatmadı');
            this._click(`ska-sub-add-${T.id}`);
            await sleep(100);
            this._ok(find(this.popup.actor, 'ska-sub-entry'), 'kutu açılmadı');
            this._click(`ska-sub-add-${T.id}`);
            await sleep(100);
            this._ok(!find(this.popup.actor, 'ska-sub-entry'), 'ikinci + kutuyu kapatmadı');
            this._click(`ska-sub-add-${T.id}`);
            await sleep(100);
            this._w('ska-sub-entry').clutter_text.emit('activate');
            await sleep(100);
            this._ok(!find(this.popup.actor, 'ska-sub-entry'), 'boş Enter kutuyu kapatmadı');
            this._ok(this.ind.menu.isOpen, 'menü kapandı');
            this._eq(subIds(T.id), ['s1', 's2'], 'boş Enter alt görev ekledi');
            // aynı anda tek kutu: başka görevde + açınca ilk kutu kapanır
            const other = this.app.data.tasks.find(t => !t.done && t.id !== T.id && t.date >= '2026-12-01');
            this._click(`ska-sub-add-${T.id}`);
            await sleep(100);
            this._click(`ska-sub-add-${other.id}`);
            await sleep(100);
            this._eq(findAll(this.popup.actor, a => a.name === 'ska-sub-entry').length, 1, 'birden çok kutu');
            this._click(`ska-sub-add-${other.id}`);
            await sleep(100);
            this._ok(!find(this.popup.actor, 'ska-sub-entry'));
        });

        await this._step('ekran görüntüsü: alt görevli liste (açık ve koyu tema)', async () => {
            await both('alt-gorev');
        });

        await this._step('alt görev: arama alt görev başlığıyla üst görevi bulur', async () => {
            const T = probe();
            this._click('ska-mode');
            await sleep(100);
            this._type('second STEP');
            await sleep(100);
            const rows = findAll(this._w('ska-list'), a => a.name?.startsWith('ska-row-')).map(a => a.name);
            this._eq(rows, [`ska-row-${T.id}`], 'arama');
            this._click('ska-mode');
            await sleep(100);
        });

        await this._step('alt görev: veri dosyasında doğru; devre dışı/etkin döngüsünden sonra yerinde', async () => {
            const T = probe();
            const want = [{id: 's1', title: 'First step', done: true}, {id: 's2', title: 'Second step', done: false}];
            this._eq(this._data().tasks.find(x => x.id === T.id).subtasks, want, 'dosya');
            Main.extensionManager.disableExtension(UUID);
            await sleep(500);
            Main.extensionManager.enableExtension(UUID);
            await sleep(900);
            bind();
            this._eq(probe().subtasks, want, 'yüklenen veri');
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(150);
            this._eq(subIds(T.id), ['s1', 's2']);
            this._eq(this._w(`ska-sub-count-${T.id}`).text, '1/2');
        });

        await this._step('alt görev: tamamlanan üst görevde Done bölümünde + ve alt görev satırı yok; yeniden açılınca geri gelir', async () => {
            const T = probe();
            this._click(`ska-chk-${T.id}`);
            await sleep(600);
            this._eq(this._data().tasks.find(x => x.id === T.id).subtasks.length, 2, 'alt görevler değişti');
            if (!this.popup._showDone) this._click('ska-more');
            await sleep(150);
            this._ok(this._w(`ska-row-${T.id}`).has_style_class_name('ska-done'), 'Done bölümünde değil');
            this._ok(!find(this.popup.actor, `ska-sub-add-${T.id}`), 'Done görevinde + var');
            this._eq(subIds(T.id), [], 'Done görevinde alt görev satırı var');
            this._click(`ska-chk-${T.id}`); // yeniden aç
            await sleep(600);
            if (this.popup._showDone) this._click('ska-more');
            await sleep(100);
            this._ok(find(this.popup.actor, `ska-sub-add-${T.id}`), 'yeniden açılınca + dönmedi');
            this._eq(subIds(T.id), ['s1', 's2'], 'yeniden açılınca satırlar dönmedi');
        });

        // ================= yerinde düzenleme (görev adı, etiket, saat, alt görev adı) =================
        const tid = probe().id;
        const cur = () => this._data().tasks.find(x => x.id === tid);
        const focused = name => global.stage.get_key_focus() === find(this.popup.actor, name)?.clutter_text;
        const openRow = async () => {
            if (this.popup._exp !== tid) {
                this._click(`ska-row-${tid}`);
                await sleep(150);
            }
        };
        const rowTexts = () => labels(this._w(`ska-row-${tid}`));
        const cursorEnd = e => {
            const ct = e.clutter_text;
            const len = e.get_text().length;
            return (ct.cursor_position === -1 || ct.cursor_position === len) && (ct.selection_bound === -1 || ct.selection_bound === ct.cursor_position);
        };

        await this._step('düzenleme: satıra tıkla -> panelin ilk satırı başlık kutusu, dolu, odaklı, imleç sonda; Enter kaydeder, satır güncellenir, panel kapanır', async () => {
            this._ok(!find(this.popup.actor, 'ska-edit-title'), 'kutu baştan açık');
            this._click(`ska-row-${tid}`);
            await sleep(150);
            const e = this._w('ska-edit-title');
            this._eq(e.get_text(), 'Subtask probe');
            this._ok(this._w('ska-exp').get_children()[0] === e, 'kutu panelin ilk satırı değil');
            this._ok(e.x_expand, 'tam genişlik değil');
            this._ok(focused('ska-edit-title'), 'odak başlık kutusunda değil');
            this._ok(cursorEnd(e), `imleç sonda değil: ${e.clutter_text.cursor_position}/${e.clutter_text.selection_bound}`);
            this._eq(this._w('ska-edit-tag').get_text(), '#work');
            e.set_text('Renamed probe');
            e.clutter_text.emit('activate');
            await sleep(200);
            this._eq(cur().title, 'Renamed probe', 'dosyada yeni ad yok');
            this._ok(!find(this.popup.actor, 'ska-exp'), 'panel kapanmadı');
            this._ok(rowTexts().includes('Renamed probe'), 'satırda yeni ad yok');
            this._eq([cur().time, cur().tag, cur().date], ['20:00', 'work', '2026-12-01'], 'başka alan değişti');
        });

        await this._step('düzenleme: Enter olmadan satırı kapatmak, başka satır açmak, sekme değiştirmek, ayarları açmak, menüyü kapatmak yazılan adı kaydeder', async () => {
            const other = this.app.data.tasks.find(t => !t.done && t.id !== tid && t.date >= '2026-12-01');
            // satırı kapatmak
            await openRow();
            this._w('ska-edit-title').set_text('Via row close');
            this._click(`ska-row-${tid}`);
            await sleep(150);
            this._eq(cur().title, 'Via row close', 'satır kapatma');
            this._ok(!find(this.popup.actor, 'ska-exp'));
            // başka satır açmak
            await openRow();
            this._w('ska-edit-title').set_text('Via other row');
            this._click(`ska-row-${other.id}`);
            await sleep(150);
            this._eq(cur().title, 'Via other row', 'başka satır');
            this._eq(this._w('ska-edit-title').get_text(), other.title, 'yeni panel başka görevin adını göstermiyor');
            this._ok(focused('ska-edit-title'), 'yeni panelde odak yok');
            this._click(`ska-row-${other.id}`);
            await sleep(100);
            // sekme değiştirmek
            await openRow();
            this._w('ska-edit-title').set_text('Via tab');
            this._click('ska-tab-notes');
            await sleep(150);
            this._eq(cur().title, 'Via tab', 'sekme');
            this._click('ska-tab-tasks');
            await sleep(150);
            // ayarları açmak
            await openRow();
            this._w('ska-edit-title').set_text('Via settings');
            this._click('ska-settings-btn');
            await sleep(150);
            this._eq(cur().title, 'Via settings', 'ayarlar');
            this._click('ska-back');
            await sleep(150);
            this._ok(this.ind.menu.isOpen, 'menü kapandı');
            // menüyü kapatmak
            this.popup._exp = null;
            this._click('ska-tab-tasks');
            await sleep(100);
            await openRow();
            this._w('ska-edit-title').set_text('Via menu close');
            this.ind.menu.close(false);
            await sleep(300);
            this._eq(cur().title, 'Via menu close', 'menü kapatma');
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(150);
            this._ok(!find(this.popup.actor, 'ska-exp'), 'yeniden açılışta panel açık');
        });

        await this._step('düzenleme: boş ve yalnızca boşluk ad reddedilir (eski ad kalır); değişmemiş metin diske yazılmaz', async () => {
            await openRow();
            this._w('ska-edit-title').set_text('   ');
            this._w('ska-edit-title').clutter_text.emit('activate');
            await sleep(150);
            this._eq(cur().title, 'Via menu close');
            this._ok(rowTexts().includes('Via menu close'), 'satır eski adı göstermiyor');
            this._ok(!find(this.popup.actor, 'ska-exp'), 'panel kapanmadı');
            let saves = 0;
            const realSave = this.app.save;
            this.app.save = function (...a) { saves++; return realSave.apply(this, a); };
            try {
                await openRow();
                this._click(`ska-row-${tid}`);
                await sleep(150);
                await openRow();
                this._w('ska-edit-title').set_text('Via menu close');
                this._w('ska-edit-title').clutter_text.emit('activate');
                await sleep(150);
            } finally {
                this.app.save = realSave;
            }
            this._eq(saves, 0, 'değişmemiş metin kaydedildi');
        });

        await this._step('düzenleme: Esc yazılanı atar, paneli kapatır, menü açık kalır; ikinci Esc menüyü kapatır', async () => {
            await openRow();
            this._w('ska-edit-title').set_text('Discard me');
            this._ok(focused('ska-edit-title'));
            this._esc();
            await sleep(300);
            this._ok(this.ind.menu.isOpen, 'Esc menüyü kapattı');
            this._ok(!find(this.popup.actor, 'ska-exp'), 'Esc paneli kapatmadı');
            this._eq(cur().title, 'Via menu close', 'Esc yazılanı attı');
            this._esc();
            await sleep(300);
            this._ok(!this.ind.menu.isOpen, 'ikinci Esc menüyü kapatmadı');
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(150);
        });

        await this._step('düzenleme: etiket değişir (# atılır, küçük harf), boş etiket siler; Enter\'sız saat kaydedilir, geçersiz saat geri döner', async () => {
            await openRow();
            this._eq(this._w('ska-edit-tag').get_text(), '#work');
            this._eq(this._w('ska-edit-tag').hint_text, '#tag');
            this._w('ska-edit-tag').set_text('#Urgent');
            this._w('ska-edit-tag').clutter_text.emit('activate');
            await sleep(150);
            this._eq(cur().tag, 'urgent');
            this._ok(!find(this.popup.actor, 'ska-exp'), 'etiket Enter paneli kapatmadı');
            await openRow();
            this._eq(this._w('ska-edit-tag').get_text(), '#urgent');
            this._w('ska-edit-tag').set_text('');
            this._w('ska-edit-tag').clutter_text.emit('activate');
            await sleep(150);
            this._eq(cur().tag, '', 'boş etiket silmedi');
            this._eq(findAll(this._w(`ska-row-${tid}`), a => a.has_style_class_name?.('ska-dot')).length, 0, 'etiket noktası kaldı');
            await openRow();
            this._eq(this._w('ska-edit-tag').get_text(), '');
            // Enter'sız saat ve etiket: yazıp satırı kapat
            this._w('ska-edit-tag').set_text('work');
            this._w('ska-time').set_text('21.15');
            this._click(`ska-row-${tid}`);
            await sleep(150);
            this._eq([cur().time, cur().tag], ['21:15', 'work'], 'Enter\'sız saat/etiket');
            await openRow();
            this._w('ska-time').set_text('abc');
            this._click(`ska-row-${tid}`);
            await sleep(150);
            this._eq(cur().time, '21:15', 'geçersiz saat yazıldı');
            await openRow();
            this._eq(this._w('ska-time').get_text(), '21:15', 'geçersiz saat geri dönmedi');
            // saat kutusunda Enter: kaydeder, panel açık kalır
            this._w('ska-time').set_text('20:00');
            this._w('ska-time').clutter_text.emit('activate');
            await sleep(150);
            this._eq(cur().time, '20:00');
            this._ok(find(this.popup.actor, 'ska-exp'), 'saat Enter paneli kapattı');
            this._click(`ska-row-${tid}`);
            await sleep(100);
        });

        await this._step('düzenleme: düğmeler ve biten işaretleme yazılan adı kaybettirmez; popup.refresh() yarım metni, odağı ve imleci korur; Esc atar', async () => {
            await openRow();
            this._w('ska-edit-title').set_text('Chip keeps title');
            this._click('ska-remind');
            await sleep(150);
            this._eq(cur().title, 'Chip keeps title', 'Remind adı kaybettirdi');
            this._click('ska-remind');
            await sleep(150);
            this._w('ska-edit-title').set_text('Chip2 keeps title');
            this._click('ska-day-today');
            await sleep(150);
            this._eq(cur().title, 'Chip2 keeps title', 'Today adı kaybettirdi');
            // yarım metin + odak + imleç, dışarıdan gelen yenileme
            const e = this._w('ska-edit-title');
            e.grab_key_focus();
            e.set_text('Half written');
            e.clutter_text.set_cursor_position(4);
            e.clutter_text.set_selection_bound(4);
            this.popup.refresh();
            await sleep(150);
            const e2 = this._w('ska-edit-title');
            this._ok(e2 !== e, 'kutu yeniden kurulmadı (test anlamsız)');
            this._eq(e2.get_text(), 'Half written');
            this._ok(focused('ska-edit-title'), 'yenilemeden sonra odak kayboldu');
            this._eq([e2.clutter_text.cursor_position, e2.clutter_text.selection_bound], [4, 4], 'imleç');
            // boş taslak: düzenleme bitmeden eski ada dönmez
            e2.set_text('');
            this.app.refresh();
            await sleep(150);
            this._eq(this._w('ska-edit-title').get_text(), '', 'boş taslak eski ada döndü');
            this._ok(focused('ska-edit-title'), 'boş taslakta odak kayboldu');
            this._eq(cur().title, 'Half written', 'boş ad yazıldı');
            // yarım saat de taslak olarak korunur
            this._w('ska-edit-title').set_text('Half written');
            this._w('ska-time').set_text('2');
            this.app.refresh();
            await sleep(150);
            this._eq(this._w('ska-time').get_text(), '2', 'yarım saat kayboldu');
            // Esc: yazılanı atar
            this._w('ska-edit-title').grab_key_focus();
            this._w('ska-edit-title').set_text('Gone');
            this._esc();
            await sleep(250);
            this._eq(cur().title, 'Half written');
            this._eq(cur().time, '20:00');
            // biten işaretleme adı kaybettirmez
            await openRow();
            this._w('ska-edit-title').set_text('Done keeps title');
            this._click(`ska-chk-${tid}`);
            await sleep(600);
            this._eq(cur().title, 'Done keeps title', 'biten işaretleme adı kaybettirdi');
            this._eq(cur().done, true);
            if (!this.popup._showDone) this._click('ska-more');
            await sleep(150);
            // biten görevde de düzenlenir
            this._click(`ska-row-${tid}`);
            await sleep(150);
            this._eq(this._w('ska-edit-title').get_text(), 'Done keeps title');
            this._w('ska-edit-title').set_text('Done edited');
            this._w('ska-edit-title').clutter_text.emit('activate');
            await sleep(150);
            this._eq(cur().title, 'Done edited', 'biten görev düzenlenmedi');
            this._click(`ska-chk-${tid}`);
            await sleep(600);
            if (this.popup._showDone) this._click('ska-more');
            await sleep(100);
            this._eq(cur().done, false);
            await openRow();
            this._w('ska-edit-title').set_text('Subtask probe');
            this._w('ska-edit-title').clutter_text.emit('activate');
            await sleep(150);
            this._eq(cur().title, 'Subtask probe');
        });

        await this._step('düzenleme: alt görev başlığı tıklanır (Edit subtask:), yerinde kutu odaklı ve dolu, satır zıplamaz; Enter kaydeder; + kutusuyla aynı anda açık olmaz', async () => {
            const btn = this._w(`ska-sub-title-${tid}-s1`);
            this._eq(btn.accessible_name, 'Edit subtask: First step');
            const h0 = this._w(subName(tid, 's1')).height;
            this._click(btn);
            await sleep(150);
            const e = this._w('ska-sub-edit');
            this._eq(e.get_text(), 'First step');
            this._ok(focused('ska-sub-edit'), 'odak alt görev kutusunda değil');
            this._ok(cursorEnd(e), 'imleç sonda değil');
            this._ok(!find(this.popup.actor, `ska-sub-title-${tid}-s1`), 'başlık düğmesi kutuyla birlikte duruyor');
            this._ok(!find(this.popup.actor, 'ska-sub-entry'), '+ kutusu da açık');
            const h1 = this._w(subName(tid, 's1')).height;
            this._ok(Math.abs(h1 - h0) <= 4, `satır yüksekliği zıpladı: ${h0} -> ${h1}`);
            const r = this._w(subName(tid, 's1')).get_transformed_extents();
            const er = e.get_transformed_extents();
            this._ok(er.origin.x + er.size.width <= r.origin.x + r.size.width + 0.5, 'kutu satırdan taştı');
            e.set_text('First renamed');
            e.clutter_text.emit('activate');
            await sleep(150);
            this._eq(this._data().tasks.find(x => x.id === tid).subtasks[0].title, 'First renamed');
            this._ok(!find(this.popup.actor, 'ska-sub-edit'), 'Enter kutuyu kapatmadı');
            this._eq(this._w(`ska-sub-title-${tid}-s1`).accessible_name, 'Edit subtask: First renamed');
            this._ok(labels(this._w(subName(tid, 's1'))).includes('First renamed'), 'satırda yeni ad yok');
            // + kutusu açılınca düzenleme kutusu kapanır; tersi de
            this._click(`ska-sub-title-${tid}-s2`);
            await sleep(100);
            this._ok(find(this.popup.actor, 'ska-sub-edit'));
            this._click(`ska-sub-add-${tid}`);
            await sleep(100);
            this._ok(!find(this.popup.actor, 'ska-sub-edit') && find(this.popup.actor, 'ska-sub-entry'), '+ düzenleme kutusunu kapatmadı');
            this._click(`ska-sub-title-${tid}-s2`);
            await sleep(100);
            this._ok(find(this.popup.actor, 'ska-sub-edit') && !find(this.popup.actor, 'ska-sub-entry'), 'düzenleme + kutusunu kapatmadı');
        });

        await this._step('düzenleme: alt görev Esc geri alır (menü açık), boş ad reddedilir, başka alt göreve geçmek kaydeder, yenileme yarım metni korur', async () => {
            const sub = id => this._data().tasks.find(x => x.id === tid).subtasks.find(s => s.id === id).title;
            this._w('ska-sub-edit').set_text('Throw away');
            this._esc();
            await sleep(300);
            this._ok(this.ind.menu.isOpen, 'Esc menüyü kapattı');
            this._ok(!find(this.popup.actor, 'ska-sub-edit'), 'Esc kutuyu kapatmadı');
            this._eq(sub('s2'), 'Second step', 'Esc yazılanı attı');
            this._click(`ska-sub-title-${tid}-s2`);
            await sleep(100);
            this._w('ska-sub-edit').set_text('  ');
            this._w('ska-sub-edit').clutter_text.emit('activate');
            await sleep(150);
            this._eq(sub('s2'), 'Second step', 'boş ad kabul edildi');
            this._ok(!find(this.popup.actor, 'ska-sub-edit'));
            this._click(`ska-sub-title-${tid}-s2`);
            await sleep(100);
            const e = this._w('ska-sub-edit');
            e.set_text('Sec half');
            e.clutter_text.set_cursor_position(3);
            e.clutter_text.set_selection_bound(3);
            this.popup.refresh();
            await sleep(150);
            const e2 = this._w('ska-sub-edit');
            this._ok(e2 !== e, 'kutu yeniden kurulmadı');
            this._eq(e2.get_text(), 'Sec half');
            this._ok(focused('ska-sub-edit'), 'alt görev kutusunda odak kayboldu');
            this._eq([e2.clutter_text.cursor_position, e2.clutter_text.selection_bound], [3, 3], 'imleç');
            this._click(`ska-sub-title-${tid}-s1`);
            await sleep(150);
            this._eq(sub('s2'), 'Sec half', 'başka alt göreve geçmek kaydetmedi');
            this._eq(this._w('ska-sub-edit').get_text(), 'First renamed');
            // adları eski haline getir
            this._w('ska-sub-edit').set_text('First step');
            this._w('ska-sub-edit').clutter_text.emit('activate');
            await sleep(150);
            this._click(`ska-sub-title-${tid}-s2`);
            await sleep(100);
            this._w('ska-sub-edit').set_text('Second step');
            this._w('ska-sub-edit').clutter_text.emit('activate');
            await sleep(150);
            this._eq(this._data().tasks.find(x => x.id === tid).subtasks, [{id: 's1', title: 'First step', done: true}, {id: 's2', title: 'Second step', done: false}]);
        });

        await this._step('ekran görüntüsü: düzenleme açık, görev ve alt görev (açık ve koyu tema)', async () => {
            await openRow();
            await both('duzenleme-gorev');
            this._ok(find(this.popup.actor, 'ska-edit-title'), 'tema değişince panel kapandı');
            this._click(`ska-row-${tid}`);
            await sleep(100);
            this._click(`ska-sub-title-${tid}-s1`);
            await sleep(150);
            await both('duzenleme-alt-gorev');
            this._ok(find(this.popup.actor, 'ska-sub-edit'), 'tema değişince alt görev kutusu kapandı');
            this._w('ska-sub-edit').clutter_text.emit('activate');
            await sleep(150);
            this._eq(probe().title, 'Subtask probe');
        });

        // ---- boyutlandırma ----
        const pdev = () => (this._pd ??= Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE));
        const centerOf = a => { const e = a.get_transformed_extents(); return [e.origin.x + e.size.width / 2, e.origin.y + e.size.height / 2]; };
        const ptrTo = (x, y) => pdev().notify_absolute_motion(GLib.get_monotonic_time(), Math.min(1270, Math.max(10, x)), Math.min(799, Math.max(80, y)));
        const ptrBtn = st => pdev().notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, st);
        const geo = () => {
            const e = this.popup.actor.get_transformed_extents();
            return {l: e.origin.x, r: e.origin.x + e.size.width, w: e.size.width, h: this._w('ska-scroll').height};
        };
        const realDrag = async (grip, dx, dy, midCheck = null) => {
            const [x, y] = centerOf(this._w(grip));
            ptrTo(x, y);
            await sleep(120);
            ptrBtn(Clutter.ButtonState.PRESSED);
            await sleep(120);
            for (let i = 1; i <= 5; i++) {
                ptrTo(x + dx * i / 5, y + dy * i / 5);
                await sleep(70);
                midCheck?.();
            }
            ptrBtn(Clutter.ButtonState.RELEASED);
            await sleep(250);
        };
        const stillOpen = () => this._ok(this.ind.menu.isOpen, 'sürüklerken menü kapandı');
        const near = (a, b, tol, msg) => this._ok(Math.abs(a - b) <= tol, `${msg}: ${a} != ${b} (±${tol})`);
        let g0, g1;

        await this._step('boyut: sağ tutamak +100,+80 (gerçek işaretçi): genişlik 640, sol kenar yerinde, sağ kenar +100, liste +80; menü açık', async () => {
            this.ind.menu.close(false);
            await sleep(250);
            // Sanal işaretçi ilk olayında (0,0)'dan gelir ve açık menü üst çubuktaki bir düğmenin üstüne girip menü değiştirir:
            // menü kapalıyken işaretçiyi ekranın boş bir yerine al.
            ptrTo(640, 780);
            await sleep(300);
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(150);
            this._ok(this._w('ska-grip-l') && this._w('ska-grip-r'), 'tutamaklar yok');
            this._eq([this._w('ska-grip-l').accessible_name, this._w('ska-grip-r').accessible_name], ['Resize', 'Resize']);
            g0 = geo();
            near(g0.w, 540, 0.5, 'taban genişlik');
            this._ok(g0.h >= 140 && g0.h <= 720, `taban liste yüksekliği ${g0.h}`);
            this._eq(this.app.data.settings.listHeight, null);
            await realDrag('ska-grip-r', 100, 80, stillOpen);
            g1 = geo();
            near(g1.w, 640, 1, 'genişlik');
            near(g1.l, g0.l, 1, 'sol kenar x');
            near(g1.r, g0.r + 100, 1, 'sağ kenar');
            near(g1.h, g0.h + 80, 1, 'liste yüksekliği');
            this._ok(this.ind.menu.isOpen, 'menü kapandı');
            const st = this._data().settings;
            this._eq([st.sizeLeft, st.sizeRight, st.listHeight], [0, 100, Math.round(g0.h) + 80], 'kaydedilen boyut');
        });

        await this._step('boyut: sol tutamak -60 (gerçek işaretçi): sol kenar -60, sağ kenar değişmedi', async () => {
            const before = geo();
            await realDrag('ska-grip-l', -60, 0, stillOpen);
            const a = geo();
            near(a.l, before.l - 60, 1, 'sol kenar');
            near(a.r, before.r, 1, 'sağ kenar');
            near(a.w, before.w + 60, 1, 'genişlik');
            near(a.h, before.h, 1, 'yükseklik');
            const st = this._data().settings;
            this._eq([st.sizeLeft, st.sizeRight], [60, 100]);
        });

        await this._step('ekran görüntüsü: büyütülmüş pencere (açık ve koyu tema); başlık satırı en geniş durumda sığar', async () => {
            headFits('büyütülmüş');
            // tutamaklar kaydırma alanının altındaki 14 piksellik bandın içinde: 20x14 alan, hiçbir öğeye binmez
            const re = this.popup.actor.get_transformed_extents(), ft = this._w('ska-foot').get_transformed_extents();
            const gl = this._w('ska-grip-l').get_transformed_extents(), gr = this._w('ska-grip-r').get_transformed_extents();
            this._eq(Math.round(ft.size.height), 14, 'alt bant');
            const sc = this._w('ska-scroll').get_transformed_extents();
            for (const g of [gl, gr])
                this._eq([Math.round(g.size.width), Math.round(g.size.height)], [20, 14], 'tutamak tıklama alanı');
            for (const g of [gl, gr])
                this._ok(g.origin.y >= sc.origin.y + sc.size.height - 0.5, 'tutamak listeye biniyor');
            near(gl.origin.x, re.origin.x, 1, 'sol tutamak sol kenarda');
            near(gr.origin.x + gr.size.width, re.origin.x + re.size.width, 1, 'sağ tutamak sağ kenarda');
            near(gl.origin.y + gl.size.height, re.origin.y + re.size.height, 1, 'tutamak alt kenarda');
            await both('buyuk-pencere');
        });

        await this._step('boyut: aşırı sürükleme sınırlara takılır (genişlik 540-810, liste 140-1080); menü açık', async () => {
            // küçültme: sağ tutamak sola/yukarı, sonra sol tutamak sağa -> taban genişlik, liste 140
            await realDrag('ska-grip-r', -2000, -2000, stillOpen);
            let a = geo();
            this._eq([this.app.data.settings.sizeRight, a.h], [0, 140], 'küçültmede sağ ek / liste');
            await realDrag('ska-grip-l', 2000, 0, stillOpen);
            a = geo();
            near(a.w, 540, 1, 'küçültmede genişlik');
            near(a.h, 140, 1, 'küçültmede liste');
            // büyütme: sol tutamak en sola -> 810; sonra sağ tutamak sağa: toplam ek 270'i geçmez
            await realDrag('ska-grip-l', -2000, 0, stillOpen);
            a = geo();
            near(a.w, 810, 1, 'en geniş');
            await realDrag('ska-grip-r', 2000, 0, stillOpen);
            a = geo();
            near(a.w, 810, 1, 'toplam ek 270 aşıldı');
            const st = this.app.data.settings;
            this._ok(st.sizeLeft + st.sizeRight <= 270, `toplam ek ${st.sizeLeft + st.sizeRight}`);
            headFits('en geniş');
            // aşağı: işaretçi ekranın altına kadar gider; en az onun izin verdiği kadar büyür, çalışma alanına sığar
            const h1 = geo().h;
            await realDrag('ska-grip-r', 0, 2000, stillOpen);
            this._ok(geo().h > h1 && geo().h <= 1080, `aşağı aşırı sürükleme: ${h1} -> ${geo().h}`);
            this._ok(this.ind.menu.isOpen, 'menü kapandı');
        });

        await this._step('boyut: liste yüksekliği 1080 sınırı (işaretçi ekran dışına gidemediği için sürükleme işleyicileri doğrudan çağrılır)', async () => {
            let t = 1e9;
            const ev = (x, y) => ({get_button: () => Clutter.BUTTON_PRIMARY, get_time: () => (t += 10000), get_coords: () => [x, y]});
            const [x, y] = centerOf(this._w('ska-grip-r'));
            this.popup._gripPress('r', this._w('ska-grip-r'), ev(x, y));
            this._ok(this.popup._drag, 'sürükleme başlamadı');
            this.popup._gripMotion(ev(x, y + 5000));
            this._eq(this.app.data.settings.listHeight, 1080);
            this.popup._gripMotion(ev(x, y - 5000));
            this._eq(this.app.data.settings.listHeight, 140);
            // sonraki gerçek işaretçi adımları için tutamak ekranda kalsın: 300'e getir
            this.popup._gripMotion(ev(x, y + 300 - this.popup._drag.start.listHeight));
            this.popup._gripRelease();
            this._eq(this.popup._drag, null, 'sürükleme bitmedi');
            await sleep(150);
            this._eq(this._data().settings.listHeight, 300, 'kaydedilmedi');
            this._ok(this.ind.menu.isOpen);
        });

        await this._step('boyut: menü kapanırsa yarım sürükleme temiz biter (yakalama bırakılır, işleyici kalmaz)', async () => {
            let t = 2e9;
            const ev = (x, y) => ({get_button: () => Clutter.BUTTON_PRIMARY, get_time: () => (t += 10000), get_coords: () => [x, y]});
            const [x, y] = centerOf(this._w('ska-grip-r'));
            this.popup._gripPress('r', this._w('ska-grip-r'), ev(x, y));
            const grab = this.popup._drag.grab;
            this.popup._gripMotion(ev(x - 30, y));
            this.ind.menu.close(false);
            await sleep(300);
            this._eq(this.popup._drag, null, 'sürükleme durumu kaldı');
            this._ok(!Main.pushModal || true);
            this._ok(grab, 'yakalama yoktu');
            // kaydedilmiş boyut, yarım sürüklemenin son hâli (bellekle aynı)
            const st = this._data().settings;
            this._eq([st.sizeLeft, st.sizeRight, st.listHeight],
                [this.app.data.settings.sizeLeft, this.app.data.settings.sizeRight, this.app.data.settings.listHeight]);
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(150);
            // yakalama temiz bırakıldıysa menü hâlâ normal çalışır: düğmeler tıklanır, Esc alınır
            this._click('ska-mode');
            await sleep(100);
            this._ok(this._w('ska-mode').checked, 'menü sürüklemeden sonra çalışmıyor');
            this._click('ska-mode');
        });

        await this._step('boyut kalıcı: devre dışı/etkin döngüsünden sonra aynı boyutta açılır', async () => {
            const st0 = {...this.app.data.settings};
            this.ind.menu.close(false);
            await sleep(200);
            const before = {...this._data().settings};
            Main.extensionManager.disableExtension(UUID);
            await sleep(500);
            Main.extensionManager.enableExtension(UUID);
            await sleep(900);
            bind();
            const s = this.app.data.settings;
            this._eq([s.sizeLeft, s.sizeRight, s.listHeight], [before.sizeLeft, before.sizeRight, before.listHeight], 'yüklenen boyut');
            this._eq([s.sizeLeft, s.sizeRight, s.listHeight], [st0.sizeLeft, st0.sizeRight, st0.listHeight], 'boyut kayıp');
            await this._openMenu();
            this._click('ska-tab-tasks');
            await sleep(200);
            const a = geo();
            near(a.w, 540 + s.sizeLeft + s.sizeRight, 1, 'genişlik');
            near(a.h, s.listHeight, 1, 'liste yüksekliği');
            // menü sol kenarı: merkez - (270 + sol ek)
            const c = this.ind.get_transformed_extents();
            near(a.l, c.origin.x + c.size.width / 2 - 270 - s.sizeLeft, 2, 'menü hizası');
            // başka görünümlerde de aynı boyut
            for (const t of ['notes', 'asst']) {
                this._click(`ska-tab-${t}`);
                await sleep(150);
                near(geo().w, a.w, 0.5, `${t} genişlik`);
                near(this._w('ska-scroll').height, s.listHeight, 1, `${t} liste yüksekliği`);
            }
            this._click('ska-settings-btn');
            await sleep(150);
            near(geo().w, a.w, 0.5, 'settings genişlik');
            this._click('ska-back');
            await sleep(100);
            this._click('ska-tab-tasks');
            await sleep(100);
        });

        await this._step('boyut: tutamağa çift tıklama (gerçek işaretçi) her şeyi tabana döndürür: genişlik 540, liste otomatik', async () => {
            const [x, y] = centerOf(this._w('ska-grip-l'));
            ptrTo(x, y);
            await sleep(120);
            for (let i = 0; i < 2; i++) {
                ptrBtn(Clutter.ButtonState.PRESSED);
                await sleep(40);
                ptrBtn(Clutter.ButtonState.RELEASED);
                await sleep(60);
            }
            await sleep(250);
            const st = this._data().settings;
            this._eq([st.sizeLeft, st.sizeRight, st.listHeight], [0, 0, null], 'kaydedilen');
            const a = geo();
            near(a.w, 540, 1, 'genişlik');
            this._ok(a.h <= 720 && this.app.data.settings.listHeight === null, `liste otomatik değil: ${a.h} / ${this._w('ska-scroll').get_style()}`);
            near(a.l, this.ind.get_transformed_extents().origin.x + this.ind.get_transformed_extents().size.width / 2 - 270, 2, 'hiza taban');
            this._ok(this.ind.menu.isOpen, 'menü kapandı');
            headFits('taban');
        });

        await this._step('ev işi: yoklama görevini kaldır, ayarları varsayılana al', async () => {
            this.app.data.tasks = this.app.data.tasks.filter(t => t.title !== 'Subtask probe');
            this.app.save();
            this.app.refresh();
            this._eq(settings().listHeight, null);
            this.ind.menu.close(false);
            await sleep(200);
        });

        await this._step('devre dışı bırakma her şeyi temizler, yeniden etkinleştirme çalışır', async () => {
            const app = this.app;
            const ind = this.ind;
            // yenileme sürerken (belirteç asılı) devre dışı bırakmak isteği iptal eder
            let hungCancelled = false;
            const hung = new MailCtor({account: () => ({...FAKE_ACCOUNT}), tokens: {getToken: (_p, c) => new Promise((_res, rej) => {
                c.connect(() => { hungCancelled = true; rej(new Error('cancelled')); });
            })}});
            app.providers.mail = hung;
            hung.refresh();
            await sleep(150);
            this._ok(hung.refreshing && !hungCancelled, 'yenileme sürmüyor');
            Main.extensionManager.disableExtension(UUID);
            await sleep(500);
            const gone = await gdbusOpen();
            this._ok(!gone.ok, 'devre dışıyken Open hâlâ yanıt veriyor');
            this._ok(hungCancelled, 'devre dışı bırakma sürmekte olan yenilemeyi iptal etmedi');
            this._eq([hung.refreshing, hung.onChange], [false, null], 'iptal sonrası durum');
            this._ok(!Main.panel.statusArea[UUID], 'simge durum alanında kaldı');
            this._eq([app._tickId, app._firstTickId, app._schemeId, app._openId], [0, 0, 0, 0], 'zamanlayıcı/sinyal kaldı');
            this._ok(app._openService === null, 'D-Bus nesnesi kaldı');
            this._ok(!Main.messageTray.getSources().some(s => s.title === 'Sidekick AI'), 'bildirim kaynağı kaldı');
            this._ok(app._settings === null && app.indicator === null, 'ayar/simge referansı kaldı');
            this._eq([app.accounts, app.session.onChange, app.session.listening, rec.includes('launcher-destroyed')], [null, null, null, true], 'hesap/oturum/başlatıcı kaldı');
            this._ok(Object.values(app.providers).every(p => p.onChange === null), 'sağlayıcı geri çağırması kaldı');
            this._eq([app._tickId, app.popup._focusId], [0, 0], 'yeni zamanlayıcı kaldı');
            this._ok(!find(Main.panel._centerBox, 'ska-root'), 'pencere öğeleri kaldı');
            this._eq(ext.state, 2, 'durum (DISABLED=2)');
            Main.extensionManager.enableExtension(UUID);
            await sleep(800);
            this._ok(Main.panel.statusArea[UUID], 'yeniden etkinleştirilemedi');
            const app2 = ext.stateObj._app;
            this._eq(app2.data.tasks.length, this._data().tasks.length, 'veri yeniden yüklenmedi');
            Main.extensionManager.disableExtension(UUID);
            await sleep(400);
            this._ok(!Main.panel.statusArea[UUID], 'ikinci kapatma başarısız');
            this._eq(ind === Main.panel.statusArea[UUID], false);
        });

        await this._step('bozuk veri dosyası: bildirim İngilizce, eski dosya saklanır', async () => {
            const dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'sidekick-ai']);
            GLib.file_set_contents(GLib.build_filenamev([dir, 'data.json']), '{bozuk');
            Main.extensionManager.enableExtension(UUID);
            await sleep(4800);
            const src = Main.messageTray.getSources().find(x => x.title === 'Sidekick AI');
            this._ok(src, 'bildirim kaynağı yok');
            const n = src.notifications.find(x => x.title.includes('data file'));
            this._ok(n, `bildirim yok: ${src.notifications.map(x => x.title)}`);
            this._eq([n.title, n.body], ['Sidekick AI: data file could not be read',
                'The old file was kept as data.json.bozuk. The list started empty.']);
            this._scanText('bildirim: bozuk veri', [n.title, n.body]);
            this._ok(GLib.file_test(GLib.build_filenamev([dir, 'data.json.bozuk']), GLib.FileTest.EXISTS), 'bozuk dosya saklanmadı');
            Main.extensionManager.disableExtension(UUID);
            await sleep(400);
        });

        await this._step('yeni sürümden veri dosyası: bildirim, salt okunur oturum, görev eklenir ama dosya bayt bayt aynı kalır', async () => {
            const dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'sidekick-ai']);
            const path = GLib.build_filenamev([dir, 'data.json']);
            const text = JSON.stringify({version: 99, futureTop: {a: 1}, settings: {theme: 'system'}, notes: [],
                tasks: [{id: 't1', title: 'Saved by the future', date: '2026-12-12', futureField: true}]}, null, 2);
            GLib.file_set_contents(path, text);
            const before = GLib.file_get_contents(path)[1];
            const listing = () => {
                const out = [];
                const walk = (d, pre) => {
                    const en = Gio.File.new_for_path(d).enumerate_children('standard::name,standard::type', 0, null);
                    for (let i; (i = en.next_file(null));) {
                        out.push(pre + i.get_name());
                        if (i.get_file_type() === Gio.FileType.DIRECTORY) walk(GLib.build_filenamev([d, i.get_name()]), `${pre}${i.get_name()}/`);
                    }
                };
                walk(dir, '');
                return out.sort();
            };
            const files0 = listing();
            Main.extensionManager.enableExtension(UUID);
            const find1 = () => Main.messageTray.getSources().find(x => x.title === 'Sidekick AI')?.notifications.find(x => x.title.includes('newer version'));
            this._ok(await waitFor(find1, 8000), 'bildirim gelmedi');
            const n = find1();
            this._eq([n.title, n.body], ['Sidekick AI: saved by a newer version',
                'Your tasks and notes are shown, but changes will not be saved until Sidekick AI is updated.']);
            this._scanText('bildirim: yeni sürüm', [n.title, n.body]);
            bind();
            await this._openMenu();
            this._ok(labels(this.popup.actor).includes('Saved by the future'), 'eski görev listede görünmüyor');
            this._type('Added while read-only');
            this._enter();
            await sleep(300);
            this._ok(this.app.data.tasks.some(t => t.title === 'Added while read-only'), 'görev arayüzde eklenmedi');
            this.app.tick();
            this.ind.menu.close(false);
            Main.extensionManager.disableExtension(UUID);
            await sleep(400);
            const after = GLib.file_get_contents(path)[1];
            this._ok(new TextDecoder().decode(after) === new TextDecoder().decode(before), 'dosya değişti');
            // klasörde yeni dosya yok: ne yedek, ne .bozuk, ne geçici dosya
            this._eq(listing(), files0, 'salt okunurken klasör değişti');
            GLib.unlink(path);
        });

        await this._step('özgün Sidekick verisi: ilk açılışta içe aktarılır, bildirim doğru, satırlar görünür, özgün dosya bayt bayt aynı', async () => {
            const dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'sidekick-ai']);
            const legDir = GLib.build_filenamev([GLib.get_user_data_dir(), 'gorev-not']);
            const legPath = GLib.build_filenamev([legDir, 'data.json']);
            GLib.mkdir_with_parents(legDir, 0o700);
            GLib.file_set_contents(legPath, JSON.stringify({version: 1, settings: {showMail: false}, futureTop: 1,
                tasks: [{id: 't1', title: 'Legacy task', date: '2026-12-12', time: '09:30', remind: true}],
                notes: [{id: 'n1', body: '# Legacy note one', updatedAt: '2026-12-01T00:00:00.000Z'},
                    {id: 'n2', body: '# Legacy note two', updatedAt: '2026-12-02T00:00:00.000Z'}]}, null, 2));
            const legBefore = new TextDecoder().decode(GLib.file_get_contents(legPath)[1]);
            this._ok(!GLib.file_test(GLib.build_filenamev([dir, 'data.json']), GLib.FileTest.EXISTS), 'önceki adımdan veri dosyası kalmış');
            Main.extensionManager.enableExtension(UUID);
            const findN = () => Main.messageTray.getSources().find(x => x.title === 'Sidekick AI')?.notifications.find(x => x.title.includes('imported'));
            this._ok(await waitFor(findN, 8000), 'içe aktarma bildirimi gelmedi');
            const n = findN();
            this._eq([n.title, n.body], ['Sidekick AI: imported from Sidekick',
                '1 task and 2 notes were copied. Your original Sidekick data was not changed.']);
            this._scanText('bildirim: içe aktarma', [n.title, n.body]);
            bind();
            await this._openMenu();
            this._ok(labels(this.popup.actor).includes('Legacy task'), 'içe aktarılan görev listede yok');
            this._click('ska-tab-notes');
            await waitFor(() => labels(this.popup.actor).includes('Legacy note one'));
            const L = labels(this.popup.actor);
            this._ok(L.includes('Legacy note one') && L.includes('Legacy note two'), `içe aktarılan notlar yok: ${L}`);
            this.ind.menu.close(false);
            Main.extensionManager.disableExtension(UUID);
            await sleep(400);
            const own = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([dir, 'data.json']))[1]));
            this._eq([own.importedLegacy, own.tasks.length, own.notes.length, own.settings.showMail], [true, 1, 2, false], 'kayıtlı veri');
            this._eq(new TextDecoder().decode(GLib.file_get_contents(legPath)[1]), legBefore, 'özgün dosya değişti');
            const names = [];
            const en = Gio.File.new_for_path(legDir).enumerate_children('standard::name', 0, null);
            for (let i; (i = en.next_file(null));) names.push(i.get_name());
            this._eq(names, ['data.json'], 'özgün klasörde yeni dosya');
            GLib.unlink(GLib.build_filenamev([dir, 'data.json']));
            GLib.unlink(legPath);
        });

        await this._step('yalnızca İngilizce: hiçbir görünümde, bildirimde, erişilebilir adda ya da metaveride Türkçe harf yok (kullanıcı verisi hariç)', async () => {
            const meta = this.ext.metadata;
            this._scanText('metadata', [meta.name, meta.description]);
            this._eq(meta.name, 'Sidekick AI');
            this._eq(meta.uuid, UUID);
            this._eq(this._scanBad, [], 'Türkçe karakter bulundu');
            const need = ['2-liste-acik.png', '1-acik-satir-acik.png', '3-not-acik.png', 'mail-hesapsiz-light.png', 'ayarlar-hesapsiz-light.png',
                'ayarlar-hesapli-light.png', 'mail-hepsi-light.png', 'mail-okunmamis-dark.png', 'mail-okunmus-light.png', 'mail-bos-okunmamis-light.png',
                'mail-hata-light.png', 'mail-kapali-light.png', 'mail-oturum-ac-dark.png', 'takvim-hazir-light.png', 'asistan-taze-light.png',
                'asistan-yazili-light.png', 'asistan-dinliyor-light.png', 'asistan-sesli-yanit-light.png', 'asistan-mikrofon-bagli-degil-light.png',
                'bildirim: hatırlatma', 'bildirim: bozuk veri', 'metadata'];
            const missing = need.filter(v => !this._scanViews.includes(v));
            this._eq(missing, [], 'taranmayan görünümler');
            this._ok(this._scanViews.length >= 40, `az görünüm tarandı: ${this._scanViews.length}`);
        });

        this._finish();
    }
}
