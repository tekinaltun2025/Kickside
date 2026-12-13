// Asenkron, salt-okunur IMAP istemcisi (Gmail, XOAUTH2). Yenileme başına tek kısa ömürlü bağlantı.
// Yalnızca EXAMINE / SEARCH / FETCH BODY.PEEK kullanılır; STORE yok, bayrak değişmez.
// GNOME Shell gerektirmez: düz gjs altında da çalışır. Mail içeriği yazılmaz, günlüğe girmez.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {concat, classify, NetError, withDeadline} from './net.js';
import {findResponseEnd, parseFetch, parseResponse, parseSearch, toMailItem, xoauth2} from './imap-parse.js';

Gio._promisify(Gio.SocketClient.prototype, 'connect_to_host_async', 'connect_to_host_finish');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async', 'read_bytes_finish');
Gio._promisify(Gio.OutputStream.prototype, 'write_all_async', 'write_all_finish');

export const ALL_LIMIT = 25;
export const UNREAD_LIMIT = 20;
const FETCH_ITEMS = '(UID FLAGS INTERNALDATE X-GM-THRID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)])';

class ImapSession {
    constructor(conn, cancellable) {
        this._conn = conn;
        this._in = conn.get_input_stream();
        this._out = conn.get_output_stream();
        this._c = cancellable;
        this._buf = new Uint8Array(0);
        this._n = 0;
    }

    async _readResponse() {
        for (;;) {
            const end = findResponseEnd(this._buf, 0);
            if (end >= 0) {
                const resp = this._buf.slice(0, end);
                this._buf = this._buf.slice(end);
                return resp;
            }
            const chunk = await this._in.read_bytes_async(65536, GLib.PRIORITY_DEFAULT, this._c);
            if (chunk.get_size() === 0)
                throw new NetError('network', 'connection closed');
            this._buf = concat(this._buf, chunk.toArray());
        }
    }

    async _write(text) {
        await this._out.write_all_async(new TextEncoder().encode(text), GLib.PRIORITY_DEFAULT, this._c);
    }

    async greeting() {
        const r = parseResponse(await this._readResponse());
        if (r.kind !== 'untagged' || r.name !== 'OK')
            throw new NetError('server', 'bad greeting');
    }

    // Komutu gönderir, etiketli yanıta kadar okur. Etiketsiz yanıtlar onUntagged'a gider.
    async command(text, onUntagged = () => {}, {auth = false} = {}) {
        const tag = `A${++this._n}`;
        await this._write(`${tag} ${text}\r\n`);
        for (;;) {
            const r = parseResponse(await this._readResponse());
            if (r.kind === 'continuation') {
                // XOAUTH2 hata durumunda sunucu hata JSON'unu devam isteğiyle yollar; boş satırla bitir.
                await this._write('\r\n');
            } else if (r.kind === 'untagged') {
                onUntagged(r);
            } else if (r.tag === tag) {
                if (r.status === 'OK')
                    return;
                throw new NetError(auth ? 'auth' : 'server', `${r.status}`);
            }
        }
    }

    // Eşzamansız kapatma; sonucu beklenmez.
    close() {
        this._conn.close_async(GLib.PRIORITY_DEFAULT, null, (c, res) => {
            try {
                c.close_finish(res);
            } catch (_e) {
                // kapanış hatası önemsiz
            }
        });
    }
}

// opts: {host, port, tls, user, email, token, cancellable, timeoutMs, allLimit, unreadLimit}
// Dönüş: {unread: toplam okunmamış, items: [{uid, from, subject, date, unread, link}] (en yeniden eskiye)}
export async function fetchInbox(opts) {
    const {host, port = 993, tls = true, user, email, token, cancellable = null, timeoutMs = 25000,
        allLimit = ALL_LIMIT, unreadLimit = UNREAD_LIMIT} = opts;
    const dl = withDeadline(cancellable, timeoutMs);
    let session = null;
    try {
        const client = new Gio.SocketClient({tls});
        let conn;
        try {
            conn = await client.connect_to_host_async(`${host}:${port}`, port, dl.cancellable);
        } catch (e) {
            throw classify(e, dl);
        }
        session = new ImapSession(conn, dl.cancellable);
        await session.greeting();
        await session.command(`AUTHENTICATE XOAUTH2 ${xoauth2(user, token)}`, () => {}, {auth: true});

        let exists = 0;
        await session.command('EXAMINE INBOX', r => {
            if (r.name === 'EXISTS')
                exists = r.num;
        });

        let unseen = [];
        await session.command('UID SEARCH UNSEEN', r => {
            if (r.name === 'SEARCH')
                unseen = parseSearch(r);
        });

        const byUid = new Map();
        const collect = r => {
            if (r.name !== 'FETCH')
                return;
            const f = parseFetch(r);
            if (f.uid)
                byUid.set(f.uid, toMailItem(f, email));
        };
        if (exists > 0)
            await session.command(`FETCH ${Math.max(1, exists - allLimit + 1)}:${exists} ${FETCH_ITEMS}`, collect);
        const newestUnseen = unseen.sort((a, b) => b - a).slice(0, unreadLimit).filter(u => !byUid.has(u));
        if (newestUnseen.length)
            await session.command(`UID FETCH ${newestUnseen.join(',')} ${FETCH_ITEMS}`, collect);

        try {
            await session._write(`A${++session._n} LOGOUT\r\n`);
        } catch (_e) {
            // çıkış nezaket gereği; sonucu önemsiz
        }
        return {unread: unseen.length, items: [...byUid.values()].sort((a, b) => b.uid - a.uid)};
    } catch (e) {
        throw classify(e, dl);
    } finally {
        dl.dispose();
        session?.close();
    }
}
