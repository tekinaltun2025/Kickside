// Google Drive yedeği (rclone ile). GNOME Shell gerektirmez.
// Yedeklenen: veri klasöründeki data.json ve chats.json (yedek anında diskten okunan baytlar).
// rclone katı (strict) snap olduğu için veri klasörünü okuyamaz: içerik stdin'den `rcat` ile verilir.
// Kullanılan tek alt komutlar: listremotes ve rcat. Drive'dan okuma, listeleme, silme yok.
// Günlüğe yalnızca tür, çıkış kodu ve süre yazılır; dosya içeriği ve rclone stderr'i yazılmaz (zaten okunmaz).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {SHORT_MONTHS, dateStr, addDays} from './model.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async', 'communicate_utf8_finish');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_async', 'communicate_finish');
Gio._promisify(Gio.Subprocess.prototype, 'wait_async', 'wait_finish');

export const REMOTE = 'gdrive';
export const FOLDER = 'Sidekick AI Backup';
export const FILES = ['data.json', 'chats.json'];
export const STATE_FILE = 'backup-state.json';

export const SAVE_DELAY_MS = 5 * 60000;      // her yeni kayıttan sonra
export const MAX_WAIT_MS = 15 * 60000;       // ilk bekleyen değişiklikten en geç
export const STARTUP_DELAY_MS = 60000;       // açılışta yerel dosyalar yedekten yeniyse
export const FILE_TIMEOUT_MS = 120000;       // dosya başına
const PROBE_TIMEOUT_MS = 30000;
const BUSY_RETRY_MS = 30000;

// Yedek ne zaman çalışsın (şimdiden ms): son kayıttan 5 dk sonra, ama ilk bekleyen değişiklikten en çok 15 dk sonra.
export function dueIn(nowMs, firstPendingMs) {
    return Math.max(0, Math.min(nowMs + SAVE_DELAY_MS, firstPendingMs + MAX_WAIT_MS) - nowMs);
}

// Açılışta: yerel dosyalardan biri son başarılı yedekten yeniyse (ya da hiç yedek yoksa) 1 dk sonra, yoksa null.
// mtimesMs: var olan yerel dosyaların değişme zamanları (ms).
export function startupDelay(lastOkAt, mtimesMs) {
    if (!mtimesMs.length)
        return null;
    const ok = lastOkAt ? Date.parse(lastOkAt) : NaN;
    if (isNaN(ok) || mtimesMs.some(m => m > ok))
        return STARTUP_DELAY_MS;
    return null;
}

const pad = n => String(n).padStart(2, '0');

// Ayarlar ekranındaki durum satırı. st: {status, reason, lastOkAt, lastError}.
export function statusText(st, now) {
    if (st.status === 'unavailable')
        return st.reason === 'no-rclone' ? 'rclone is not installed.' : 'No Google Drive connection named "gdrive" in rclone.';
    if (st.status === 'running')
        return 'Backing up…';
    if (st.lastError)
        return 'Backup failed. Check your connection and try again.';
    const at = st.lastOkAt ? new Date(st.lastOkAt) : null;
    if (!at || isNaN(at.getTime()))
        return 'Not backed up yet';
    const hm = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
    const day = dateStr(at);
    const today = dateStr(now);
    if (day === today)
        return `Last backup: Today ${hm}`;
    if (day === addDays(today, -1))
        return `Last backup: Yesterday ${hm}`;
    return `Last backup: ${SHORT_MONTHS[at.getMonth()]} ${at.getDate()} ${hm}`;
}

const isExecutable = path => {
    try {
        const info = Gio.File.new_for_path(path).query_info('standard::type,access::can-execute', Gio.FileQueryInfoFlags.NONE, null);
        return info.get_file_type() === Gio.FileType.REGULAR && info.get_attribute_boolean('access::can-execute');
    } catch (_e) {
        return false;
    }
};

export class DriveBackup {
    // opts: {dir, binary, env: {ad: değer|null}, timeoutMs, probeTimeoutMs, now, enabled(), log}
    // onChange(): durum değişti. onFailure(kind): bir yedek başarısız oldu ('timeout' | 'failed').
    constructor(opts = {}) {
        this._dir = opts.dir;
        this._binary = opts.binary ?? '/snap/bin/rclone';
        this._env = opts.env ?? {};
        this._timeoutMs = opts.timeoutMs ?? FILE_TIMEOUT_MS;
        this._probeMs = opts.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
        this._nowFn = opts.now ?? (() => new Date());
        this._enabled = opts.enabled ?? (() => true);
        this._log = opts.log ?? (m => log(m));
        this.onChange = null;
        this.onFailure = null;
        this._status = 'idle';
        this._reason = null;
        this._timer = 0;
        this._firstPending = null;
        this._cancellable = null;
        this._proc = null;
        this._destroyed = false;
        const st = this._readState();
        this._lastOkAt = st.lastOkAt;
        this._lastError = st.lastError;
    }

