import {test, eq, ok, run} from './harness.js';
import * as M from '../../sidekick-ai@tekinaltun/lib/model.js';
import {cleanSettings, defaultSettings, resolveTheme, visibleTabs, ensureTab} from '../../sidekick-ai@tekinaltun/lib/settings.js';

const DEF = {theme: 'system', showMail: true, showCal: true, voiceReply: true, mailFilter: 'all', sizeLeft: 0, sizeRight: 0, listHeight: null, driveBackup: true};

test('varsayılan ayarlar', () => {
    eq(defaultSettings(), DEF);
    eq(M.emptyData().settings, DEF);
});

test('sanitize: settings olmayan eski dosya varsayılanla yüklenir', () => {
    const d = M.sanitize({version: 1, tasks: [], notes: []});
    eq(d.settings, DEF);
});

test('sanitize: geçerli ayarlar korunur', () => {
    const d = M.sanitize({tasks: [], notes: [], settings: {theme: 'dark', showMail: false, showCal: false, voiceReply: false, mailFilter: 'unread', sizeLeft: 0, sizeRight: 0, listHeight: null, driveBackup: true}});
    eq(d.settings, {theme: 'dark', showMail: false, showCal: false, voiceReply: false, mailFilter: 'unread', sizeLeft: 0, sizeRight: 0, listHeight: null, driveBackup: true});
});

test('sanitize: bozuk değerler alan alan varsayılana döner', () => {
    eq(cleanSettings({theme: 'mor', showMail: 'evet', showCal: false, voiceReply: 1}),
        {theme: 'system', showMail: true, showCal: false, voiceReply: true, mailFilter: 'all', sizeLeft: 0, sizeRight: 0, listHeight: null, driveBackup: true});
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

test('boyut ayarları: varsayılan, sınırlama, geçersiz değer varsayılana döner', () => {
    eq([defaultSettings().sizeLeft, defaultSettings().sizeRight, defaultSettings().listHeight], [0, 0, null]);
    const sz = raw => {
        const c = cleanSettings(raw);
        return [c.sizeLeft, c.sizeRight, c.listHeight];
    };
    eq(sz({sizeLeft: 60, sizeRight: 100, listHeight: 300}), [60, 100, 300]);
    eq(sz({sizeLeft: 500, sizeRight: 10, listHeight: 5000}), [270, 0, 1080], 'sol 270 olunca sağ ek kalmaz');
    eq(sz({sizeLeft: 100, sizeRight: 250, listHeight: 10}), [100, 170, 140], 'toplam 270');
    eq(sz({sizeLeft: -5, sizeRight: -1, listHeight: 139}), [0, 0, 140]);
    eq(sz({sizeLeft: 'x', sizeRight: 1.5, listHeight: 'uzun'}), [0, 0, null]);
    eq(sz({sizeLeft: null, sizeRight: NaN, listHeight: NaN}), [0, 0, null]);
    eq(sz({listHeight: null}), [0, 0, null]);
    eq(sz({}), [0, 0, null]);
});

test('driveBackup: varsayılan true; geçerli bool korunur, bozuk değer varsayılana döner, tanınmayan alan korunur', () => {
    eq(defaultSettings().driveBackup, true);
    eq(cleanSettings({driveBackup: false}).driveBackup, false);
    eq(cleanSettings({driveBackup: true}).driveBackup, true);
    for (const bad of ['evet', 0, null, undefined, [false]])
        eq(cleanSettings({driveBackup: bad}).driveBackup, true);
    eq(cleanSettings({driveBackup: false, gelecek: 7}).gelecek, 7);
    eq(M.sanitize({tasks: [], notes: [], settings: {driveBackup: false}}).settings.driveBackup, false);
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
