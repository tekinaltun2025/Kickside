// Görev ve not modeli. Saf modül: "şimdi" her zaman parametre olarak gelir.
// Tarihler yerel saat; görevler 'YYYY-MM-DD' + 'HH:MM' olarak tutulur.
import {toggleCheckbox} from './markdown.js';
import {normTag} from './parse.js';
import {cleanSettings, defaultSettings, extras} from './settings.js';

export const REMIND_LEAD_MIN = 10;
export const SNOOZE_MIN = 10;
export const DONE_LIMIT = 20;

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = n => String(n).padStart(2, '0');
const low = s => String(s).toLocaleLowerCase('tr');

// ---- tarih yardımcıları ----------------------------------------------------
export const dateStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const timeStr = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const isDateStr = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export function parseDate(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
}
export const addDays = (s, n) => {
    const [y, m, d] = s.split('-').map(Number);
    return dateStr(new Date(y, m - 1, d + n));
};
export const dayDiff = (a, b) => Math.round((parseDate(a) - parseDate(b)) / 86400000);

// 'H:MM' / 'HH:MM' / 'HH.MM' -> 'HH:MM' ya da null
export function normTime(s) {
    const m = String(s ?? '').trim().match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}

export function dayLabel(date, today) {
    const d = dayDiff(date, today);
    if (d < 0) return 'Overdue';
    if (d === 0) return 'Today';
    if (d === 1) return 'Tomorrow';
    const dt = parseDate(date);
    return `${WEEKDAYS[dt.getDay()]}, ${SHORT_MONTHS[dt.getMonth()]} ${dt.getDate()}`;
}

// ---- veri ------------------------------------------------------------------
// Veri dosyası biçim sürümü. Dosyada yoksa 1 sayılır. Yükseltirken MIGRATIONS'a bir adım eklenir:
// MIGRATIONS[eskiSürüm] = ham => yeniHam (tek adım, sürüm numarasını yükleyici ilerletir).
export const CURRENT_VERSION = 1;
export const MIGRATIONS = {};

export const emptyData = () => ({version: CURRENT_VERSION, tasks: [], notes: [], settings: defaultSettings(), importedLegacy: false});

const TASK_KEYS = ['id', 'title', 'date', 'time', 'tag', 'remind', 'done', 'doneAt', 'notifiedFor', 'subtasks'];
const SUB_KEYS = ['id', 'title', 'done'];
const NOTE_KEYS = ['id', 'body', 'updatedAt'];
const TOP_KEYS = ['version', 'tasks', 'notes', 'settings', 'importedLegacy'];

// Alt görev: {id, title (boş değil), done}. Geçersiz öğe düşer; tanınmayan alanlar korunur.
function cleanSubtask(s) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || typeof s.title !== 'string' || !s.title.trim())
        return null;
    return {id: s.id, title: s.title, done: !!s.done, ...extras(s, SUB_KEYS)};
}

function cleanTask(t) {
    if (!t || typeof t.id !== 'string' || typeof t.title !== 'string' || !isDateStr(t.date))
        return null;
    return {
        id: t.id, title: t.title, date: t.date,
        time: normTime(t.time) ?? '',
        tag: typeof t.tag === 'string' ? t.tag : '',
        remind: !!t.remind, done: !!t.done,
        doneAt: typeof t.doneAt === 'string' ? t.doneAt : null,
        notifiedFor: typeof t.notifiedFor === 'string' ? t.notifiedFor : '',
        subtasks: Array.isArray(t.subtasks) ? t.subtasks.map(cleanSubtask).filter(Boolean) : [],
        ...extras(t, TASK_KEYS),
    };
}
function cleanNote(n) {
    if (!n || typeof n.id !== 'string' || typeof n.body !== 'string')
        return null;
    return {
        id: n.id, body: n.body,
        updatedAt: typeof n.updatedAt === 'string' ? n.updatedAt : new Date(0).toISOString(),
        ...extras(n, NOTE_KEYS),
    };
}

// Ham JSON'u doğrular: {data, dropped} (dropped = elenen geçersiz kayıt sayısı).
// Yapı bozuksa null (çağıran dosyayı bozuk sayar).
export function sanitizeReport(raw, version = CURRENT_VERSION) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return null;
    if (!Array.isArray(raw.tasks) || !Array.isArray(raw.notes))
        return null;
    const tasks = [];
    let droppedSubs = 0;
    for (const rt of raw.tasks) {
        const t = cleanTask(rt);
        if (!t) continue;
        tasks.push(t);
        if (Array.isArray(rt.subtasks))
            droppedSubs += rt.subtasks.length - t.subtasks.length;
    }
    const notes = raw.notes.map(cleanNote).filter(Boolean);
    return {
        data: {
            version,
            tasks,
            notes,
            settings: cleanSettings(raw.settings),
            // Özgün Sidekick verisi bir kez içe aktarıldı mı (liste sonradan boşaltılırsa tekrar alınmaz).
            importedLegacy: raw.importedLegacy === true,
            ...extras(raw, TOP_KEYS),
        },
        dropped: raw.tasks.length - tasks.length + raw.notes.length - notes.length + droppedSubs,
    };
}

