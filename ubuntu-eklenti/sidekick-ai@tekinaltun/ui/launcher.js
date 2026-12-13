// Dış dünyaya açılan iki kapı: Çevrimiçi Hesaplar paneli ve tarayıcı. Sınamada yerine kaydedici konur.
import Gio from 'gi://Gio';

export class Launcher {
    constructor() {
        this._procs = new Set();
    }

    openAccounts() {
        try {
            const p = Gio.Subprocess.new(['gnome-control-center', 'online-accounts'], Gio.SubprocessFlags.NONE);
            this._procs.add(p);
            p.wait_async(null, () => this._procs.delete(p));
        } catch (e) {
            logError(e, 'Sidekick AI: Çevrimiçi Hesaplar açılamadı');
        }
    }

    // Yalnızca http/https bağlantıları açılır.
    openUrl(url) {
        if (!/^https?:\/\//i.test(String(url ?? '')))
            return;
        Gio.AppInfo.launch_default_for_uri_async(url, null, null, (_o, res) => {
            try {
                Gio.AppInfo.launch_default_for_uri_finish(res);
            } catch (e) {
                logError(e, 'Sidekick AI: bağlantı açılamadı');
            }
        });
    }

    // Açık kalan süreçleri öldürmeyiz (kullanıcının penceresi); yalnızca tutamaçları bırakırız.
    destroy() {
        this._procs.clear();
    }
}
