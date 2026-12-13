// Ortak küçük çizim yardımcıları.
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

export const icon = (name, cls = 'gn-ic') => new St.Icon({icon_name: name, style_class: cls, y_align: Clutter.ActorAlign.CENTER});

export function wrapLabel(label) {
    const ct = label.clutter_text;
    ct.line_wrap = true;
    ct.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
    ct.ellipsize = Pango.EllipsizeMode.NONE;
    return label;
}

export function ellipsized(label) {
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return label;
}

export function nowLine(text) {
    const box = new St.BoxLayout({style_class: 'gn-now', name: 'gn-now'});
    box.add_child(new St.Label({text, style_class: 'gn-now-b', y_align: Clutter.ActorAlign.CENTER}));
    box.add_child(new St.Widget({style_class: 'gn-now-line', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
    return box;
}

export function iconButton(iconName, name, accessibleName, onClick, cls = 'gn-ib') {
    const b = new St.Button({style_class: cls, name, can_focus: true, child: icon(iconName), accessible_name: accessibleName});
    b.connect('clicked', onClick);
    return b;
}

export function textButton(label, name, onClick, solid = false) {
    const b = new St.Button({label, style_class: `gn-btn${solid ? ' gn-btn-solid' : ''}`, name, can_focus: true,
        x_align: Clutter.ActorAlign.START});
    b.connect('clicked', onClick);
    return b;
}