export const sanitize = (raw, version) => sanitizeReport(raw, version)?.data ?? null;

function nextId(list, prefix) {
    let max = 0;
    for (const x of list) {
        const n = parseInt(String(x.id).slice(prefix.length), 36);
        if (x.id.startsWith(prefix) && n > max) max = n;
    }
    return prefix + (max + 1).toString(36);
}

const task = (data, id) => data.tasks.find(t => t.id === id);

// ---- görevler --------------------------------------------------------------
export function addTask(data, parsed, now) {
    const t = {
        id: nextId(data.tasks, 't'),
        title: parsed.title,
        date: addDays(dateStr(now), parsed.dayOffset ?? 0),
        time: parsed.time || '',
        tag: parsed.tag || '',
        remind: !!parsed.time,
        done: false, doneAt: null, notifiedFor: '', subtasks: [],
    };
    data.tasks.push(t);
    return t;
}

export function toggleDone(data, id, now) {
    const t = task(data, id);
    if (!t) return null;
    t.done = !t.done;
    t.doneAt = t.done ? now.toISOString() : null;
    return t;
}

// Boş saat saati siler ve hatırlatmayı kapatır. Geçersiz saatte false döner.
export function setTime(data, id, text) {
    const t = task(data, id);
    if (!t) return false;
    if (String(text ?? '').trim() === '') {
        t.time = '';
        t.remind = false;
        return true;
    }
    const n = normTime(text);
    if (!n) return false;
    t.time = n;
    return true;
}

// Ad olduğu gibi yazılır (hızlı ekleme ayrıştırılmaz). Boş ad ya da bilinmeyen kimlikte false, değişiklik yok.
export function setTitle(data, id, text) {
    const t = task(data, id);
    const v = String(text ?? '').trim();
    if (!t || !v) return false;
    t.title = v;
    return true;
}

// Boş etiket etiketi siler; geçerli sözcük yoksa ya da kimlik bilinmiyorsa false.
export function setTag(data, id, text) {
    const t = task(data, id);
    const tag = normTag(text);
    if (!t || tag === null) return false;
    t.tag = tag;
    return true;
}

export function setDay(data, id, which, now) {
    const t = task(data, id);
    if (!t) return null;
    t.date = addDays(dateStr(now), which === 'tomorrow' ? 1 : 0);
    return t;
}

export function toggleRemind(data, id) {
    const t = task(data, id);
    if (!t) return null;
    if (!t.time) return t; // saatsiz görev hatırlatılamaz
    t.remind = !t.remind;
    return t;
}

export function deleteTask(data, id) {
    const index = data.tasks.findIndex(t => t.id === id);
    if (index < 0) return null;
    const [item] = data.tasks.splice(index, 1);
    return {item, index};
}
export function restoreTask(data, rec) {
    data.tasks.splice(Math.min(rec.index, data.tasks.length), 0, rec.item);
}

// ---- alt görevler (tek seviye) ----------------------------------------------
export function addSubtask(data, taskId, title) {
    const t = task(data, taskId);
    const text = String(title ?? '').trim();
    if (!t || !text) return null;
    t.subtasks ??= [];
    const s = {id: nextId(t.subtasks, 's'), title: text, done: false};
    t.subtasks.push(s);
    return s;
}

export function setSubtaskTitle(data, taskId, subId, text) {
    const s = task(data, taskId)?.subtasks?.find(x => x.id === subId);
    const v = String(text ?? '').trim();
    if (!s || !v) return false;
    s.title = v;
    return true;
}

export function toggleSubtask(data, taskId, subId) {
    const s = task(data, taskId)?.subtasks?.find(x => x.id === subId);
    if (!s) return null;
    s.done = !s.done;
    return s;
}

// Geri alma kaydı: {taskId, index, item}
export function deleteSubtask(data, taskId, subId) {
    const list = task(data, taskId)?.subtasks;
    const index = list ? list.findIndex(x => x.id === subId) : -1;
    if (index < 0) return null;
    const [item] = list.splice(index, 1);
    return {taskId, index, item};
}
export function restoreSubtask(data, rec) {
    const t = task(data, rec.taskId);
    if (!t) return false;
    t.subtasks ??= [];
    // Silinenin kimliği arada yeniden verilmişse çakışmasın.
    if (t.subtasks.some(x => x.id === rec.item.id))
        rec.item.id = nextId(t.subtasks, 's');
    t.subtasks.splice(Math.min(rec.index, t.subtasks.length), 0, rec.item);
    return true;
}