    get state() {
        return {status: this._status, reason: this._reason, lastOkAt: this._lastOkAt, lastError: this._lastError};
    }

    _emit() {
        this.onChange?.();
    }

    _statePath() {
        return GLib.build_filenamev([this._dir, STATE_FILE]);
    }

    _readState() {
        try {
            const raw = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(this._statePath())[1]));
            return {
                lastOkAt: typeof raw.lastOkAt === 'string' ? raw.lastOkAt : null,
                lastError: raw.lastError === 'timeout' || raw.lastError === 'failed' ? raw.lastError : null,
            };
        } catch (_e) {
            return {lastOkAt: null, lastError: null};
        }
    }

    _writeState() {
        try {
            GLib.mkdir_with_parents(this._dir, 0o700);
            GLib.file_set_contents(this._statePath(), JSON.stringify({lastOkAt: this._lastOkAt, lastError: this._lastError}, null, 1));
        } catch (e) {
            this._log(`Sidekick AI: drive backup state not saved: ${e?.constructor?.name ?? 'Error'}`);
        }
    }

    _readLocal(name) {
        try {
            return GLib.file_get_contents(GLib.build_filenamev([this._dir, name]))[1];
        } catch (_e) {
            return null; // dosya yok: atlanır
        }
    }

    _applyEnv(launcher) {
        for (const [k, v] of Object.entries(this._env)) {
            if (v === null)
                launcher.unsetenv(k);
            else
                launcher.setenv(k, String(v), true);
        }
    }

    // Süreci çalıştırır, en çok ms bekler; aşılırsa sonlandırır. Dönüş: {code, timedOut, out}
    async _run(argv, {stdin = null, wantOut = false, ms}) {
        const flags = Gio.SubprocessFlags.STDERR_SILENCE | Gio.SubprocessFlags.STDIN_PIPE |
            (wantOut ? Gio.SubprocessFlags.STDOUT_PIPE : Gio.SubprocessFlags.STDOUT_SILENCE);
        const launcher = new Gio.SubprocessLauncher({flags});
        this._applyEnv(launcher);
        let proc;
        try {
            proc = launcher.spawnv(argv);
        } catch (_e) {
            return {code: -1, timedOut: false, out: '', spawnFailed: true};
        }
        this._proc = proc;
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        let timedOut = false;
        let timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            timeoutId = 0;
            timedOut = true;
            proc.force_exit();
            return GLib.SOURCE_REMOVE;
        });
        let out = '';
        try {
            if (wantOut)
                [out] = await proc.communicate_utf8_async(null, cancellable);
            else
                await proc.communicate_async(stdin ? new GLib.Bytes(stdin) : null, cancellable);
        } catch (_e) {
            // iptal ya da kopuk stdin (rclone girdiyi okumadan çıktı): çıkış koduna bakılır
            if (!cancellable.is_cancelled()) {
                try {
                    await proc.wait_async(cancellable);
                } catch (_e2) { /* iptal */ }
            }
        } finally {
            if (timeoutId)
                GLib.Source.remove(timeoutId);
            if (this._proc === proc)
                this._proc = null;
            if (this._cancellable === cancellable)
                this._cancellable = null;
        }
        if (cancellable.is_cancelled())
            return {code: -1, timedOut, out: ''}; // yok edildi: süreç henüz toplanmamış olabilir
        const code = proc.get_if_exited() ? proc.get_exit_status() : -1;
        return {code, timedOut, out: out ?? ''};
    }

    // rclone kurulu mu, `gdrive` uzağı kayıtlı mı? Dönüş: null (kullanılabilir) | 'no-rclone' | 'no-remote'
    async _probe() {
        if (!isExecutable(this._binary))
            return 'no-rclone';
        const r = await this._run([this._binary, 'listremotes'], {wantOut: true, ms: this._probeMs});
        if (r.spawnFailed)
            return 'no-rclone';
        if (r.code !== 0 || r.timedOut)
            return 'no-remote';
        return r.out.split('\n').some(l => l.trim() === `${REMOTE}:`) ? null : 'no-remote';
    }

    // Kullanılabilirliği yoklar (ayarlar açılınca). Yedek sürerken bir şey yapmaz.
    async check() {
        if (this._destroyed || this._status === 'running')
            return;
        const reason = await this._probe();
        if (this._destroyed || this._status === 'running')
            return;
        const status = reason ? 'unavailable' : 'idle';
        if (status !== this._status || reason !== this._reason) {
            this._status = status;
            this._reason = reason;
            this._emit();
        }
    }

    // Tek dosyayı yükler. Dönüş: null (başarılı) | 'timeout' | 'failed'
    async _upload(name, bytes) {
        const r = await this._run([this._binary, 'rcat', `${REMOTE}:${FOLDER}/${name}`], {stdin: bytes, ms: this._timeoutMs});
        if (r.timedOut)
            return 'timeout';
        return r.code === 0 ? null : 'failed';
    }

    // Şimdi yedekle. Dönüş: true (yüklendi) | false (yapılmadı ya da başarısız).
    async backup() {
        if (this._destroyed || this._status === 'running' || !this._enabled())
            return false;
        this._clearTimer();
        this._firstPending = null;
        this._status = 'running';
        this._emit();
        const t0 = GLib.get_monotonic_time();
        const ms = () => Math.round((GLib.get_monotonic_time() - t0) / 1000);
        const reason = await this._probe();
        if (this._destroyed)
            return false;
        if (reason) {
            this._status = 'unavailable';
            this._reason = reason;
            this._log(`Sidekick AI: drive backup unavailable reason=${reason} ms=${ms()}`);
            this._emit();
            return false;
        }
        this._reason = null;
        let err = null;
        let sent = 0;
        for (const name of FILES) {
            const bytes = this._readLocal(name);
            if (!bytes)
                continue;
            err = await this._upload(name, bytes);
            if (this._destroyed)
                return false;
            if (err)
                break;
            sent++;
        }
        this._status = 'idle';
        if (err) {
            this._lastError = err;
            this._log(`Sidekick AI: drive backup error=${err} ms=${ms()}`);
        } else if (sent > 0) {
            this._lastOkAt = this._nowFn().toISOString();
            this._lastError = null;
            this._log(`Sidekick AI: drive backup ok files=${sent} ms=${ms()}`);
        }
        if (err || sent > 0)
            this._writeState();
        this._emit();
        if (err)
            this.onFailure?.(err);
        return !err && sent > 0;
    }

    // ---- zamanlama ----------------------------------------------------------
    _clearTimer() {
        if (this._timer)
            GLib.Source.remove(this._timer);
        this._timer = 0;
    }

    _arm(ms) {
        this._clearTimer();
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(0, Math.round(ms)), () => {
            this._timer = 0;
            if (this._destroyed)
                return GLib.SOURCE_REMOVE;
            if (this._status === 'running')
                this._arm(BUSY_RETRY_MS);
            else
                this.backup();
            return GLib.SOURCE_REMOVE;
        });
    }

    // data.json ya da chats.json başarıyla kaydedildi: yedek 5 dk sonraya (en çok ilk değişiklikten 15 dk) kurulur.
    noteSaved() {
        if (this._destroyed || !this._enabled())
            return;
        const now = this._nowFn().getTime();
        this._firstPending ??= now;
        this._arm(dueIn(now, this._firstPending));
    }

    // Açılışta (ve anahtar açılınca): yerel dosyalar son başarılı yedekten yeniyse 1 dk sonraya kurar.
    scheduleStartup() {
        if (this._destroyed || !this._enabled())
            return;
        const mtimes = [];
        for (const name of FILES) {
            try {
                const info = Gio.File.new_for_path(GLib.build_filenamev([this._dir, name])).query_info('time::modified', 0, null);
                mtimes.push(info.get_modification_date_time().to_unix() * 1000);
            } catch (_e) { /* dosya yok */ }
        }
        const delay = startupDelay(this._lastOkAt, mtimes);
        if (delay === null)
            return;
        this._firstPending ??= this._nowFn().getTime();
        this._arm(delay);
    }

    // Anahtar değişti: kapandıysa zamanlayıcı temizlenir, açıldıysa açılış kuralı uygulanır.
    enabledChanged() {
        if (this._enabled()) {
            this.scheduleStartup();
        } else {
            this._clearTimer();
            this._firstPending = null;
        }
    }

    destroy() {
        this._destroyed = true;
        this.onChange = null;
        this.onFailure = null;
        this._clearTimer();
        this._cancellable?.cancel();
        if (this._proc) {
            try {
                this._proc.force_exit();
            } catch (_e) { /* çıkmış */ }
        }
    }
}
