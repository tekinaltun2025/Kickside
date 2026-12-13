// Mail ve takvim sağlayıcıları. Arayüzün gördüğü sözleşme:
//   {state, items, error, action, refresh(), onOpen(), accountChanged(), destroy(), onChange}
//   state:  'no-account' | 'unavailable' | 'loading' | 'error' | 'ready'
//   action: hata/kullanılamaz durumunda gösterilecek düğme: 'retry' | 'manage' | ''
//   mail ayrıca: unread (gelen kutusundaki toplam okunmamış)
// Yenileme: pencere açılınca (veri 2 dakikadan eskiyse), yenile düğmesiyle, hesap görününce/değişince.
// Arka plan yoklaması yok; aynı anda tek istek. Belirteç yalnızca istek süresince bellekte kalır.
// GNOME Shell gerektirmez. Mail/etkinlik içeriği yazılmaz, günlüğe girmez (yalnızca hata sınıfı ve sayılar).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {DEFAULT_BASE, fetchEvents} from './cal.js';
import {fetchInbox} from './imap-client.js';
import {NetError} from './net.js';

export const STALE_MS = 2 * 60 * 1000;

const NO_SIGN_IN = 'Your Google account needs you to sign in again.';

class FeedProvider {
    // opts: {account(): {path, ...}|null, tokens: {getToken(path, cancellable, ensure)}, monotonic(): ms, staleMs}
    constructor(kind, service, off, opts) {
        this._kind = kind;
        this._service = service;
        this._off = off;
        this._opts = opts;
        this._cancellable = null;
        this._busy = false;
        this._loaded = false;
        this._lastAttempt = null;
        this._destroyed = false;
        this._key = '';
        this._error = '';
        this._action = '';
        this.errorClass = ''; // son hatanın sınıfı (içerik taşımaz)
        this.items = [];
        this.onChange = null;
    }

    _account() {
        return this._opts.account() ?? null;
    }

    _now() {
        return (this._opts.monotonic ?? (() => GLib.get_monotonic_time() / 1000))();
    }

    get state() {
        const a = this._account();
        if (!a)
            return 'no-account';
        if (this._off(a))
            return 'unavailable';
        if (this._error)
            return 'error';
        return this._loaded ? 'ready' : 'loading';
    }

    get error() {
        const a = this.state === 'unavailable';
        return a ? `${this._service} is turned off for this account in Ubuntu's Online Accounts.` : this._error;
    }

    get action() {
        const s = this.state;
        return s === 'unavailable' ? 'manage' : s === 'error' ? this._action : '';
    }

    get refreshing() {
        return this._busy;
    }

    _emit() {
        if (!this._destroyed)
            this.onChange?.();
    }

    _usable() {
        const a = this._account();
        return !!a && !this._off(a) && !this._destroyed && this._opts.enabled?.() !== false;
    }

    // Hesap listesi/bayrakları değişince çağrılır: eski veri atılır, kullanılabilirse yeniden okunur.
    accountChanged() {
        const a = this._account();
        const key = a ? JSON.stringify(a) : '';
        if (key === this._key)
            return;
        this._key = key;
        this._cancellable?.cancel();
        this._busy = false;
        this._loaded = false;
        this._lastAttempt = null;
        this._error = '';
        this._action = '';
        this.items = [];
        this._reset?.();
        this._emit();
        if (this._usable())
            this.refresh();
    }

    // Pencere açıldığında: veri 2 dakikadan eskiyse (ya da hiç okunmadıysa) yenile.
    onOpen() {
        if (!this._usable() || this._busy)
            return;
        if (this._lastAttempt === null || this._now() - this._lastAttempt >= (this._opts.staleMs ?? STALE_MS))
            this.refresh();
    }

    refresh() {
        if (!this._usable() || this._busy)
            return;
        this._busy = true;
        this._error = '';
        this.errorClass = '';
        this._lastAttempt = this._now();
        this._cancellable = new Gio.Cancellable();
        this._emit();
        this._run(this._cancellable).catch(e => log(`sidekick-ai: ${this._kind} yenileme beklenmedik hata: ${e?.name}`));
    }

    async _attempt(a, c, ensure) {
        const {token} = await this._opts.tokens.getToken(a.path, c, ensure);
        return this._fetch(a, token, c);
    }

    async _run(c) {
        let result = null;
        let err = null;
        const a = this._account();
        try {
            try {
                result = await this._attempt(a, c, false);
            } catch (e) {
                if (!(e instanceof NetError) || e.cls !== 'auth' || c.is_cancelled())
                    throw e;
                result = await this._attempt(a, c, true); // kimlik hatasında bir kez yenile
            }
        } catch (e) {
            err = e instanceof NetError ? e : new NetError('protocol');
        }
        if (this._destroyed || c.is_cancelled() || c !== this._cancellable)
            return; // yok edildi ya da hesap değişti: sonuç atılır
        this._busy = false;
        if (err) {
            this._fail(err.cls);
        } else {
            this._loaded = true;
            this._apply(result);
        }
        this._emit();
    }

    _fail(cls) {
        log(`sidekick-ai: ${this._kind} yenileme başarısız: ${cls}`);
        this.errorClass = cls;
        this._action = 'retry';
        const s = this._service === 'Mail' ? 'Gmail' : 'Google Calendar';
        if (cls === 'auth') {
            if (this._account()?.attentionNeeded) {
                this._error = NO_SIGN_IN;
                this._action = 'manage';
            } else {
                this._error = 'Could not sign in to Google. Try again.';
            }
        } else if (cls === 'network') {
            this._error = `Could not reach ${s}. Check your connection.`;
        } else if (cls === 'timeout') {
            this._error = `${s} took too long to answer.`;
        } else if (cls === 'tls') {
            this._error = `Could not make a secure connection to ${s}.`;
        } else if (cls === 'server') {
            this._error = `${s} refused the request.`;
        } else {
            this._error = `${s} sent an unexpected reply.`;
        }
    }

    destroy() {
        this._destroyed = true;
        this._cancellable?.cancel();
        this._busy = false;
        this.onChange = null;
    }
}

// opts: FeedProvider seçenekleri + {imap: {host, port, tls, timeoutMs}} (sınama için üzerine yazılır)
export class MailProvider extends FeedProvider {
    constructor(opts) {
        super('mail', 'Mail', a => !!a.mailDisabled, opts);
        this.unread = 0;
    }

    _reset() {
        this.unread = 0;
    }

    async _fetch(a, token, c) {
        const email = a.email || a.identity;
        const o = this._opts.imap ?? {};
        return fetchInbox({
            host: o.host ?? (a.imapHost || 'imap.gmail.com'), port: o.port ?? 993, tls: o.tls ?? true,
            timeoutMs: o.timeoutMs ?? 25000, user: a.imapUser || email, email, token, cancellable: c,
        });
    }

    _apply(r) {
        this.items = r.items;
        this.unread = r.unread;
    }
}

export class CalendarProvider extends FeedProvider {
    constructor(opts) {
        super('cal', 'Calendar', a => !!a.calendarDisabled, opts);
    }

    async _fetch(_a, token, c) {
        const o = this._opts.http ?? {};
        return fetchEvents({base: o.base ?? DEFAULT_BASE, timeoutMs: o.timeoutMs ?? 20000, token, cancellable: c,
            now: this._opts.now ? this._opts.now() : new Date()});
    }

    _apply(r) {
        this.items = r.events;
        this.calendars = r.calendars;
    }
}
