// Ayarlar görünümü: tema, Google hesabı durumu, sekme anahtarları.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {textButton} from './widgets.js';

const THEME_LABELS = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];

function section(title) {
    const box = new St.BoxLayout({vertical: true, x_expand: true});
    box.add_child(new St.Label({text: title, style_class: 'ska-h3'}));
    return box;
}

function note(text) {
    const l = new St.Label({text, style_class: 'ska-note'});
    l.clutter_text.line_wrap = true;
    return l;
}

function switchRow(label, name, on, onToggle) {
    const row = new St.BoxLayout({style_class: 'ska-sw-row', x_expand: true});
    row.add_child(new St.Label({text: label, x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
    const knob = new St.Widget({style_class: 'ska-sw-knob', y_align: Clutter.ActorAlign.CENTER,
        x_align: on ? Clutter.ActorAlign.END : Clutter.ActorAlign.START, x_expand: true});
    const sw = new St.Button({style_class: 'ska-sw', name, can_focus: true, checked: on, child: knob,
        accessible_name: label, y_align: Clutter.ActorAlign.CENTER});
    sw.connect('clicked', () => onToggle(!on));
    row.add_child(sw);
    return row;
}

// host: {settings, account, setTheme(v), setFlag(key, v), openAccounts(), backupStatus, backupBusy, setBackup(v), backupNow()}
export function buildSettings(host) {
    const root = new St.BoxLayout({vertical: true, style_class: 'ska-set', name: 'ska-settings', x_expand: true});
    const s = host.settings;

    const theme = section('Theme');
    const seg = new St.BoxLayout({style_class: 'ska-seg', x_expand: true});
    for (const [value, label] of THEME_LABELS) {
        const b = new St.Button({label, style_class: 'ska-seg-b', name: `ska-theme-${value}`, can_focus: true,
            x_expand: true, checked: s.theme === value});
        b.connect('clicked', () => host.setTheme(value));
        seg.add_child(b);
    }
    theme.add_child(seg);
    root.add_child(theme);

    const g = section('Google account');
    const account = host.account;
    if (!account) {
        g.add_child(textButton('Connect Google account', 'ska-gconnect', () => host.openAccounts(), true));
        g.add_child(note("Sign-in happens in Ubuntu's Online Accounts. Your password is never stored in this extension."));
    } else {
        const card = new St.BoxLayout({style_class: 'ska-acct', name: 'ska-acct', x_expand: true});
        const initial = (account.identity || '?').slice(0, 1).toLocaleUpperCase();
        card.add_child(new St.Label({text: initial, style_class: 'ska-av', y_align: Clutter.ActorAlign.CENTER}));
        const info = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        info.add_child(new St.Label({text: account.identity || 'Google account', style_class: 'ska-acct-id'}));
        info.add_child(new St.Label({text: 'Connected', style_class: 'ska-acct-sub'}));
        card.add_child(info);
        g.add_child(card);
        g.add_child(textButton('Manage account', 'ska-gmanage', () => host.openAccounts()));
    }
    root.add_child(g);
    if (account) {
        const sw = new St.BoxLayout({vertical: true, x_expand: true});
        sw.add_child(switchRow('Show Mail tab', 'ska-sw-mail', s.showMail, v => host.setFlag('showMail', v)));
        sw.add_child(switchRow('Show Calendar tab', 'ska-sw-cal', s.showCal, v => host.setFlag('showCal', v)));
        root.add_child(sw);
    }

    const bk = section('Backup');
    bk.add_child(switchRow('Back up to Google Drive', 'ska-sw-backup', s.driveBackup, v => host.setBackup(v)));
    const status = note(host.backupStatus);
    status.name = 'ska-backup-status';
    bk.add_child(status);
    const now = textButton('Back up now', 'ska-backup-now', () => host.backupNow());
    if (host.backupBusy) {
        now.reactive = false;
        now.can_focus = false;
        now.add_style_class_name('ska-btn-off');
    }
    now.y_align = Clutter.ActorAlign.START;
    bk.add_child(now);
    root.add_child(bk);

    root.add_child(note('Sidekick AI keeps your tasks and notes on this computer. If you turn on Google Drive backup, copies are also stored in your Google Drive.'));
    const ver = new St.Label({text: `Version ${host.version ?? 'dev'}`, name: 'ska-version', style_class: 'ska-version'});
    root.add_child(ver);
    return root;
}
