// Küçük, sabit yükleyici. Uygulamanın kendisi versions/<kimlik>/ altında durur; `current` dosyası değişince
// oturum kapatmadan yeni sürüme geçilir (GNOME modülleri önbellekte tuttuğu için her sürüm ayrı klasörden yüklenir).
// `current` yoksa düz (geliştirme/test) düzen: ./ui/app.js yüklenir, stil dosyasını kabuk kendisi yükler.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const DEBOUNCE_MS = 500;
const RETRY_SECONDS = 5;
const ID_RE = /^[A-Za-z0-9._-]+$/;

const className = e => e?.constructor?.name ?? typeof e;

export default class SidekickAiExtension extends Extension {
    enable() {
        this._gen = (this._gen ?? 0) + 1;
        this._cur = null;        // {id, mod, dir, sheet}
        this._app = null;
        this._tried = new Set(); // yüklenemeyen sürüm kimlikleri: yeniden denenmez
        this._swapping = false;
        this._monitor = null;
        this._debounceId = 0;
        this._retryId = 0;
        this._start(this._gen).catch(e => log(`Sidekick AI: start failed: ${className(e)}`));
    }

    disable() {
        this._gen++;
        this._monitor?.cancel();
        this._monitor = null;
        for (const k of ['_debounceId', '_retryId']) {
            if (this[k])
                GLib.Source.remove(this[k]);
            this[k] = 0;
        }
        this._app?.destroy();
        this._app = null;
        this._unloadSheet(this._cur?.sheet);
        this._cur = null;
    }

    // ---- yardımcılar ----

    get _currentFile() {
        return GLib.build_filenamev([this.path, 'current']);
    }

    get _versioned() {
        return GLib.file_test(this._currentFile, GLib.FileTest.EXISTS);
    }

    _readCurrent() {
        try {
            const id = new TextDecoder().decode(GLib.file_get_contents(this._currentFile)[1]).trim();
            return ID_RE.test(id) ? id : null;
        } catch (_e) {
            return null;
        }
    }

    _versionIds() {
        const out = [];
        try {
            const en = Gio.File.new_for_path(GLib.build_filenamev([this.path, 'versions']))
                .enumerate_children('standard::name,standard::type', 0, null);
            for (let i; (i = en.next_file(null));) {
                if (i.get_file_type() === Gio.FileType.DIRECTORY)
                    out.push(i.get_name());
            }
        } catch (_e) {
            // versions/ yok
        }
        return out.sort().reverse(); // yeni -> eski (kimlikler tarih damgası)
    }

    _dirOf(id) {
        return id === 'dev' ? this.path : GLib.build_filenamev([this.path, 'versions', id]);
    }

    // App'e verilen bağlam: path sürüm klasörünü gösterir, gerisi (uuid, metadata, getSettings...) gerçek eklentiden.
    _context(id, dir) {
        const c = Object.create(this);
        Object.defineProperty(c, 'path', {value: dir});
        c.versionId = id;
        return c;
    }

    _loadSheet(dir) {
        const file = Gio.File.new_for_path(GLib.build_filenamev([dir, 'stylesheet.css']));
        if (!file.query_exists(null))
            return null;
        St.ThemeContext.get_for_stage(global.stage).get_theme().load_stylesheet(file);
        return file;
    }

    _unloadSheet(file) {
        if (!file)
            return;
        try {
            St.ThemeContext.get_for_stage(global.stage).get_theme().unload_stylesheet(file);
        } catch (e) {
            log(`Sidekick AI: stylesheet unload failed: ${className(e)}`);
        }
    }

    // Modülü içe aktarır (yan etkisiz; sınıf kayıtları dışında). Sürümlü düzende stil dosyası ayrıca yüklenir.
    _import(dir) {
        return import(`file://${dir}/ui/app.js`);
    }

