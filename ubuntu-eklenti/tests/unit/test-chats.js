import {test, eq, ok, run} from './harness.js';
import * as C from '../../sidekick-ai@tekinaltun/lib/chats.js';

const T0 = new Date(2026, 11, 12, 9, 0, 0);
const T1 = new Date(2026, 11, 12, 9, 5, 0);
const user = (state, id, text, extra = {}) => C.addMessage(state, id, {role: 'user', text, ...extra}, T1);

test('boş durum: tek boş sohbet, etkin, başlık "New chat", oturum yok', () => {
    const s = C.emptyChats(T0);
    eq(s.version, 1);
    eq(s.chats.length, 1);
    eq(s.activeId, s.chats[0].id);
    eq([s.chats[0].title, s.chats[0].sessionId, s.chats[0].messages], ['New chat', null, []]);
    eq([s.chats[0].createdAt, s.chats[0].updatedAt], [T0.toISOString(), T0.toISOString()]);
});

test('başlık: ilk 18 karakter, uzunsa …, satır sonları boşluk, boşsa New chat', () => {
    eq(C.chatTitle('Hello'), 'Hello');
    eq(C.chatTitle('123456789012345678'), '123456789012345678');
    eq(C.chatTitle('1234567890123456789'), '123456789012345678…');
    eq(C.chatTitle('  What is on\ntoday for me and the team?  '), 'What is on today f…');
    eq(C.chatTitle('Ağaç üstünde çok uzun bir cümle'), 'Ağaç üstünde çok u…');
    eq(C.chatTitle('abcdefghij klmnopqr stu'), 'abcdefghij klmnopq…');
    eq(C.chatTitle('abcdefghijklmnopq rstuvw'), 'abcdefghijklmnopq…', 'sondaki boşluk kırpılır');
    eq(C.chatTitle('   '), 'New chat');
    eq(C.chatTitle(null), 'New chat');
});

test('mesaj ekle: ilk kullanıcı mesajı başlık verir, sonrakiler değiştirmez; yalnızca doğru alanlar yazılır', () => {
    const s = C.emptyChats(T0);
    const id = s.activeId;
    C.addMessage(s, id, {role: 'assistant', text: 'Hi'}, T1);
    eq(s.chats[0].title, 'New chat', 'asistan mesajı başlık vermez');
    user(s, id, 'First question here please', {voice: true});
    user(s, id, 'Second');
    eq(s.chats[0].title, 'First question her…');
    eq(s.chats[0].messages[1], {role: 'user', text: 'First question here please', at: T1.toISOString(), voice: true});
    eq(s.chats[0].messages[2], {role: 'user', text: 'Second', at: T1.toISOString()});
    C.addMessage(s, id, {role: 'assistant', text: 'part', stopped: true, error: false}, T1);
    eq(s.chats[0].messages[3], {role: 'assistant', text: 'part', at: T1.toISOString(), stopped: true});
    eq(s.chats[0].updatedAt, T1.toISOString());
    eq(C.addMessage(s, 'yok', {role: 'user', text: 'x'}, T1), null);
    eq(C.addMessage(s, id, {role: 'system', text: 'x'}, T1), null);
});

test('yeni sohbet: sağa eklenir, etkin olur, kimlik benzersiz; hasUserMessage', () => {
    const s = C.emptyChats(T0);
    const first = s.activeId;
    ok(!C.hasUserMessage(C.activeChat(s)));
    user(s, first, 'a');
    ok(C.hasUserMessage(C.activeChat(s)));
    const c2 = C.addChat(s, T1);
    eq(s.chats.map(c => c.id), [first, c2.id]);
    eq(s.activeId, c2.id);
    ok(first !== c2.id);
    eq(C.addChat(s, T1).id !== c2.id, true);
});

test('etkin sohbeti seç: bilinmeyen kimlik reddedilir', () => {
    const s = C.emptyChats(T0);
    const a = s.activeId;
    const b = C.addChat(s, T1).id;
    ok(C.selectChat(s, a));
    eq(s.activeId, a);
    ok(!C.selectChat(s, 'yok'));
    eq(s.activeId, a);
    eq(C.findChat(s, b).id, b);
});

test('kapat: etkin kapanınca sağdaki komşu, yoksa soldaki etkin olur; etkin olmayan kapanınca etkin değişmez', () => {
    const s = C.emptyChats(T0);
    const [a, b, c] = [s.activeId, C.addChat(s, T1).id, C.addChat(s, T1).id];
    C.selectChat(s, b);
    C.closeChat(s, b, T1);
    eq([s.chats.map(x => x.id), s.activeId], [[a, c], c], 'ortadaki kapandı: sağ komşu');
    C.closeChat(s, c, T1);
    eq([s.chats.map(x => x.id), s.activeId], [[a], a], 'sondaki kapandı: soldaki');
    const d = C.addChat(s, T1).id;
    C.selectChat(s, d);
    C.closeChat(s, a, T1);
    eq([s.chats.map(x => x.id), s.activeId], [[d], d], 'etkin olmayan kapandı');
    eq(C.closeChat(s, 'yok', T1), null);
});

