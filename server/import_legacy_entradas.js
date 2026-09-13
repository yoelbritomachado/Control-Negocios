// ============================================================
// IMPORTACIÓN ONE-SHOT (ENTR-02): entradas del sistema viejo
//   D:\J work\Inventarios\Entradas\server\inventory.db
// → entry_docs / entry_doc_items del CRM (source='legacy').
// NO crea ubicaciones, NO toca product_inventory ni products.
// Copia las imágenes físicas a server/uploads del CRM.
// Idempotente por entrada: si ya existe un doc con el mismo
// legacy_ref, no vuelve a importar.
// Uso: node import_legacy_entradas.js [--dry-run]
// ============================================================
const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

const LEGACY_DB = process.env.LEGACY_DB || 'D:\\J work\\Inventarios\\Entradas\\server\\inventory.db';
const LEGACY_UPLOADS = path.join(path.dirname(LEGACY_DB), 'uploads');
const CRM_DB = process.env.DB_PATH || path.join(__dirname, 'inventory.db');
const CRM_UPLOADS = path.join(__dirname, 'uploads');

// Entradas reales con productos (los demás inventarios del sistema viejo no son entradas)
const ENTRADAS = [
  { legacy_inv_id: 2, name: 'Entrada de Febrero MEX', doc_date: '2026-02-06', business: 'MCH' },
  { legacy_inv_id: 6, name: 'Entrada USA marzo 2026', doc_date: '2026-03-08', business: 'MCH' },
  { legacy_inv_id: 7, name: 'Entrada USA MAYO 2026', doc_date: '2026-05-17', business: 'MCH' },
  { legacy_inv_id: 8, name: 'Inventario Mex Julio', doc_date: '2026-07-26', business: 'MCH' },
];

const dryRun = process.argv.includes('--dry-run');

const legacy = new Database(LEGACY_DB, { readonly: true });
const db = new Database(CRM_DB);

db.exec(`
  CREATE TABLE IF NOT EXISTS entry_docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    doc_date TEXT,
    source TEXT NOT NULL DEFAULT 'legacy',
    business TEXT NOT NULL DEFAULT 'MCH',
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS entry_doc_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_doc_id INTEGER NOT NULL,
    product_id INTEGER,
    name TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 0,
    cost_mx REAL DEFAULT 0,
    sale_price_manual REAL DEFAULT 0,
    label_color TEXT DEFAULT 'none',
    image TEXT,
    images_json TEXT,
    FOREIGN KEY(entry_doc_id) REFERENCES entry_docs(id) ON DELETE CASCADE
  );
`);

// Asegurar columna legacy_ref para idempotencia
try { db.exec(`ALTER TABLE entry_docs ADD COLUMN legacy_ref TEXT`); } catch (e) {}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_entry_docs_legacy_ref ON entry_docs(legacy_ref) WHERE legacy_ref IS NOT NULL`);

// Índice de productos del CRM por nombre (para linkear product_id)
const crmProducts = db.prepare(`SELECT id, lower(name) AS lname FROM products`).all();
const crmByName = new Map();
for (const p of crmProducts) {
  if (!crmByName.has(p.lname)) crmByName.set(p.lname, p.id);
}

if (!fs.existsSync(CRM_UPLOADS)) fs.mkdirSync(CRM_UPLOADS, { recursive: true });

const insDoc = db.prepare(`
  INSERT INTO entry_docs (name, doc_date, source, business, notes, legacy_ref)
  VALUES (?, ?, 'legacy', ?, ?, ?)
`);
const insItem = db.prepare(`
  INSERT INTO entry_doc_items (entry_doc_id, product_id, name, quantity, cost_mx, sale_price_manual, label_color, image, images_json)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const report = [];
const copyImage = (legacyUrl) => {
  if (!legacyUrl) return null;
  const fname = path.basename(legacyUrl);
  const src = path.join(LEGACY_UPLOADS, fname);
  if (!fs.existsSync(src)) return null;
  const dest = path.join(CRM_UPLOADS, fname);
  if (!fs.existsSync(dest)) {
    if (dryRun) return `/uploads/${fname}`;
    fs.copyFileSync(src, dest);
  }
  return `/uploads/${fname}`;
};

const importAll = db.transaction(() => {
  for (const cfg of ENTRADAS) {
    const legacyInv = legacy.prepare('SELECT * FROM inventories WHERE id = ?').get(cfg.legacy_inv_id);
    if (!legacyInv) {
      report.push({ entrada: cfg.name, error: 'No existe en el sistema viejo' });
      continue;
    }
    const prods = legacy.prepare('SELECT * FROM products WHERE inventory_id = ? ORDER BY id').all(cfg.legacy_inv_id);
    const legacyRef = `legacy_inv_${cfg.legacy_inv_id}`;
    const existing = db.prepare('SELECT id FROM entry_docs WHERE legacy_ref = ?').get(legacyRef);
    if (existing) {
      report.push({ entrada: cfg.name, estado: 'ya importada', items: db.prepare('SELECT COUNT(*) c FROM entry_doc_items WHERE entry_doc_id = ?').get(existing.id).c });
      continue;
    }
    const docInfo = insDoc.run(legacyInv.name.trim(), cfg.doc_date, cfg.business,
      `Importada del sistema viejo de Entradas (inventario #${cfg.legacy_inv_id}). Solo histórico: no suma stock.`, legacyRef);
    const docId = Number(docInfo.lastInsertRowid);

    let matched = 0, copiedImgs = 0;
    for (const p of prods) {
      const imgs = legacy.prepare('SELECT url FROM product_images WHERE product_id = ? ORDER BY id').all(p.id);
      let mainImage = null;
      const imgUrls = [];
      for (const im of imgs) {
        const u = copyImage(im.url);
        if (u) { imgUrls.push(u); if (!mainImage) mainImage = u; }
      }
      if (mainImage) copiedImgs++;
      const productId = crmByName.get(p.name.trim().toLowerCase()) || null;
      if (productId) matched++;
      insItem.run(docId, productId, p.name.trim(), p.quantity || 0,
        p.cost_mx || 0, p.sale_price_manual || 0, p.label_color || 'none', mainImage,
        imgUrls.length ? JSON.stringify(imgUrls) : null);
    }
    report.push({ entrada: legacyInv.name.trim(), estado: 'importada', productos: prods.length, matched, con_imagenes: copiedImgs });
  }
});

if (dryRun) {
  console.log('[DRY RUN]');
  for (const cfg of ENTRADAS) {
    const prods = legacy.prepare('SELECT COUNT(*) c FROM products WHERE inventory_id = ?').get(cfg.legacy_inv_id).c;
    console.log(`- ${cfg.name}: ${prods} productos`);
  }
} else {
  importAll();
  console.log('Importación completa:');
  for (const r of report) console.log(' ', JSON.stringify(r));
}
