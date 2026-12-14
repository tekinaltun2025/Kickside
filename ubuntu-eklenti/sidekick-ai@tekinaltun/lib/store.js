// Tek JSON dosyası: ~/.local/share/sidekick-ai/data.json (ve aynı düzenle chats.json). Atomik yazar, bozuk dosyayı yedekler.
// Yedekler: <veri klasörü>/backups/. Yeni sürümden gelen dosya salt okunur açılır, hiç yazılmaz.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {CURRENT_VERSION, MIGRATIONS, dateStr, emptyData, sanitizeReport} from './model.js';

const DAILY_KEEP = 14;

// Dosyaya özgü bölüm: sanitize(ham, sürüm) -> {data, dropped} | null; empty() -> boş veri. Varsayılan: görev/not verisi.
const DATA_KIT = {sanitize: sanitizeReport, empty: emptyData};

const pad = n => String(n).padStart(2, '0');
const stamp = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

const writeBytes = (path, bytes) =>
    Gio.File.new_for_path(path).replace_contents(bytes, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);

// Yedek hatası kaydı asla engellemez; günlüğe yalnızca hata sınıfı yazılır (içerik/yol sızmasın).
const logBackupError = (what, e) => log(`backup failed (${what}): ${e?.constructor?.name ?? 'Error'}`);

