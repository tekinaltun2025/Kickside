// GNOME Çevrimiçi Hesaplar'dan Google hesabını izler (düz Gio D-Bus, Goa tipi kitaplığı gerekmez).
// Asenkron; servis yoksa ya da sonradan çıkarsa hesap "yok" sayılır, kabuk asla bloklanmaz.
import Gio from 'gi://Gio';

const GOA_NAME = 'org.gnome.OnlineAccounts';
const GOA_PATH = '/org/gnome/OnlineAccounts';
const ACCOUNT_IFACE = 'org.gnome.OnlineAccounts.Account';
const MAIL_IFACE = 'org.gnome.OnlineAccounts.Mail';
const SIGNALS = ['object-added', 'object-removed', 'interface-added', 'interface-removed', 'interface-proxy-properties-changed'];

export class Accounts {
    // onChange: hesap durumu değişince çağrılır.
    // account: {identity, path, mailDisabled, calendarDisabled, attentionNeeded, email, imapHost, imapUser} | null
    constructor(onChange) {
        this._onChange = onChange;
        this.account = null;
        this._client = null;
        this._ids = [];
        this._cancellable = new Gio.Cancellable();
        Gio.DBusObjectManagerClient.new_for_bus(Gio.BusType.SESSION, Gio.DBusObjectManagerClientFlags.NONE,
            GOA_NAME, GOA_PATH, null, this._cancellable, (_s, res) => {
                try {
                    this._client = Gio.DBusObjectManagerClient.new_for_bus_finish(res);
                } catch (_e) {
                    return; // servis yok ya da iptal edildi: hesap yok sayılır
                }
                if (this._cancellable.is_cancelled()) {
                    this._client = null;
                    return;
                }
                for (const s of SIGNALS)
                    this._ids.push(this._client.connect(s, () => this._scan()));
                this._ids.push(this._client.connect('notify::name-owner', () => this._scan()));
                this._scan();
            });
    }

    _scan() {
        let found = null;
        if (this._client?.get_name_owner()) {
            for (const obj of this._client.get_objects()) {
                const acc = obj.get_interface(ACCOUNT_IFACE);
                if (acc?.get_cached_property('ProviderType')?.unpack() !== 'google')
                    continue;
                const flag = name => acc.get_cached_property(name)?.unpack() === true;
                const mail = obj.get_interface(MAIL_IFACE);
                const str = name => mail?.get_cached_property(name)?.unpack() ?? '';
                found = {
                    identity: acc.get_cached_property('PresentationIdentity')?.unpack() ?? '',
                    path: obj.get_object_path(),
                    mailDisabled: flag('MailDisabled'),
                    calendarDisabled: flag('CalendarDisabled'),
                    attentionNeeded: flag('AttentionNeeded'),
                    email: str('EmailAddress'), imapHost: str('ImapHost'), imapUser: str('ImapUserName'),
                };
                break;
            }
        }
        this._set(found);
    }

    _set(account) {
        if (JSON.stringify(this.account) === JSON.stringify(account))
            return;
        this.account = account;
        this._onChange?.();
    }

    destroy() {
        this._cancellable.cancel();
        for (const id of this._ids)
            this._client.disconnect(id);
        this._ids = [];
        this._client = null;
        this._onChange = null;
    }
}
