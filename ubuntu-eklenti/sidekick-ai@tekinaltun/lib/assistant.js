// Asistan: üç küçük arayüz (sohbet arka ucu, ses girişi, sesli okuyucu) ve sohbet durumu.
// Arka uçlar sonraki adımda aynı arayüzle yazılır; burada yalnızca "bağlı değil" taslakları var.
//   backend: {available, send(text, {onText, context, history}) -> Promise<string | {text, stopped}>, stop(), destroy(), sessionId?}
//            hata: userMessage taşıyan nesne ya da herhangi bir hata (genel ERROR_REPLY)
//   voice:   {available, start({onPartial, onFinal}), stop() (bitir: onFinal gelir), cancel()}
//   speaker: {available, speak(text, onDone), stop()}
import {activeChat, addChat, addMessage, closeChat, emptyChats, findChat, hasUserMessage, restoreChat, selectChat, setSessionId} from './chats.js';
import {historyForContext} from './context.js';

export const GREETING = "Hi, I'm Sidekick AI. Type a message, or press the microphone and speak.";
export const NOT_CONNECTED_REPLY = 'The assistant is not connected yet. Replies will appear here once it is.';
export const ERROR_REPLY = 'No reply came back. Try again in a moment.';
export const SUGGESTIONS = ["What's on today?", 'What should I do first?', 'Help me write a short email'];

export class StubBackend {
    available = false;
    send() {
        return Promise.reject(new Error('bağlı değil'));
    }
}
export class StubVoice {
    available = false;
    start() {}
    stop() {}
    cancel() {}
}
export class StubSpeaker {
    available = false;
    speak() {}
    stop() {}
}

export const BUSY_REPLY = 'Two replies are still running. Try again in a moment.';
export const MAX_RUNNING = 2;

// Her sohbetin kendi arka ucu ve akışı var (çalışma zamanı durumu, kaydedilmez). Veri lib/chats.js biçimindedir.
//   backend: tüm sohbetlerin ortak arka ucu (sınama); yoksa backendFactory(chat) her sohbet için ilk gönderimde kurar.
//   onPersist: sohbet verisi kaydedilmesi gereken anlarda çağrılır (akış parçalarında çağrılmaz).
export class ChatSession {
    constructor({backend = null, backendFactory = null, voice, speaker, voiceReply = () => true, context = () => null,
        state = emptyChats(), onPersist = null, now = () => new Date(), maxRunning = MAX_RUNNING}) {
        this.backend = backend;
        this.backendFactory = backendFactory;
        this.context = context;
        this.voice = voice;
        this.speaker = speaker;
        this.voiceReply = voiceReply;
        this.state = state;
        this.onPersist = onPersist;
        this.onChange = null;
        this.onStream = null; // akan yanıtın yalnızca metni büyüdü
        this._now = now;
        this._max = maxRunning;
        this._rt = new Map(); // sohbet kimliği -> {backend, owns, pending, stream, unseen, dead}
        this.speaking = false;
        this.listening = null; // {connected, heard}
    }

    get chat() {
        return activeChat(this.state);
    }

    _rtFor(id) {
        let rt = this._rt.get(id);
        if (!rt) {
            rt = {backend: null, owns: false, pending: 0, stream: null, unseen: false, dead: false};
            this._rt.set(id, rt);
        }
        return rt;
    }

    _backendOf(rt, chat) {
        if (this.backend)
            return this.backend;
        if (!rt.backend) {
            rt.backend = this.backendFactory?.(chat) ?? new StubBackend();
            rt.owns = true;
        }
        return rt.backend;
    }

    _running() {
        let n = 0;
        for (const rt of this._rt.values())
            n += rt.pending > 0 ? 1 : 0;
        return n;
    }

