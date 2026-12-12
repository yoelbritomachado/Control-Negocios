/* MÓDULO 5 — permisos sin escalada.
 * Comprueba en la API real (sandbox) que:
 *  - el vendedor no entra a nada de administración
 *  - la administradora no ve nada privado del Dueño
 *  - nadie se asciende a sí mismo ni crea roles por encima del suyo
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');

const REPO = 'D:/mch_crm_full';
const SRC = path.join(REPO, 'server/inventory.db');
const SANDBOX = path.join(os.tmpdir(), 'mod5_sandbox.db');
const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}`;

const checks = [];
const ok = (name, pass, extra) => { checks.push({ name, pass: !!pass, extra }); };

for (const suffix of ['', '-wal', '-shm']) fs.rmSync(SANDBOX + suffix, { force: true });
{
    const src = new Database(SRC, { readonly: true });
    src.exec(`VACUUM INTO '${SANDBOX.replace(/\\/g, '/').replace(/'/g, "''")}'`);
    src.close();
}
const db = new Database(SANDBOX);
db.pragma('journal_mode = WAL');

const mk = (username, role, inv) => {
    const ex = db.prepare('SELECT id, username, role FROM users WHERE username=?').get(username);
    if (ex) return ex;
    const info = db.prepare(`INSERT INTO users (username, email, pin, is_verified, role, inventory_id, can_edit, is_archived, is_banned)
                             VALUES (?,?,?,1,?,?,1,0,0)`).run(username, username + '@test.local', '0000', role, inv);
    return { id: Number(info.lastInsertRowid), username, role };
};
const owner = db.prepare("SELECT id, username FROM users WHERE role='owner' AND COALESCE(is_archived,0)=0 LIMIT 1").get();
const admin = mk('admin_perm', 'admin', 'mis_ch_1');
const seller = mk('vendedora_perm', 'seller', 'mis_ch_1');
db.prepare("UPDATE users SET session_token='TOK_OWNER' WHERE id=?").run(owner.id);
db.prepare("UPDATE users SET session_token='TOK_ADMIN' WHERE id=?").run(admin.id);
db.prepare("UPDATE users SET session_token='TOK_SELLER' WHERE id=?").run(seller.id);

(async () => {
    const child = spawn(process.execPath, ['index.js'], {
        cwd: path.join(REPO, 'server'),
        env: { ...process.env, DB_PATH: SANDBOX, PORT: String(PORT) },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let bootLog = '';
    child.stdout.on('data', d => { bootLog += d.toString(); });
    child.stderr.on('data', d => { bootLog += d.toString(); });
    const call = async (method, url, who, body) => {
        const r = await fetch(BASE + url, {
            method,
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + who },
            body: body ? JSON.stringify(body) : undefined
        });
        let j = null; try { j = await r.json(); } catch (_) {}
        return { code: r.status, body: j };
    };
    try {
        let up = false;
        for (let i = 0; i < 60 && !up; i++) {
            try { const r = await fetch(`${BASE}/api/health`); up = r.ok; } catch (_) { await new Promise(r => setTimeout(r, 500)); }
        }
        ok('servidor arriba', up);
        if (!up) throw new Error(bootLog.slice(-600));

        // --- Vendedor: nada de administración ---
        const sellerBlocked = [
            ['GET', '/api/users'],
            ['GET', '/api/banker/summary'],
            ['GET', '/api/wages/diff?period=2026-12'],
            ['GET', '/api/history/currency-purchases'],
            ['GET', '/api/history/divisas-audit'],
            ['GET', '/api/fund/losses'],
            ['GET', '/api/fund/disputes'],
        ];
        for (const [m, u] of sellerBlocked) {
            const r = await call(m, u, 'TOK_SELLER');
            ok(`vendedor bloqueado en ${u}`, r.code === 403 || r.code === 401, r.code);
        }
        const sellerReset = await call('POST', '/api/factory-reset', 'TOK_SELLER', {});
        ok('vendedor no puede resetear el sistema', sellerReset.code === 403 || sellerReset.code === 401, sellerReset.code);

        // --- Vendedor: no se asciende ---
        const patchSelf = await call('PATCH', `/api/users/${seller.id}`, 'TOK_SELLER', { role: 'owner', can_edit: 1 });
        ok('vendedor no se edita a sí mismo por la ruta de usuarios', patchSelf.code === 403, patchSelf.code);
        const me = await call('PATCH', '/api/users/profile/me', 'TOK_SELLER', { role: 'owner', permissions: 'all' });
        const sellerRow = db.prepare('SELECT role, permissions FROM users WHERE id=?').get(seller.id);
        ok('perfil propio no cambia el rol', sellerRow.role === 'seller', { resp: me.code, ...sellerRow });

        // --- Administradora: crea solo vendedores ---
        const adminCreatesOwner = await call('POST', '/api/users', 'TOK_ADMIN', { username: 'intruso_owner', pin: '4827', role: 'owner' });
        ok('admin no crea dueños', adminCreatesOwner.code === 403, adminCreatesOwner.body);
        const adminCreatesAdmin = await call('POST', '/api/users', 'TOK_ADMIN', { username: 'intruso_admin', pin: '4827', role: 'admin' });
        ok('admin no crea administradores', adminCreatesAdmin.code === 403, adminCreatesAdmin.body);
        // Carnet obligatorio en el servidor: sin foto o sin número, no se registra a nadie
        const noPhoto = await call('POST', '/api/users', 'TOK_ADMIN', { username: 'sin_carnet_qa', pin: '4827', role: 'seller', dni_number: '85010112345' });
        ok('rechaza registrar sin foto del carnet', noPhoto.code === 400, noPhoto.body);
        const noNumber = await call('POST', '/api/users', 'TOK_ADMIN', { username: 'sin_numero_qa', pin: '4827', role: 'seller', dni_front: '/uploads/carnet/x.png' });
        ok('rechaza registrar sin número de carnet', noNumber.code === 400, noNumber.body);
        const adminCreatesSeller = await call('POST', '/api/users', 'TOK_ADMIN', {
            username: 'nueva_vendedora_qa', pin: '4827', role: 'seller', inventory_id: 'mis_ch_1',
            dni_number: '85010112345', dni_front: '/uploads/carnet/nueva.png'
        });
        ok('admin sí crea vendedores con carnet', adminCreatesSeller.code === 200 || adminCreatesSeller.code === 201, adminCreatesSeller.body);
        const createdId = adminCreatesSeller.body?.id || adminCreatesSeller.body?.user?.id;
        if (createdId) {
            const clearPhoto = await call('PATCH', `/api/users/${createdId}`, 'TOK_OWNER', { dni_front: null });
            ok('no se puede borrar la foto del carnet', clearPhoto.code === 400, clearPhoto.body);
        }

        // --- Administradora: nada privado del Dueño ---
        const adminBanker = await call('GET', '/api/banker/summary', 'TOK_ADMIN');
        ok('admin no ve el saldo de la banca', adminBanker.code === 403, adminBanker.code);
        const adminY = await call('GET', '/api/banker/my-summary', 'TOK_ADMIN');
        ok('admin ve su resumen sin saldo', adminY.code === 200 && adminY.body?.balance === undefined, adminY.body);

        // --- Dueño: sí ve todo ---
        const ownerUsers = await call('GET', '/api/users', 'TOK_OWNER');
        ok('dueño lista usuarios', ownerUsers.code === 200, ownerUsers.code);
        const ownerBanker = await call('GET', '/api/banker/summary', 'TOK_OWNER');
        ok('dueño ve el saldo de la banca', ownerBanker.code === 200, ownerBanker.code);

        // --- Sesión inválida ---
        const bad = await call('GET', '/api/users', 'TOK_INVENTADO');
        ok('token inventado rechazado', bad.code === 401, bad.code);
        const anonWages = await fetch(BASE + '/api/wages/diff?period=2026-12');
        ok('nómina no accesible sin sesión', anonWages.status === 401 || anonWages.status === 403, anonWages.status);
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
        process.exit(passed === checks.length ? 0 : 1);
    }
})();
