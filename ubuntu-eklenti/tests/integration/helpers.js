// Entegrasyon testleri için sahte IMAP sunucusu (yerel TCP, TLS yok) ve sahte belirteç kaynağı.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {NetError} from '../../sidekick-ai@tekinaltun/lib/net.js';

Gio._promisify(Gio.DataInputStream.prototype, 'read_line_async', 'read_line_finish');
Gio._promisify(Gio.OutputStream.prototype, 'write_all_async', 'write_all_finish');

export const sleep = ms => new Promise(res => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    res();
    return GLib.SOURCE_REMOVE;
}));

export async function until(cond, what = 'koşul', ms = 6000) {
    const t0 = GLib.get_monotonic_time();
    while (!cond()) {
        if ((GLib.get_monotonic_time() - t0) / 1000 > ms)
            throw new Error(`zaman aşımı: ${what}`);
        await sleep(15);
    }
}

export class FakeTokens {
    // fn(ensure, cancellable) -> token ya da Promise<token>
    constructor(fn = () => 'tok') {
        this.fn = fn;
        this.calls = [];
    }

    async getToken(_path, c, ensure) {
        this.calls.push(!!ensure);
        return {token: await this.fn(!!ensure, c)};
    }
}

// İptal edilene kadar asılı kalan belirteç isteği (GOA'nın takılması gibi).
export const hangingToken = (_ensure, c) => new Promise((_res, rej) => {
    c.connect(() => rej(new NetError('cancelled')));
});

const enc = new TextEncoder();
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// mailbox: [{uid, seen, thrid, date: Date, from, subject, split?}] (seq = sıra + 1)
export class FakeImap {
    constructor(mailbox, {goodTokens = ['tok'], hang = false, greeting = '* OK Gimap ready\r\n'} = {}) {
        this.mailbox = mailbox;
        this.goodTokens = goodTokens;
        this.hang = hang;
        this.greeting = greeting;
        this.connections = 0;
        this.clientClosed = 0;
        this.commands = []; // yalnızca komut fiilleri
        this.tokensSeen = [];
        this._conns = new Set();
        this._svc = new Gio.SocketService();
        this.port = this._svc.add_any_inet_port(null);
        this._svc.connect('incoming', (_s, conn) => {
            this._conns.add(conn);
            this._serve(conn).catch(e => log(`sahte IMAP hata: ${e.message}`));
            return true;
        });
        this._svc.start();
    }

    stop() {
        this._svc.stop();
        this._svc.close();
        for (const c of this._conns)
            c.close(null);
    }

    _fetchItem(m) {
        const d = m.date;
        const idate = `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ` +
            `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')} +0000`;
        const hdr = enc.encode(`From: ${m.from}\r\nSubject: ${m.subject}\r\nDate: x\r\n\r\n`);
        const head = enc.encode(`* ${m.seq} FETCH (UID ${m.uid} FLAGS (${m.seen ? '\\Seen' : ''}) INTERNALDATE "${idate}" X-GM-THRID ${m.thrid} BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {${hdr.length}}\r\n`);
        return {head, hdr, tail: enc.encode(')\r\n'), split: !!m.split};
    }

    async _serve(conn) {
        const dis = Gio.DataInputStream.new(conn.get_input_stream());
        dis.set_newline_type(Gio.DataStreamNewlineType.CR_LF);
        const out = conn.get_output_stream();
        const send = s => out.write_all_async(typeof s === 'string' ? enc.encode(s) : s, GLib.PRIORITY_DEFAULT, null);
        const readLine = async () => {
            try {
                const [line] = await dis.read_line_async(GLib.PRIORITY_DEFAULT, null);
                return line === null ? null : new TextDecoder().decode(line);
            } catch (_e) {
                return null;
            }
        };
        this.connections++;
        await send(this.greeting);
        for (;;) {
            const line = await readLine();
            if (line === null) {
                this.clientClosed++;
                return;
            }
            if (this.hang)
                continue; // hiçbir komuta yanıt verme
            const sp = line.indexOf(' ');
            const tag = line.slice(0, sp);
            const cmd = line.slice(sp + 1);
            const verb = cmd.split(' ').slice(0, cmd.startsWith('UID ') ? 2 : 1).join(' ').toUpperCase();
            this.commands.push(verb);
            if (verb === 'AUTHENTICATE') {
                const b64 = cmd.split(' ')[2];
                const raw = new TextDecoder().decode(GLib.base64_decode(b64));
                const token = raw.match(/auth=Bearer (.*)\x01\x01$/)?.[1] ?? '';
                this.tokensSeen.push(token);
                if (this.goodTokens.includes(token)) {
                    await send(`${tag} OK AUTHENTICATE completed\r\n`);
                } else {
                    await send('+ eyJzdGF0dXMiOiI0MDAifQ==\r\n');
                    await readLine(); // istemcinin boş yanıtı
                    await send(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
                }
            } else if (verb === 'EXAMINE') {
                await send(`* ${this.mailbox.length} EXISTS\r\n* OK [UIDVALIDITY 1]\r\n${tag} OK [READ-ONLY] INBOX selected. (Success)\r\n`);
            } else if (verb === 'UID SEARCH') {
                const ids = this.mailbox.filter(m => !m.seen).map(m => m.uid).sort((a, b) => a - b);
                await send(`* SEARCH ${ids.join(' ')}\r\n${tag} OK SEARCH completed (Success)\r\n`);
            } else if (verb === 'FETCH' || verb === 'UID FETCH') {
                const set = cmd.split(' ')[verb === 'FETCH' ? 1 : 2];
                let picked;
                if (verb === 'FETCH') {
                    const [a, b] = set.split(':').map(Number);
                    picked = this.mailbox.filter(m => m.seq >= a && m.seq <= b);
                } else {
                    const want = set.split(',').map(Number);
                    picked = this.mailbox.filter(m => want.includes(m.uid));
                }
                for (const m of picked) {
                    const it = this._fetchItem(m);
                    await send(it.head);
                    if (it.split) {
                        const mid = Math.floor(it.hdr.length / 2);
                        await send(it.hdr.subarray(0, mid));
                        await sleep(80); // literal iki ayrı okumada gelsin
                        await send(it.hdr.subarray(mid));
                    } else {
                        await send(it.hdr);
                    }
                    await send(it.tail);
                }
                await send(`${tag} OK Success\r\n`);
            } else if (verb === 'LOGOUT') {
                await send(`* BYE\r\n${tag} OK LOGOUT completed\r\n`);
                return;
            } else {
                await send(`${tag} BAD unsupported\r\n`);
            }
        }
    }
}

export function mailbox(n, {unseenEvery = 0, base = 1000, date = new Date(Date.UTC(2026, 11, 12, 8, 0, 0))} = {}) {
    return Array.from({length: n}, (_, i) => ({
        seq: i + 1, uid: base + i, seen: unseenEvery ? (i + 1) % unseenEvery !== 0 : true,
        thrid: String(1234567890123456789n + BigInt(i)), date: new Date(date.getTime() + i * 60000),
        from: `Sender ${i + 1} <s${i + 1}@example.com>`, subject: `Subject ${i + 1}`,
    }));
}

export const ACCOUNT = {path: '/org/gnome/OnlineAccounts/Accounts/account_test', identity: 'me@gmail.com', email: 'me@gmail.com',
    imapHost: '', imapUser: '', mailDisabled: false, calendarDisabled: false, attentionNeeded: false};
