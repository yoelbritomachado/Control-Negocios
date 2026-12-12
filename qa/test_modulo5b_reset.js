/* MÓDULO 5b — reset de fábrica en sandbox.
 * Debe borrar operación y catálogos, y PRESERVAR configuración (settings) y los respaldos.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');

const REPO = 'D:/mch_crm_full';
const SRC = path.join(REPO, 'server/inventory.db');
const SANDBOX = path.join(os.tmpdir(), 'reset_sandbox.db');
const BACKUPS = path.join(os.tmpdir(), 'reset_sandbox_backups');
const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}`;

const checks = [];
const ok = (name, pass, extra) => { checks.push({ name, pass: !!pass, extra }); };

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(SANDBOX + suffix, { force: true });
fs.rmSync(BACKUPS, { recursive: true, force: true });
fs.mkdirSync(BACKUPS, { recursive: true });
fs.writeFileSync(path.join(BACKUPS, 'respaldo_viejo.zip'), 'contenido de prueba');
{
    const src = new Database(SRC, { readonly: true });
    src.exec(`VACUUM INTO '${SANDBOX.replace(/\\/g, '/').replace(/'/g, "''")}'`);
    src.close();
}
const db = new Database(SANDBOX);
db.pragma('journal_mode = WAL');

const owner = db.prepare("SELECT id, username FROM users WHERE role='owner' AND COALESCE(is_archived,0)=0 LIMIT 1").get();
db.prepare("UPDATE users SET session_token='TOK_OWNER' WHERE id=?").run(owner.id);
// Marcador de configuración y una fila operativa que sí debe borrarse
db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('QA_RESET_MARKER','sigue-ahi')").run();
// Fondo de kiosco ficticio para comprobar que el reset también lo limpia
try {
    db.prepare(`INSERT INTO seller_funds (id, company_id, inventory_id, business, origin_user_id, amount_total, currency, custodian_user_id, available, status, created_at)
                VALUES ('qa-fund-reset', 1, 'mis_ch_1', 'MCH', ?, 1000, 'CUP', ?, 1, 'CARRY_PENDING', datetime('now','localtime'))`).run(owner.id, owner.id);
} catch (e) { console.log('aviso seller_funds:', e.message); }

const before = {
    sales: db.prepare('SELECT COUNT(*) c FROM sales').get().c,
    products: db.prepare('SELECT COUNT(*) c FROM products').get().c,
    users: db.prepare('SELECT COUNT(*) c FROM users').get().c
};

(async () => {
    const child = spawn(process.execPath, ['index.js'], {
        cwd: path.join(REPO, 'server'),
        env: { ...process.env, DB_PATH: SANDBOX, PORT: String(PORT), BACKUP_DIR: BACKUPS, UPLOAD_DIR: path.join(os.tmpdir(), 'reset_sandbox_uploads') },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let bootLog = '';
    child.stdout.on('data', d => { bootLog += d.toString(); });
    child.stderr.on('data', d => { bootLog += d.toString(); });
    try {
        let up = false;
        for (let i = 0; i < 60 && !up; i++) {
            try { const r = await fetch(`${BASE}/api/health`); up = r.ok; } catch (_) { await new Promise(r => setTimeout(r, 500)); }
        }
        ok('servidor arriba', up);
        if (!up) throw new Error(bootLog.slice(-600));

        const noConfirm = await fetch(`${BASE}/api/factory-reset`, {
            method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer TOK_OWNER' },
            body: JSON.stringify({})
        });
        ok('exige confirmación RESET', noConfirm.status === 400, noConfirm.status);

        const reset = await fetch(`${BASE}/api/factory-reset`, {
            method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer TOK_OWNER' },
            body: JSON.stringify({ confirm: 'RESET', backup: false })
        });
        let body = null; try { body = await reset.json(); } catch (_) {}
        ok('reset ejecutado', reset.status === 200, body);

        const after = {
            sales: db.prepare('SELECT COUNT(*) c FROM sales').get().c,
            products: db.prepare('SELECT COUNT(*) c FROM products').get().c,
            users: db.prepare('SELECT COUNT(*) c FROM users').get().c,
            settings: db.prepare("SELECT value FROM settings WHERE key='QA_RESET_MARKER'").get()?.value,
            funds: (() => { try { return db.prepare('SELECT COUNT(*) c FROM seller_funds').get().c; } catch (_) { return 'sin tabla'; } })()
        };
        ok('borró las ventas', before.sales > 0 && after.sales === 0, { before: before.sales, after: after.sales });
        ok('borró los productos', after.products === 0, after.products);
        ok('borró los fondos de kiosco', after.funds === 0, after.funds);
        ok('PRESERVÓ la configuración', after.settings === 'sigue-ahi', after.settings);
        ok('PRESERVÓ los usuarios', after.users >= before.users, { before: before.users, after: after.users });
        ok('PRESERVÓ los respaldos en disco', fs.existsSync(path.join(BACKUPS, 'respaldo_viejo.zip')));
    } catch (e) {
        ok('sin excepción', false, e.message);
    } finally {
        child.kill();
        await new Promise(r => setTimeout(r, 300));
        const passed = checks.filter(c => c.pass).length;
        for (const c of checks) console.log((c.pass ? 'OK  ' : 'FAIL') + ' · ' + c.name, c.pass ? '' : JSON.stringify(c.extra));
        console.log(`\n${passed}/${checks.length} comprobaciones`);
        try { db.close(); } catch (_) {}
        for (const suffix of ['', '-wal', '-shm']) fs.rmSync(SANDBOX + suffix, { force: true });
        fs.rmSync(BACKUPS, { recursive: true, force: true });
        fs.rmSync(path.join(os.tmpdir(), 'reset_sandbox_uploads'), { recursive: true, force: true });
        process.exit(passed === checks.length ? 0 : 1);
    }
})();
