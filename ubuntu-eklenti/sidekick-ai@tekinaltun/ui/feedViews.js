// Mail ve Takvim sekmelerinin çizimi. Veri, {state, items, error, refresh()} sağlayıcısından gelir.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {mailTimeLabel, unreadTotal, filterMail, mailEmptyText, buildAgenda} from '../lib/feeds.js';
import {ellipsized, iconButton, nowLine, textButton} from './widgets.js';

const NO_ACCOUNT = {
    mail: 'No Google account connected. Your mail will show here once connected.',
    cal: 'No Google account connected. Your calendar will show here once connected.',
};

function message(text, name) {
    const l = new St.Label({text, style_class: 'ska-empty', name});
    l.clutter_text.line_wrap = true;
    return l;
}

const refreshButton = provider => {
    const b = iconButton('view-refresh-symbolic', 'ska-refresh', 'Refresh', () => provider.refresh());
    b.opacity = provider.refreshing ? 110 : 255;
    return b;
};

function subHeader(text, provider) {
    const box = new St.BoxLayout({style_class: 'ska-sub', name: 'ska-sub', x_expand: true});
    box.add_child(new St.Label({text, x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
    box.add_child(refreshButton(provider));
    return box;
}

// Hepsi / Okunmuş / Okunmamış (okunmamış sayısı içinde) + yenile düğmesi, aynı satırda.
function filterRow(provider, ctx) {
    const row = new St.BoxLayout({style_class: 'ska-mf', name: 'ska-mf', x_expand: true});
    const seg = new St.BoxLayout({style_class: 'ska-seg', x_expand: true});
    const unread = unreadTotal(provider);
    for (const [value, label] of [['all', 'All'], ['read', 'Read'], ['unread', 'Unread']]) {
        const b = new St.Button({style_class: 'ska-seg-b', name: `ska-mf-${value}`, can_focus: true, x_expand: true,
            checked: ctx.filter === value, accessible_name: value === 'unread' && unread > 0 ? `${label} ${unread}` : label});
        const box = new St.BoxLayout({x_align: Clutter.ActorAlign.CENTER});
        box.add_child(new St.Label({text: label, y_align: Clutter.ActorAlign.CENTER}));
        if (value === 'unread' && unread > 0)
            box.add_child(new St.Label({text: String(unread), style_class: 'ska-mf-n', name: 'ska-mf-count', y_align: Clutter.ActorAlign.CENTER}));
        b.set_child(box);
        b.connect('clicked', () => ctx.setFilter(value));
        seg.add_child(b);
    }
    row.add_child(seg);
    row.add_child(refreshButton(provider));
    return row;
}

// Hata ve "kullanılamıyor" durumlarının düğmesi: hesabı yönet ya da yeniden dene.
function actionButton(provider, ctx) {
    const cta = new St.BoxLayout({style_class: 'ska-cta'});
    if (provider.action === 'manage')
        cta.add_child(textButton('Manage account', 'ska-manage', () => ctx.openAccounts()));
    else if (provider.action !== '')
        cta.add_child(textButton('Try again', 'ska-retry', () => provider.refresh()));
    return cta;
}

// ctx: {now, filter, setFilter(v), openSettings(), openAccounts(), openLink(url)}
export function fillFeed(list, kind, provider, ctx) {
    switch (provider.state) {
    case 'no-account': {
        list.add_child(message(NO_ACCOUNT[kind], 'ska-empty'));
        const cta = new St.BoxLayout({style_class: 'ska-cta'});
        cta.add_child(textButton('Open settings', 'ska-open-settings', () => ctx.openSettings(), true));
        list.add_child(cta);
        return;
    }
    case 'loading':
        list.add_child(message('Loading', 'ska-loading'));
        return;
    case 'error': {
        list.add_child(message(provider.error || 'Something went wrong.', 'ska-error'));
        list.add_child(actionButton({action: provider.action ?? 'retry', refresh: () => provider.refresh()}, ctx));
        return;
    }
    case 'ready':
        if (kind === 'mail')
            fillMail(list, provider, ctx);
        else
            fillCal(list, provider, ctx);
        return;
    default: // 'unavailable' ve bilinmeyenler
        list.add_child(message(provider.error || 'This is not available right now.', 'ska-unavailable'));
        list.add_child(actionButton({action: provider.action ?? 'manage'}, ctx));
    }
}

function fillMail(list, provider, ctx) {
    list.add_child(filterRow(provider, ctx));
    const rows = filterMail(provider.items, ctx.filter);
    if (!rows.length)
        list.add_child(message(mailEmptyText(ctx.filter), 'ska-empty'));
    rows.forEach((m, i) => {
        const row = new St.Button({style_class: `ska-mrow${m.unread ? ' ska-unread' : ''}`, name: `ska-mail-${i}`,
            can_focus: true, x_expand: true, x_align: Clutter.ActorAlign.FILL});
        const box = new St.BoxLayout({style_class: 'ska-mrow-box', x_expand: true});
        box.add_child(new St.Widget({style_class: 'ska-ud', y_align: Clutter.ActorAlign.CENTER}));
        const col = new St.BoxLayout({vertical: true, x_expand: true});
        const top = new St.BoxLayout({x_expand: true});
        top.add_child(ellipsized(new St.Label({text: m.from, style_class: 'ska-from', x_expand: true})));
        top.add_child(new St.Label({text: mailTimeLabel(m.date, ctx.now), style_class: 'ska-time'}));
        col.add_child(top);
        col.add_child(ellipsized(new St.Label({text: m.subject, style_class: 'ska-subj'})));
        box.add_child(col);
        row.set_child(box);
        row.connect('clicked', () => ctx.openLink(m.link));
        list.add_child(row);
    });
}

function fillCal(list, provider, ctx) {
    list.add_child(subHeader('Google Calendar', provider));
    const agenda = buildAgenda(provider.items, ctx.now);
    for (const g of agenda.groups) {
        list.add_child(new St.Label({text: g.label, style_class: 'ska-grp'}));
        const rows = new St.BoxLayout({vertical: true, x_expand: true});
        g.events.forEach((e, i) => {
            if (i === g.nowBefore)
                rows.add_child(nowLine(agenda.nowLabel));
            const row = new St.BoxLayout({style_class: `ska-ev${e.past ? ' ska-ev-past' : ''}`, x_expand: true});
            row.add_child(new St.Label({text: e.timeLabel, style_class: 'ska-ev-time', y_align: Clutter.ActorAlign.START}));
            const col = new St.BoxLayout({vertical: true, x_expand: true});
            col.add_child(ellipsized(new St.Label({text: e.title, style_class: 'ska-ev-title'})));
            if (e.location)
                col.add_child(ellipsized(new St.Label({text: e.location, style_class: 'ska-ev-loc'})));
            row.add_child(col);
            rows.add_child(row);
        });
        list.add_child(rows);
    }
    if (!agenda.groups.length)
        list.add_child(message('No upcoming events.', 'ska-empty'));
}
