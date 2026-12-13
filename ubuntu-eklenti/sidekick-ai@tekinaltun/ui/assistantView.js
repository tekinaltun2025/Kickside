// Asistan sekmesi: sohbet balonları, öneriler, alt çubuk (yazı kutusu / dinleme çubuğu).
// Durum ve davranış lib/assistant.js'deki ChatSession'dadır; burası yalnızca çizer.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {SUGGESTIONS} from '../lib/assistant.js';
import {icon, iconButton, wrapLabel} from './widgets.js';

const WAVE_BARS = 7;

export class AssistantView {
    // host: {voiceReply(), setVoiceReply(v), scrollEnd()}
    constructor(session, host) {
        this._session = session;
        this._host = host;

        this.bar = new St.BoxLayout({vertical: true, name: 'ska-asst-bar', visible: false});

        // Yazı kutusu satırı: bir kez kurulur, metni yeniden çizimlerde korunur.
        this._composer = new St.BoxLayout({style_class: 'ska-asst', name: 'ska-asst'});
        this.entry = new St.Entry({style_class: 'ska-entry', name: 'ska-chat-entry', hint_text: 'Message the assistant',
            x_expand: true, can_focus: true, accessible_name: 'Message to the assistant'});
        this._send = new St.Button({style_class: 'ska-send', name: 'ska-send', can_focus: true, visible: false,
            child: icon('go-up-symbolic'), accessible_name: 'Send', y_align: Clutter.ActorAlign.CENTER});
        this._mic = new St.Button({style_class: 'ska-mic', name: 'ska-mic', can_focus: true,
            child: icon('audio-input-microphone-symbolic'), accessible_name: 'Ask by voice', y_align: Clutter.ActorAlign.CENTER});
        this._composer.add_child(this.entry);
        this._composer.add_child(this._send);
        this._composer.add_child(this._mic);
        const ct = this.entry.clutter_text;
        ct.connect('activate', () => this._submit());
        ct.connect('text-changed', () => {
            this._send.visible = this.entry.get_text().trim() !== '';
        });
        ct.connect('key-focus-in', () => this._composer.add_style_class_name('ska-add-focus'));
        ct.connect('key-focus-out', () => this._composer.remove_style_class_name('ska-add-focus'));
        this._send.connect('clicked', () => this._submit());
        this._mic.connect('clicked', () => this._session.startListening());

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

    _submit() {
        const text = this.entry.get_text().trim();
        if (!text)
            return;
        this.entry.set_text('');
        this._session.send(text, false);
    }

    // Alt çubuğu oturum durumuna göre günceller.
    updateBar() {
        const l = this._session.listening;
        this._composer.visible = !l;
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

    // Sohbet alanını verilen listeye çizer.
    fill(list) {
        const s = this._session;
        const voiceReply = this._host.voiceReply();

        const sub = new St.BoxLayout({style_class: 'ska-sub', name: 'ska-sub', x_expand: true});
        sub.add_child(new St.Label({text: voiceReply ? 'Spoken replies to voice questions' : 'Text replies only',
            name: 'ska-vreply-label', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        const vr = iconButton('audio-volume-high-symbolic', 'ska-vreply', 'Voice replies',
            () => this._host.setVoiceReply(!voiceReply));
        vr.checked = voiceReply;
        sub.add_child(vr);
        sub.add_child(iconButton('list-add-symbolic', 'ska-newchat', 'New chat', () => s.newChat()));
        list.add_child(sub);

        const chat = new St.BoxLayout({vertical: true, style_class: 'ska-chat', name: 'ska-chat', x_expand: true});
        s.messages.forEach((m, i) => chat.add_child(this._bubble(m, i)));
        if (s.typing)
            chat.add_child(this._typing());
        if (s.speaking)
            chat.add_child(this._speakRow());
        list.add_child(chat);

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
        this._host.scrollEnd();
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
        box.add_child(wrapLabel(new St.Label({text: m.text, x_expand: true})));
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
        this._setWave(false);
    }
}
