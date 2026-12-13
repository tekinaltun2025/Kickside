// Üst çubuktaki simge: Sidekick AI pusulası + bugün kalan görev sayısı (0 ise sayı gizli).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

export const Indicator = GObject.registerClass(
class SidekickAiIndicator extends PanelMenu.Button {
    _init(iconPath) {
        super._init(0.5, 'Sidekick AI', false);
        this.accessible_name = 'Open or close Sidekick AI';

        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        this._icon = new St.Icon({gicon: Gio.icon_new_for_string(iconPath), style_class: 'system-status-icon'});
        this._count = new St.Label({y_align: Clutter.ActorAlign.CENTER, visible: false, name: 'ska-badge'});
        box.add_child(this._icon);
        box.add_child(this._count);
        this.add_child(box);
    }

    setCount(n) {
        this._count.text = String(n);
        this._count.visible = n > 0;
    }
});
