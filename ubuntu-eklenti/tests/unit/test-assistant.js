import {test, eq, ok, run} from './harness.js';
import {ChatSession, StubBackend, StubVoice, StubSpeaker, GREETING, NOT_CONNECTED_REPLY, ERROR_REPLY, SUGGESTIONS}
    from '../../sidekick-ai@tekinaltun/lib/assistant.js';

class FakeBackend {
    available = true;
    sent = [];
    send(text) {
        this.sent.push(text);
        return new Promise((res, rej) => { this.res = res; this.rej = rej; });
    }
}
class FakeVoice {
    available = true;
    log = [];
    start(h) { this.h = h; this.log.push('start'); }
    stop() { this.log.push('stop'); this.h.onFinal(this.heard ?? ''); }
    cancel() { this.log.push('cancel'); }
}
class FakeSpeaker {
    available = true;
    log = [];
    speak(t, done) { this.log.push(`speak:${t}`); this.done = done; }
    stop() { this.log.push('stop'); }
}
const tick = () => Promise.resolve().then(() => {});
const mk = (over = {}) => new ChatSession({backend: new FakeBackend(), voice: new FakeVoice(), speaker: new FakeSpeaker(), ...over});
const stubs = () => new ChatSession({backend: new StubBackend(), voice: new StubVoice(), speaker: new StubSpeaker()});

test('taze sohbet: karşılama mesajı, öneriler görünür', () => {
    const s = mk();
    eq(s.messages, [{who: 'bot', text: GREETING}]);
    ok(s.fresh);
    eq(SUGGESTIONS.length, 3);
});

test('taslaklarla yazılı mesaj: kullanıcı balonu, sonra "bağlı değil" yanıtı, konuşma yok', async () => {
    const s = stubs();
    await s.send('Bugün ne var?');
    eq(s.messages.slice(1), [{who: 'me', text: 'Bugün ne var?', voice: false}, {who: 'bot', text: NOT_CONNECTED_REPLY}]);
    eq(NOT_CONNECTED_REPLY, 'The assistant is not connected yet. Replies will appear here once it is.');
    ok(!s.typing && !s.speaking && !s.fresh);
});

test('taslakla mikrofon: bağlı değil durumu, dinleme gönderilmez, iptal eder', () => {
    const s = stubs();
    s.startListening();
    eq(s.listening, {connected: false, heard: ''});
    s.finishListening();
    eq(s.listening, null);
    eq(s.messages.length, 1);
    s.startListening();
    s.cancelListening();
    eq(s.listening, null);
});

test('boş mesaj gönderilmez', async () => {
    const s = mk();
    await s.send('   ');
    eq(s.messages.length, 1);
});

test('gerçek arka uç: yazıyor göstergesi sonra yanıt', async () => {
    const s = mk();
    const p = s.send('Merhaba');
    ok(s.typing, 'yazıyor yok');
    eq(s.backend.sent, ['Merhaba']);
    s.backend.res('Selam');
    await p;
    ok(!s.typing);
    eq(s.messages.slice(1), [{who: 'me', text: 'Merhaba', voice: false}, {who: 'bot', text: 'Selam'}]);
    ok(!s.speaking, 'yazılı soruya sesli yanıt verilmemeli');
});

test('arka uç hatası: hata yanıtı, yazıyor kapanır', async () => {
    const s = mk();
    const p = s.send('x');
    s.backend.rej(new Error('boom'));
    await p;
    ok(!s.typing);
    eq(s.messages[2].text, ERROR_REPLY);
});

test('sesli soru: dinle, kısmi metin, bitir, sesli mesaj olarak gider, yanıt sesli okunur', async () => {
    const s = mk();
    let n = 0;
    s.onChange = () => n++;
    s.startListening();
    eq(s.listening, {connected: true, heard: ''});
    s.voice.h.onPartial('Okunmamış');
    eq(s.listening.heard, 'Okunmamış');
    s.voice.heard = 'Okunmamış mailleri özetle';
    s.finishListening();
    eq(s.listening, null);
    eq(s.messages[1], {who: 'me', text: 'Okunmamış mailleri özetle', voice: true});
    ok(s.typing);
    s.backend.res('2 mail var');
    await tick(); await tick();
    ok(s.speaking);
    eq(s.speaker.log, ['speak:2 mail var']);
    s.speaker.done();
    ok(!s.speaking);
    ok(n > 3);
});

test('sesli yanıt kapalıysa okunmaz', async () => {
    const s = mk({voiceReply: () => false});
    s.startListening();
    s.voice.heard = 'soru';
    s.finishListening();
    s.backend.res('yanıt');
    await tick(); await tick();
    ok(!s.speaking);
    eq(s.speaker.log, []);
});

test('Durdur okumayı keser; iptal hiçbir şey göndermez', async () => {
    const s = mk();
    s.startListening();
    s.voice.heard = 'soru';
    s.finishListening();
    s.backend.res('yanıt');
    await tick(); await tick();
    s.stopSpeaking();
    ok(!s.speaking);
    eq(s.speaker.log, ['speak:yanıt', 'stop']);
    const n = s.messages.length;
    s.startListening();
    s.cancelListening();
    eq(s.voice.log, ['start', 'stop', 'start', 'cancel']);
    eq(s.messages.length, n);
});

test('yeni sohbet: geçmiş temizlenir, bekleyen yanıt düşer, okuma ve dinleme durur', async () => {
    const s = mk();
    const p = s.send('a');
    s.newChat();
    s.backend.res('geç gelen');
    await p;
    eq(s.messages, [{who: 'bot', text: GREETING}]);
    ok(!s.typing && s.fresh);
    s.startListening();
    s.newChat();
    eq(s.listening, null);
    eq(s.voice.log.slice(-1), ['cancel']);
});

test('destroy: dinleme ve okuma durur, geri çağırma kalmaz', () => {
    const s = mk();
    s.onChange = () => {};
    s.startListening();
    s.destroy();
    eq(s.listening, null);
    eq(s.onChange, null);
});

run('assistant');
