const Database = require('better-sqlite3');
const db = new Database('D:/mch_crm_full/server/inventory.db'); // escritura: fix de dato corrupto (autorizado)
const jkey = '{"mn":{"set_by":"yoelbritomachado","set_at":"2026-09-11T07:22:24.605Z","note":"prueba","bag":"mn","delta":1500}}';
const goodKey = 'bag_opening_override_meta_2026-09_MCH';
// 1) existe la fila delta correspondiente?
const delta = db.prepare("SELECT key, value FROM settings WHERE key='bag_opening_override_2026-09_MCH_mn'").get();
console.log('delta row:', JSON.stringify(delta));
// 2) existe ya la clave correcta?
const dup = db.prepare("SELECT key FROM settings WHERE key=?").get(goodKey);
console.log('clave correcta ya existe:', !!dup);
if (!dup) {
  const row = db.prepare("SELECT value FROM settings WHERE key=?").get(jkey);
  if (row) {
    db.prepare("UPDATE settings SET key=?, value=? WHERE key=?").run(goodKey, jkey, jkey);
    console.log('FIX-1 aplicado: fila invertida corregida');
  } else console.log('fila invertida ya no existe');
}
// 3) verificar
const v = db.prepare("SELECT key, substr(value,1,60) AS val FROM settings WHERE key=?").get(goodKey);
console.log('verificacion:', JSON.stringify(v));
