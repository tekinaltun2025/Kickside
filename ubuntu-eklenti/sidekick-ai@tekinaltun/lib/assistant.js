// Asistan: üç küçük arayüz (sohbet arka ucu, ses girişi, sesli okuyucu) ve sohbet durumu.
// Arka uçlar sonraki adımda aynı arayüzle yazılır; burada yalnızca "bağlı değil" taslakları var.
//   backend: {available, send(text) -> Promise<string>}
//   voice:   {available, start({onPartial, onFinal}), stop() (bitir: onFinal gelir), cancel()}
//   speaker: {available, speak(text, onDone), stop()}
export const GREETING = "Hi, I'm Sidekick AI. Type a message, or press the microphone and speak.";
export const NOT_CONNECTED_REPLY = 'The assistant is not connected yet. Replies will appear here once it is.';
export const ERROR_REPLY = 'No reply came back. Try again in a moment.';
export const SUGGESTIONS = ["What's on today?", 'Summarize unread mail', 'Add a report task for 16:00'];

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

export class ChatSession {
    constructor({backend, voice, speaker, voiceReply = () => true}) {
        this.backend = backend;
        this.voice = voice;
        this.speaker = speaker;
        this.voiceReply = voiceReply;
        this.onChange = null;
        this._gen = 0;
        this._reset();
    }

    _reset() {
        this.messages = [{who: 'bot', text: GREETING}];
        this._pending = 0;
        this.speaking = false;
        this.listening = null; // {connected, heard}
    }

    get typing() {
        return this._pending > 0;
    }

    // Taze sohbet: öneri düğmeleri görünür.
    get fresh() {
        return this.messages.length < 2 && !this.typing;
    }

    _emit() {
        this.onChange?.();
    }

    async send(text, spoken = false) {
        text = String(text ?? '').trim();
        if (!text)
            return;
        this._stopSpeak();
        this.messages.push({who: 'me', text, voice: spoken});
        if (!this.backend.available) {
            this.messages.push({who: 'bot', text: NOT_CONNECTED_REPLY});
            this._emit();
            return;
        }
        const gen = this._gen;
        this._pending++;
        this._emit();
        let reply;
        try {
            reply = String(await this.backend.send(text));
        } catch (_e) {
            reply = ERROR_REPLY;
        }
        if (gen !== this._gen)
            return;
        this._pending--;
        this.messages.push({who: 'bot', text: reply});
        if (spoken && this.voiceReply() && this.speaker.available) {
            this.speaking = true;
            this.speaker.speak(reply, () => {
                if (gen === this._gen && this.speaking) {
                    this.speaking = false;
                    this._emit();
                }
            });
        }
        this._emit();
    }

    newChat() {
        this._gen++;
        this._cancelListen();
        this._stopSpeak();
        this._reset();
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
        this._gen++;
        this.onChange = null;
        this._cancelListen();
        this._stopSpeak();
    }
}
