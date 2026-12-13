// GERÇEK hesapla salt-okunur denetim: düz gjs, gerçek oturum veri yolu, gerçek GOA hesabı, gerçek Gmail IMAP ve Takvim.
// YALNIZCA sayılar ve durum adları yazdırır. Belirteç, adres, gönderen, konu, etkinlik başlığı ya da yer ASLA yazdırılmaz.
import GLib from 'gi://GLib';

import {Accounts} from '../../sidekick-ai@tekinaltun/ui/accounts.js';
import {GoaTokens} from '../../sidekick-ai@tekinaltun/lib/goa-token.js';
import {CalendarProvider, MailProvider} from '../../sidekick-ai@tekinaltun/lib/providers.js';

const sleep = ms => new Promise(res => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    res();
    return GLib.SOURCE_REMOVE;
}));
async function until(cond, ms) {
    for (let t = 0; t < ms && !cond(); t += 50)
        await sleep(50);
    return cond();
}
const filled = (items, key) => items.filter(x => typeof x[key] === 'string' && x[key].trim() !== '').length;

const accounts = new Accounts(() => {});
await until(() => accounts.account !== null, 8000);
const a = accounts.account;
print(`account: ${a ? 'found' : 'none'}${a ? ` mailDisabled=${a.mailDisabled} calendarDisabled=${a.calendarDisabled} attentionNeeded=${a.attentionNeeded}` : ''}`);

const tokens = new GoaTokens();
const opts = {account: () => accounts.account, tokens};
for (const [name, p] of [['mail', new MailProvider(opts)], ['calendar', new CalendarProvider(opts)]]) {
    p.refresh();
    await sleep(50);
    await until(() => !p.refreshing, 60000);
    if (name === 'mail') {
        print(`mail: state=${p.state} fetched=${p.items.length} unread_total=${p.unread} ` +
            `with_sender=${filled(p.items, 'from')} with_subject=${filled(p.items, 'subject')} with_link=${filled(p.items, 'link')} ` +
            `with_date=${filled(p.items, 'date')} error_class=${p.errorClass || 'none'}`);
    } else {
        print(`calendar: state=${p.state} calendars=${p.calendars ?? 0} events=${p.items.length} ` +
            `all_day=${p.items.filter(e => e.allDay).length} error_class=${p.errorClass || 'none'}`);
    }
    p.destroy();
}
accounts.destroy();
