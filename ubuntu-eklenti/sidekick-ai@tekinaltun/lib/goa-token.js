// GNOME Çevrimiçi Hesaplar'dan OAuth2 erişim belirteci (düz Gio D-Bus; Goa tipi kitaplığı gerekmez).
// Belirteç yalnızca istek süresince bellekte durur: önbelleğe alınmaz, yazılmaz, günlüğe girmez.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {NetError} from './net.js';

Gio._promisify(Gio.DBusConnection.prototype, 'call', 'call_finish');

const NAME = 'org.gnome.OnlineAccounts';
const ACCOUNT_IFACE = 'org.gnome.OnlineAccounts.Account';
const OAUTH_IFACE = 'org.gnome.OnlineAccounts.OAuth2Based';

export class GoaTokens {
    constructor(bus = null) {
        this._bus = bus;
    }

    _call(path, iface, method, replyType, cancellable, timeoutMs) {
        const bus = this._bus ?? Gio.DBus.session;
        return bus.call(NAME, path, iface, method, null, GLib.VariantType.new(replyType),
            Gio.DBusCallFlags.NONE, timeoutMs, cancellable);
    }

    // ensure: önce EnsureCredentials (süresi dolmuş belirteci yeniler). Dönüş: {token}
    async getToken(path, cancellable, ensure = false) {
        try {
            if (ensure)
                await this._call(path, ACCOUNT_IFACE, 'EnsureCredentials', '(i)', cancellable, 30000);
            const reply = await this._call(path, OAUTH_IFACE, 'GetAccessToken', '(si)', cancellable, 30000);
            const [token] = reply.deepUnpack();
            if (!token)
                throw new NetError('auth');
            return {token};
        } catch (e) {
            if (e instanceof NetError)
                throw e;
            if (e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                throw new NetError('cancelled');
            throw new NetError('auth');
        }
    }
}
