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
import {BASE_WIDTH, clampSize, dragSize, fitToWorkArea} from '../lib/size.js';
import {statusText} from '../lib/drive-backup.js';
import {AssistantView} from './assistantView.js';
import {fillFeed} from './feedViews.js';
import {buildSettings} from './settingsView.js';
import {icon, wrapLabel, nowLine, NoteEntry} from './widgets.js';

const UNDO_MS = 6000;
const DONE_ANIM_MS = 340;
const SNACK_RESERVE = 40; // geri al çubuğunun yüksekliği: pencere sığdırılırken hep ayrılır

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
        this._stick = false;        // Assistant listesi alta yapışık mı (yerleşim bitince en alta iner)
        this._keepValue = null;     // yapışık değilken yeniden çizimden sonra geri verilecek kaydırma değeri
        this._meCount = 0;
        this._forceEnd = false;
        this._snackTimer = 0;
        this._renderTimer = 0;
        this._focusId = 0;
        this._subEntry = null;      // alt görev giriş kutusu açık olan görevin kimliği
        this._subEntryActor = null;
        this._subEdit = null;       // adı düzenlenen alt görev: {taskId, subId}
        this._edits = [];           // açık düzenleme kutuları: {key, entry, get, set, active, d}
        this._drafts = new Map();   // yeniden çizim arasında taşınan yarım metin, odak ve imleç
        this._focusEdit = null;     // çizimden sonra odak verilecek kutunun anahtarı (imleç sonda)
        this._drag = null;          // sürüklemenin durumu: {handle, grab, ...}
        this._lastPress = null;     // çift tıklama için son tutamak basışı: {time, x, y}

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

        this._asst = new AssistantView(host.session, {
            voiceReply: () => this._settings.voiceReply,
            setVoiceReply: v => {
                this._settings.voiceReply = v;
                if (!v)
                    host.session.stopSpeaking();
                this._mutated();
                this._render();
            },
            rerender: () => this._renderList(),
            closeChat: id => this._closeChat(id),
        });
        this.actor.add_child(this._asst.top);

        this._list = new St.BoxLayout({vertical: true, style_class: 'ska-list', name: 'ska-list', x_expand: true});
        this._scroll = new St.ScrollView({style_class: 'ska-scroll', name: 'ska-scroll', overlay_scrollbars: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC});
        this._scroll.set_child(this._list);
        this.actor.add_child(this._scroll);
        this.actor.add_child(this._asst.bar);
        // Yerleşim bitince (upper/page_size değişince) Assistant listesi yapışıksa en alta iner; değilse kullanıcının yeri korunur.
        this._scroll.vadjustment.connect('changed', () => {
            this._followEnd();
            if (this._cursorPending)
                this._followCursor();
        });

        host.session.onChange = () => {
            // Kullanıcı mesajı eklendiyse (yazılı ya da sesli) liste her zaman en alta iner.
            const me = host.session.messages.filter(m => m.who === 'me').length;
            if (me > this._meCount)
                this._forceEnd = true;
            this._meCount = me;
            if (this._asstShown())
                this._renderList();
        };

        host.session.onStream = () => {
            if (this._asstShown()) {
                this._stick = this._atBottom();
                this._asst.streamUpdate();
            }
        };

        this._snackBox = new St.BoxLayout({style_class: 'ska-snack', name: 'ska-snack', visible: false});
        this._snackLabel = new St.Label({y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        this._snackBtn = new St.Button({label: 'Undo', style_class: 'ska-snack-btn', name: 'ska-undo', can_focus: true});
        this._snackBox.add_child(this._snackLabel);
        this._snackBox.add_child(this._snackBtn);
        this.actor.add_child(this._snackBox);

        // Büyütme tutamakları: kaydırma alanının altındaki 14 piksellik düz bandın içinde, sol alt ve sağ alt köşede.
        this._foot = new St.Widget({style_class: 'ska-foot', name: 'ska-foot', layout_manager: new Clutter.FixedLayout()});
        this._gripL = this._makeGrip('l');
        this._gripR = this._makeGrip('r');
        this._gripR.add_constraint(new Clutter.AlignConstraint({source: this._foot, align_axis: Clutter.AlignAxis.X_AXIS, factor: 1.0}));
        this._foot.add_child(this._gripL);
        this._foot.add_child(this._gripR);
        this.actor.add_child(this._foot);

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

        this.applySize();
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
        this._subEntry = null;
        this._subEdit = null;
        this._entry.set_text('');
        this._forceEnd = true;
        this.applySize();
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
        const changed = this._commitEdits();
        this._open = false;
        if (changed)
            this._host.changed(); // pencere kapalı: yalnızca rozet sayacı yenilenir
        this._endDrag(true);
        this._host.session.cancelListening();
    }

    // Esc basamağı: yanıt sürüyor -> durdur, dinleme -> iptal, ayarlar -> geri, not -> liste, arama -> ekleme.
    // Tüketildiyse true; değilse menü kapanır.
    handleEscape() {
        if (this._host.session.replying) {
            this._host.session.stop();
            return true;
        }
        if (this._host.session.listening) {
            this._host.session.cancelListening();
            return true;
        }
        if (this._edits.some(r => this._hasFocus(r))) {
            // Düzenleme kutusunda Esc: yazılan atılır, kutu (görevde panel) kapanır, menü açık kalır.
            this._discardEdits();
            this._exp = null;
            this._subEdit = null;
            this._renderList();
            this._focusMain();
            return true;
        }
        if (this._subEntry) {
            this._closeSubEntry();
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
        if (!this._noteOpen && !this._settingsOpen && this._exp === null && !this._subEntry && !this._subEdit && (this._tab === 'tasks' || this._tab === 'cal'))
            this._renderList();
    }

    refresh() {
        if (this._open)
            this._render();
    }

    destroy() {
        this._endDrag(false);
        for (const k of ['_snackTimer', '_renderTimer', '_focusId']) {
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
        this._host.session.onStream = null;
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
        if (this._noteOpen || this._settingsOpen || this._edits.some(r => this._hasFocus(r)))
            return;
        if (this._subEntryActor && this._tab === 'tasks') {
            this._subEntryActor.grab_key_focus();
            return;
        }
        if (this._tab === 'asst')
            this._asst.entry.grab_key_focus();
        else if (this._tab === 'tasks' || this._tab === 'notes')
            this._entry.grab_key_focus();
    }

    _asstShown() {
        return this._open && this._tab === 'asst' && !this._settingsOpen && !this._noteOpen;
    }

    // Alt kenara 24 piksel ya da daha yakın mı?
    _atBottom() {
        const adj = this._scroll.vadjustment;
        return adj.value + adj.page_size >= adj.upper - 24;
    }

    _followEnd() {
        if (!this._asstShown())
            return;
        const adj = this._scroll.vadjustment;
        if (this._stick) {
            const v = Math.max(adj.lower, adj.upper - adj.page_size);
            if (adj.value !== v)
                adj.value = v;
        } else if (this._keepValue !== null) {
            adj.value = this._keepValue;
            this._keepValue = null;
        }
    }

    // Not düzenlenirken imleç görünür alanın dışına çıkarsa görünümü ona kaydırır.
    _followCursor() {
        const src = this._noteEntry;
        if (!src)
            return;
        const ct = src.clutter_text;
        const [ok, , y, lineHeight] = ct.position_to_coords(ct.cursor_position);
        if (!ok)
            return;
        const adj = this._scroll.vadjustment;
        const top = src.y + ct.y + y;
        const margin = 12;
        const want = Math.max(adj.lower, Math.min(adj.value, top - margin), top + lineHeight + margin - adj.page_size);
        const max = Math.max(adj.lower, adj.upper - adj.page_size);
        // Yeni satırda upper henüz eski olabilir: yerleşim bitince ('changed') bir kez daha denenir.
        this._cursorPending = want > max;
        adj.value = Math.min(want, max);
    }

    _openSettings() {
        this._backupChecked = false;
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

    // ---- yerinde düzenleme ----------------------------------------------------
    // Düzenleme kutuları _edits'te tutulur; yazma tek yerden (_commitEdits) yapılır ve çizimden önce çalışır.
    // Odaklı kutunun key-focus-out'una bağlanılmaz: liste yeniden çizilirken kutu yok edilir, çizim tetiklenirdi.
    _hasFocus(r) {
        return global.stage.get_key_focus() === r.entry.clutter_text;
    }

    _task(id) {
        return this._data.tasks.find(t => t.id === id);
    }

    _discardEdits() {
        this._edits = [];
        this._drafts.clear();
    }

    // Açık kutuları modele yazar; değişiklik varsa yalnızca kaydeder (yeniden çizmez). Kayıtlar yazmadan önce
    // temizlenir. keep: hâlâ açık kalacak kutuların yarım metni, odağı ve imleci _drafts'a alınır.
    _commitEdits(keep = false) {
        const recs = this._edits;
        if (!recs.length)
            return false;
        this._edits = [];
        this._drafts.clear();
        let changed = false;
        for (const r of recs) {
            const before = r.get();
            if (before === undefined)
                continue; // satır silinmiş
            const text = r.entry.get_text();
            const ok = r.set(text);
            if (ok && r.get() !== before)
                changed = true;
            if (keep && r.active()) {
                const ct = r.entry.clutter_text;
                // Yazılamayan metin (boş ad, yarım saat) kutuda kalsın; yazılan metin modelden gelir.
                this._drafts.set(r.key, {text: ok ? null : text, pos: ct.cursor_position, sel: ct.selection_bound, focus: this._hasFocus(r)});
            }
        }
        if (changed)
            this._host.save();
        return changed;
    }

    // Düzenlemeyi bitirir (Enter): yazar, açık düzenleme durumunu kapatır, yeniden çizer.
    _endEdit(keepPanel = false) {
        const changed = this._commitEdits();
        if (!keepPanel)
            this._exp = null;
        this._subEdit = null;
        if (changed)
            this._host.changed();
        else
            this._render();
        this._focusMain();
    }

    // Düzenleme kutusu: taslak varsa onu gösterir, kayıt listesine ekler. Odak, kutu sahneye girdikten sonra _applyEditFocus'ta verilir.
    _editBox(o) {
        const entry = new St.Entry({style_class: o.cls, name: o.name, hint_text: o.hint ?? '', can_focus: true,
            x_expand: !!o.expand, accessible_name: o.label});
        const d = this._drafts.get(o.key);
        this._drafts.delete(o.key);
        entry.set_text(d?.text ?? o.text);
        entry.clutter_text.connect('activate', o.onEnter);
        this._edits.push({key: o.key, entry, get: o.get, set: o.set, active: o.active, d});
        return entry;
    }

    _applyEditFocus() {
        const want = this._focusEdit;
        this._focusEdit = null;
        const r = this._edits.find(x => x.key === want) ?? this._edits.find(x => x.d?.focus);
        if (!r)
            return;
        const ct = r.entry.clutter_text;
        r.entry.grab_key_focus();
        if (r.key === want || !r.d) {
            ct.set_cursor_position(-1);
            ct.set_selection_bound(ct.cursor_position);
        } else {
            ct.set_cursor_position(r.d.pos);
            ct.set_selection_bound(r.d.sel);
        }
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
        this._asst.top.visible = this._asst.bar.visible;
        this._renderHead();
        this._renderEntry();
        this._renderList();
        this.applySize(true); // liste dışı yükseklik görünüme göre değişir: ekrana sığdırma yeniden hesaplanır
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
            this._head.add_child(new St.Widget({x_expand: true}));
            this._head.add_child(this._closeButton());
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
            this._head.add_child(this._closeButton());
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
                this._forceEnd = true;
                this._mode = 'add';
                this._exp = null;
                this._subEntry = null;
                this._subEdit = null;
                this._entry.set_text('');
                this._render();
                this._focusMain();
            });
            this._head.add_child(b);
        }
        this._head.add_child(new St.Widget({x_expand: true}));
        const gear = new St.Button({style_class: 'ska-ib ska-gear', name: 'ska-settings-btn', can_focus: true,
            child: icon('emblem-system-symbolic'), accessible_name: 'Settings'});
        gear.connect('clicked', () => this._openSettings());
        this._head.add_child(gear);
        this._head.add_child(this._closeButton());
    }

    _closeButton() {
        const b = new St.Button({style_class: 'ska-ib', name: 'ska-close-btn', can_focus: true,
            child: icon('window-close-symbolic'), accessible_name: 'Close'});
        b.connect('clicked', () => this._host.close());
        return b;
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
        if (this._asstShown()) {
            // Yeniden çizimden önce yapışıklığı belirle: yeni kullanıcı mesajı, sekme/menü açılışı ya da zaten alttaysa en alta; değilse yer korunur.
            const adj = this._scroll.vadjustment;
            this._stick = this._forceEnd || this._atBottom();
            this._keepValue = this._stick ? null : adj.value;
        } else
            this._stick = false;
        this._forceEnd = false;
        this._commitEdits(true);
        this._list.destroy_all_children();
        this._subEntryActor = null;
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
        // Yerleşim sonrası 'changed' gelmezse (boyut aynı kaldıysa) da en alta insin.
        if (this._stick)
            this._followEnd();
        this._applyEditFocus();
        this._drafts.clear();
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

    // Yedek durumu değişti (ayarlar açıksa satır yenilenir).
    backupChanged() {
        if (this._open && this._settingsOpen && !this._noteOpen)
            this._renderList();
    }

    _renderSettings() {
        const backup = this._host.backup;
        if (backup && !this._backupChecked) {
            this._backupChecked = true;
            backup.check();
        }
        const bs = backup?.state ?? {status: 'unavailable', reason: 'no-rclone'};
        this._list.add_child(buildSettings({
            settings: this._settings,
            version: this._host.version?.(),
            account: this._host.account(),
            backupStatus: statusText(bs, this._host.now()),
            backupBusy: bs.status === 'running' || bs.status === 'unavailable' || !this._settings.driveBackup,
            setBackup: v => {
                this._settings.driveBackup = v;
                this._mutated();
                backup?.enabledChanged();
                this._render();
            },
            backupNow: () => backup?.backup(),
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

        view.groups.forEach((g, gi) => {
            this._list.add_child(new St.Label({text: g.label, style_class: `ska-grp${gi === 0 ? ' ska-grp-first' : ''}${g.late ? ' ska-grp-late' : ''}`}));
            const rows = new St.BoxLayout({vertical: true, x_expand: true});
            g.tasks.forEach((t, i) => {
                if (i === g.nowBefore)
                    rows.add_child(nowLine(view.nowLabel));
                this._addTaskRow(rows, t, g.late);
            });
            this._list.add_child(rows);
        });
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
            if (this._subEntry === t.id)
                this._subEntry = null;
            if (this._subEdit?.taskId === t.id)
                this._subEdit = null;
            row.set_style_class_name(`ska-row${upd.done ? ' ska-done' : ''}`);
            chk.set_style_class_name(`ska-chk${upd.done ? ' ska-chk-on' : ''}`);
            tick.opacity = upd.done ? 255 : 0;
            this._mutated();
            this._renderHead();
            this._scheduleRender(DONE_ANIM_MS);
        });
        box.add_child(chk);

        // Başlık ve alt görev sayacı yan yana (sayaç başlığın hemen sağında); boşluğu sağdaki genişleyen parça alır.
        box.add_child(wrapLabel(new St.Label({text: t.title, style_class: 'ska-title', y_align: Clutter.ActorAlign.CENTER})));
        const subs = t.subtasks ?? [];
        if (subs.length) {
            box.add_child(new St.Label({text: `${subs.filter(x => x.done).length}/${subs.length}`,
                style_class: 'ska-sub-count', name: `ska-sub-count-${t.id}`, y_align: Clutter.ActorAlign.CENTER}));
        }
        box.add_child(new St.Widget({x_expand: true}));

        // Sağ sütun: alarm, etiket noktası, sabit genişlikli saat; saat sabit olduğundan nokta ve + her satırda aynı hizada.
        const side = new St.BoxLayout({style_class: 'ska-side', y_align: Clutter.ActorAlign.CENTER});
        if (t.remind && !t.done)
            side.add_child(icon('alarm-symbolic', 'ska-ic-s ska-alarm'));
        if (t.tag)
            side.add_child(new St.Widget({style_class: `ska-dot ska-tag-${tagIndex(t.tag)}`, y_align: Clutter.ActorAlign.CENTER}));
        side.add_child(new St.Label({text: t.time || '', style_class: 'ska-time', y_align: Clutter.ActorAlign.CENTER}));
        box.add_child(side);

        if (!t.done) {
            const add = new St.Button({style_class: 'ska-sub-add', name: `ska-sub-add-${t.id}`, can_focus: true,
                y_align: Clutter.ActorAlign.CENTER, child: icon('list-add-symbolic', 'ska-ic-s'),
                accessible_name: `Add subtask: ${t.title}`});
            add.connect('clicked', () => this._toggleSubEntry(t.id));
            box.add_child(add);
        } else {
            box.add_child(new St.Widget({style_class: 'ska-slot-add'}));
        }

        row.connect('clicked', () => {
            this._exp = this._exp === t.id ? null : t.id;
            if (this._exp)
                this._focusEdit = `title:${t.id}`;
            this._renderList();
        });
        parent.add_child(row);
        if (open)
            parent.add_child(this._expPanel(t));
        // Alt görev satırları ve giriş kutusu, ayrıntı panelinin altında tek blokta (solunda kılavuz çizgi).
        if (!t.done && (subs.length || this._subEntry === t.id)) {
            const wrap = new St.BoxLayout({style_class: 'ska-subblock', x_expand: true});
            wrap.add_child(new St.Widget({style_class: 'ska-guide'}));
            const block = new St.BoxLayout({vertical: true, x_expand: true});
            wrap.add_child(block);
            for (const sub of subs)
                block.add_child(this._subRow(t, sub));
            if (this._subEntry === t.id)
                block.add_child(this._subEntryRow(t));
            parent.add_child(wrap);
        }
    }

    _subRow(t, sub) {
        const row = new St.BoxLayout({style_class: `ska-subrow${sub.done ? ' ska-sub-done' : ''}`, name: `ska-sub-${t.id}-${sub.id}`, x_expand: true});
        const chk = new St.Button({style_class: `ska-chk ska-sub-chk${sub.done ? ' ska-chk-on' : ''}`, name: `ska-sub-chk-${t.id}-${sub.id}`,
            can_focus: true, y_align: Clutter.ActorAlign.CENTER, accessible_name: `Completed: ${sub.title}`});
        const tick = icon('object-select-symbolic', 'ska-ic-s');
        tick.opacity = sub.done ? 255 : 0;
        chk.set_child(tick);
        chk.connect('clicked', () => {
            M.toggleSubtask(this._data, t.id, sub.id);
            this._mutated();
        });
        row.add_child(chk);
        if (this._subEdit?.taskId === t.id && this._subEdit.subId === sub.id) {
            row.add_child(this._editBox({
                key: `sub:${t.id}:${sub.id}`, name: 'ska-sub-edit', cls: 'ska-sub-entry ska-sub-edit', expand: true,
                label: 'Subtask name', text: sub.title,
                get: () => this._task(t.id)?.subtasks?.find(x => x.id === sub.id)?.title,
                set: text => M.setSubtaskTitle(this._data, t.id, sub.id, text),
                active: () => this._subEdit?.taskId === t.id && this._subEdit.subId === sub.id,
                onEnter: () => this._endEdit(true),
            }));
        } else {
            const title = new St.Button({style_class: 'ska-sub-title-btn', name: `ska-sub-title-${t.id}-${sub.id}`, can_focus: true,
                x_expand: true, x_align: Clutter.ActorAlign.FILL, y_align: Clutter.ActorAlign.CENTER, accessible_name: `Edit subtask: ${sub.title}`});
            title.set_child(wrapLabel(new St.Label({text: sub.title, style_class: 'ska-sub-title', x_expand: true, x_align: Clutter.ActorAlign.START, y_align: Clutter.ActorAlign.CENTER})));
            title.connect('clicked', () => {
                this._subEntry = null;
                this._subEdit = {taskId: t.id, subId: sub.id};
                this._focusEdit = `sub:${t.id}:${sub.id}`;
                this._renderList();
            });
            row.add_child(title);
        }
        const del = new St.Button({style_class: 'ska-sub-del', name: `ska-sub-del-${t.id}-${sub.id}`, can_focus: true,
            y_align: Clutter.ActorAlign.CENTER, child: icon('window-close-symbolic', 'ska-ic-s'), accessible_name: 'Delete subtask'});
        del.connect('clicked', () => {
            const rec = M.deleteSubtask(this._data, t.id, sub.id);
            if (!rec)
                return;
            if (this._subEdit?.subId === sub.id)
                this._subEdit = null;
            this._mutated();
            this._showSnack('Subtask deleted', () => {
                M.restoreSubtask(this._data, rec);
                this._mutated();
            });
        });
        row.add_child(del);
        return row;
    }

    _subEntryRow(t) {
        const entry = new St.Entry({style_class: 'ska-sub-entry', name: 'ska-sub-entry', hint_text: 'Subtask, then Enter',
            x_expand: true, can_focus: true, accessible_name: 'New subtask'});
        entry.clutter_text.connect('activate', () => {
            const text = entry.get_text().trim();
            if (!text) {
                this._closeSubEntry();
                return;
            }
            M.addSubtask(this._data, t.id, text);
            this._mutated();
            // Kutu art arda ekleme için açık ve odaklı kalır (liste yeniden çizildi, kutu yeniden kuruldu).
            this._subEntryActor?.grab_key_focus();
        });
        this._subEntryActor = entry;
        const row = new St.BoxLayout({style_class: 'ska-subrow ska-subrow-entry', x_expand: true});
        row.add_child(entry);
        return row;
    }

    _toggleSubEntry(id) {
        this._subEntry = this._subEntry === id ? null : id;
        this._subEdit = null;
        this._renderList();
        if (this._subEntry)
            this._subEntryActor?.grab_key_focus();
    }

    _closeSubEntry() {
        this._subEntry = null;
        this._renderList();
        this._focusMain();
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

        const active = () => this._exp === t.id;
        panel.add_child(this._editBox({
            key: `title:${t.id}`, name: 'ska-edit-title', cls: 'ska-edit-title', expand: true, label: 'Task name', text: t.title,
            get: () => this._task(t.id)?.title,
            set: text => M.setTitle(this._data, t.id, text),
            active, onEnter: () => this._endEdit(),
        }));

        const l1 = new St.BoxLayout({style_class: 'ska-exp-line'});
        l1.add_child(this._editBox({
            key: `time:${t.id}`, name: 'ska-time', cls: 'ska-tmi', hint: 'HH:MM', label: 'Time', text: t.time,
            get: () => this._task(t.id)?.time,
            set: text => M.setTime(this._data, t.id, text),
            active, onEnter: () => this._endEdit(true),
        }));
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
        l2.add_child(this._editBox({
            key: `tag:${t.id}`, name: 'ska-edit-tag', cls: 'ska-edit-tag', hint: '#tag', label: 'Tag', text: t.tag ? `#${t.tag}` : '',
            get: () => this._task(t.id)?.tag,
            set: text => M.setTag(this._data, t.id, text),
            active, onEnter: () => this._endEdit(),
        }));
        l2.add_child(new St.Widget({x_expand: true}));
        const del = this._chip('', 'user-trash-symbolic', false, 'ska-task-del', () => {
            const rec = M.deleteTask(this._data, t.id);
            if (!rec)
                return;
            this._discardEdits();
            this._exp = null;
            this._subEntry = null;
            this._mutated();
            this._render();
            this._showSnack('Task deleted', () => {
                M.restoreTask(this._data, rec);
                this._mutated();
            });
        });
        del.add_style_class_name('ska-chip-del');
        del.set_child(icon('user-trash-symbolic'));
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
            const src = new NoteEntry({style_class: 'ska-src', name: 'ska-note-src', x_expand: true, can_focus: true,
                accessible_name: 'Note text, Markdown'});
            const ct = src.clutter_text;
            ct.single_line_mode = false;
            ct.line_wrap = true;
            ct.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            ct.activatable = false;
            src.set_text(n.body);
            ct.connect('text-changed', () => {
                M.updateNote(this._data, n.id, src.get_text(), this._host.now());
                this._host.save(); // _mutated() listeyi yeniden kurar: kutu yok olur, imleç her tuşta sona atlar
                this._followCursor();
            });
            ct.connect('cursor-changed', () => this._followCursor());
            src.connect('destroy', () => {
                this._noteEntry = null;
                this._cursorPending = false;
            });
            this._noteEntry = src;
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

    // ---- boyutlandırma ----------------------------------------------------
    // Pencerenin liste dışı yüksekliği (başlık, giriş satırı, sekme şeridi, alt çubuk, tutamak bandı); geri al çubuğu için pay ayrılır.
    _chromeHeight(width) {
        let h = 0;
        for (const c of this.actor.get_children()) {
            if (c === this._scroll)
                continue;
            if (c === this._snackBox)
                h += SNACK_RESERVE;
            else if (c.visible)
                h += c.get_preferred_height(width)[1];
        }
        return h;
    }

    // Ayarlardaki boyutu pencereye uygular (genişlik, liste yüksekliği) ve menü hizasını günceller.
    // Uygulanan değer panel düğmesinin monitörünün çalışma alanına sığacak biçimde kırpılır; kayıtlı ayar değişmez.
    // light: yalnızca yeniden çizimde çağrılır; hiza değişmediyse yeniden konumlandırılmaz.
    applySize(light = false) {
        const s = this._settings;
        const work = this._host.workArea?.() ?? null;
        let eff = {sizeLeft: s.sizeLeft, sizeRight: s.sizeRight, listHeight: s.listHeight, listMin: null, listMax: null};
        if (work) {
            const w0 = fitToWorkArea(s, work, 0);
            const width = BASE_WIDTH + w0.sizeLeft + w0.sizeRight;
            eff = fitToWorkArea(s, work, this._chromeHeight(width));
        }
        const width = `width: ${BASE_WIDTH + eff.sizeLeft + eff.sizeRight}px;`;
        let list = null;
        if (eff.listHeight !== null)
            list = `min-height: ${eff.listHeight}px; max-height: ${eff.listHeight}px;`;
        else if (eff.listMax !== null)
            list = `min-height: ${eff.listMin}px; max-height: ${eff.listMax}px;`;
        if (width !== this._lastWidthStyle) {
            this._lastWidthStyle = width;
            this.actor.set_style(width);
        }
        if (list !== this._lastListStyle) {
            this._lastListStyle = list;
            this._scroll.set_style(list);
        }
        const key = `${eff.sizeLeft},${eff.sizeRight}`;
        if (!light || key !== this._lastAlign) {
            this._lastAlign = key;
            this._host.alignMenu?.(eff);
        }
    }

    _makeGrip(handle) {
        // Köşe işareti iki ince çubuktan çizilir (St, farklı kenar kalınlıklı kenarlığı çizmiyor); 10x10 işaret 20x14 alanın köşesinde.
        const grip = new St.Widget({style_class: `ska-grip ska-grip-${handle}`, name: `ska-grip-${handle}`, reactive: true,
            track_hover: true, layout_manager: new Clutter.BinLayout(), accessible_name: 'Resize'});
        const mark = new St.Widget({style_class: 'ska-grip-mark', layout_manager: new Clutter.BinLayout(),
            x_align: handle === 'l' ? Clutter.ActorAlign.START : Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.END});
        mark.add_child(new St.Widget({style_class: 'ska-grip-v', x_expand: true, y_expand: true,
            x_align: handle === 'l' ? Clutter.ActorAlign.START : Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.END}));
        mark.add_child(new St.Widget({style_class: 'ska-grip-h', x_expand: true, y_expand: true,
            x_align: handle === 'l' ? Clutter.ActorAlign.START : Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.END}));
        grip.add_child(mark);
        grip.connect('button-press-event', (_a, ev) => this._gripPress(handle, grip, ev));
        grip.connect('motion-event', (_a, ev) => this._gripMotion(ev));
        grip.connect('button-release-event', () => this._gripRelease());
        return grip;
    }

    _gripPress(handle, grip, ev) {
        if (ev.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        this._endDrag(false);
        const [x, y] = ev.get_coords();
        // Clutter 18'de tıklama sayısı yok: çift tıklamayı önceki basışın zamanı ve yerinden anlarız.
        const cs = Clutter.Settings.get_default();
        const prev = this._lastPress;
        if (prev && ev.get_time() - prev.time <= cs.double_click_time && Math.hypot(x - prev.x, y - prev.y) <= cs.double_click_distance) {
            this._lastPress = null;
            this._resetSize();
            return Clutter.EVENT_STOP;
        }
        this._lastPress = {time: ev.get_time(), x, y};
        const s = this._settings;
        // Başlangıç yüksekliği: liste alanının o anki gerçek yüksekliği.
        this._drag = {handle, x, y, moved: false, grab: global.stage.grab(grip),
            start: {sizeLeft: s.sizeLeft, sizeRight: s.sizeRight, listHeight: Math.round(this._scroll.height)}};
        return Clutter.EVENT_STOP;
    }

    _gripMotion(ev) {
        const d = this._drag;
        if (!d)
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = ev.get_coords();
        if (x === d.x && y === d.y && !d.moved)
            return Clutter.EVENT_STOP;
        d.moved = true;
        Object.assign(this._settings, dragSize(d.start, d.handle, x - d.x, y - d.y));
        this.applySize();
        return Clutter.EVENT_STOP;
    }

    _gripRelease() {
        if (!this._drag)
            return Clutter.EVENT_PROPAGATE;
        this._endDrag(true);
        return Clutter.EVENT_STOP;
    }

    // Yakalamayı bırakır; sürükleme gerçekten boyut değiştirdiyse düğme bırakılınca bir kez kaydeder.
    _endDrag(save) {
        const d = this._drag;
        if (!d)
            return;
        this._drag = null;
        d.grab?.dismiss();
        if (save && d.moved)
            this._host.save();
    }

    // Çift tıklama: genişlik 540, yükseklik otomatik.
    _resetSize() {
        Object.assign(this._settings, clampSize({sizeLeft: 0, sizeRight: 0, listHeight: null}));
        this.applySize();
        this._host.save();
    }

    // Sohbet sekmesini kapatır; kısa süre geri alınabilir.
    _closeChat(id) {
        const rec = this._host.session.closeChat(id);
        if (!rec)
            return;
        this._forceEnd = true;
        this._render();
        this._showSnack('Chat closed', () => this._host.session.undoClose(rec));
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
