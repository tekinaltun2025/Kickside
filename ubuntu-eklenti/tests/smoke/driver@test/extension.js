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
const labels = root => findAll(root, a => a instanceof St.Label).map(l => l.text);

// İngilizce-yalnız taraması: kullanıcı verisi (görev/not/mail/etkinlik içeriği) hariç görünen metinler.
const FAKE_ACCOUNT = {identity: 'fake@gmail.com', path: '/org/gnome/OnlineAccounts/Accounts/account_g', mailDisabled: false,
    calendarDisabled: false, attentionNeeded: false, email: 'fake@gmail.com', imapHost: 'imap.gmail.com', imapUser: 'fake@gmail.com'};
const TR = /[çğıöşüÇĞİÖŞÜ]/;
const USER_CLASSES = ['ska-title', 'ska-nitem-t', 'ska-nitem-l', 'ska-from', 'ska-subj', 'ska-ev-title', 'ska-ev-loc', 'ska-acct-id', 'ska-tagtext', 'ska-me'];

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
            add('accessible', typeof a.accessible_name === 'string' ? a.accessible_name.replace(/^Completed:.*/, 'Completed') : '');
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
        this._eq(settings(), {theme: 'system', showMail: true, showCal: true, voiceReply: true, mailFilter: 'all'}, 'varsayılan ayarlar');

        await this._step('beş sekme + ayar düğmesi var, sığar, kırpılmaz; Notlar sayacı yok', async () => {
            await this._openMenu();
            const root = this.popup.actor;
            const re = root.get_transformed_extents();
            this._eq(Math.round(re.size.width), 356, 'pencere genişliği');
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
            this._ok(L.includes('Spoken replies to voice questions'), 'alt başlık');
            this._eq([0, 1, 2].map(i => this._w(`ska-sug-${i}`).label), ["What's on today?", 'Summarize unread mail', 'Add a report task for 16:00']);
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
            this._click('ska-newchat');
            await sleep(100);
            this._click('ska-sug-1');
            await sleep(150);
            this._ok(labels(this.popup.actor).filter(t => t === 'The assistant is not connected yet. Replies will appear here once it is.').length === 1);
            this._ok(labels(this.popup.actor).includes('Summarize unread mail'), 'öneri mesajı gitmedi');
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
            this._click('ska-newchat');
            await sleep(100);
        });

        // ---- Asistan: sahte arka uçlarla ----
        class FakeBackend {
            available = true; sent = [];
            send(t) { this.sent.push(t); return new Promise(res => { this.res = res; }); }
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
            this._click('ska-newchat');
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
            this._click('ska-newchat');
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
            this._ok(labels(this.popup.actor).includes('Text replies only'), 'alt başlık');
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
            this._click('ska-newchat');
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
            this._ok(hungCancelled, 'devre dışı bırakma sürmekte olan yenilemeyi iptal etmedi');
            this._eq([hung.refreshing, hung.onChange], [false, null], 'iptal sonrası durum');
            this._ok(!Main.panel.statusArea[UUID], 'simge durum alanında kaldı');
            this._eq([app._tickId, app._firstTickId, app._schemeId, app._openId], [0, 0, 0, 0], 'zamanlayıcı/sinyal kaldı');
            this._ok(!Main.messageTray.getSources().some(s => s.title === 'Sidekick AI'), 'bildirim kaynağı kaldı');
            this._ok(app._settings === null && app.indicator === null, 'ayar/simge referansı kaldı');
            this._eq([app.accounts, app.session.onChange, app.session.listening, rec.includes('launcher-destroyed')], [null, null, null, true], 'hesap/oturum/başlatıcı kaldı');
            this._ok(Object.values(app.providers).every(p => p.onChange === null), 'sağlayıcı geri çağırması kaldı');
            this._eq([app._tickId, app.popup._scrollId, app.popup._focusId], [0, 0, 0], 'yeni zamanlayıcı kaldı');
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