test('son sohbet kapanırsa yeni boş sohbet oluşur; geri alınca o boş sohbet gider', () => {
    const s = C.emptyChats(T0);
    const a = s.activeId;
    user(s, a, 'hello');
    const rec = C.closeChat(s, a, T1);
    eq(s.chats.length, 1);
    ok(s.chats[0].messages.length === 0 && s.activeId === s.chats[0].id);
    eq(rec.created, s.chats[0].id);
    C.restoreChat(s, rec);
    eq(s.chats.map(c => c.id), [a]);
    eq(s.activeId, a);
    eq(s.chats[0].messages.length, 1);
});

test('geri koy: aynı sıraya, etkin olarak; kimlik çakışırsa yeni kimlik alır; kullanıcı yazdığı boş olmayan sohbet kalır', () => {
    const s = C.emptyChats(T0);
    const a = s.activeId;
    const b = C.addChat(s, T1).id;
    const c = C.addChat(s, T1).id;
    user(s, b, 'middle one');
    C.selectChat(s, b);
    const rec = C.closeChat(s, b, T1);
    eq(s.chats.map(x => x.id), [a, c]);
    C.restoreChat(s, rec);
    eq(s.chats.map(x => x.id), [a, b, c]);
    eq(s.activeId, b);
    eq(C.findChat(s, b).title, 'middle one');

    // son sohbet kapandı, yeni boş sohbete yazıldı -> geri alınca ikisi de kalır, kimlik çakışması çözülür
    const t = C.emptyChats(T0);
    const x = t.activeId;
    user(t, x, 'old');
    const r2 = C.closeChat(t, x, T1);
    user(t, t.activeId, 'new one typed');
    C.restoreChat(t, r2);
    eq(t.chats.length, 2);
    eq(new Set(t.chats.map(q => q.id)).size, 2, 'kimlikler benzersiz');
    eq(t.chats[0].title, 'old');
    eq(t.activeId, t.chats[0].id);
});

test('oturum kimliği: yazılır, boş/geçersiz null olur', () => {
    const s = C.emptyChats(T0);
    ok(C.setSessionId(s, s.activeId, 'sess-1'));
    eq(s.chats[0].sessionId, 'sess-1');
    C.setSessionId(s, s.activeId, '');
    eq(s.chats[0].sessionId, null);
    ok(!C.setSessionId(s, 'yok', 'x'));
});

test('temizle: geçerli veri aynen geçer (tur)', () => {
    const s = C.emptyChats(T0);
    user(s, s.activeId, 'hello there', {voice: true});
    C.addMessage(s, s.activeId, {role: 'assistant', text: 'hi', stopped: true}, T1);
    C.setSessionId(s, s.activeId, 'sess-1');
    C.addChat(s, T1);
    const r = C.sanitizeChats(JSON.parse(JSON.stringify(s)));
    eq(r.data, s);
    eq(r.dropped, 0);
});

test('temizle: geçersiz kayıtlar düşer ve sayılır; boş liste boş sohbetle doldurulur; etkin kimlik düzelir', () => {
    const r = C.sanitizeChats({version: 1, activeId: 'yok', chats: [
        {id: 'c1', title: 'ok', sessionId: null, createdAt: 'a', updatedAt: 'b', messages: [
            {role: 'user', text: 'a', at: 'x'}, {role: 'robot', text: 'b'}, {role: 'assistant', text: 5}, null, {role: 'assistant', text: 'c'}]},
        {id: 5, messages: []}, {id: 'c2'}, {id: 'c1', messages: []}, 'x', null,
    ]});
    eq(r.data.chats.map(c => c.id), ['c1']);
    eq(r.data.chats[0].messages.map(m => m.text), ['a', 'c']);
    eq(r.data.chats[0].messages[1].at, new Date(0).toISOString(), 'eksik zaman');
    eq(r.dropped, 8, 'üç geçersiz mesaj + beş geçersiz sohbet öğesi');
    eq(r.data.activeId, 'c1');

    const e = C.sanitizeChats({version: 1, activeId: 'c9', chats: []});
    eq(e.data.chats.length, 1);
    eq(e.data.activeId, e.data.chats[0].id);

    for (const bad of [null, 5, 'x', [], {chats: 'x'}, {version: 1}])
        eq(C.sanitizeChats(bad), null);
});

test('temizle: eksik başlık ilk mesajdan türetilir; oturum kimliği yalnızca dolu metin', () => {
    const r = C.sanitizeChats({chats: [
        {id: 'c1', title: '', sessionId: 5, messages: [{role: 'user', text: 'A question that is long enough', at: 't'}]},
        {id: 'c2', messages: []},
    ], activeId: 'c2'});
    eq(r.data.chats[0].title, 'A question that is…');
    eq(r.data.chats[0].sessionId, null);
    eq(r.data.chats[1].title, 'New chat');
    eq(r.data.activeId, 'c2');
});

test('tanınmayan alanlar korunur (üst düzey, sohbet, mesaj); bilinen alanlar yeniden yazılmaz', () => {
    const raw = {version: 1, activeId: 'c1', future: {a: 1}, chats: [
        {id: 'c1', title: 't', sessionId: 's', createdAt: 'a', updatedAt: 'b', pinned: true, messages: [
            {role: 'user', text: 'x', at: 't', reaction: 'up', voice: 'evet'}]},
    ]};
    const d = C.sanitizeChats(raw).data;
    eq(d.future, {a: 1});
    eq(d.chats[0].pinned, true);
    eq(d.chats[0].messages[0].reaction, 'up');
    ok(!('voice' in d.chats[0].messages[0]), 'bool olmayan voice düşer');
});

run('chats');
