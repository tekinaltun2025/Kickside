// Açılır pencerenin içeriği: sekmeler, görev listesi, notlar, arama, ayrıntı satırı, geri al çubuğu.
// Mail/Takvim, Asistan ve Ayarlar görünümleri kendi modüllerinde çizilir.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as M from '../lib/model.js';
import {parseQuick} from '../lib/parse.js';
import {parseMarkdown} from '../lib/markdown.js';
import {unreadTotal} from '../lib/feeds.js';
import {ensureTab, visibleTabs} from '../lib/settings.js';
import {AssistantView} from './assistantView.js';
import {fillFeed} from './feedViews.js';
import {buildSettings} from './settingsView.js';
import {icon, wrapLabel, nowLine} from './widgets.js';

const UNDO_MS = 6000;
const DONE_ANIM_MS = 340;

const tagIndex = tag => {
    let h = 5381;
    for (const ch of tag)
        h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
    return h % 6;
};

function markupLabel(markup, cls) {
    const label = wrapLabel(new St.Label({style_class: cls, x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
    try {
        Pango.parse_markup(markup, -1, '\0');
        label.clutter_text.set_markup(markup);
    } catch (_e) {
        label.text = markup.replace(/<[^>]*>/g, '');
    }
    return label;
}

export class Popup {
    // host: {data(), save(), now(), changed(), close(), account(), provider(kind), session, applyTheme(),
    //        openAccounts(), openLink(url)}
    constructor(host) {
        this._host = host;
        this._tab = 'tasks';
        this._mode = 'add';
        this._exp = null;
        this._showDone = false;
        this._noteOpen = null;
        this._noteEdit = false;
        this._undo = null;
        this._settingsOpen = false;
        this._open = false;
        this._scrollId = 0;
        this._snackTimer = 0;
        this._renderTimer = 0;
        this._focusId = 0;

        this.actor = new St.BoxLayout({vertical: true, style_class: 'ska-root', name: 'ska-root'});

        this._head = new St.BoxLayout({style_class: 'ska-head', name: 'ska-head'});
        this.actor.add_child(this._head);

        this._addRow = new St.BoxLayout({style_class: 'ska-add', name: 'ska-addrow'});
        this._addIcon = icon('list-add-symbolic');
        this._entry = new St.Entry({style_class: 'ska-entry', name: 'ska-entry', x_expand: true, can_focus: true});
        this._modeBtn = new St.Button({style_class: 'ska-ib', name: 'ska-mode', can_focus: true, toggle_mode: false,
            child: icon('edit-find-symbolic'), accessible_name: 'Search'});
        this._addRow.add_child(this._addIcon);
        this._addRow.add_child(this._entry);
        this._addRow.add_child(this._modeBtn);
        this.actor.add_child(this._addRow);

        this._list = new St.BoxLayout({vertical: true, style_class: 'ska-list', name: 'ska-list', x_expand: true});
        this._scroll = new St.ScrollView({style_class: 'ska-scroll', name: 'ska-scroll', overlay_scrollbars: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC});
        this._scroll.set_child(this._list);
        this.actor.add_child(this._scroll);

        this._asst = new AssistantView(host.session, {
            voiceReply: () => this._settings.voiceReply,
            setVoiceReply: v => {
                this._settings.voiceReply = v;
                if (!v)
                    host.session.stopSpeaking();
                this._mutated();
                this._render();
            },
            scrollEnd: () => this._scrollEnd(),
        });
        this.actor.add_child(this._asst.bar);
        host.session.onChange = () => {
            if (this._open && this._tab === 'asst' && !this._settingsOpen && !this._noteOpen)
                this._renderList();
        };

        this._snackBox = new St.BoxLayout({style_class: 'ska-snack', name: 'ska-snack', visible: false});
        this._snackLabel = new St.Label({y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        this._snackBtn = new St.Button({label: 'Undo', style_class: 'ska-snack-btn', name: 'ska-undo', can_focus: true});
        this._snackBox.add_child(this._snackLabel);
        this._snackBox.add_child(this._snackBtn);
        this.actor.add_child(this._snackBox);

        const ct = this._entry.clutter_text;
        ct.connect('activate', () => this._submit());
        ct.connect('text-changed', () => {
            if (this._mode === 'search')
                this._renderList();
        });
        ct.connect('key-focus-in', () => this._addRow.add_style_class_name('ska-add-focus'));
        ct.connect('key-focus-out', () => this._addRow.remove_style_class_name('ska-add-focus'));
        this._modeBtn.connect('clicked', () => {
            this._mode = this._mode === 'search' ? 'add' : 'search';
            this._entry.set_text('');
            this._render();
            this._entry.grab_key_focus();
        });
        this._snackBtn.connect('clicked', () => this._runUndo());

        this._render();
    }

    // ---- dış arayüz -------------------------------------------------------
    onOpen() {
        this._open = true;
        this._noteOpen = null;
        this._noteEdit = false;
        this._settingsOpen = false;
        this._mode = 'add';
        this._exp = null;
        this._entry.set_text('');
        this._render();
        // Menü odağı kendi alır; açılış bittikten sonra kutuya ver.
        this._focusId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._focusId = 0;
            if (this._open)
                this._focusMain();
            return GLib.SOURCE_REMOVE;
        });
    }

    onClose() {
        this._open = false;
        this._host.session.cancelListening();
    }

    // Esc basamağı: dinleme -> iptal, ayarlar -> geri, not -> liste, arama -> ekleme.
    // Tüketildiyse true; değilse menü kapanır.
    handleEscape() {
        if (this._host.session.listening) {
            this._host.session.cancelListening();
            return true;
        }
        if (this._settingsOpen) {
            this._settingsOpen = false;
            this._render();
            return true;
        }
        if (this._noteOpen) {
            this._noteOpen = null;
            this._noteEdit = false;
            this._render();
            return true;
        }
        if (this._mode === 'search') {
            this._mode = 'add';
            this._entry.set_text('');
            this._render();
            return true;
        }
        return false;
    }

    // Periyodik tik: "Şimdi" çizgisini ve sayıları güncel tutar (kullanıcıyı bölmeden).
    tick() {
        if (!this._open)
            return;
        this._renderHead();
        if (!this._noteOpen && !this._settingsOpen && this._exp === null && (this._tab === 'tasks' || this._tab === 'cal'))
            this._renderList();
    }

    refresh() {
        if (this._open)
            this._render();
    }

    destroy() {
        for (const k of ['_snackTimer', '_renderTimer', '_focusId', '_scrollId']) {
            if (this[k])
                GLib.Source.remove(this[k]);
            this[k] = 0;
        }
        for (const kind of ['mail', 'cal']) {
            const p = this._host.provider(kind);
            if (p)
                p.onChange = null;
        }
        this._host.session.onChange = null;
        this._asst.destroy();
        this.actor.destroy();
    }

    // ---- yardımcılar ------------------------------------------------------
    get _data() {
        return this._host.data();
    }

    get _settings() {
        return this._data.settings;
    }

    // Klavye odağını geçerli görünümün yazı kutusuna ver (Mail/Takvim/Ayarlar'da kutu yok).
    _focusMain() {
        if (this._noteOpen || this._settingsOpen)
            return;
        if (this._tab === 'asst')
            this._asst.entry.grab_key_focus();
        else if (this._tab === 'tasks' || this._tab === 'notes')
            this._entry.grab_key_focus();
    }

    _scrollEnd() {
        if (this._scrollId)
            return;
        this._scrollId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._scrollId = 0;
            const adj = this._scroll.vadjustment;
            adj.value = adj.upper - adj.page_size;
            return GLib.SOURCE_REMOVE;
        });
    }

    _openSettings() {
        this._host.session.cancelListening();
        this._settingsOpen = true;
        this._noteOpen = null;
        this._noteEdit = false;
        this._render();
    }

    _mutated() {
        this._host.save();
        this._host.changed();
    }

    _scheduleRender(ms) {
        if (this._renderTimer)
            GLib.Source.remove(this._renderTimer);
        this._renderTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._renderTimer = 0;
            this._render();
            return GLib.SOURCE_REMOVE;
        });
    }

    _query() {
        return this._mode === 'search' ? this._entry.get_text().trim() : '';
    }

    _submit() {
        if (this._mode === 'search')
            return;
        const text = this._entry.get_text().trim();
        if (!text)
            return;
        if (this._tab === 'notes') {
            M.addNote(this._data, text, this._host.now());
        } else {
            const parsed = parseQuick(text);
            if (!parsed)
                return;
            M.addTask(this._data, parsed, this._host.now());
        }
        this._entry.set_text('');
        this._mutated();
        this._render();
    }

    // ---- çizim ------------------------------------------------------------
    _render() {
        this._tab = ensureTab(this._tab, this._settings);
        const editable = this._tab === 'tasks' || this._tab === 'notes';
        this._addRow.visible = !this._noteOpen && !this._settingsOpen && editable;
        this._asst.bar.visible = !this._noteOpen && !this._settingsOpen && this._tab === 'asst';
        this._renderHead();
        this._renderEntry();
        this._renderList();
    }

    _renderHead() {
        this._head.destroy_all_children();
        if (this._settingsOpen) {
            const back = new St.Button({style_class: 'ska-back', name: 'ska-back', can_focus: true});
            const bb = new St.BoxLayout({style_class: 'ska-back-box'});
            bb.add_child(icon('go-previous-symbolic'));
            bb.add_child(new St.Label({text: 'Settings', y_align: Clutter.ActorAlign.CENTER}));
            back.set_child(bb);
            back.connect('clicked', () => this.handleEscape());
            this._head.add_child(back);
            return;
        }
        if (this._noteOpen) {
            const back = new St.Button({style_class: 'ska-back', name: 'ska-back', can_focus: true});
            const bb = new St.BoxLayout({style_class: 'ska-back-box'});
            bb.add_child(icon('go-previous-symbolic'));
            bb.add_child(new St.Label({text: 'Notes', y_align: Clutter.ActorAlign.CENTER}));
            back.set_child(bb);
            back.connect('clicked', () => this.handleEscape());

            const del = new St.Button({style_class: 'ska-ib', name: 'ska-note-del', can_focus: true,
                child: icon('user-trash-symbolic'), accessible_name: 'Delete note'});
            del.connect('clicked', () => this._deleteNote());
            const edit = new St.Button({style_class: 'ska-ib', name: 'ska-note-edit', can_focus: true,
                child: icon('document-edit-symbolic'), accessible_name: 'Edit', checked: this._noteEdit});
            edit.connect('clicked', () => {
                this._noteEdit = !this._noteEdit;
                this._render();
            });
            this._head.add_child(back);
            this._head.add_child(new St.Widget({x_expand: true}));
            this._head.add_child(del);
            this._head.add_child(edit);
            return;
        }
        const now = this._host.now();
        const mail = this._host.provider('mail');
        const counts = {
            tasks: M.dueCount(this._data, now),
            mail: mail?.state === 'ready' ? unreadTotal(mail) : 0,
        };
        for (const kind of ['mail', 'cal']) {
            const p = this._host.provider(kind);
            if (p)
                p.onChange = () => this._providerChanged(kind);
        }
        for (const {key, title} of visibleTabs(this._settings)) {
            const b = new St.Button({style_class: `ska-tab${this._tab === key ? ' ska-tab-on' : ''}`, name: `ska-tab-${key}`, can_focus: true});
            const box = new St.BoxLayout();
            box.add_child(new St.Label({text: title, y_align: Clutter.ActorAlign.CENTER}));
            if (counts[key] > 0)
                box.add_child(new St.Label({text: counts[key] > 99 ? '99+' : String(counts[key]), style_class: 'ska-tab-small', name: `ska-count-${key}`, y_align: Clutter.ActorAlign.CENTER}));
            b.set_child(box);
            b.connect('clicked', () => {
                if (this._tab !== key)
                    this._host.session.cancelListening();
                this._tab = key;
                this._mode = 'add';
                this._exp = null;
                this._entry.set_text('');
                this._render();
                this._focusMain();
            });
            this._head.add_child(b);
        }
        this._head.add_child(new St.Widget({x_expand: true}));
        const gear = new St.Button({style_class: 'ska-ib', name: 'ska-settings-btn', can_focus: true,
            child: icon('emblem-system-symbolic'), accessible_name: 'Settings'});
        gear.connect('clicked', () => this._openSettings());
        this._head.add_child(gear);
    }

    _renderEntry() {
        const search = this._mode === 'search';
        this._entry.hint_text = search
            ? (this._tab === 'tasks' ? 'Search tasks' : 'Search notes')
            : (this._tab === 'tasks' ? 'Add a task: Report 16:00 #work' : 'Write a note, press Enter');
        this._addIcon.icon_name = search ? 'edit-find-symbolic' : 'list-add-symbolic';
        this._modeBtn.checked = search;
    }

    _renderList() {
        this._list.destroy_all_children();
        this._asst.updateBar();
        if (this._settingsOpen)
            this._renderSettings();
        else if (this._noteOpen)
            this._renderNote();
        else if (this._tab === 'notes')
            this._renderNotes();
        else if (this._tab === 'mail' || this._tab === 'cal')
            this._renderFeed(this._tab);
        else if (this._tab === 'asst')
            this._asst.fill(this._list);
        else
            this._renderTasks();
        this._restoreFocus();
    }

    // Odaktaki satır yok edilince anahtar odağı sahneye düşer; Esc ve yazma için kutuya geri ver.
    _restoreFocus() {
        if (!this._open)
            return;
        const f = global.stage.get_key_focus();
        if (f && f !== global.stage && this.actor.contains(f))
            return;
        if (this._noteOpen || this._settingsOpen)
            return;
        this._focusMain();
    }

    _renderSettings() {
        this._list.add_child(buildSettings({
            settings: this._settings,
            account: this._host.account(),
            setTheme: v => {
                this._settings.theme = v;
                this._mutated();
                this._host.applyTheme();
                this._render();
            },
            setFlag: (key, v) => {
                this._settings[key] = v;
                if (v)
                    this._host.provider(key === 'showMail' ? 'mail' : 'cal')?.onOpen?.();
                this._mutated();
                this._render();
            },
            openAccounts: () => this._host.openAccounts(),
        }));
    }

    // Sağlayıcı değişince: kendi sekmesi açıksa liste, değilse yalnızca başlık (rozet) yenilenir.
    _providerChanged(kind) {
        if (!this._open || this._settingsOpen || this._noteOpen)
            return;
        if (this._tab === kind)
            this._render();
        else
            this._renderHead();
    }

    _renderFeed(kind) {
        const provider = this._host.provider(kind);
        provider.onChange = () => this._providerChanged(kind);
        fillFeed(this._list, kind, provider, {
            now: this._host.now(),
            filter: this._settings.mailFilter,
            setFilter: v => {
                this._settings.mailFilter = v;
                this._mutated();
                this._renderList();
            },
            openSettings: () => this._openSettings(),
            openAccounts: () => this._host.openAccounts(),
            openLink: url => this._host.openLink(url),
        });
    }

    _empty(text) {
        this._list.add_child(new St.Label({text, style_class: 'ska-empty', name: 'ska-empty'}));
    }

    _renderTasks() {
        const q = this._query();
        const now = this._host.now();
        const view = M.buildView(this._data, now, q);

        for (const g of view.groups) {
            this._list.add_child(new St.Label({text: g.label, style_class: `ska-grp${g.late ? ' ska-grp-late' : ''}`}));
            const rows = new St.BoxLayout({vertical: true, x_expand: true});
            g.tasks.forEach((t, i) => {
                if (i === g.nowBefore)
                    rows.add_child(nowLine(view.nowLabel));
                this._addTaskRow(rows, t, g.late);
            });
            this._list.add_child(rows);
        }
        if (!view.groups.length)
            this._empty(q ? 'No matching tasks. Try another word.' : 'No open tasks. Type in the box and press Enter.');

        if (view.done.length) {
            const more = new St.Button({style_class: 'ska-more', name: 'ska-more', can_focus: true, x_align: Clutter.ActorAlign.START});
            const mb = new St.BoxLayout({style_class: 'ska-more-box'});
            const chev = icon('pan-down-symbolic', 'ska-ic-s');
            chev.set_pivot_point(0.5, 0.5);
            chev.rotation_angle_z = this._showDone ? 180 : 0;
            mb.add_child(chev);
            mb.add_child(new St.Label({text: `Done ${view.done.length}`, y_align: Clutter.ActorAlign.CENTER}));
            more.set_child(mb);
            more.connect('clicked', () => {
                this._showDone = !this._showDone;
                this._renderList();
            });
            this._list.add_child(more);
            if (this._showDone) {
                const rows = new St.BoxLayout({vertical: true, x_expand: true});
                for (const t of view.done)
                    this._addTaskRow(rows, t, false);
                this._list.add_child(rows);
            }
        }
    }

    _addTaskRow(parent, t, late) {
        const open = this._exp === t.id;
        const row = new St.Button({
            style_class: `ska-row${t.done ? ' ska-done' : ''}${open ? ' ska-row-open' : ''}${late && !t.done ? ' ska-late' : ''}`,
            name: `ska-row-${t.id}`, can_focus: true, x_expand: true, x_align: Clutter.ActorAlign.FILL,
        });
        const box = new St.BoxLayout({style_class: 'ska-row-box', x_expand: true});
        row.set_child(box);

        const chk = new St.Button({style_class: `ska-chk${t.done ? ' ska-chk-on' : ''}`, name: `ska-chk-${t.id}`,
            can_focus: true, y_align: Clutter.ActorAlign.CENTER, accessible_name: `Completed: ${t.title}`});
        const tick = icon('object-select-symbolic', 'ska-ic-s');
        tick.opacity = t.done ? 255 : 0;
        chk.set_child(tick);
        chk.connect('clicked', () => {
            const upd = M.toggleDone(this._data, t.id, this._host.now());
            if (!upd)
                return;
            if (this._exp === t.id)
                this._exp = null;
            row.set_style_class_name(`ska-row${upd.done ? ' ska-done' : ''}`);
            chk.set_style_class_name(`ska-chk${upd.done ? ' ska-chk-on' : ''}`);
            tick.opacity = upd.done ? 255 : 0;
            this._mutated();
            this._renderHead();
            this._scheduleRender(DONE_ANIM_MS);
        });
        box.add_child(chk);

        box.add_child(wrapLabel(new St.Label({text: t.title, style_class: 'ska-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER})));

        const side = new St.BoxLayout({style_class: 'ska-side', y_align: Clutter.ActorAlign.CENTER});
        if (t.remind && !t.done)
            side.add_child(icon('alarm-symbolic', 'ska-ic-s'));
        if (t.tag)
            side.add_child(new St.Widget({style_class: `ska-dot ska-tag-${tagIndex(t.tag)}`, y_align: Clutter.ActorAlign.CENTER}));
        side.add_child(new St.Label({text: t.time || '', style_class: 'ska-time', y_align: Clutter.ActorAlign.CENTER}));
        box.add_child(side);

        row.connect('clicked', () => {
            this._exp = this._exp === t.id ? null : t.id;
            this._renderList();
        });
        parent.add_child(row);
        if (open)
            parent.add_child(this._expPanel(t));
    }

    _chip(label, iconName, checked, name, onClick) {
        const b = new St.Button({style_class: 'ska-chip', name, can_focus: true, checked});
        const box = new St.BoxLayout({style_class: 'ska-chip-box'});
        if (iconName)
            box.add_child(icon(iconName, 'ska-ic-s'));
        if (label)
            box.add_child(new St.Label({text: label, y_align: Clutter.ActorAlign.CENTER}));
        b.set_child(box);
        b.connect('clicked', onClick);
        return b;
    }

    _expPanel(t) {
        const today = M.dateStr(this._host.now());
        const panel = new St.BoxLayout({vertical: true, style_class: 'ska-exp', name: 'ska-exp', x_expand: true});

        const l1 = new St.BoxLayout({style_class: 'ska-exp-line'});
        const tmi = new St.Entry({style_class: 'ska-tmi', name: 'ska-time', hint_text: 'HH:MM', text: t.time, can_focus: true,
            accessible_name: 'Time'});
        tmi.clutter_text.connect('activate', () => {
            if (M.setTime(this._data, t.id, tmi.get_text())) {
                this._mutated();
                this._render();
            } else {
                tmi.set_text(t.time);
            }
        });
        l1.add_child(tmi);
        l1.add_child(this._chip('Today', null, t.date <= today, 'ska-day-today', () => {
            M.setDay(this._data, t.id, 'today', this._host.now());
            this._mutated();
            this._render();
        }));
        l1.add_child(this._chip('Tomorrow', null, M.dayDiff(t.date, today) === 1, 'ska-day-tomorrow', () => {
            M.setDay(this._data, t.id, 'tomorrow', this._host.now());
            this._mutated();
            this._render();
        }));
        l1.add_child(this._chip('Remind', 'alarm-symbolic', t.remind, 'ska-remind', () => {
            M.toggleRemind(this._data, t.id);
            this._mutated();
            this._render();
        }));
        panel.add_child(l1);

        const l2 = new St.BoxLayout({style_class: 'ska-exp-line'});
        if (t.tag)
            l2.add_child(new St.Label({text: `#${t.tag}`, style_class: 'ska-tagtext', y_align: Clutter.ActorAlign.CENTER}));
        l2.add_child(new St.Widget({x_expand: true}));
        const del = this._chip('', 'user-trash-symbolic', false, 'ska-task-del', () => {
            const rec = M.deleteTask(this._data, t.id);
            if (!rec)
                return;
            this._exp = null;
            this._mutated();
            this._render();
            this._showSnack('Task deleted', () => {
                M.restoreTask(this._data, rec);
                this._mutated();
            });
        });
        del.add_style_class_name('ska-chip-del');
        del.accessible_name = 'Delete task';
        l2.add_child(del);
        panel.add_child(l2);
        return panel;
    }

    _renderNotes() {
        const q = this._query();
        const notes = M.visibleNotes(this._data, q);
        for (const n of notes) {
            const b = new St.Button({style_class: 'ska-nitem', name: `ska-note-${n.id}`, can_focus: true, x_expand: true, x_align: Clutter.ActorAlign.FILL});
            const box = new St.BoxLayout({vertical: true, x_expand: true});
            const title = new St.Label({text: M.noteTitle(n), style_class: 'ska-nitem-t'});
            title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            box.add_child(title);
            const line = M.noteLine(n);
            if (line) {
                const l = new St.Label({text: line, style_class: 'ska-nitem-l'});
                l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                box.add_child(l);
            }
            b.set_child(box);
            b.connect('clicked', () => {
                this._noteOpen = n.id;
                this._noteEdit = false;
                this._render();
            });
            this._list.add_child(b);
        }
        if (!notes.length)
            this._empty(q ? 'No matching notes. Try another word.' : 'No notes yet. Type in the box and press Enter.');
    }

    _renderNote() {
        const n = this._data.notes.find(x => x.id === this._noteOpen);
        if (!n) {
            this._noteOpen = null;
            this._render();
            return;
        }
        if (this._noteEdit) {
            const src = new St.Entry({style_class: 'ska-src', name: 'ska-note-src', x_expand: true, can_focus: true,
                accessible_name: 'Note text, Markdown'});
            const ct = src.clutter_text;
            ct.single_line_mode = false;
            ct.line_wrap = true;
            ct.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            ct.activatable = false;
            src.set_text(n.body);
            ct.connect('text-changed', () => {
                M.updateNote(this._data, n.id, src.get_text(), this._host.now());
                this._mutated();
            });
            this._list.add_child(src);
            src.grab_key_focus();
            return;
        }
        const prev = new St.BoxLayout({vertical: true, style_class: 'ska-prev', name: 'ska-prev', x_expand: true});
        for (const b of parseMarkdown(n.body)) {
            if (b.type === 'h1' || b.type === 'h2' || b.type === 'p') {
                prev.add_child(markupLabel(b.markup, `ska-${b.type}`));
            } else if (b.type === 'li') {
                const row = new St.BoxLayout({style_class: 'ska-li'});
                row.add_child(new St.Label({text: '•', y_align: Clutter.ActorAlign.START}));
                row.add_child(markupLabel(b.markup, 'ska-li-t'));
                prev.add_child(row);
            } else {
                const btn = new St.Button({style_class: `ska-ck${b.checked ? ' ska-ck-on' : ''}`, name: `ska-ck-${b.index}`,
                    can_focus: true, x_expand: true, x_align: Clutter.ActorAlign.FILL});
                const row = new St.BoxLayout({style_class: 'ska-ck-row', x_expand: true});
                const box = new St.Bin({style_class: 'ska-ck-box', y_align: Clutter.ActorAlign.START});
                if (b.checked)
                    box.set_child(icon('object-select-symbolic', 'ska-ic-s'));
                row.add_child(box);
                row.add_child(markupLabel(b.checked ? `<s>${b.markup}</s>` : b.markup, 'ska-ck-t'));
                btn.set_child(row);
                btn.connect('clicked', () => {
                    M.toggleNoteCheckbox(this._data, n.id, b.index, this._host.now());
                    this._mutated();
                    this._renderList();
                });
                prev.add_child(btn);
            }
        }
        this._list.add_child(prev);
    }

    _deleteNote() {
        const rec = M.deleteNote(this._data, this._noteOpen);
        if (!rec)
            return;
        this._noteOpen = null;
        this._noteEdit = false;
        this._mutated();
        this._render();
        this._showSnack('Note deleted', () => {
            M.restoreNote(this._data, rec);
            this._mutated();
        });
    }

    // ---- geri al ----------------------------------------------------------
    _showSnack(text, undoFn) {
        this._undo = undoFn;
        this._snackLabel.text = text;
        this._snackBox.visible = true;
        if (this._snackTimer)
            GLib.Source.remove(this._snackTimer);
        this._snackTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, UNDO_MS, () => {
            this._snackTimer = 0;
            this._hideSnack();
            return GLib.SOURCE_REMOVE;
        });
    }

    _hideSnack() {
        this._undo = null;
        this._snackBox.visible = false;
    }

    _runUndo() {
        const fn = this._undo;
        if (this._snackTimer) {
            GLib.Source.remove(this._snackTimer);
            this._snackTimer = 0;
        }
        this._hideSnack();
        if (fn) {
            fn();
            this._render();
        }
    }
}