    // Verilen modülden uygulamayı kurar; hata olursa yüklenen stili de geri alır ve hatayı yeniden fırlatır.
    _build(id, mod, dir) {
        const flat = !this._versioned;
        const sheet = flat ? null : this._loadSheet(dir);
        try {
            const app = new mod.App(this._context(id, dir));
            return {app, cur: {id, mod, dir, sheet}};
        } catch (e) {
            this._unloadSheet(sheet);
            throw e;
        }
    }

    _adopt({app, cur}) {
        this._app = app;
        this._cur = cur;
    }

    // ---- açılış ----

    async _start(gen) {
        if (!this._versioned) {
            const mod = await this._import(this.path);
            if (gen !== this._gen)
                return;
            this._adopt(this._build('dev', mod, this.path));
            return;
        }

        const cur = this._readCurrent();
        const ids = [];
        if (cur) {
            ids.push(cur);
            const prev = this._versionIds().find(i => i < cur);
            if (prev)
                ids.push(prev);
        }
        for (const id of ids) {
            try {
                const dir = this._dirOf(id);
                const mod = await this._import(dir);
                if (gen !== this._gen)
                    return;
                this._adopt(this._build(id, mod, dir));
                break;
            } catch (e) {
                log(`Sidekick AI: version ${id} could not be loaded: ${className(e)}`);
                this._tried.add(id);
            }
        }
        if (gen !== this._gen)
            return;
        if (!this._app)
            log('Sidekick AI: no loadable version found');

        const file = Gio.File.new_for_path(this._currentFile);
        this._monitor = file.monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitor.connect('changed', () => this._onCurrentChanged());
    }

    // ---- yenileme ----

    _onCurrentChanged() {
        if (this._debounceId)
            GLib.Source.remove(this._debounceId);
        this._debounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DEBOUNCE_MS, () => {
            this._debounceId = 0;
            this._check();
            return GLib.SOURCE_REMOVE;
        });
    }

    _check() {
        if (this._retryId) {
            GLib.Source.remove(this._retryId);
            this._retryId = 0;
        }
        if (this._swapping)
            return; // bitince _swap yeniden bakar
        const id = this._readCurrent();
        if (!id || id === this._cur?.id || this._tried.has(id))
            return;
        if (this._app && !this._app.canReload()) {
            this._retryId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RETRY_SECONDS, () => {
                this._retryId = 0;
                this._check();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        this._swap(id, this._gen).catch(e => log(`Sidekick AI: update failed: ${className(e)}`));
    }

    async _swap(id, gen) {
        this._swapping = true;
        try {
            const dir = this._dirOf(id);
            let mod;
            try {
                mod = await this._import(dir);
            } catch (e) {
                this._failed(id, e);
                return;
            }
            if (gen !== this._gen)
                return;
            if (this._app && !this._app.canReload())
                return; // bu arada menü açıldı: finally sonrası yeniden denenir

            const old = this._cur;
            this._app?.destroy();
            this._app = null;
            this._unloadSheet(old?.sheet);
            this._cur = null;
            try {
                this._adopt(this._build(id, mod, dir));
            } catch (e) {
                this._failed(id, e);
                if (old)
                    this._restore(old);
                return;
            }
            this._app.notify('Sidekick AI', 'Updated to the latest version.');
        } finally {
            this._swapping = false;
            if (gen === this._gen)
                this._check();
        }
    }

    _failed(id, e) {
        log(`Sidekick AI: version ${id} could not be loaded: ${className(e)}`);
        this._tried.add(id);
        this._app?.notify('Sidekick AI', 'Update could not be loaded. Still running the previous version.');
    }

    // Önceki sürümü bellekteki modülünden yeniden çalıştırır.
    _restore(old) {
        try {
            this._adopt(this._build(old.id, old.mod, old.dir));
            this._app.notify('Sidekick AI', 'Update could not be loaded. Still running the previous version.');
        } catch (e) {
            log(`Sidekick AI: previous version could not be restored: ${className(e)}`);
        }
    }
}
