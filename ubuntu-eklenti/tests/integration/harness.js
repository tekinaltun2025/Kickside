import System from 'system';

const tests = [];
export const test = (name, fn) => tests.push({name, fn});

const show = v => JSON.stringify(v);
export function eq(actual, expected, msg = '') {
    if (show(actual) !== show(expected))
        throw new Error(`${msg}\n  beklenen: ${show(expected)}\n  gelen:    ${show(actual)}`);
}
export function ok(cond, msg = 'koşul sağlanmadı') {
    if (!cond) throw new Error(msg);
}

export async function run(file, cleanup = () => {}) {
    let failed = 0;
    for (const t of tests) {
        try {
            await t.fn();
            print(`  ok   ${t.name}`);
        } catch (e) {
            failed++;
            print(`  FAIL ${t.name}\n       ${String(e.message).replace(/\n/g, '\n       ')}`);
        }
    }
    cleanup();
    print(`${file}: ${tests.length - failed}/${tests.length} geçti`);
    System.exit(failed ? 1 : 0);
}