// ---- notlar ----------------------------------------------------------------
export function addNote(data, title, now) {
    const n = {id: nextId(data.notes, 'n'), body: `# ${title}`, updatedAt: now.toISOString()};
    data.notes.unshift(n);
    return n;
}
export function updateNote(data, id, body, now) {
    const n = data.notes.find(x => x.id === id);
    if (!n) return null;
    n.body = body;
    n.updatedAt = now.toISOString();
    return n;
}
export function toggleNoteCheckbox(data, id, k, now) {
    const n = data.notes.find(x => x.id === id);
    if (!n) return null;
    return updateNote(data, id, toggleCheckbox(n.body, k), now);
}
export function deleteNote(data, id) {
    const index = data.notes.findIndex(n => n.id === id);
    if (index < 0) return null;
    const [item] = data.notes.splice(index, 1);
    return {item, index};
}
export function restoreNote(data, rec) {
    data.notes.splice(Math.min(rec.index, data.notes.length), 0, rec.item);
}

export const noteTitle = n => (n.body.split('\n')[0] || '').replace(/^#+\s*/, '').trim() || 'Untitled note';
export const noteLine = n => {
    const l = n.body.split('\n').slice(1).find(x => x.trim());
    return l ? l.replace(/^\s*- (\[.\] )?/, '').replace(/[#*`]/g, '') : '';
};

export function visibleNotes(data, query = '') {
    const q = low(query.trim());
    return data.notes
        .filter(n => !q || low(n.body).includes(q))
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

// ---- türetilmiş görünümler -------------------------------------------------
export function dueCount(data, now) {
    const today = dateStr(now);
    return data.tasks.filter(t => !t.done && t.date <= today).length;
}

export function matchTask(t, q) {
    return !q || low(t.title).includes(q) || low(t.tag).includes(q.replace('#', '')) ||
        (t.subtasks ?? []).some(s => low(s.title).includes(q));
}

const byWhen = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.time || '99') < (b.time || '99') ? -1 : (a.time || '99') > (b.time || '99') ? 1 : 0);

// Liste görünümü: {groups:[{key,label,late,tasks,nowBefore}], done:[...], nowLabel}
// nowBefore: "Şimdi" çizgisinin konacağı görev sırası (-1 = çizgi yok). Aramada çizgi yok.
export function buildView(data, now, query = '') {
    const q = low(String(query).trim());
    const today = dateStr(now);
    const nowTime = timeStr(now);
    const open = data.tasks.filter(t => !t.done && matchTask(t, q)).sort(byWhen);

    const groups = [];
    for (const t of open) {
        const late = t.date < today;
        const key = late ? 'late' : t.date;
        let g = groups[groups.length - 1];
        if (!g || g.key !== key) {
            g = {key, label: dayLabel(t.date, today), late, tasks: [], nowBefore: -1};
            groups.push(g);
        }
        if (t.date === today && g.nowBefore < 0 && !q && t.time && t.time > nowTime)
            g.nowBefore = g.tasks.length;
        g.tasks.push(t);
    }

    const done = data.tasks
        .filter(t => t.done && matchTask(t, q))
        .sort((a, b) => ((a.doneAt || '') < (b.doneAt || '') ? 1 : (a.doneAt || '') > (b.doneAt || '') ? -1 : 0))
        .slice(0, DONE_LIMIT);

    return {groups, done, nowLabel: nowTime, openCount: open.length};
}

// ---- hatırlatmalar ---------------------------------------------------------
export function dueStamp(t) {
    return t.time ? `${t.date}T${t.time}` : '';
}
export function dueDate(t) {
    if (!t.time) return null;
    const [y, m, d] = t.date.split('-').map(Number);
    const [h, mi] = t.time.split(':').map(Number);
    return new Date(y, m - 1, d, h, mi);
}

// Bildirimi gelmiş (ya da kaçırılmış) görevler: bitiş - 10 dk <= şimdi, bu bitiş için henüz bildirilmemiş.
export function dueReminders(data, now) {
    return data.tasks.filter(t => {
        if (t.done || !t.remind || !t.time) return false;
        if (t.notifiedFor === dueStamp(t)) return false;
        return now.getTime() >= dueDate(t).getTime() - REMIND_LEAD_MIN * 60000;
    });
}
export function markNotified(data, id) {
    const t = task(data, id);
    if (t) t.notifiedFor = dueStamp(t);
    return t;
}

// "10 dk ertele": saat +10 dk (gece yarısını aşarsa tarih de ilerler). Yeni hatırlatma anı
// zaten geçmişteyse (geç ertelendi) bitiş, hatırlatma 10 dk sonra gelecek şekilde ileri alınır;
// böylece bildirim her tikte tekrar etmez. Hatırlatma yeniden kurulur (notifiedFor eski bitişte kalır).
export function snooze(data, id, now) {
    const t = task(data, id);
    if (!t || !t.time) return null;
    let due = new Date(dueDate(t).getTime() + SNOOZE_MIN * 60000);
    if (due.getTime() - REMIND_LEAD_MIN * 60000 <= now.getTime()) {
        const floor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
        due = new Date(floor.getTime() + (REMIND_LEAD_MIN + SNOOZE_MIN) * 60000);
    }
    t.date = dateStr(due);
    t.time = timeStr(due);
    t.remind = true;
    return t;
}
