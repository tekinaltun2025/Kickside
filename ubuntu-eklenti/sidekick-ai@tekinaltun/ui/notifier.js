// Hatırlatma bildirimleri: tek kaynak, görev başına bildirim, iki eylem.
import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

export class Notifier {
    constructor(iconPath) {
        this._icon = Gio.icon_new_for_string(iconPath);
        this._source = null;
    }

    _ensureSource() {
        if (!this._source) {
            this._source = new MessageTray.Source({
                title: 'Sidekick AI',
                icon: this._icon,
                policy: new MessageTray.NotificationGenericPolicy(),
            });
            this._source.connect('destroy', () => {
                this._source = null;
            });
            Main.messageTray.add(this._source);
        }
        return this._source;
    }

    _show(title, body, actions = []) {
        const source = this._ensureSource();
        const n = new MessageTray.Notification({
            source, title, body,
            gicon: this._icon,
            urgency: MessageTray.Urgency.HIGH,
        });
        for (const [label, cb] of actions)
            n.addAction(label, cb);
        source.addNotification(n);
        return n;
    }

    remind(task, {onDone, onSnooze}) {
        return this._show(task.title, `Due at ${task.time}`, [
            ['Done', onDone],
            ['Snooze 10 min', onSnooze],
        ]);
    }

    info(title, body) {
        return this._show(title, body);
    }

    destroy() {
        this._source?.destroy();
        this._source = null;
    }
}
