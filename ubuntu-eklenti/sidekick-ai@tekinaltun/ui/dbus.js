// Uygulamalar menüsündeki kısayol için D-Bus yöntemi: Open, açılır pencereyi açar.
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const PATH = '/com/tekinaltun/SidekickAi';
const XML = `<node>
  <interface name="com.tekinaltun.SidekickAi">
    <method name="Open"/>
    <method name="Version">
      <arg type="s" direction="out"/>
    </method>
  </interface>
</node>`;

export class OpenService {
    constructor(indicator, versionId = 'dev') {
        this._indicator = indicator;
        this._versionId = versionId;
        this._hiddenId = 0;
        this._dbus = Gio.DBusExportedObject.wrapJSObject(XML, this);
        this._dbus.export(Gio.DBus.session, PATH);
    }

    Open() {
        const menu = this._indicator.menu;
        if (menu.isOpen || this._hiddenId)
            return;
        if (Main.overview.visible) {
            this._hiddenId = Main.overview.connect('hidden', () => {
                Main.overview.disconnect(this._hiddenId);
                this._hiddenId = 0;
                menu.open();
            });
            Main.overview.hide();
        } else
            menu.open();
    }

    Version() {
        return this._versionId;
    }

    destroy() {
        if (this._hiddenId) {
            Main.overview.disconnect(this._hiddenId);
            this._hiddenId = 0;
        }
        this._dbus?.unexport();
        this._dbus = null;
    }
}
