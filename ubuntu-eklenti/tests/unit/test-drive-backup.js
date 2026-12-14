import {test, eq, ok, run} from './harness.js';
import {FILES, MAX_WAIT_MS, SAVE_DELAY_MS, STARTUP_DELAY_MS, dueIn, startupDelay, statusText} from '../../sidekick-ai@tekinaltun/lib/drive-backup.js';

const MIN = 60000;

test('sabitler: kayıttan 5 dk, en çok 15 dk, açılışta 1 dk; yedeklenen iki dosya', () => {
    eq([SAVE_DELAY_MS, MAX_WAIT_MS, STARTUP_DELAY_MS], [5 * MIN, 15 * MIN, MIN]);
    eq(FILES, ['data.json', 'chats.json']);
});

test('zamanlama: ilk kayıttan 5 dk sonra; her yeni kayıtta sayaç yeniden başlar', () => {
    eq(dueIn(0, 0), 5 * MIN);
    eq(dueIn(2 * MIN, 0), 5 * MIN, 'ikinci kayıt: yine kayıttan 5 dk');
    eq(dueIn(9 * MIN, 0), 5 * MIN);
});

test('zamanlama: ilk bekleyen değişiklikten 15 dk sonra mutlaka çalışır', () => {
    eq(dueIn(12 * MIN, 0), 3 * MIN, '12. dk kaydı: 15. dk\'ya 3 dk');
    eq(dueIn(14 * MIN, 0), MIN);
    eq(dueIn(15 * MIN, 0), 0);
    eq(dueIn(20 * MIN, 0), 0, 'tavan geçtiyse hemen');
    // süregiden kayıt akışı: hiç sessizlik olmasa da 15 dk'da çalışır
    let t = 0, fires = null;
    while (fires === null) {
        const d = dueIn(t, 0);
        if (t + d <= 15 * MIN && d < 5 * MIN) fires = t + d;
        t += MIN;
        if (t > 60 * MIN) break;
    }
    eq(fires, 15 * MIN);
});

test('açılış: yerel dosya son başarılı yedekten yeniyse 1 dk, değilse kurulmaz', () => {
    const ok1 = new Date(2026, 11, 12, 10, 0).toISOString();
    const before = new Date(2026, 11, 12, 9, 0).getTime();
    const after = new Date(2026, 11, 12, 11, 0).getTime();
    eq(startupDelay(ok1, [before]), null);
    eq(startupDelay(ok1, [before, after]), MIN);
    eq(startupDelay(null, [before]), MIN, 'hiç yedek yoksa');
    eq(startupDelay('bozuk', [before]), MIN);
    eq(startupDelay(ok1, []), null, 'yerel dosya yoksa');
    eq(startupDelay(null, []), null);
});

test('durum satırı: tüm metinler ve öncelik sırası', () => {
    const now = new Date(2026, 11, 13, 15, 0);
    const base = {status: 'idle', reason: null, lastOkAt: null, lastError: null};
    eq(statusText(base, now), 'Not backed up yet');
    eq(statusText({...base, status: 'running'}, now), 'Backing up…');
    eq(statusText({...base, lastError: 'failed'}, now), 'Backup failed. Check your connection and try again.');
    eq(statusText({...base, lastError: 'timeout', lastOkAt: new Date(2026, 11, 13, 9, 0).toISOString()}, now), 'Backup failed. Check your connection and try again.');
    eq(statusText({...base, status: 'unavailable', reason: 'no-rclone'}, now), 'rclone is not installed.');
    eq(statusText({...base, status: 'unavailable', reason: 'no-remote'}, now), 'No Google Drive connection named "gdrive" in rclone.');
    eq(statusText({...base, status: 'unavailable', reason: 'no-remote', lastError: 'failed'}, now), 'No Google Drive connection named "gdrive" in rclone.');
    eq(statusText({...base, status: 'running', lastError: 'failed'}, now), 'Backing up…');
});

test('durum satırı: son başarı zamanı Today / Yesterday / ay gün', () => {
    const now = new Date(2026, 11, 13, 15, 0);
    const st = d => ({status: 'idle', reason: null, lastOkAt: d.toISOString(), lastError: null});
    eq(statusText(st(new Date(2026, 11, 13, 14, 32)), now), 'Last backup: Today 14:32');
    eq(statusText(st(new Date(2026, 11, 13, 0, 5)), now), 'Last backup: Today 00:05');
    eq(statusText(st(new Date(2026, 11, 12, 9, 10)), now), 'Last backup: Yesterday 09:10');
    eq(statusText(st(new Date(2026, 11, 10, 18, 5)), now), 'Last backup: Dec 10 18:05');
    eq(statusText(st(new Date(2026, 10, 30, 8, 0)), now), 'Last backup: Nov 30 08:00');
    eq(statusText(st(new Date(2026, 11, 1, 23, 59)), new Date(2027, 0, 1, 10, 0)), 'Last backup: Dec 1 23:59', 'ay önceki gün: yıl başında da ay gün biçimi');
});

run('drive-backup');
