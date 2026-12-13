// Uygulama: veri, simge, açılır pencere, hatırlatma zamanlayıcısı, tema takibi.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import * as M from '../lib/model.js';
import {Store} from '../lib/store.js';
import {resolveTheme} from '../lib/settings.js';
import {ChatSession, StubBackend, StubSpeaker, StubVoice} from '../lib/assistant.js';
import {GoaTokens} from '../lib/goa-token.js';
import {CalendarProvider, MailProvider} from '../lib/providers.js';
import {Accounts} from './accounts.js';
import {Indicator} from './indicator.js';
import {Launcher} from './launcher.js';
import {Notifier} from './notifier.js';
import {Popup} from './popup.js';

const APP_NAME = 'Sidekick AI';
const TICK_SECONDS = 30;
const FIRST_TICK_SECONDS = 3;

export class App {
    constructor(extension) {
        this._uuid = extension.uuid;
        this.now = () => new Date();
        this._notifier = new Notifier(`${extension.path}/icons/sidekick-full-symbolic.svg`);

        this._store = new Store();
        this._canSave = true;
        this._recovered = false;
        this._readOnly = null;
        this._imported = null;
        try {
            const r = this._store.load();
            this._data = r.data;
            this._recovered = r.recovered;
            // Yeni sürümden gelen ya da yükseltilemeyen dosya: bu oturumda hiçbir şey kaydedilmez.
            this._readOnly = r.readOnly;
            if (r.readOnly)
                this._canSave = false;
            else
                this._imported = this._store.importLegacy(this._data, r.existed);
        } catch (e) {
            // Bozuk dosya yedeklenemedi: üzerine yazmamak için bu oturumda kaydetme.
            logError(e, 'Sidekick AI: veri yüklenemedi');
            this._data = M.emptyData();
            this._canSave = false;
        }

        // Dış bağımlılıklar küçük arayüzlerin arkasında; sınama bunları sahtesiyle değiştirir.
        this.launcher = new Launcher();
        this.accounts = null;
        const tokens = new GoaTokens();
        const account = () => this.accounts?.account ?? null;
        this.providers = {
            mail: new MailProvider({account, tokens, enabled: () => this._data.settings.showMail}),
            cal: new CalendarProvider({account, tokens, enabled: () => this._data.settings.showCal, now: () => this.now()}),
        };
        this.session = new ChatSession({
            backend: new StubBackend(), voice: new StubVoice(), speaker: new StubSpeaker(),
            voiceReply: () => this._data.settings.voiceReply,
        });

        this.indicator = new Indicator(`${extension.path}/icons/sidekick-symbolic.svg`);
        this.indicator.menu.box.add_style_class_name('ska-menu-box');
        this.indicator.menu.actor.add_style_class_name('ska-bp');
        this.popup = new Popup({
            data: () => this._data,
            save: () => this.save(),
            now: () => this.now(),
            changed: () => this.refresh(),
            close: () => this.indicator.menu.close(false),
            account: () => this.accounts?.account ?? null,
            provider: kind => this.providers[kind],
            session: this.session,
            applyTheme: () => this._applyScheme(),
            openAccounts: () => {
                this.indicator.menu.close(false);
                this.launcher.openAccounts();
            },
            openLink: url => {
                this.indicator.menu.close(false);
                this.launcher.openUrl(url);
            },
        });
        this.indicator.menu.box.add_child(this.popup.actor);
        this._openId = this.indicator.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this._refreshProviders();
                this.popup.onOpen();
            } else
                this.popup.onClose();
        });
        Main.panel.addToStatusArea(this._uuid, this.indicator, 1, 'center');

        // Esc'yi menü yöneticisi sahne düzeyinde yakalayıp menu.close() çağırır; bizim tuş
        // işleyicimizden önce çalışır. Not/arama basamağı varsa kapatmayı Esc olayında yut.
        const menu = this.indicator.menu;
        const realClose = menu.close;
        menu.close = animate => {
            const ev = Clutter.get_current_event();
            if (ev && ev.type() === Clutter.EventType.KEY_PRESS && ev.get_key_symbol() === Clutter.KEY_Escape &&
                this.popup.handleEscape())
                return;
            realClose.call(menu, animate);
        };

        this._settings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._schemeId = this._settings.connect('changed::color-scheme', () => this._applyScheme());
        this._applyScheme();

        this.accounts = new Accounts(() => {
            for (const p of Object.values(this.providers))
                p.accountChanged?.();
            this.refresh();
        });

        this.refresh();
        this._firstTickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, FIRST_TICK_SECONDS, () => {
            this._firstTickId = 0;
            if (this._recovered) {
                this._recovered = false;
                this._notifier.info('Sidekick AI: data file could not be read',
                    'The old file was kept as data.json.bozuk. The list started empty.');
            }
            if (this._readOnly === 'newer') {
                this._notifier.info(`${APP_NAME}: saved by a newer version`,
                    `Your tasks and notes are shown, but changes will not be saved until ${APP_NAME} is updated.`);
            } else if (this._readOnly) {
                this._notifier.info(`${APP_NAME}: data could not be upgraded`,
                    'Your tasks and notes are shown, but changes will not be saved. Your data file was not changed.');
            }
            this._readOnly = null;
            if (this._imported) {
                const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
                this._notifier.info('Sidekick AI: imported from Sidekick',
                    `${plural(this._imported.tasks, 'task')} and ${plural(this._imported.notes, 'note')} were copied. Your original Sidekick data was not changed.`);
                this._imported = null;
            }
            this.tick();
            return GLib.SOURCE_REMOVE;
        });
        this._tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, TICK_SECONDS, () => {
            this.tick();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // Pencere açılınca: açık sekmelerin verisi 2 dakikadan eskiyse yenilenir.
    _refreshProviders() {
        for (const p of Object.values(this.providers))
            p.onOpen?.();
    }

    save() {
        if (!this._canSave)
            return;
        try {
            this._store.save(this._data);
        } catch (e) {
            logError(e, 'Sidekick AI: kayıt başarısız');
        }
    }

    get data() {
        return this._data;
    }

    refresh() {
        this.indicator.setCount(M.dueCount(this._data, this.now()));
        this.popup.refresh();
    }

    // Hatırlatmaları gönderir, sayacı ve "Şimdi" çizgisini güncel tutar.
    tick() {
        const now = this.now();
        const due = M.dueReminders(this._data, now);
        for (const t of due)
            M.markNotified(this._data, t.id);
        if (due.length)
            this.save();
        for (const t of due) {
            this._notifier.remind(t, {
                onDone: () => this._reminderDone(t.id),
                onSnooze: () => this._reminderSnooze(t.id),
            });
        }
        this.indicator.setCount(M.dueCount(this._data, now));
        this.popup.tick();
        return due;
    }

    _reminderDone(id) {
        const t = this._data.tasks.find(x => x.id === id);
        if (t && !t.done)
            M.toggleDone(this._data, id, this.now());
        this.save();
        this.refresh();
    }

    _reminderSnooze(id) {
        M.snooze(this._data, id, this.now());
        this.save();
        this.refresh();
    }

    _applyScheme() {
        const dark = resolveTheme(this._data.settings.theme, this._settings.get_string('color-scheme') === 'prefer-dark') === 'dark';
        for (const a of [this.popup.actor, this.indicator.menu.actor]) {
            a.remove_style_class_name(dark ? 'ska-light' : 'ska-dark');
            a.add_style_class_name(dark ? 'ska-dark' : 'ska-light');
        }
    }

    destroy() {
        for (const k of ['_firstTickId', '_tickId']) {
            if (this[k])
                GLib.Source.remove(this[k]);
            this[k] = 0;
        }
        if (this._schemeId) {
            this._settings.disconnect(this._schemeId);
            this._schemeId = 0;
        }
        this._settings = null;
        this.accounts.destroy();
        this.accounts = null;
        this.launcher.destroy();
        if (this._openId) {
            this.indicator.menu.disconnect(this._openId);
            this._openId = 0;
        }
        this.popup.destroy();
        this.session.destroy();
        for (const p of Object.values(this.providers)) {
            p.destroy?.();
            p.onChange = null;
        }
        this.indicator.destroy();
        this.indicator = null;
        this._notifier.destroy();
        this._notifier = null;
    }
}