    // Etkin sohbetin görünümü: karşılama balonu, kayıtlı mesajlar, akan yanıt.
    get messages() {
        const out = [{who: 'bot', text: GREETING}];
        for (const m of this.chat.messages) {
            if (m.role === 'user')
                out.push({who: 'me', text: m.text, voice: !!m.voice});
            else
                out.push(m.error ? {who: 'bot', text: m.text, error: true} : {who: 'bot', text: m.text});
        }
        const st = this._rt.get(this.state.activeId)?.stream;
        if (st)
            out.push(st);
        return out;
    }

    // Sekme şeridi: [{id, title, active, busy, unseen}]
    get tabs() {
        return this.state.chats.map(c => {
            const rt = this._rt.get(c.id);
            return {id: c.id, title: c.title, active: c.id === this.state.activeId, busy: (rt?.pending ?? 0) > 0, unseen: !!rt?.unseen};
        });
    }

    // Etkin sohbette yanıt sürüyor (ilk metin gelene dek "yazıyor" göstergesi görünür).
    get replying() {
        return (this._rt.get(this.state.activeId)?.pending ?? 0) > 0;
    }

    get typing() {
        const rt = this._rt.get(this.state.activeId);
        return (rt?.pending ?? 0) > 0 && !rt.stream;
    }

    // Taze sohbet: öneri düğmeleri görünür.
    get fresh() {
        return this.messages.length < 2 && !this.typing;
    }

    _emit() {
        this.onChange?.();
    }

    _persist() {
        this.onPersist?.();
    }

    _add(chat, msg) {
        addMessage(this.state, chat.id, msg, this._now());
    }

    _onText(id, rt, chunk) {
        if (rt.dead || !chunk)
            return;
        const active = id === this.state.activeId;
        if (!rt.stream) {
            rt.stream = {who: 'bot', text: chunk, streaming: true};
            if (active)
                this._emit();
            return;
        }
        rt.stream.text += chunk;
        if (!active)
            return;
        if (this.onStream)
            this.onStream();
        else
            this._emit();
    }

    // Etkin sohbetin sürmekte olan yanıtını durdurur; o ana dek gelen metin kalır.
    stop() {
        const rt = this._rt.get(this.state.activeId);
        if (rt?.pending > 0)
            this._backendOf(rt, this.chat).stop?.();
    }

    async send(text, spoken = false) {
        text = String(text ?? '').trim();
        const chat = this.chat;
        const rt = this._rtFor(chat.id);
        if (!text || rt.pending > 0)
            return;
        this._stopSpeak();
        const history = historyForContext(chat.messages);
        this._add(chat, {role: 'user', text, voice: spoken});
        this._persist();
        const backend = this._backendOf(rt, chat);
        if (!backend.available) {
            this._add(chat, {role: 'assistant', text: backend.unavailableReply ?? NOT_CONNECTED_REPLY});
            this._persist();
            this._emit();
            return;
        }
        if (this._running() >= this._max) {
            this._add(chat, {role: 'assistant', text: BUSY_REPLY, error: true});
            this._persist();
            this._emit();
            return;
        }
        rt.pending++;
        this._emit();
        let reply;
        let error = false;
        let stopped = false;
        try {
            const r = await backend.send(text, {onText: c => this._onText(chat.id, rt, c), context: this.context(), history});
            reply = typeof r === 'string' ? r : String(r?.text ?? '');
            stopped = typeof r === 'object' && !!r?.stopped;
        } catch (e) {
            reply = typeof e?.userMessage === 'string' ? e.userMessage : ERROR_REPLY;
            error = true;
        }
        if (rt.dead)
            return; // sohbet kapatıldı ya da oturum yok edildi
        rt.pending--;
        const streamed = rt.stream;
        rt.stream = null;
        if (rt.owns && typeof backend.sessionId === 'string')
            setSessionId(this.state, chat.id, backend.sessionId);
        if (error) {
            if (streamed?.text)
                this._add(chat, {role: 'assistant', text: streamed.text});
            this._add(chat, {role: 'assistant', text: reply, error: true});
        } else {
            const body = reply || streamed?.text || '';
            if (body || !stopped)
                this._add(chat, {role: 'assistant', text: body, stopped});
        }
        const active = chat.id === this.state.activeId;
        rt.unseen = !active;
        this._persist();
        if (!error && !stopped && spoken && active && this.voiceReply() && this.speaker.available) {
            const body = reply || streamed?.text || '';
            this.speaking = true;
            this.speaker.speak(body, () => {
                if (!rt.dead && this.speaking) {
                    this.speaking = false;
                    this._emit();
                }
            });
        }
        this._emit();
    }