// Dosyayı yan etkisiz okur. status: 'missing' | 'corrupt' | 'ok' | 'newer' | 'migration'.
// 'newer' ve 'migration' (yükseltme başarısız) salt okunur açılır; data gösterilebilen kısımdır.
// beforeMigrate(bytes, fromVersion) sürüm yükseltmeden önce çağrılır; fırlatırsa yükseltme başarısız sayılır.
export function readState(path, currentVersion, migrations, beforeMigrate = null, kit = DATA_KIT) {
    const file = Gio.File.new_for_path(path);
    if (!file.query_exists(null))
        return {status: 'missing'};

    let bytes, text, raw;
    try {
        [, bytes] = file.load_contents(null);
        text = new TextDecoder().decode(bytes);
        raw = JSON.parse(text);
    } catch (_e) {
        return {status: 'corrupt'};
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return {status: 'corrupt'};

    // Sürümü olmayan (ya da anlamsız) dosya 1 sayılır.
    const v = Number.isInteger(raw.version) && raw.version >= 1 ? raw.version : 1;
    if (v > currentVersion)
        return {status: 'newer', data: kit.sanitize(raw, currentVersion)?.data ?? kit.empty(), dropped: 0};

    let work = raw;
    if (v < currentVersion) {
        try {
            beforeMigrate?.(bytes, v);
            for (let k = v; k < currentVersion; k++) {
                if (typeof migrations[k] !== 'function')
                    throw new Error(`no migration from version ${k}`);
                work = migrations[k](work);
                work.version = k + 1;
            }
        } catch (_e) {
            // Dosyaya dokunulmaz; özgün içerik gösterilir.
            return {status: 'migration', data: kit.sanitize(JSON.parse(text), currentVersion)?.data ?? kit.empty(), dropped: 0};
        }
    }
    const r = kit.sanitize(work, currentVersion);
    if (!r)
        return {status: 'corrupt'};
    return {status: 'ok', data: r.data, dropped: r.dropped, bytes};
}

export class Store {
    // Seçenekler: now, currentVersion, migrations, legacyPath (sınama için); file ('data.json' ya da 'chats.json'),
    // kit ({sanitize, empty}: dosyanın doğrulama ve boş veri işlevleri).
    constructor(dir = GLib.build_filenamev([GLib.get_user_data_dir(), 'sidekick-ai']), opts = {}) {
        this.dir = dir;
        this._file = opts.file ?? 'data.json';
        this._kit = opts.kit ?? DATA_KIT;
        this._base = this._file.replace(/\.json$/, '');
        this._dailyRe = new RegExp(`^${this._base}-\\d{4}-\\d{2}-\\d{2}\\.json$`);
        this.path = GLib.build_filenamev([dir, this._file]);
        this.backupDir = GLib.build_filenamev([dir, 'backups']);
        this._now = opts.now ?? (() => new Date());
        this._version = opts.currentVersion ?? CURRENT_VERSION;
        this._migrations = opts.migrations ?? MIGRATIONS;
        // Özgün Sidekick'in veri dosyası: yalnızca okunur, bu sınıf ona asla yazmaz/taşımaz/silmez.
        this.legacyPath = opts.legacyPath ?? GLib.build_filenamev([GLib.get_user_data_dir(), 'gorev-not', 'data.json']);
        // null ya da 'newer' | 'migration': doluysa save() hiçbir şey yazmaz.
        this.readOnly = null;
        this._cleanupBytes = null;
    }

    // {data, recovered, readOnly, existed}: recovered true ise eski dosya data.json.bozuk olarak saklandı.
    load() {
        this.readOnly = null;
        this._cleanupBytes = null;
        const st = readState(this.path, this._version, this._migrations, (bytes, from) => {
            // Başarısız yedek yükseltmeyi durdurur: özgün dosya yedeksiz dönüştürülmez.
            GLib.mkdir_with_parents(this.backupDir, 0o700);
            const dest = GLib.build_filenamev([this.backupDir, `${this._base}-v${from}-${stamp(this._now())}.json`]);
            writeBytes(dest, bytes);
        }, this._kit);

        if (st.status === 'missing')
            return {data: this._kit.empty(), recovered: false, readOnly: null, existed: false};
        if (st.status === 'corrupt') {
            this._keepBroken(Gio.File.new_for_path(this.path));
            return {data: this._kit.empty(), recovered: true, readOnly: null, existed: true};
        }
        if (st.status === 'ok') {
            if (st.dropped > 0)
                this._cleanupBytes = st.bytes;
            return {data: st.data, recovered: false, readOnly: null, existed: true};
        }
        this.readOnly = st.status;
        return {data: st.data, recovered: false, readOnly: st.status, existed: true};
    }

    _keepBroken(file) {
        let dest = Gio.File.new_for_path(`${this.path}.bozuk`);
        for (let i = 1; dest.query_exists(null); i++)
            dest = Gio.File.new_for_path(`${this.path}.bozuk.${i}`);
        try {
            file.move(dest, Gio.FileCopyFlags.NONE, null, null);
        } catch (e) {
            // Taşınamadıysa üzerine yazmamak için yolu değiştirme; çağıran hatayı görür.
            throw new Error(`Bozuk veri dosyası saklanamadı: ${e.message}`);
        }
    }

    // Kayıttan önce: (1) temizlik yedeği, (2) günün ilk kaydında diskteki dosyanın günlük yedeği.
    // Hata kaydı engellemez.
    _backup() {
        const now = this._now();
        const bytes = this._cleanupBytes;
        this._cleanupBytes = null;
        if (bytes) {
            try {
                this._ensureBackupDir();
                writeBytes(GLib.build_filenamev([this.backupDir, `${this._base}-${stamp(now)}-before-cleanup.json`]), bytes);
            } catch (e) {
                logBackupError('cleanup', e);
            }
        }
        try {
            const cur = Gio.File.new_for_path(this.path);
            const daily = Gio.File.new_for_path(GLib.build_filenamev([this.backupDir, `${this._base}-${dateStr(now)}.json`]));
            if (!cur.query_exists(null) || daily.query_exists(null))
                return;
            this._ensureBackupDir();
            cur.copy(daily, Gio.FileCopyFlags.NONE, null, null);
            this._prune();
        } catch (e) {
            logBackupError('daily', e);
        }
    }

    _ensureBackupDir() {
        if (GLib.mkdir_with_parents(this.backupDir, 0o700) !== 0)
            throw new Error('backup directory unavailable');
    }

    // En yeni DAILY_KEEP günlük yedek kalır. *-v* ve *-before-cleanup* dosyalarına dokunulmaz.
    _prune() {
        const names = [];
        const en = Gio.File.new_for_path(this.backupDir).enumerate_children('standard::name', 0, null);
        for (let i; (i = en.next_file(null));) {
            if (this._dailyRe.test(i.get_name()))
                names.push(i.get_name());
        }
        en.close(null);
        names.sort().reverse();
        for (const n of names.slice(DAILY_KEEP))
            Gio.File.new_for_path(GLib.build_filenamev([this.backupDir, n])).delete(null);
    }

    // Özgün Sidekick'ten bir kez görev ve not alır. Koşullar: salt okunur değil, bu uygulamada görev/not yok,
    // importedLegacy işareti yok; özgün dosya var, okunur, yeni biçim değil, en az bir kaydı var.
    // Özgün dosya aynı doğrulamadan geçer ama yan etkisiz okunur (yedek, taşıma, yükseltme yazımı yok).
    // existed: bu uygulamanın veri dosyası vardı; yoksa özgünün ayarları da alınır.
    // Dönüş: {tasks, notes} sayıları; içe aktarılmadıysa ya da kayıt başarısızsa null (data değişmez).
    importLegacy(data, existed) {
        if (this.readOnly || data.importedLegacy || data.tasks.length || data.notes.length || this.legacyPath === this.path)
            return null;
        let st;
        try {
            st = readState(this.legacyPath, this._version, this._migrations);
        } catch (_e) {
            return null;
        }
        if (st.status !== 'ok' || st.data.tasks.length + st.data.notes.length === 0)
            return null;
        const next = {
            ...data,
            version: this._version,
            tasks: st.data.tasks,
            notes: st.data.notes,
            settings: existed ? data.settings : st.data.settings,
            importedLegacy: true,
        };
        try {
            this.save(next);
        } catch (e) {
            log(`legacy import save failed: ${e?.constructor?.name ?? 'Error'}`);
            return null;
        }
        Object.assign(data, next);
        return {tasks: next.tasks.length, notes: next.notes.length};
    }

    // Salt okunur oturumda hiçbir şey yazmaz (false döner).
    save(data) {
        if (this.readOnly)
            return false;
        GLib.mkdir_with_parents(this.dir, 0o700);
        this._backup();
        const bytes = new TextEncoder().encode(JSON.stringify({...data, version: this._version}, null, 1));
        writeBytes(this.path, bytes);
        return true;
    }
}
