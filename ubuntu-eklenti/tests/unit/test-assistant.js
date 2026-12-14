import {test, eq, ok, run} from './harness.js';
import {ChatSession, StubBackend, StubVoice, StubSpeaker, GREETING, NOT_CONNECTED_REPLY, ERROR_REPLY, SUGGESTIONS, BUSY_REPLY}
    from '../../sidekick-ai@tekinaltun/lib/assistant.js';
import {activeChat} from '../../sidekick-ai@tekinaltun/lib/chats.js';

class FakeBackend {
    available = true;
    sent = [];
    log = [];
    send(text, opts) {
        this.sent.push(text);
        this.opts = opts;
        return new Promise((res, rej) => { this.res = res; this.rej = rej; });
    }
    stop() { this.log.push('stop'); }
    reset() { this.log.push('reset'); }
    destroy() { this.log.push('destroy'); }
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

test('yeni sohbet: boş sohbette açmaz (false), doluysa yeni boş sekme açar; dinleme ve okuma durur', async () => {
    const s = mk();
    eq(s.newChat(), false);
    eq(s.state.chats.length, 1);
    const p = s.send('a');
    s.backend.res('cevap');
    await p;
    s.startListening();
    eq(s.newChat(), true);
    eq(s.listening, null);
    eq(s.voice.log.slice(-1), ['cancel']);
    eq(s.state.chats.length, 2);
    eq(s.messages, [{who: 'bot', text: GREETING}]);
    ok(!s.typing && s.fresh);
    eq(s.newChat(), false, 'yeni boş sohbet varken yenisi açılmaz');
    eq(s.state.chats.length, 2);
});

test('destroy: dinleme ve okuma durur, geri çağırma kalmaz', () => {
    const s = mk();
    s.onChange = () => {};
    s.startListening();
    s.destroy();
    eq(s.listening, null);
    eq(s.onChange, null);
});

test('öneri düğmeleri güncel', () => {
    eq(SUGGESTIONS, ["What's on today?", 'What should I do first?', 'Help me write a short email']);
});

test('akış: yazıyor ilk metne dek, balon büyür, sonuç metni kesinleşir', async () => {
    const s = mk({context: () => ({now: 'x'})});
    let changes = 0, streams = 0;
    s.onChange = () => changes++;
    s.onStream = () => streams++;
    const p = s.send('q');
    eq(s.backend.opts.context, {now: 'x'});
    ok(s.typing && s.replying);
    s.backend.opts.onText('Hel');
    ok(!s.typing && s.replying, 'ilk metinden sonra gösterge kalkmalı');
    eq(s.messages[2], {who: 'bot', text: 'Hel', streaming: true});
    const c0 = changes;
    s.backend.opts.onText('lo');
    eq([s.messages[2].text, streams, changes], ['Hello', 1, c0]);
    s.backend.res({text: 'Hello!', stopped: false});
    await p;
    eq(s.messages.slice(2), [{who: 'bot', text: 'Hello!'}]);
    ok(!s.replying && !s.typing);
});

test('yanıt sürerken yeni gönderim yok sayılır; Durdur arka uca gider, kısmi metin kalır', async () => {
    const s = mk();
    const p = s.send('q');
    await s.send('ikinci');
    eq(s.backend.sent, ['q']);
    s.stop();
    eq(s.backend.log, ['stop']);
    s.backend.opts.onText('yarım');
    s.backend.res({text: 'yarım', stopped: true});
    await p;
    eq(s.messages.slice(2), [{who: 'bot', text: 'yarım'}]);
    s.stop();
    eq(s.backend.log, ['stop'], 'yanıt yokken durdur çağrılmaz');
});

test('durdurulmuş ve boş yanıt balon eklemez; durdurulan sesli yanıt okunmaz', async () => {
    const s = mk();
    const p = s.send('q');
    s.backend.res({text: '', stopped: true});
    await p;
    eq(s.messages.length, 2);
    s.startListening();
    s.voice.heard = 'soru';
    s.finishListening();
    s.backend.opts.onText('kısmi');
    s.backend.res({text: 'kısmi', stopped: true});
    await tick(); await tick();
    ok(!s.speaking);
});

test('hata: userMessage ile hata balonu, kullanıcı mesajı kalır, tekrar gönderilebilir', async () => {
    const s = mk();
    const p = s.send('q');
    s.backend.opts.onText('kısmi');
    const e = new Error('x');
    e.userMessage = 'Claude could not answer. Try again.';
    s.backend.rej(e);
    await p;
    ok(!s.replying);
    eq(s.messages[1], {who: 'me', text: 'q', voice: false});
    eq(s.messages.at(-1), {who: 'bot', text: 'Claude could not answer. Try again.', error: true});
    const p2 = s.send('q');
    eq(s.backend.sent, ['q', 'q']);
    s.backend.res('tamam');
    await p2;
    eq(s.messages.at(-1), {who: 'bot', text: 'tamam'});
});

// ---- çok sohbetli oturum ---------------------------------------------------
class PerChat {
    constructor() { this.made = []; }
    factory = chat => {
        const b = new FakeBackend();
        b.chatId = chat.id;
        b.initialSession = chat.sessionId;
        this.made.push(b);
        return b;
    };
}
const mkMulti = (over = {}) => {
    const pc = new PerChat();
    const persists = [];
    const s = new ChatSession({backendFactory: pc.factory, voice: new FakeVoice(), speaker: new FakeSpeaker(), onPersist: () => persists.push(1), ...over});
    return {s, pc, persists};
};
const ids = s => s.state.chats.map(c => c.id);

test('çok sohbet: her sohbetin arka ucu ilk gönderimde tembel kurulur; sohbetler ayrı mesaj tutar', async () => {
    const {s, pc} = mkMulti();
    eq(pc.made.length, 0);
    const p1 = s.send('birinci');
    eq(pc.made.length, 1);
    pc.made[0].res('yanıt bir');
    await p1;
    s.newChat();
    const p2 = s.send('ikinci');
    eq(pc.made.length, 2);
    ok(pc.made[0] !== pc.made[1]);
    pc.made[1].res('yanıt iki');
    await p2;
    eq(s.messages.map(m => m.text).slice(1), ['ikinci', 'yanıt iki']);
    s.selectChat(ids(s)[0]);
    eq(s.messages.map(m => m.text).slice(1), ['birinci', 'yanıt bir']);
    eq(s.tabs.map(t => [t.title, t.active]), [['birinci', true], ['ikinci', false]]);
    eq(pc.made[0].sent, ['birinci']);
});

test('çok sohbet: tur bitince arka ucun oturum kimliği sohbete yazılır; kayıtlı kimlik arka uca verilir', async () => {
    const {s, pc} = mkMulti();
    const p = s.send('merhaba');
    pc.made[0].sessionId = 'sess-A';
    pc.made[0].res('tamam');
    await p;
    eq(activeChat(s.state).sessionId, 'sess-A');
    // yeniden başlatma benzetimi: aynı veriyle yeni oturum
    const {s: s2, pc: pc2} = mkMulti({state: JSON.parse(JSON.stringify(s.state))});
    const q = s2.send('devam');
    eq(pc2.made[0].initialSession, 'sess-A');
    pc2.made[0].res('evet');
    await q;
});

test('çok sohbet: geçmiş (son 10, hatalar hariç) send seçeneklerinde gider', async () => {
    const {s, pc} = mkMulti();
    for (let i = 0; i < 7; i++) {
        const p = s.send(`soru ${i}`);
        if (i === 2) pc.made[0].rej(new Error('x'));
        else pc.made[0].res(`yanıt ${i}`);
        await p;
    }
    const p = s.send('son');
    const h = pc.made[0].opts.history;
    eq(h.length, 10);
    eq(h.at(-1), {role: 'assistant', text: 'yanıt 6'});
    ok(h.every(m => !m.text.startsWith('No reply')), 'hata balonu geçmişe girmez');
    eq(Object.keys(h[0]), ['role', 'text']);
    pc.made[0].res('ok');
    await p;
});

test('çok sohbet: sekme değiştirmek akan yanıtı durdurmaz; yanıt kendi sohbetine yazılır, nokta durumu', async () => {
    const {s, pc, persists} = mkMulti();
    const a = ids(s)[0];
    const p = s.send('uzun soru');
    pc.made[0].opts.onText('par');
    eq(s.messages.at(-1), {who: 'bot', text: 'par', streaming: true});
    s.newChat();
    const b = s.state.activeId;
    eq(s.tabs.map(t => [t.busy, t.unseen]), [[true, false], [false, false]]);
    eq(pc.made[0].log, [], 'durdurulmadı');
    ok(!s.replying, 'etkin sohbet (yeni) meşgul değil');
    pc.made[0].opts.onText('çok');
    const n = persists.length;
    pc.made[0].res({text: 'parçok', stopped: false});
    await p;
    eq(persists.length, n + 1, 'bitince bir kez kaydedilir');
    eq(s.messages, [{who: 'bot', text: GREETING}], 'yeni sohbet temiz');
    eq(s.tabs.map(t => [t.busy, t.unseen]), [[false, true], [false, false]]);
    s.selectChat(a);
    eq(s.messages.slice(1), [{who: 'me', text: 'uzun soru', voice: false}, {who: 'bot', text: 'parçok'}]);
    eq(s.tabs[0].unseen, false, 'etkinleşince nokta kalkar');
    eq(s.state.chats.find(c => c.id === b).messages, []);
});

test('çok sohbet: akış parçalarında kaydedilmez; kullanıcı mesajında ve yanıt bitince kaydedilir', async () => {
    const {s, pc, persists} = mkMulti();
    const p = s.send('q');
    eq(persists.length, 1);
    pc.made[0].opts.onText('a');
    pc.made[0].opts.onText('b');
    pc.made[0].opts.onText('c');
    eq(persists.length, 1);
    pc.made[0].res('abc');
    await p;
    eq(persists.length, 2);
    eq(activeChat(s.state).messages.map(m => [m.role, m.text]), [['user', 'q'], ['assistant', 'abc']]);
    s.newChat();
    eq(persists.length, 3);
    s.selectChat(ids(s)[0]);
    eq(persists.length, 4);
    s.selectChat(ids(s)[0]);
    eq(persists.length, 4, 'aynı sekme seçimi kaydetmez');
});

test('çok sohbet: yarıda kalan akış kaydedilmez; durdurulan yanıt stopped ile kaydedilir', async () => {
    const {s, pc} = mkMulti();
    const p = s.send('q');
    pc.made[0].opts.onText('yarım');
    eq(activeChat(s.state).messages.length, 1, 'akış balonu veri değil');
    s.stop();
    eq(pc.made[0].log, ['stop']);
    pc.made[0].res({text: 'yarım', stopped: true});
    await p;
    eq(activeChat(s.state).messages[1], {role: 'assistant', text: 'yarım', at: activeChat(s.state).messages[1].at, stopped: true});
});

test('eşzamanlı en çok 2 yanıt: üçüncü gönderimde hata balonu; biri bitince tekrar gönderilebilir', async () => {
    const {s, pc} = mkMulti();
    const p1 = s.send('bir');
    s.newChat();
    const p2 = s.send('iki');
    s.newChat();
    await s.send('üç');
    eq(pc.made.length, 3);
    eq(pc.made[2].sent, [], 'üçüncü arka uca gitmedi');
    eq(s.messages.slice(1), [{who: 'me', text: 'üç', voice: false}, {who: 'bot', text: 'Two replies are still running. Try again in a moment.', error: true}]);
    eq(BUSY_REPLY, 'Two replies are still running. Try again in a moment.');
    ok(!s.replying);
    pc.made[0].res('bir yanıt');
    await p1;
    const p3 = s.send('üç tekrar');
    eq(pc.made[2].sent, ['üç tekrar']);
    ok(s.replying);
    pc.made[2].res('ok');
    pc.made[1].res('iki yanıt');
    await Promise.all([p2, p3]);
    eq(s.tabs.every(t => !t.busy), true);
});

test('sohbeti kapat: akan yanıt durur, geç gelen yanıt düşer; geri alınca sohbet geri gelir, oturumsuz yeni arka uçla', async () => {
    const {s, pc} = mkMulti();
    const a = ids(s)[0];
    const p = s.send('kapanacak');
    pc.made[0].opts.onText('x');
    s.newChat();
    const b = s.state.activeId;
    const rec = s.closeChat(a);
    eq(pc.made[0].log, ['destroy']);
    eq(ids(s), [b]);
    pc.made[0].res({text: 'geç', stopped: false});
    await p;
    eq(s.tabs.length, 1);
    eq(s.state.chats[0].messages, [], 'geç yanıt yazılmadı');
    s.undoClose(rec);
    eq(ids(s), [a, b]);
    eq(s.state.activeId, b, 'etkin olmayan sohbet kapatılmıştı: etkin değişmez');
    s.selectChat(a);
    eq(s.messages.map(m => m.text).slice(1), ['kapanacak'], 'yanıt gelmediği için yalnızca kullanıcı mesajı');
    eq(s.closeChat('yok'), null);
});

test('son sohbeti kapatınca yeni boş sohbet oluşur ve etkin olur', () => {
    const {s} = mkMulti();
    const a = s.state.activeId;
    const rec = s.closeChat(a);
    eq(s.state.chats.length, 1);
    ok(s.state.activeId !== undefined && activeChat(s.state).messages.length === 0);
    s.undoClose(rec);
    eq(ids(s), [a]);
});

test('sekme değişince dinleme iptal edilir ve okuma durur', async () => {
    const {s, pc} = mkMulti();
    const p = s.send('a');
    pc.made[0].res('b');
    await p;
    s.newChat();
    s.startListening();
    s.selectChat(ids(s)[0]);
    eq(s.listening, null);
    eq(s.voice.log.slice(-1), ['cancel']);
});

test('ortak arka uç verilmişse (sınama) tüm sohbetler onu kullanır; sessionId yazılmaz', async () => {
    const s = mk();
    const p = s.send('a');
    s.backend.sessionId = 'x';
    s.backend.res('b');
    await p;
    eq(activeChat(s.state).sessionId, null);
    s.newChat();
    const p2 = s.send('c');
    eq(s.backend.sent, ['a', 'c']);
    s.backend.res('d');
    await p2;
});

test('destroy: ortak arka uç yok edilir; kendi arka uçları da; geç gelen yanıt yazılmaz', async () => {
    const s = mk();
    s.destroy();
    eq(s.backend.log, ['destroy']);
    const {s: m, pc} = mkMulti();
    const p = m.send('q');
    m.destroy();
    eq(pc.made[0].log, ['destroy']);
    pc.made[0].res('geç');
    await p;
    eq(activeChat(m.state).messages.length, 1);
});

await run('assistant');
