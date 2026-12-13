// Mail ve takvim listelerinin saf biçimlendirme/gruplama mantığı. "Şimdi" parametre olarak gelir.
import {dateStr, timeStr, dayDiff, dayLabel, parseDate, addDays, SHORT_MONTHS} from './model.js';

export const ALL_LIMIT = 25;
export const UNREAD_LIMIT = 20;
const WINDOW_DAYS = 14; // çok günlük tüm gün etkinlikleri en çok bu kadar gün boyunca açılır

// Bugünse "11:12", dünse "Yesterday", daha eskiyse "Dec 10" (başka yıldaysa "Dec 10, 2025").
export function mailTimeLabel(iso, now) {
    const d = new Date(iso);
    if (isNaN(d.getTime()))
        return '';
    const ago = dayDiff(dateStr(now), dateStr(d));
    if (ago === 0)
        return timeStr(d);
    if (ago === 1)
        return 'Yesterday';
    const base = `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
    return d.getFullYear() === now.getFullYear() ? base : `${base}, ${d.getFullYear()}`;
}

export const unreadCount = items => items.filter(m => m.unread).length;

// Sekme rozeti ve "Unread" sayısı: sağlayıcı toplamı biliyorsa o, yoksa listedeki okunmamışlar.
export const unreadTotal = provider => (Number.isInteger(provider.unread) ? provider.unread : unreadCount(provider.items));

// Süzgeç mantığı. items en yeniden eskiye gelir (sağlayıcı: en yeni ~25 + en yeni ~20 okunmamış birleşimi).
//   all: en yeni 25, read: getirilenlerden okunmuşlar, unread: en yeni 20 okunmamış (25'ten eski olsa da).
export function filterMail(items, filter) {
    if (filter === 'unread')
        return items.filter(m => m.unread).slice(0, UNREAD_LIMIT);
    if (filter === 'read')
        return items.filter(m => !m.unread);
    return items.slice(0, ALL_LIMIT);
}

export const mailEmptyText = filter => (filter === 'unread' ? 'No unread mail.' : filter === 'read' ? 'No read mail.' : 'Your inbox is empty.');

// Tüm gün etkinliklerinde 'YYYY-MM-DD' yerel gün sayılır (UTC kayması olmasın).
function eventDate(iso, allDay) {
    if (!iso)
        return null;
    const d = allDay && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? parseDate(iso) : new Date(iso);
    return isNaN(d.getTime()) ? null : d;
}

// Gruplanmış gündem: {groups:[{key,label,events:[{title,location,timeLabel,allDay,past}],nowBefore}], nowLabel}
// Geçmiş günlerin etkinlikleri ve başlangıcı geçersiz olanlar listelenmez.
// nowBefore: bugün grubunda, "Şimdi" çizgisinin konacağı sıra (-1 = çizgi yok).
export function buildAgenda(events, now) {
    const today = dateStr(now);
    const list = [];
    for (const e of events) {
        const start = eventDate(e.start, e.allDay);
        if (!start)
            continue;
        const date = dateStr(start);
        const end = e.allDay ? null : eventDate(e.end, false);
        if (e.allDay) {
            // end = son günün kendisi; çok günlük etkinlik her güne açılır, geçmiş günler atlanır
            const last = typeof e.end === 'string' && e.end > e.start ? e.end : e.start;
            for (let d = date < today ? today : date, n = 0; d <= last && n < WINDOW_DAYS; d = addDays(d, 1), n++)
                list.push({e, start: parseDate(d), end: null, date: d});
            continue;
        }
        if (date < today) {
            // dünden süren, hâlâ devam eden zamanlı etkinlik: bugünün grubunda "Until HH:MM"
            if (end && end > now)
                list.push({e, start, end, date: today, ongoing: true});
            continue;
        }
        list.push({e, start, end, date});
    }
    list.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) :
        a.e.allDay !== b.e.allDay ? (a.e.allDay ? -1 : 1) : a.start - b.start));

    const groups = [];
    for (const x of list) {
        let g = groups[groups.length - 1];
        if (!g || g.key !== x.date) {
            g = {key: x.date, label: dayLabel(x.date, today), events: [], nowBefore: -1};
            groups.push(g);
        }
        const isToday = x.date === today;
        if (isToday && g.nowBefore < 0 && !x.e.allDay && x.start > now)
            g.nowBefore = g.events.length;
        g.events.push({
            title: x.e.title ?? '',
            location: x.e.location ?? '',
            allDay: !!x.e.allDay,
            timeLabel: x.e.allDay ? 'All day' : x.ongoing ? `Until ${timeStr(x.end)}` : x.end ? `${timeStr(x.start)} – ${timeStr(x.end)}` : timeStr(x.start),
            past: isToday && !x.e.allDay && !!x.end && x.end <= now,
        });
    }
    return {groups, nowLabel: timeStr(now)};
}
