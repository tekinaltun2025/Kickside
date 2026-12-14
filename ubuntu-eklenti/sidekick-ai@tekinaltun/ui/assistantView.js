// Asistan sekmesi: sohbet sekmeleri şeridi, sohbet balonları, öneriler, alt çubuk (yazı kutusu / dinleme çubuğu).
// Durum ve davranış lib/assistant.js'deki ChatSession'dadır; burası yalnızca çizer.
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {SUGGESTIONS} from '../lib/assistant.js';
import {icon, iconButton, wrapLabel} from './widgets.js';

const WAVE_BARS = 7;
const TEXT_MAX = 396; // balon yazı genişliği tavanı (balon 420 - kenar boşlukları)

export class AssistantView {
    // host: {voiceReply(), setVoiceReply(v), rerender(), closeChat(id)}
    constructor(session, host) {
        this._session = session;
        this._host = host;

        this.bar = new St.BoxLayout({vertical: true, name: 'ska-asst-bar', visible: false});

        // Üst satır (kaydırma alanının dışında): solda kayan sohbet sekmeleri, sağda sabit + ve sesli yanıt düğmeleri.
        this.top = new St.BoxLayout({style_class: 'ska-ctop', name: 'ska-ctop', visible: false});
        this._tabsScroll = new St.ScrollView({style_class: 'ska-ctabs-scroll', name: 'ska-ctabs-scroll', x_expand: true,
            overlay_scrollbars: true, hscrollbar_policy: St.PolicyType.EXTERNAL, vscrollbar_policy: St.PolicyType.NEVER});
        this._tabsBox = new St.BoxLayout({style_class: 'ska-ctabs', name: 'ska-ctabs'});
        this._tabsScroll.set_child(this._tabsBox);
        this._tabsScroll.connect('scroll-event', (_a, ev) => this._wheel(ev));
        this._tabsScroll.hadjustment.connect('changed', () => this._settleTabs());
        this._newBtn = iconButton('list-add-symbolic', 'ska-chat-new', 'New chat', () => this._newChat());
        this._vr = iconButton('audio-volume-high-symbolic', 'ska-vreply', 'Spoken replies to voice questions',
            () => this._host.setVoiceReply(!this._host.voiceReply()));
        this.top.add_child(this._tabsScroll);
        this.top.add_child(this._newBtn);
        this.top.add_child(this._vr);
        this._tabKey = '';
        this._toFit = [];
        this._wantReveal = false;
        this._revealBtn = null;
        this._keepScroll = null;

        // Yazı kutusu satırı: bir kez kurulur, metni yeniden çizimlerde korunur.
        this._composer = new St.BoxLayout({style_class: 'ska-asst', name: 'ska-asst'});
        this.entry = new St.Entry({style_class: 'ska-entry', name: 'ska-chat-entry', hint_text: 'Message the assistant',
            x_expand: true, can_focus: true, accessible_name: 'Message to the assistant'});
        this._send = new St.Button({style_class: 'ska-send', name: 'ska-send', can_focus: true, visible: false,
            child: icon('go-up-symbolic'), accessible_name: 'Send', y_align: Clutter.ActorAlign.CENTER});
        this._mic = new St.Button({style_class: 'ska-mic', name: 'ska-mic', can_focus: true,
            child: icon('audio-input-microphone-symbolic'), accessible_name: 'Ask by voice', y_align: Clutter.ActorAlign.CENTER});
        this._stop = new St.Button({style_class: 'ska-send ska-stop', name: 'ska-stop', can_focus: true, visible: false,
            child: icon('media-playback-stop-symbolic'), accessible_name: 'Stop', y_align: Clutter.ActorAlign.CENTER});
        this._composer.add_child(this.entry);
        this._composer.add_child(this._send);
        this._composer.add_child(this._mic);
        this._composer.add_child(this._stop);
        const ct = this.entry.clutter_text;
        ct.connect('activate', () => this._submit());
        ct.connect('text-changed', () => this._syncComposer());
        ct.connect('key-focus-in', () => this._composer.add_style_class_name('ska-add-focus'));
        ct.connect('key-focus-out', () => this._composer.remove_style_class_name('ska-add-focus'));
        this._send.connect('clicked', () => this._submit());
        this._mic.connect('clicked', () => this._session.startListening());
        this._stop.connect('clicked', () => this._session.stop());

        // Dinleme çubuğu
        this._listen = new St.BoxLayout({style_class: 'ska-listen', name: 'ska-listen', visible: false});
        this._wave = new St.BoxLayout({style_class: 'ska-wave', name: 'ska-wave', y_align: Clutter.ActorAlign.CENTER});
        this._bars = [];
        for (let i = 0; i < WAVE_BARS; i++) {
            const b = new St.Widget({style_class: 'ska-wave-bar'});
            b.set_pivot_point(0.5, 0.5);
            b.scale_y = 0.25;
            this._bars.push(b);
            this._wave.add_child(b);
        }
        this._heard = new St.Label({name: 'ska-heard', style_class: 'ska-heard', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        wrapLabel(this._heard);
        this._lCancel = iconButton('window-close-symbolic', 'ska-lcancel', 'Cancel', () => this._session.cancelListening());
        this._lDone = iconButton('object-select-symbolic', 'ska-ldone', 'Finish and send', () => this._session.finishListening());
        this._listen.add_child(this._wave);
        this._listen.add_child(this._heard);
        this._listen.add_child(this._lCancel);
        this._listen.add_child(this._lDone);

        this.bar.add_child(this._composer);
        this.bar.add_child(this._listen);
        this._waving = false;
    }

    // Yanıt sürerken gönder/mikrofon yerine Durdur görünür.
    _syncComposer() {
        const replying = this._session.replying;
        this._stop.visible = replying;
        this._mic.visible = !replying;
        this._send.visible = !replying && this.entry.get_text().trim() !== '';
    }

    _submit() {
        const text = this.entry.get_text().trim();
        if (!text || this._session.replying)
            return;
        this.entry.set_text('');
        this._session.send(text, false);
    }

    // + : etkin sohbet boşsa yalnızca giriş kutusuna odaklanır, değilse yeni boş sohbet açar.
    _newChat() {
        this._session.newChat();
        this.entry.grab_key_focus();
    }

    // Tekerlek (dikey) sekme şeridini yatay kaydırır.
    _wheel(ev) {
        const adj = this._tabsScroll.hadjustment;
        const step = 60;
        switch (ev.get_scroll_direction()) {
        case Clutter.ScrollDirection.UP:
        case Clutter.ScrollDirection.LEFT:
            adj.value = Math.max(adj.lower, adj.value - step);
            return Clutter.EVENT_STOP;
        case Clutter.ScrollDirection.DOWN:
        case Clutter.ScrollDirection.RIGHT:
            adj.value = Math.min(adj.upper - adj.page_size, adj.value + step);
            return Clutter.EVENT_STOP;
        default:
            return Clutter.EVENT_PROPAGATE;
        }
    }

    // Yerleşim bittikten sonra: yeniden kurulan şeridin kaydırması korunur; yeni/etkin sekme görünür alana kaydırılır.
    _settleTabs() {
        const adj = this._tabsScroll.hadjustment;
        const b = this._revealBtn;
        if (b) {
            const box = b.get_allocation_box();
            if (box.x2 <= box.x1)
                return;
            let target = adj.value;
            if (box.x1 < adj.value)
                target = box.x1;
            else if (box.x2 > adj.value + adj.page_size)
                target = box.x2 - adj.page_size;
            adj.value = target;
            // Yerleşim henüz bitmediyse (üst sınır eski) değer kısıtlanır: bir sonraki 'changed'de yeniden denenir.
            if (Math.abs(adj.value - target) <= 1) {
                this._revealBtn = null;
                this._wantReveal = false;
                this._keepScroll = null;
            }
        } else if (this._keepScroll !== null && adj.upper > adj.page_size) {
            adj.value = Math.min(this._keepScroll, adj.upper - adj.page_size);
            this._keepScroll = null;
        }
    }

    _tab(t) {
        const b = new St.Button({style_class: `ska-ctab${t.active ? ' ska-ctab-on' : ''}`, name: `ska-chat-tab-${t.id}`,
            can_focus: true, accessible_name: t.title, y_align: Clutter.ActorAlign.CENTER});
        const box = new St.BoxLayout({style_class: 'ska-ctab-box'});
        const title = new St.Label({text: t.title, y_align: Clutter.ActorAlign.CENTER});
        title.clutter_text.ellipsize = Pango.EllipsizeMode.NONE; // sekme daralmasın: şerit kayar
        box.add_child(title);
        if (!t.active && (t.busy || t.unseen))
            box.add_child(new St.Widget({style_class: 'ska-ctab-dot', name: `ska-chat-dot-${t.id}`, y_align: Clutter.ActorAlign.CENTER}));
        if (t.active) {
            const x = new St.Button({style_class: 'ska-ctab-x', name: `ska-chat-close-${t.id}`, can_focus: true,
                child: icon('window-close-symbolic', 'ska-ic-xs'), accessible_name: 'Close chat', y_align: Clutter.ActorAlign.CENTER});
            x.connect('clicked', () => this._host.closeChat(t.id));
            box.add_child(x);
        }
        b.set_child(box);
        b.connect('clicked', () => this._session.selectChat(t.id));
        return b;
    }

    _renderTabs() {
        const tabs = this._session.tabs;
        const adj = this._tabsScroll.hadjustment;
        this._keepScroll = adj.value;
        this._tabsBox.destroy_all_children();
        this._revealBtn = null;
        const active = tabs.find(t => t.active);
        const key = `${active?.id}|${tabs.length}|${active?.title}`;
        if (key !== this._tabKey)
            this._wantReveal = true; // yerleşim bitip kaydırma yapılana dek (araya yeniden çizim girse de) korunur
        this._tabKey = key;
        for (const t of tabs) {
            const b = this._tab(t);
            this._tabsBox.add_child(b);
            if (t.active && this._wantReveal) {
                this._revealBtn = b;
                b.connect('notify::allocation', () => this._settleTabs());
            }
        }
        this._vr.checked = this._host.voiceReply();
    }

    // Alt çubuğu oturum durumuna göre günceller.
    updateBar() {
        const l = this._session.listening;
        this._composer.visible = !l;
        this._syncComposer();
        this._listen.visible = !!l;
        this._lDone.visible = !!l?.connected;
        this._wave.visible = !!l?.connected;
        this._heard.text = !l ? '' : !l.connected ? 'Voice input is not connected yet' : l.heard || 'Listening';
        this._setWave(!!l?.connected);
    }

    _setWave(on) {
        if (on === this._waving)
            return;
        this._waving = on;
        this._bars.forEach((b, i) => {
            b.remove_all_transitions();
            b.scale_y = 0.25;
            if (on) {
                b.ease({scale_y: 1, duration: 520, delay: (i * 83) % 400, mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD,
                    autoReverse: true, repeatCount: -1});
            }
        });
    }

    // Akan yanıt büyüdü: tüm listeyi yeniden kurmadan balon metnini günceller.
    streamUpdate() {
        const l = this._streamLabel;
        const m = this._session.messages.at(-1);
        if (l && m?.streaming) {
            l.text = m.text;
            this._fitLabel(l);
        } else
            this._host.rerender();
    }

    // Sohbet alanını verilen listeye çizer.
    fill(list) {
        this._streamLabel = null;
        const s = this._session;
        const voiceReply = this._host.voiceReply();

        this._renderTabs();

        this._toFit = [];
        const chat = new St.BoxLayout({vertical: true, style_class: 'ska-chat', name: 'ska-chat', x_expand: true});
        s.messages.forEach((m, i) => chat.add_child(this._bubble(m, i)));
        if (s.typing)
            chat.add_child(this._typing());
        if (s.speaking)
            chat.add_child(this._speakRow());
        list.add_child(chat);
        for (const [l, v] of this._toFit)
            this._fitLabel(l, v);
        this._toFit = [];

        if (s.fresh) {
            // Düz kutu satırları: FlowLayout yan yana dizmiyor; öneri metinleri sabit olduğundan ikişerli satır yeterli.
            const sugs = new St.BoxLayout({vertical: true, style_class: 'ska-sugs', name: 'ska-sugs', x_expand: true});
            let row = null;
            SUGGESTIONS.forEach((t, i) => {
                if (i % 2 === 0) {
                    row = new St.BoxLayout({style_class: 'ska-sug-row'});
                    sugs.add_child(row);
                }
                const b = new St.Button({label: t, style_class: 'ska-chip', name: `ska-sug-${i}`, can_focus: true});
                b.connect('clicked', () => s.send(t, false));
                row.add_child(b);
            });
            list.add_child(sugs);
        }
        this.updateBar();
    }

    // Uzun metin tavan genişliğe sabitlenir: yükseklik o genişliğe göre hesaplanır (aksi halde tek satır sanılır, alt satırlar kırpılır).
    _fitLabel(label, voice = false) {
        label.set_width(-1);
        label.set_height(-1);
        const ct = label.clutter_text;
        const [, nat] = ct.get_preferred_width(-1);
        const max = TEXT_MAX - (voice ? 19 : 0);
        if (nat > max) {
            label.set_width(max);
            label.set_height(ct.get_preferred_height(max)[1]);
        }
    }

    _bubble(m, i) {
        const me = m.who === 'me';
        const box = new St.BoxLayout({style_class: `ska-msg ${me ? 'ska-me' : 'ska-bot'}`, name: `ska-msg-${i}`,
            x_align: me ? Clutter.ActorAlign.END : Clutter.ActorAlign.START});
        if (m.voice) {
            const mic = icon('audio-input-microphone-symbolic', 'ska-ic-s');
            mic.name = 'ska-msg-mic';
            box.add_child(mic);
        }
        const label = wrapLabel(new St.Label({text: m.text, x_expand: true}));
        this._toFit.push([label, !!m.voice]); // yazı tipi ölçüleri için sahneye eklendikten sonra sığdırılır
        if (m.error)
            box.add_style_class_name('ska-err');
        if (m.streaming)
            this._streamLabel = label;
        box.add_child(label);
        return box;
    }

    _typing() {
        const box = new St.BoxLayout({style_class: 'ska-msg ska-bot ska-typing', name: 'ska-typing', x_align: Clutter.ActorAlign.START,
            accessible_name: 'Assistant is typing'});
        for (let i = 0; i < 3; i++) {
            const d = new St.Widget({style_class: 'ska-tdot', y_align: Clutter.ActorAlign.CENTER});
            d.opacity = 90;
            box.add_child(d);
            d.ease({opacity: 255, duration: 450, delay: i * 150, mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD,
                autoReverse: true, repeatCount: -1});
        }
        return box;
    }

    _speakRow() {
        const row = new St.BoxLayout({style_class: 'ska-speak', name: 'ska-speak', x_align: Clutter.ActorAlign.START});
        row.add_child(icon('audio-volume-high-symbolic', 'ska-ic-s'));
        row.add_child(new St.Label({text: 'Reading aloud', y_align: Clutter.ActorAlign.CENTER}));
        const stop = new St.Button({label: 'Stop', style_class: 'ska-speak-btn', name: 'ska-stopspeak', can_focus: true});
        stop.connect('clicked', () => this._session.stopSpeaking());
        row.add_child(stop);
        return row;
    }

    destroy() {
        this._streamLabel = null;
        this._revealBtn = null;
        this._setWave(false);
    }
}
