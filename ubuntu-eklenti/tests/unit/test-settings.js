import {test, eq, ok, run} from './harness.js';
import * as M from '../../sidekick-ai@tekinaltun/lib/model.js';
import {cleanSettings, defaultSettings, resolveTheme, visibleTabs, ensureTab} from '../../sidekick-ai@tekinaltun/lib/settings.js';

const DEF = {theme: 'system', showMail: true, showCal: true, voiceReply: true, mailFilter: 'all'};

test('varsayılan ayarlar', () => {
    eq(defaultSettings(), DEF);
    eq(M.emptyData().settings, DEF);
});

test('sanitize: settings olmayan eski dosya varsayılanla yüklenir', () => {
    const d = M.sanitize({version: 1, tasks: [], notes: []});
    eq(d.settings, DEF);
});

test('sanitize: geçerli ayarlar korunur', () => {
    const d = M.sanitize({tasks: [], notes: [], settings: {theme: 'dark', showMail: false, showCal: false, voiceReply: false, mailFilter: 'unread'}});
    eq(d.settings, {theme: 'dark', showMail: false, showCal: false, voiceReply: false, mailFilter: 'unread'});
});

test('sanitize: bozuk değerler alan alan varsayılana döner', () => {
    eq(cleanSettings({theme: 'mor', showMail: 'evet', showCal: false, voiceReply: 1}),
        {theme: 'system', showMail: true, showCal: false, voiceReply: true, mailFilter: 'all'});
    for (const bad of [null, 5, 'x', [], undefined])
        eq(cleanSettings(bad), DEF);
});

test('mailFilter: varsayılan all; geçerli değerler korunur, bozuk değer all olur', () => {
    eq(defaultSettings().mailFilter, 'all');
    for (const f of ['all', 'read', 'unread'])
        eq(cleanSettings({mailFilter: f}).mailFilter, f);
    for (const bad of ['unseen', 1, null, undefined, ['all']])
        eq(cleanSettings({mailFilter: bad}).mailFilter, 'all');
});

test('tema çözümü: sistem şemayı izler, açık/koyu zorlar', () => {
    eq(resolveTheme('system', true), 'dark');
    eq(resolveTheme('system', false), 'light');
    eq(resolveTheme('light', true), 'light');
    eq(resolveTheme('dark', false), 'dark');
});

test('görünür sekmeler ve gizlenen sekmeden Görevler\'e düşme', () => {
    eq(visibleTabs(DEF).map(t => t.key), ['tasks', 'notes', 'mail', 'cal', 'asst']);
    eq(visibleTabs(DEF).map(t => t.title), ['Tasks', 'Notes', 'Mail', 'Calendar', 'Assistant']);
    const s = {...DEF, showMail: false};
    eq(visibleTabs(s).map(t => t.key), ['tasks', 'notes', 'cal', 'asst']);
    eq(ensureTab('mail', s), 'tasks');
    eq(ensureTab('cal', s), 'cal');
    eq(ensureTab('cal', {...s, showCal: false}), 'tasks');
    eq(ensureTab('asst', {...s, showCal: false}), 'asst');
});

run('settings');
