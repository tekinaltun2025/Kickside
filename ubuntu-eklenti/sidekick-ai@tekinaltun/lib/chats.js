// Sohbet verisi: sekmeler ve kalıcı sohbetler. Saf modül: "şimdi" her zaman parametre olarak gelir.
// Biçim: {version, activeId, chats: [{id, title, sessionId, createdAt, updatedAt, messages: [{role, text, at, voice?, stopped?, error?}]}]}
// Karşılama balonu ve öneriler veri değildir, burada tutulmaz.
import {extras} from './settings.js';

export const CHATS_VERSION = 1;
export const CHATS_MIGRATIONS = {};
export const NEW_TITLE = 'New chat';
export const TITLE_MAX = 18;

const CHAT_KEYS = ['id', 'title', 'sessionId', 'createdAt', 'updatedAt', 'messages'];
const MSG_KEYS = ['role', 'text', 'at', 'voice', 'stopped', 'error'];
const TOP_KEYS = ['version', 'activeId', 'chats'];
const ROLES = ['user', 'assistant'];
const EPOCH = () => new Date(0).toISOString();

// Başlık: ilk kullanıcı mesajının ilk 18 karakteri (satır sonları boşluk sayılır), uzunsa sona "…".
export function chatTitle(text) {
    const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!flat)
        return NEW_TITLE;
    const chars = Array.from(flat);
    if (chars.length <= TITLE_MAX)
        return flat;
    return `${chars.slice(0, TITLE_MAX).join('').trimEnd()}…`;
}

function nextId(list) {
    let max = 0;
    for (const x of list) {
        const n = x.id.startsWith('c') ? parseInt(x.id.slice(1), 36) : NaN;
        if (n > max)
            max = n;
    }
    return `c${(max + 1).toString(36)}`;
}

const blank = (chats, now) => ({
    id: nextId(chats), title: NEW_TITLE, sessionId: null,
    createdAt: now.toISOString(), updatedAt: now.toISOString(), messages: [],
});

export const hasUserMessage = chat => chat.messages.some(m => m.role === 'user');
export const findChat = (state, id) => state.chats.find(c => c.id === id) ?? null;
export const activeChat = state => findChat(state, state.activeId);

// Tek boş sohbetle başlar.
export function emptyChats(now = new Date()) {
    const chat = blank([], now);
    return {version: CHATS_VERSION, activeId: chat.id, chats: [chat]};
}

// Yeni boş sohbet açar ve etkin yapar (sağa eklenir).
export function addChat(state, now) {
    const chat = blank(state.chats, now);
    state.chats.push(chat);
    state.activeId = chat.id;
    return chat;
}

// Etkin sohbeti seçer. Bilinmeyen kimlikte false.
export function selectChat(state, id) {
    if (!findChat(state, id))
        return false;
    state.activeId = id;
    return true;
}

// Kapatır. Etkin kapanırsa sağdaki komşu, yoksa soldaki etkin olur; hiç sohbet kalmazsa yeni boş sohbet açılır.
// Geri alma kaydı: {item, index, wasActive, created (kendiliğinden açılan boş sohbetin kimliği ya da null)}.
export function closeChat(state, id, now) {
    const index = state.chats.findIndex(c => c.id === id);
    if (index < 0)
        return null;
    const wasActive = state.activeId === id;
    const [item] = state.chats.splice(index, 1);
    let created = null;
    if (!state.chats.length) {
        created = addChat(state, now).id;
    } else if (wasActive) {
        state.activeId = state.chats[Math.min(index, state.chats.length - 1)].id;
    }
    return {item, index, wasActive, created};
}

// Kapatılanı aynı sıraya koyar. Arada kendiliğinden açılan boş sohbet hâlâ boşsa kaldırılır.
// Kimlik arada yeniden verilmişse çakışmasın diye yeni kimlik alır (ayrıca etkin yapılır).
export function restoreChat(state, rec) {
    if (rec.created) {
        const i = state.chats.findIndex(c => c.id === rec.created);
        if (i >= 0 && !state.chats[i].messages.length)
            state.chats.splice(i, 1);
    }
    if (state.chats.some(c => c.id === rec.item.id))
        rec.item.id = nextId(state.chats);
    state.chats.splice(Math.min(rec.index, state.chats.length), 0, rec.item);
    if (rec.wasActive || !findChat(state, state.activeId))
        state.activeId = rec.item.id;
    return rec.item;
}

// Mesaj ekler. İlk kullanıcı mesajı başlığı verir. msg: {role, text, at?, voice?, stopped?, error?}.
export function addMessage(state, id, msg, now) {
    const chat = findChat(state, id);
    if (!chat || !ROLES.includes(msg.role))
        return null;
    const m = {role: msg.role, text: String(msg.text ?? ''), at: msg.at ?? now.toISOString()};
    for (const k of ['voice', 'stopped', 'error']) {
        if (msg[k])
            m[k] = true;
    }
    if (m.role === 'user' && !hasUserMessage(chat))
        chat.title = chatTitle(m.text);
    chat.messages.push(m);
    chat.updatedAt = now.toISOString();
    return m;
}

// Claude oturum kimliğini yazar (tur bitince). Boş/geçersiz değer null olur.
export function setSessionId(state, id, sessionId) {
    const chat = findChat(state, id);
    if (!chat)
        return false;
    chat.sessionId = typeof sessionId === 'string' && sessionId ? sessionId : null;
    return true;
}

// ---- doğrulama -------------------------------------------------------------
function cleanMessage(m) {
    if (!m || typeof m !== 'object' || !ROLES.includes(m.role) || typeof m.text !== 'string')
        return null;
    const out = {role: m.role, text: m.text, at: typeof m.at === 'string' ? m.at : EPOCH()};
    for (const k of ['voice', 'stopped', 'error']) {
        if (m[k] === true)
            out[k] = true;
    }
    return {...out, ...extras(m, MSG_KEYS)};
}

function cleanChat(c, seen) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id || seen.has(c.id) || !Array.isArray(c.messages))
        return null;
    const messages = c.messages.map(cleanMessage).filter(Boolean);
    const firstUser = messages.find(m => m.role === 'user');
    return {
        id: c.id,
        title: typeof c.title === 'string' && c.title.trim() ? c.title : (firstUser ? chatTitle(firstUser.text) : NEW_TITLE),
        sessionId: typeof c.sessionId === 'string' && c.sessionId ? c.sessionId : null,
        createdAt: typeof c.createdAt === 'string' ? c.createdAt : EPOCH(),
        updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : EPOCH(),
        messages,
        ...extras(c, CHAT_KEYS),
    };
}

// Ham JSON'u doğrular: {data, dropped}. Yapı bozuksa null (çağıran dosyayı bozuk sayar).
// Geçersiz kayıt düşer; hiç sohbet kalmazsa boş bir sohbet eklenir, geçersiz etkin kimlik son sohbete döner.
export function sanitizeChats(raw, version = CHATS_VERSION) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.chats))
        return null;
    const seen = new Set();
    const chats = [];
    let dropped = 0;
    for (const rc of raw.chats) {
        const c = cleanChat(rc, seen);
        if (!c) {
            dropped++;
            continue;
        }
        seen.add(c.id);
        chats.push(c);
        if (Array.isArray(rc.messages))
            dropped += rc.messages.length - c.messages.length;
    }
    if (!chats.length)
        chats.push(blank([], new Date()));
    const activeId = chats.some(c => c.id === raw.activeId) ? raw.activeId : chats.at(-1).id;
    return {data: {version, activeId, chats, ...extras(raw, TOP_KEYS)}, dropped};
}
