// Uygulama: veri, simge, açılır pencere, hatırlatma zamanlayıcısı, tema takibi.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import * as M from '../lib/model.js';
import {Store} from '../lib/store.js';
import {resolveTheme} from '../lib/settings.js';
import {menuAlign} from '../lib/size.js';
import {ChatSession, StubSpeaker, StubVoice} from '../lib/assistant.js';
import {CHATS_MIGRATIONS, CHATS_VERSION, emptyChats, sanitizeChats} from '../lib/chats.js';
import {ClaudeBackend} from '../lib/claude-backend.js';
import {DriveBackup} from '../lib/drive-backup.js';
import {buildContext} from '../lib/context.js';
import {GoaTokens} from '../lib/goa-token.js';
import {CalendarProvider, MailProvider} from '../lib/providers.js';
import {Accounts} from './accounts.js';
import {Indicator} from './indicator.js';
import {Launcher} from './launcher.js';
import {OpenService} from './dbus.js';
import {Notifier} from './notifier.js';
import {Popup} from './popup.js';

const APP_NAME = 'Sidekick AI';
const TICK_SECONDS = 30;
const FIRST_TICK_SECONDS = 3;

export class App {
    // extension: gerçek eklenti nesnesi ya da yükleyicinin bağlamı ({path: sürüm klasörü, versionId, ...}).
    constructor(extension) {
        try {
            this._build(extension);
        } catch (e) {
            // Yarım kurulan uygulama (panel düğmesi, D-Bus, zamanlayıcılar) geride kalmasın.
            try {
                this.destroy();
            } catch (e2) {
                logError(e2, 'Sidekick AI: yarım kurulum temizlenemedi');
            }
            throw e;
        }
    }

