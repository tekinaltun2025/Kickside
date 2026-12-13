// Ağ işlerinin ortak yardımcıları: hata sınıfı, süre sınırı + iptal, hata sınıflandırma.
// GNOME Shell gerektirmez. Hiçbir ileti ya da hata metni mail/etkinlik içeriği taşımaz.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export class NetError extends Error {
    // cls: 'auth' | 'protocol' | 'server' | 'network' | 'tls' | 'timeout' | 'cancelled'
    constructor(cls, message = cls) {
        super(message);
        this.cls = cls;
    }
}

// Üst iptal nesnesine bağlı alt iptal + süre sınırı. dispose() zamanlayıcıyı ve bağı bırakır.
export function withDeadline(parent, ms) {
    const child = new Gio.Cancellable();
    let timedOut = false;
    let parentId = 0;
    if (parent) {
        if (parent.is_cancelled())
            child.cancel();
        else
            parentId = parent.connect(() => child.cancel());
    }
    let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        timer = 0;
        timedOut = true;
        child.cancel();
        return GLib.SOURCE_REMOVE;
    });
    let disposed = false;
    return {
        cancellable: child,
        get timedOut() {
            return timedOut;
        },
        dispose() {
            if (disposed)
                return;
            disposed = true;
            if (timer)
                GLib.Source.remove(timer);
            if (parentId)
                parent.disconnect(parentId);
        },
    };
}

// Herhangi bir hatayı NetError sınıfına çevirir.
export function classify(e, deadline) {
    if (e instanceof NetError)
        return e.cls === 'cancelled' && deadline?.timedOut ? new NetError('timeout') : e;
    if (e instanceof GLib.Error) {
        if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            return new NetError(deadline?.timedOut ? 'timeout' : 'cancelled');
        if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.TIMED_OUT))
            return new NetError('timeout');
        if (e.domain === Gio.tls_error_quark())
            return new NetError('tls');
    }
    return new NetError(e instanceof GLib.Error ? 'network' : 'protocol');
}

export const concat = (a, b) => {
    const out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
};
