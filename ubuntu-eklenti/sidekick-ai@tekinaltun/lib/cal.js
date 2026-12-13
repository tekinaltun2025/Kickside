// Google Takvim REST v3: JSON -> etkinlik listesi (saf) ve Soup 3 ile okuma istemcisi.
// GNOME Shell gerektirmez. Etkinlik içeriği yazılmaz, günlüğe girmez.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {addDays} from './model.js';
import {classify, NetError, withDeadline} from './net.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');

export const DEFAULT_BASE = 'https://www.googleapis.com/calendar/v3';
const DAYS = 7;
const MAX_CALENDARS = 20;

const pad = n => String(n).padStart(2, '0');
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

function instant(t) {
    if (typeof t?.dateTime !== 'string')
        return null;
    const d = new Date(t.dateTime);
    return isNaN(d.getTime()) ? null : d;
}

// Takvim API etkinlik öğeleri -> [{title, start, end, allDay, location, key}]
// Tüm gün: start 'YYYY-MM-DD', end son günün kendisi (API'nin dışlayıcı end.date'inden bir gün önce).
// Zamanlı: start/end ISO anı (saat dilimi farkları anlara çevrilir). İptal edilen ve reddedilenler atlanır.
export function eventsFromItems(items) {
    const out = [];
    for (const e of Array.isArray(items) ? items : []) {
        if (!e || e.status === 'cancelled')
            continue;
        if ((e.attendees ?? []).some(a => a?.self && a.responseStatus === 'declined'))
            continue;
        const title = typeof e.summary === 'string' && e.summary.trim() ? e.summary : '(No title)';
        const location = typeof e.location === 'string' ? e.location : '';
        if (isDate(e.start?.date)) {
            const last = isDate(e.end?.date) && e.end.date > e.start.date ? addDays(e.end.date, -1) : e.start.date;
            out.push({title, start: e.start.date, end: last, allDay: true, location, key: `${e.iCalUID ?? ''}|${e.start.date}`});
            continue;
        }
        const s = instant(e.start);
        if (!s)
            continue;
        const en = instant(e.end);
        out.push({title, start: s.toISOString(), end: en ? en.toISOString() : null, allDay: false, location,
            key: `${e.iCalUID ?? ''}|${s.toISOString()}`});
    }
    return out;
}

// Birden çok takvimin listesini birleştirir (aynı etkinlik birden çok takvimde: tek kez) ve sıralar.
export function mergeEvents(lists) {
    const seen = new Set();
    const out = [];
    for (const ev of lists.flat()) {
        if (ev.key !== '|' + ev.start && seen.has(ev.key))
            continue;
        seen.add(ev.key);
        const {key: _k, ...rest} = ev;
        out.push(rest);
    }
    return out.sort((a, b) => {
        const ka = a.allDay ? `${a.start}T00` : a.start;
        const kb = b.allDay ? `${b.start}T00` : b.start;
        return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
}

// opts: {base, token, cancellable, timeoutMs, now}. Dönüş: {calendars, events}
export async function fetchEvents(opts) {
    const {base = DEFAULT_BASE, token, cancellable = null, timeoutMs = 20000, now = new Date()} = opts;
    const dl = withDeadline(cancellable, timeoutMs);
    const session = new Soup.Session({timeout: Math.ceil(timeoutMs / 1000), idle_timeout: Math.ceil(timeoutMs / 1000),
        user_agent: 'sidekick-ai'});
    const get = async (path, params) => {
        const q = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
        let msg;
        try {
            msg = Soup.Message.new('GET', `${base}${path}?${q}`);
        } catch (_e) {
            msg = null;
        }
        if (!msg)
            throw new NetError('protocol', 'bad url');
        msg.get_request_headers().append('Authorization', `Bearer ${token}`);
        let bytes;
        try {
            bytes = await session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, dl.cancellable);
        } catch (e) {
            throw classify(e, dl);
        }
        const status = msg.get_status();
        if (status === 401)
            throw new NetError('auth');
        if (status < 200 || status > 299)
            throw new NetError('server', `HTTP ${status}`);
        try {
            return JSON.parse(new TextDecoder().decode(bytes.get_data()));
        } catch (_e) {
            throw new NetError('protocol', 'bad json');
        }
    };
    try {
        const list = await get('/users/me/calendarList', {fields: 'items(id,selected,hidden)'});
        const ids = (list.items ?? []).filter(c => c?.selected && !c.hidden && typeof c.id === 'string')
            .map(c => c.id).slice(0, MAX_CALENDARS);
        const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const timeMin = day0.toISOString();
        const timeMax = new Date(day0.getFullYear(), day0.getMonth(), day0.getDate() + DAYS).toISOString();
        const results = await Promise.allSettled(ids.map(id => get(`/calendars/${encodeURIComponent(id)}/events`, {
            timeMin, timeMax, singleEvents: 'true', orderBy: 'startTime', maxResults: '100',
            fields: 'items(status,summary,location,start,end,iCalUID,attendees(self,responseStatus))',
        })));
        const bad = results.filter(r => r.status === 'rejected').map(r => classify(r.reason, dl));
        const auth = bad.find(e => e.cls === 'auth');
        if (auth)
            throw auth;
        if (bad.length && bad.length === results.length)
            throw bad[0];
        const lists = results.filter(r => r.status === 'fulfilled').map(r => eventsFromItems(r.value.items));
        return {calendars: ids.length, events: mergeEvents(lists)};
    } catch (e) {
        throw classify(e, dl);
    } finally {
        dl.dispose();
        session.abort();
    }
}