    _build(extension) {
        this._uuid = extension.uuid;
        this._versionId = extension.versionId ?? 'dev';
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

        // Sohbetler: ayrı dosya (chats.json), aynı mekanizma. Bozuk dosya saklanır, yeni sürüm salt okunur açılır.
        this._chatStore = new Store(this._store.dir, {file: 'chats.json', currentVersion: CHATS_VERSION, migrations: CHATS_MIGRATIONS,
            kit: {sanitize: sanitizeChats, empty: () => emptyChats(new Date())}});
        this._canSaveChats = true;
        this._chatsRecovered = false;
        this._chatsReadOnly = null;
        let chats;
        try {
            const r = this._chatStore.load();
            chats = r.data;
            this._chatsRecovered = r.recovered;
            this._chatsReadOnly = r.readOnly;
            if (r.readOnly)
                this._canSaveChats = false;
        } catch (e) {
            logError(e, 'Sidekick AI: sohbetler yüklenemedi');
            chats = emptyChats(new Date());
            this._canSaveChats = false;
        }

        // Google Drive yedeği: sahte ikili çevre değişkeniyle verilir (sınama; gerçek rclone'a asla düşmez).
        this.backup = new DriveBackup({
            dir: this._store.dir,
            binary: GLib.getenv('SIDEKICK_AI_RCLONE') ?? undefined,
            enabled: () => this._data.settings.driveBackup,
            now: () => this.now(),
        });
        this._backupNotifiedDay = '';
        this.backup.onChange = () => this.popup?.backupChanged();
        this.backup.onFailure = () => this._backupFailed();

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
            backendFactory: chat => new ClaudeBackend({sessionId: chat.sessionId}),
            state: chats, onPersist: () => this.saveChats(), now: () => this.now(),
            voice: new StubVoice(), speaker: new StubSpeaker(),
            voiceReply: () => this._data.settings.voiceReply,
            context: () => buildContext({data: this._data, events: this.providers.cal.items,
                calReady: this.providers.cal.state === 'ready', now: this.now()}),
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
            version: () => this._versionId,
            provider: kind => this.providers[kind],
            session: this.session,
            applyTheme: () => this._applyScheme(),
            alignMenu: size => this._alignMenu(size),
            workArea: () => this._workArea(),
            backup: this.backup,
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
        this._openService = new OpenService(this.indicator, this._versionId);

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
        this.popup.applySize(); // ok başlığı sınıfları (ska-bp) yerleştikten sonra hiza hesaplanır

        this.accounts = new Accounts(() => {
            for (const p of Object.values(this.providers))
                p.accountChanged?.();
            this.refresh();
        });

        this.refresh();
        this.backup.scheduleStartup();
        this._firstTickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, FIRST_TICK_SECONDS, () => {
            this._firstTickId = 0;
            if (this._recovered) {
                this._recovered = false;
                this._notifier.info('Sidekick AI: data file could not be read',
                    'The old file was kept as data.json.bozuk. The list started empty.');
            }
            if (this._chatsRecovered) {
                this._chatsRecovered = false;
                this._notifier.info('Sidekick AI: chat file could not be read',
                    'The old file was kept as chats.json.bozuk. Chats started empty.');
            }
            if (this._chatsReadOnly) {
                this._notifier.info(`${APP_NAME}: chats saved by a newer version`,
                    `Your chats are shown, but changes will not be saved until ${APP_NAME} is updated.`);
                this._chatsReadOnly = null;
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

    // Yükleyici yenilemeyi yalnızca güvenliyken yapar: menü kapalı, akan yanıt yok, Drive yedeği çalışmıyor.
    canReload() {
        if (this.indicator?.menu.isOpen)
            return false;
        if (this.session?.tabs.some(t => t.busy))
            return false;
        return this.backup?.state.status !== 'running';
    }

    notify(title, body) {
        this._notifier?.info(title, body);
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
            if (this._store.save(this._data))
                this.backup.noteSaved();
        } catch (e) {
            logError(e, 'Sidekick AI: kayıt başarısız');
        }
    }

    saveChats() {
        if (!this._canSaveChats)
            return;
        try {
            if (this._chatStore.save(this.session.state))
                this.backup.noteSaved();
        } catch (e) {
            logError(e, 'Sidekick AI: sohbet kaydı başarısız');
        }
    }

    // Yedek başarısız: günde en çok bir bildirim.
    _backupFailed() {
        const day = M.dateStr(this.now());
        if (this._backupNotifiedDay === day)
            return;
        this._backupNotifiedDay = day;
        this._notifier?.info(APP_NAME, 'Backup to Google Drive failed.');
    }

    // Panel düğmesinin bulunduğu monitörün çalışma alanı (pencerenin sığması gereken yer).
    _workArea() {
        const lm = Main.layoutManager;
        let idx = lm.findIndexForActor(this.indicator.container);
        if (idx < 0)
            idx = lm.primaryIndex;
        const r = lm.getWorkAreaForMonitor(idx);
        return {width: r.width, height: r.height};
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

    // Pencere tek yöne büyüyebilsin diye menünün ok hizası değiştirilir: sol kenar kaynağın merkezinden
    // (taban genişliğin yarısı + sol ek) uzakta kalır. YARI ÖZEL alanlar: menu._arrowAlignment (menü açılırken kullanılır),
    // menu._boxPointer.setPosition (açıkken canlı yeniden konumlandırma). margin: BoxPointer._reposition'daki
    // 4 * köşe yarıçapı + çizgi kalınlığı + ok tabanı.
    _alignMenu(size) {
        const menu = this.indicator?.menu;
        if (!menu)
            return;
        const node = menu.actor.get_theme_node();
        const margin = 4 * node.get_length('-arrow-border-radius') + node.get_length('-arrow-border-width') +
            node.get_length('-arrow-base');
        const align = menuAlign(size, margin);
        menu._arrowAlignment = align;
        if (menu.isOpen)
            menu._boxPointer.setPosition(menu.sourceActor, align);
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
        this.accounts?.destroy();
        this.accounts = null;
        this.launcher?.destroy();
        if (this._openId) {
            this.indicator?.menu.disconnect(this._openId);
            this._openId = 0;
        }
        this._openService?.destroy();
        this._openService = null;
        this.popup?.destroy();
        this.session?.destroy();
        this.backup?.destroy();
        this.backup = null;
        for (const p of Object.values(this.providers ?? {})) {
            p.destroy?.();
            p.onChange = null;
        }
        this.indicator?.destroy();
        this.indicator = null;
        this._notifier?.destroy();
        this._notifier = null;
    }
}
