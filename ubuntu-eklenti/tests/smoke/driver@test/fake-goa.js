// YALNIZCA SINAMA İÇİN. Yalıtılmış D-Bus oturumunda org.gnome.OnlineAccounts ObjectManager'ını taklit eder.
// Başlangıçta yalnızca Google olmayan bir hesap vardır. Komutlar GN_GOA_CMD dosyasına satır satır yazılır
// (okununca silinir): "add" (Google hesabı ekler), "add-mailoff" (Mail kapalı, Mail arayüzü yok),
// "add-attention" (AttentionNeeded açık), "remove", "quit". OAuth2Based arayüzü yoktur: belirteç alınamaz.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const XML = `<node><interface name="org.freedesktop.DBus.ObjectManager">
<method name="GetManagedObjects"><arg type="a{oa{sa{sv}}}" direction="out" name="objects"/></method>
<signal name="InterfacesAdded"><arg type="o" name="object_path"/><arg type="a{sa{sv}}" name="interfaces_and_properties"/></signal>
<signal name="InterfacesRemoved"><arg type="o" name="object_path"/><arg type="as" name="interfaces"/></signal>
</interface></node>`;
const IFACE = 'org.gnome.OnlineAccounts.Account';
const MAIL = 'org.gnome.OnlineAccounts.Mail';
const S = v => new GLib.Variant('s', v);
const B = v => new GLib.Variant('b', v);
const account = (type, id, {mailOff = false, attention = false} = {}) => {
    const o = {[IFACE]: {ProviderType: S(type), PresentationIdentity: S(id), MailDisabled: B(mailOff),
        CalendarDisabled: B(false), AttentionNeeded: B(attention)}};
    if (type === 'google' && !mailOff)
        o[MAIL] = {EmailAddress: S(id), ImapHost: S('imap.gmail.com'), ImapUserName: S(id)};
    return o;
};
const GOOGLE = '/org/gnome/OnlineAccounts/Accounts/account_g';
const objects = {'/org/gnome/OnlineAccounts/Accounts/account_x': account('imap_smtp', 'x@example.org')};

const impl = {
    GetManagedObjects() {
        return new GLib.Variant('(a{oa{sa{sv}}})', [objects]);
    },
};
const loop = new GLib.MainLoop(null, false);
let exported = null;

Gio.bus_own_name(Gio.BusType.SESSION, 'org.gnome.OnlineAccounts', Gio.BusNameOwnerFlags.NONE,
    conn => {
        exported = Gio.DBusExportedObject.wrapJSObject(XML, impl);
        exported.export(conn, '/org/gnome/OnlineAccounts');
    },
    () => print('ready'), () => loop.quit());

const CMD = GLib.getenv('GN_GOA_CMD');
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
    if (!GLib.file_test(CMD, GLib.FileTest.EXISTS))
        return GLib.SOURCE_CONTINUE;
    const lines = new TextDecoder().decode(GLib.file_get_contents(CMD)[1]).split('\n').filter(Boolean);
    GLib.unlink(CMD);
    for (const line of lines) {
        if (line === 'quit') {
            loop.quit();
            return GLib.SOURCE_REMOVE;
        }
        if (line === 'add' || line === 'add-mailoff' || line === 'add-attention') {
            objects[GOOGLE] = account('google', 'fake@gmail.com', {mailOff: line === 'add-mailoff', attention: line === 'add-attention'});
            exported.emit_signal('InterfacesAdded', new GLib.Variant('(oa{sa{sv}})', [GOOGLE, objects[GOOGLE]]));
        } else if (line === 'remove') {
            delete objects[GOOGLE];
            exported.emit_signal('InterfacesRemoved', new GLib.Variant('(oas)', [GOOGLE, [IFACE]]));
        }
    }
    return GLib.SOURCE_CONTINUE;
});
loop.run();
