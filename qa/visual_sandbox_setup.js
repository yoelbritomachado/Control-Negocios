/* Prepara un sandbox para la revisión visual y arranca el servidor en 3099.
 * NO toca producción. Se deja corriendo en segundo plano para el recorrido con el navegador.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const REPO = 'D:/mch_crm_full';
const SANDBOX = path.join(os.tmpdir(), 'visual_sandbox.db');
for (const suffix of ['', '-wal', '-shm']) fs.rmSync(SANDBOX + suffix, { force: true });
const src = new Database(path.join(REPO, 'server/inventory.db'), { readonly: true });
src.exec(`VACUUM INTO '${SANDBOX.replace(/\\/g, '/').replace(/'/g, "''")}'`);
src.close();

const db = new Database(SANDBOX);
const owner = db.prepare("SELECT id, username, email FROM users WHERE role='owner' AND COALESCE(is_archived,0)=0 LIMIT 1").get();
db.prepare("UPDATE users SET session_token='TOK_VISUAL_OWNER' WHERE id=?").run(owner.id);
console.log(JSON.stringify({ owner, db: SANDBOX }));
db.close();
