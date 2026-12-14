// GERÇEK claude ile iki turlu sohbet (düz gjs). İstem, yanıt ve bağlam asla yazdırılmaz: yalnızca sayılar ve sınıflar.
import GLib from 'gi://GLib';

import {ClaudeBackend} from '../../sidekick-ai@tekinaltun/lib/claude-backend.js';
import {buildContext} from '../../sidekick-ai@tekinaltun/lib/context.js';

const b = new ClaudeBackend({log: () => {}});
print(`available: ${b.available}`);
const ctx = buildContext({data: {tasks: []}, events: [], calReady: false, now: new Date()});
const ids = [];
const ask = async (n, text) => {
    let chunks = 0;
    const t0 = GLib.get_monotonic_time();
    let r = null, err = 'ok';
    try {
        r = await b.send(text, {onText: () => chunks++, context: ctx});
    } catch (e) {
        err = e.kind ?? 'unexpected';
    }
    ids.push(b.sessionId);
    print(`turn${n}: ${err}, reply ${r ? r.text.length : 0} chars, chunks ${chunks} (streamed: ${chunks > 1}), ${Math.round((GLib.get_monotonic_time() - t0) / 1000)} ms`);
    return err === 'ok';
};
if (b.available && await ask(1, 'Remember the word "pelican". Reply with one short sentence.'))
    await ask(2, 'What word did I ask you to remember? Answer in one short sentence.');
print(`same session on turn 2: ${ids.length === 2 && !!ids[0] && ids[0] === ids[1]}`);
b.destroy();