    // Etkin sohbet boşsa (kullanıcı mesajı yok) yeni açmaz ve false döner; değilse yeni boş sohbet açar, true döner.
    newChat() {
        this._cancelListen();
        this._stopSpeak();
        if (!hasUserMessage(this.chat)) {
            this._emit();
            return false;
        }
        addChat(this.state, this._now());
        this._persist();
        this._emit();
        return true;
    }

    selectChat(id) {
        if (id === this.state.activeId || !findChat(this.state, id))
            return false;
        this._cancelListen();
        this._stopSpeak();
        selectChat(this.state, id);
        const rt = this._rt.get(id);
        if (rt)
            rt.unseen = false;
        this._persist();
        this._emit();
        return true;
    }

    // Sohbetin akan yanıtını durdurur ve sohbeti kaldırır. Geri alma kaydı döner (undoClose'a verilir).
    closeChat(id = this.state.activeId) {
        if (!findChat(this.state, id))
            return null;
        const rt = this._rt.get(id);
        if (rt) {
            rt.dead = true;
            this._rt.delete(id);
            if (rt.owns)
                rt.backend?.destroy?.();
            else if (rt.pending > 0)
                this.backend?.stop?.();
        }
        if (id === this.state.activeId) {
            this._cancelListen();
            this._stopSpeak();
        }
        const rec = closeChat(this.state, id, this._now());
        this._persist();
        this._emit();
        return rec;
    }

    undoClose(rec) {
        if (!rec)
            return;
        restoreChat(this.state, rec);
        this._persist();
        this._emit();
    }

    _stopSpeak() {
        if (!this.speaking)
            return;
        this.speaking = false;
        this.speaker.stop();
    }

    stopSpeaking() {
        if (this.speaking) {
            this._stopSpeak();
            this._emit();
        }
    }

    startListening() {
        if (this.listening)
            return;
        this._stopSpeak();
        if (!this.voice.available) {
            this.listening = {connected: false, heard: ''};
            this._emit();
            return;
        }
        this.listening = {connected: true, heard: ''};
        this.voice.start({
            onPartial: t => {
                if (this.listening) {
                    this.listening.heard = String(t ?? '');
                    this._emit();
                }
            },
            onFinal: t => this._final(t),
        });
        this._emit();
    }

    _final(t) {
        if (!this.listening)
            return;
        const text = String(t || this.listening.heard || '').trim();
        this.listening = null;
        this._emit();
        if (text)
            this.send(text, true);
    }

    // "Bitir ve gönder". Bağlı ses girişi stop() sonrası onFinal çağırır.
    finishListening() {
        if (!this.listening)
            return;
        if (!this.listening.connected)
            this.cancelListening();
        else
            this.voice.stop();
    }

    _cancelListen() {
        if (!this.listening)
            return false;
        if (this.listening.connected)
            this.voice.cancel();
        this.listening = null;
        return true;
    }

    cancelListening() {
        if (this._cancelListen())
            this._emit();
    }

    destroy() {
        this.onChange = null;
        this.onStream = null;
        for (const rt of this._rt.values()) {
            rt.dead = true;
            if (rt.owns)
                rt.backend?.destroy?.();
        }
        this._rt.clear();
        this.backend?.destroy?.();
        this._cancelListen();
        this._stopSpeak();
    }
}
