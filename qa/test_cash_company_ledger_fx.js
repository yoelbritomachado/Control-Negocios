'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { createFxRequest, attestFxFunding, approveFxRequest, getSessionAvailableCash } = require('../server/cash_fx_service');
let Database;
for (const candidate of [path.join(__dirname, '..', 'server', 'node_modules', 'better-sqlite3'), 'better-sqlite3']) {
    try { Database = require(candidate); break; } catch (_) {}
}
if (!Database) throw new Error('Falta better-sqlite3.');
const { initCashCompanyLedgerSchema } = require('../server/cash_company_ledger_schema');
const { resolveCashCompanyScope } = require('../server/cash_company_ledger_service');
const PROD_DB = path.join(__dirname, '..', 'server', 'inventory.db');
const SANDBOX_DIR = path.join(__dirname, 'tmp_sandbox_fx');
const SANDBOX_DB = path.join(SANDBOX_DIR, 'inventory.db');
const PORT = 3218;
const TOKENS = { admin: 'fx-admin', seller: 'fx-seller', owner: 'fx-owner' };
const userRoles = { [TOKENS.admin]: { id: 99002, role: 'admin', inventory_id: 'fx_inventory' }, [TOKENS.seller]: { id: 99003, role: 'seller', inventory_id: 'fx_inventory' }, [TOKENS.owner]: { id: 99001, role: 'owner', inventory_id: null } };
let passed = 0;
let failures = 0;
function test(label, fn) { try { fn(); passed++; console.log(`✅ ${label}`); } catch(error) { failures++; console.error(`❌ ${label}: ${error.message}`); } }
function sha(file) { return require('crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function api(method, pathName, token, body) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
        const request = http.request({ hostname: '127.0.0.1', port: PORT, path: pathName, method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(payload ? { 'Content-Length': payload.length } : {}) } }, response => {
            let data = ''; response.on('data', chunk => data += chunk); response.on('end', () => { try { resolve({ status: response.statusCode, body: JSON.parse(data) }); } catch (_) { resolve({ status: response.statusCode, body: data }); } });
        });
        request.on('error', reject); if (payload) request.write(payload); request.end();
    });
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
    if (fs.existsSync(SANDBOX_DIR)) {
        const leftovers = fs.readdirSync(SANDBOX_DIR);
        if (leftovers.length) throw new Error(`Sandbox no vacío; limpiar antes de ejecutar: ${SANDBOX_DIR}`);
        fs.rmdirSync(SANDBOX_DIR);
    }
    fs.mkdirSync(SANDBOX_DIR, { recursive: true });
    const before = sha(PROD_DB); fs.copyFileSync(PROD_DB, SANDBOX_DB);
    let server;
    try {
        const db = new Database(SANDBOX_DB);
        db.exec("PRAGMA foreign_keys=OFF");
        db.exec("CREATE TABLE IF NOT EXISTS companies(id INTEGER PRIMARY KEY,name TEXT,logo TEXT,is_default INTEGER,created_at TEXT,archived_at TEXT)");
        db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT,role TEXT,inventory_id TEXT,session_token TEXT); CREATE TABLE IF NOT EXISTS inventories(id TEXT PRIMARY KEY,company_id INTEGER); CREATE TABLE IF NOT EXISTS sales_sessions(id INTEGER PRIMARY KEY,user_id INTEGER,status TEXT,initial_cash REAL,start_time TEXT,inventory_id TEXT); CREATE TABLE IF NOT EXISTS sales(id INTEGER PRIMARY KEY,session_id INTEGER,cash_amount REAL); CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY,session_id INTEGER,payment_method TEXT,amount REAL); CREATE TABLE IF NOT EXISTS returns(id INTEGER PRIMARY KEY,session_id INTEGER,payment_method TEXT,status TEXT,amount_returned REAL); CREATE TABLE IF NOT EXISTS cash_injections(id INTEGER PRIMARY KEY,session_id INTEGER,user_id INTEGER,amount REAL,concept TEXT,created_at TEXT);`);
        initCashCompanyLedgerSchema(db);
        const purchaseCols = new Set(db.prepare('PRAGMA table_info(currency_purchases)').all().map(c=>c.name));
        if (!purchaseCols.has('fx_request_id')) db.exec('ALTER TABLE currency_purchases ADD COLUMN fx_request_id INTEGER');
        const purchaseDefs = {session_id:'INTEGER',user_id:'INTEGER',currency:'TEXT',amount_divisas:'REAL',cost_per_divisa:'REAL',amount_mn:'REAL',payment_method:'TEXT',date:'TEXT',status:'TEXT',reason:'TEXT',fx_request_id:'INTEGER'};
        for (const [name,type] of Object.entries(purchaseDefs)) if (!purchaseCols.has(name)) db.exec(`ALTER TABLE currency_purchases ADD COLUMN ${name} ${type}`);
        const schema = db.prepare('PRAGMA table_info(fx_requests)').all().map(c => c.name);
        const fxCols = new Set(schema);
        const createdBy = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
        db.exec(`INSERT OR IGNORE INTO companies(id,name) VALUES(1,'FX QA'); INSERT OR REPLACE INTO inventories(id,name,type,business,company_id) VALUES('fx_inventory','FX QA','kiosk','MCH',1); INSERT OR REPLACE INTO users(id,username,email,role,inventory_id,session_token) VALUES(99001,'fxowner','fxowner@qa.local','owner',NULL,'${TOKENS.owner}'),(99002,'fxadmin','fxadmin@qa.local','admin','fx_inventory','${TOKENS.admin}'),(99003,'fxseller','fxseller@qa.local','seller','fx_inventory','${TOKENS.seller}'); INSERT OR REPLACE INTO sales_sessions(id,user_id,status,initial_cash,start_time,inventory_id) VALUES(321801,99003,'open',100,datetime('now'),'fx_inventory');`);
        const account = db.prepare('INSERT OR IGNORE INTO cash_accounts(company_id,custody,currency,status) VALUES(1,?,?,\'active\')');
        for (const custody of ['admin_fund','owner_treasury']) for (const currency of ['MN','USD','MXN']) account.run(custody,currency);
        const adminMN = db.prepare("SELECT id FROM cash_accounts WHERE company_id=1 AND custody='admin_fund' AND currency='MN'").get().id;
        const ownerMN = db.prepare("SELECT id FROM cash_accounts WHERE company_id=1 AND custody='owner_treasury' AND currency='MN'").get().id;
        const op = db.prepare("INSERT INTO cash_operations(company_id,operation_type,status,actor_user_id,effective_at,reason,idempotency_key) VALUES(1,'opening','confirmed',99001,datetime('now'),'apertura','fx-open')").run();
        const openingEntry = db.prepare('INSERT INTO cash_entries(company_id,operation_id,account_id,amount,session_id) VALUES(1,?,?,?,?)');
        openingEntry.run(op.lastInsertRowid,adminMN,1000,321801);
        openingEntry.run(op.lastInsertRowid,ownerMN,500,null);
        db.close();

        const projectRoot = path.join(__dirname, '..');
        const script = `const path=require('path'); const Database=require(path.join(process.env.PROJECT_ROOT,'server','node_modules','better-sqlite3')); const db=new Database(process.env.DB_PATH); const app={get:(p,...h)=>routes.push(['get',p,h]),post:(p,...h)=>routes.push(['post',p,h])}; const routes=[]; const userRoles = ${JSON.stringify(Object.fromEntries(Object.values(userRoles).map(u=>[u.id,{id:u.id,role:u.role,inventory_id:u.inventory_id}]))) }; const tokens=${JSON.stringify(Object.fromEntries(Object.entries(userRoles).map(([t,u])=>[t,u.id])))}; const authenticate=(req,res,next)=>{const token=(req.headers.authorization||'').replace(/^Bearer /,'');const match=tokens[token];if(!match)return res.status(401).json({error:'unauthorized'});req.user=userRoles[match];next()}; require(path.join(process.env.PROJECT_ROOT,'server','routes_cash_company_ledger'))({db,app,logError:console.error,authenticate}); const server=require('http').createServer((req,res)=>{let body='';req.on('data',x=>body+=x);req.on('end',()=>{const u=new URL(req.url,'http://localhost'); const route=routes.find(r=>r[0]===req.method.toLowerCase() && new RegExp('^'+r[1].replace(/:[^/]+/g,'([^/]+)')+'$').test(u.pathname)); if(!route)return res.writeHead(404).end(); const params={}; const regex=new RegExp('^'+route[1].replace(/:[^/]+/g,'([^/]+)')+'$'); const match=u.pathname.match(regex); (route[1].match(/:[^/]+/g)||[]).forEach((k,i)=>params[k.slice(1)]=match[i+1]); const req2={body:body?JSON.parse(body):{},query:Object.fromEntries(u.searchParams),params,headers:req.headers}; const res2={status(n){res.statusCode=n;return this},json(o){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(o));return this}}; const stack=route[2]; const handler=stack[stack.length-1]; try{stack[0](req2,res2,()=>handler(req2,res2))}catch(e){res.statusCode=500;res.end(JSON.stringify({error:e.message}))}})}); server.listen(Number(process.env.PORT),'127.0.0.1');`;
        const runner = path.join(SANDBOX_DIR, 'fx_server.js'); fs.writeFileSync(runner, script);
        server = spawn(process.execPath, ['-e', script], { env: { ...process.env, PROJECT_ROOT: projectRoot, DB_PATH: SANDBOX_DB, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
        server.stdout.on('data', chunk => process.stdout.write(`[fx-server] ${chunk}`));
        server.stderr.on('data', chunk => process.stderr.write(`[fx-server] ${chunk}`));
        let ready = false; for (let i=0; i<100 && !ready; i++) { try { await api('GET','/api/cash-company/v1/fx-requests?companyId=1',TOKENS.owner); ready=true; } catch (_) { await wait(200); } }
        assert(ready, 'API FX aislada disponible en :3218');
        const legacyAvailable = db => {
            const session = db.prepare('SELECT initial_cash FROM sales_sessions WHERE id=?').get(321801);
            const sales = db.prepare('SELECT COALESCE(SUM(cash_amount),0) total FROM sales WHERE session_id=?').get(321801).total || 0;
            const expenses = db.prepare("SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE session_id=? AND payment_method='cash'").get(321801).total || 0;
            const returns = db.prepare("SELECT COALESCE(SUM(amount_returned),0) total FROM returns WHERE session_id=? AND payment_method='cash' AND status='approved'").get(321801).total || 0;
            const purchases = db.prepare('SELECT COALESCE(SUM(amount_mn),0) total FROM currency_purchases WHERE session_id=?').get(321801).total || 0;
            const injections = db.prepare('SELECT COALESCE(SUM(amount),0) total FROM cash_injections WHERE session_id=?').get(321801).total || 0;
            return (session.initial_cash || 0) + injections + sales - expenses - returns - purchases;
        };
        {
            const db = new Database(SANDBOX_DB);
            test('caja nueva y SQL legacy coinciden antes de solicitar FX',()=>{assert.equal(getSessionAvailableCash(db,321801).available,100);assert.equal(legacyAvailable(db),100);});
            db.close();
        }
        const base = { companyId:1, sourceCurrency:'MN', targetCurrency:'USD', sourceAmount:50, targetAmount:1, manualRate:50, effectiveAt:'2026-10-17T00:00:00Z', reason:'compra test' };
        const ledgerBalance = (db,custody,currency) => db.prepare(`SELECT COALESCE(SUM(e.amount),0) balance FROM cash_accounts a LEFT JOIN cash_entries e ON e.account_id=a.id AND e.company_id=a.company_id WHERE a.company_id=1 AND a.custody=? AND a.currency=?`).get(custody,currency).balance;
        const enough = await api('POST','/api/cash-company/v1/fx-requests',TOKENS.seller,{...base,sessionId:321801,idempotencyKey:'fx-enough'});
        if (enough.status !== 201) console.error('FX enough response:', enough);
        test('seller con efectivo suficiente deja solicitud pendiente sin tocar caja legacy',()=>{assert.equal(enough.status,201);assert.equal(enough.body.request.status,'pending_review');assert.equal(enough.body.request.deficit_amount,0);const db=new Database(SANDBOX_DB);assert.equal(db.prepare('SELECT COUNT(*) n FROM currency_purchases WHERE fx_request_id=?').get(enough.body.request.id).n,0);assert.equal(getSessionAvailableCash(db,321801).available,100);assert.equal(legacyAvailable(db),100);db.close();});
        const enoughApproved=await api('POST',`/api/cash-company/v1/fx-requests/${enough.body.request.id}/approve`,TOKENS.admin,{companyId:1,idempotencyKey:'fx-enough-approve',effectiveAt:base.effectiveAt,reason:'compra suficiente',manualRate:50});
        test('seller con efectivo suficiente debita una vez la sesión, no admin MN, y acredita destino',()=>{assert.equal(enoughApproved.status,200);const db=new Database(SANDBOX_DB);assert.equal(ledgerBalance(db,'admin_fund','MN'),1000);assert.equal(ledgerBalance(db,'admin_fund','USD'),1);assert.equal(getSessionAvailableCash(db,321801).available,50);assert.equal(legacyAvailable(db),50);const rows=db.prepare('SELECT e.amount,e.session_id,e.currency_purchase_id,a.currency FROM cash_entries e JOIN cash_accounts a ON a.id=e.account_id WHERE e.operation_id=?').all(enoughApproved.body.operation.operation.id);assert.equal(rows.length,1);assert.equal(rows[0].amount,1);assert.equal(rows[0].currency,'USD');assert.equal(rows[0].session_id,null);assert.equal(rows[0].currency_purchase_id,enoughApproved.body.request.currency_purchase_id);db.close();});
        test('historial enlaza débito legacy con crédito ledger session_fx_purchase',()=>{const db=new Database(SANDBOX_DB);const op=db.prepare('SELECT operation_type,metadata_json FROM cash_operations WHERE id=?').get(enoughApproved.body.operation.operation.id);const metadata=JSON.parse(op.metadata_json).value;const purchase=db.prepare('SELECT id,fx_request_id,amount_mn FROM currency_purchases WHERE id=?').get(enoughApproved.body.request.currency_purchase_id);assert.equal(op.operation_type,'session_fx_purchase');assert.equal(metadata.sourceDebitModel,'legacy_currency_purchase');assert.equal(metadata.fxRequestId,enough.body.request.id);assert.equal(metadata.currencyPurchaseId,purchase.id);assert.equal(purchase.fx_request_id,enough.body.request.id);assert.equal(purchase.amount_mn,50);db.close();});
        const deficit = await api('POST','/api/cash-company/v1/fx-requests',TOKENS.seller,{...base,sourceAmount:100,targetAmount:2,sessionId:321801,idempotencyKey:'fx-deficit'});
        if (deficit.status !== 201) console.error('FX deficit response:', deficit);
        test('seller deficit genera solicitud visible sin asiento de compra',()=>{assert.equal(deficit.status,201);assert.equal(deficit.body.request.status,'pending_funding');assert.equal(deficit.body.request.deficit_amount,50);const db=new Database(SANDBOX_DB);assert.equal(db.prepare('SELECT COUNT(*) n FROM currency_purchases WHERE fx_request_id=?').get(deficit.body.request.id).n,0);db.close();});
        const treasury = await api('POST','/api/cash-company/v1/fx-requests',TOKENS.seller,{...base,sourceCustody:'owner_treasury',sessionId:321801,idempotencyKey:'fx-treasury'});
        test('seller no puede usar tesorería owner (403)',()=>assert.equal(treasury.status,403));
        const attestBody={companyId:1,amount:50,idempotencyKey:'fx-attest',effectiveAt:base.effectiveAt,reason:'entrega atestiguada'};
        const attested=await api('POST',`/api/cash-company/v1/fx-requests/${deficit.body.request.id}/attest`,TOKENS.admin,attestBody);
        test('admin atestigua complemento con débito admin_fund y crédito vinculado a sesión',()=>{assert.equal(attested.status,200);assert.equal(attested.body.request.status,'pending_review');const db=new Database(SANDBOX_DB);const rows=db.prepare('SELECT e.amount,e.session_id,a.custody FROM cash_entries e JOIN cash_accounts a ON a.id=e.account_id WHERE e.operation_id=?').all(attested.body.operation.operation.id);assert.equal(rows.length,1);assert.equal(rows[0].amount,-50);assert.equal(rows[0].custody,'admin_fund');assert.equal(Number(rows[0].session_id),321801);db.close();});
        const duplicate=await api('POST',`/api/cash-company/v1/fx-requests/${deficit.body.request.id}/attest`,TOKENS.admin,attestBody);
        test('doble atestiguado es idempotente',()=>assert.equal(duplicate.body.idempotent,true));
        const partialReq=await api('POST','/api/cash-company/v1/fx-requests',TOKENS.seller,{...base,sourceAmount:170,targetAmount:4,sessionId:321801,idempotencyKey:'fx-partial'});
        const partial=await api('POST',`/api/cash-company/v1/fx-requests/${partialReq.body.request.id}/attest`,TOKENS.admin,{...attestBody,amount:10,idempotencyKey:'fx-partial-fund'});
        const partialApproval=await api('POST',`/api/cash-company/v1/fx-requests/${partialReq.body.request.id}/approve`,TOKENS.admin,{companyId:1,idempotencyKey:'fx-partial-approval',effectiveAt:base.effectiveAt,reason:'intento parcial',manualRate:50});
        if(partialApproval.status!==409)console.error('FX partial approval:',partialApproval);
        test('aprobación con cobertura parcial se rechaza',()=>{assert.equal(partial.status,200);assert.equal(partialApproval.status,409);});
        const wrongRate=await api('POST',`/api/cash-company/v1/fx-requests/${deficit.body.request.id}/approve`,TOKENS.admin,{companyId:1,idempotencyKey:'fx-wrong-rate',effectiveAt:base.effectiveAt,reason:'tasa inconsistente',manualRate:49});
        test('aprobación rechaza tasa distinta de source_amount/target_amount',()=>assert.equal(wrongRate.status,400));
        const approved=await api('POST',`/api/cash-company/v1/fx-requests/${deficit.body.request.id}/approve`,TOKENS.admin,{companyId:1,idempotencyKey:'fx-approve',effectiveAt:base.effectiveAt,reason:'compra aprobada',manualRate:50});
        test('aprobación con déficit conserva solo el complemento en admin MN, debita sesión una vez y acredita destino',()=>{assert.equal(approved.status,200);assert.equal(approved.body.request.manual_rate,50);const db=new Database(SANDBOX_DB);const rows=db.prepare('SELECT e.amount,e.session_id,e.currency_purchase_id,a.currency FROM cash_entries e JOIN cash_accounts a ON a.id=e.account_id WHERE e.operation_id=?').all(approved.body.operation.operation.id);assert.equal(rows.length,1);assert.equal(rows[0].amount,2);assert.equal(rows[0].currency,'USD');assert.equal(rows[0].session_id,null);assert.equal(rows[0].currency_purchase_id,approved.body.request.currency_purchase_id);const purchase=db.prepare('SELECT * FROM currency_purchases WHERE fx_request_id=?').get(deficit.body.request.id);assert(purchase);assert.equal(purchase.status,'approved');assert.equal(purchase.amount_mn,100);assert.equal(purchase.amount_divisas,2);assert.equal(purchase.cost_per_divisa,50);assert.equal(ledgerBalance(db,'admin_fund','MN'),940);assert.equal(db.prepare("SELECT COALESCE(SUM(e.amount),0) total FROM cash_entries e JOIN cash_operations o ON o.id=e.operation_id JOIN cash_accounts a ON a.id=e.account_id WHERE o.id=? AND a.currency='MN'").get(attested.body.operation.operation.id).total,-50);assert.equal(ledgerBalance(db,'admin_fund','USD'),3);assert.equal(getSessionAvailableCash(db,321801).available,10);assert.equal(legacyAvailable(db),10);assert.equal(db.prepare('SELECT COUNT(*) n FROM currency_purchases WHERE fx_request_id=?').get(deficit.body.request.id).n,1);db.close();});
        const approvedRetry=await api('POST',`/api/cash-company/v1/fx-requests/${deficit.body.request.id}/approve`,TOKENS.admin,{companyId:1,idempotencyKey:'fx-approve-retry',effectiveAt:base.effectiveAt,reason:'reintento aprobación',manualRate:50});
        test('reintento de aprobación no duplica compra ni crédito',()=>{assert.equal(approvedRetry.status,200);assert.equal(approvedRetry.body.idempotent,true);const db=new Database(SANDBOX_DB);assert.equal(db.prepare('SELECT COUNT(*) n FROM currency_purchases WHERE fx_request_id=?').get(deficit.body.request.id).n,1);assert.equal(db.prepare('SELECT COUNT(*) n FROM cash_entries WHERE operation_id=?').get(approved.body.operation.operation.id).n,1);assert.equal(getSessionAvailableCash(db,321801).available,10);assert.equal(legacyAvailable(db),10);assert.equal(ledgerBalance(db,'admin_fund','USD'),3);db.close();});
        const ownerRequest=await api('POST','/api/cash-company/v1/fx-requests',TOKENS.owner,{...base,sourceAmount:100,targetAmount:2,sourceCustody:'owner_treasury',idempotencyKey:'fx-owner'});
        const ownerApproved=await api('POST',`/api/cash-company/v1/fx-requests/${ownerRequest.body.request.id}/approve`,TOKENS.owner,{companyId:1,idempotencyKey:'fx-owner-approve',effectiveAt:base.effectiveAt,reason:'compra owner',manualRate:50});
        test('owner sin sesión conserva dos asientos y validación de saldo',()=>{assert.equal(ownerRequest.status,201);assert.equal(ownerApproved.status,200);const db=new Database(SANDBOX_DB);const rows=db.prepare('SELECT e.amount,e.currency_purchase_id,a.currency,a.custody FROM cash_entries e JOIN cash_accounts a ON a.id=e.account_id WHERE e.operation_id=? ORDER BY e.amount').all(ownerApproved.body.operation.operation.id);assert.equal(rows.length,2);assert.deepEqual(rows.map(row=>row.amount),[-100,2]);assert(rows.every(row=>row.currency_purchase_id===null));assert(rows.every(row=>row.custody==='owner_treasury'));assert.equal(ledgerBalance(db,'owner_treasury','MN'),400);assert.equal(ledgerBalance(db,'owner_treasury','USD'),2);assert.equal(db.prepare('SELECT COUNT(*) n FROM currency_purchases WHERE fx_request_id=?').get(ownerRequest.body.request.id).n,0);db.close();});
        const ownerInsufficient=await api('POST','/api/cash-company/v1/fx-requests',TOKENS.owner,{...base,sourceAmount:401,targetAmount:8.02,sourceCustody:'owner_treasury',idempotencyKey:'fx-owner-insufficient'});
        const ownerRejected=await api('POST',`/api/cash-company/v1/fx-requests/${ownerInsufficient.body.request.id}/approve`,TOKENS.owner,{companyId:1,idempotencyKey:'fx-owner-insufficient-approve',effectiveAt:base.effectiveAt,reason:'sin saldo',manualRate:50});
        test('owner sin sesión rechaza aprobación sin saldo',()=>assert.equal(ownerRejected.status,409));
        const arbitrarySource=await api('POST','/api/cash-company/v1/fx-requests',TOKENS.owner,{...base,sourceCurrency:'USD',targetCurrency:'MXN',sourceAmount:2,targetAmount:100,manualRate:0.02,sessionId:321801,idempotencyKey:'fx-usd-to-mxn'});
        test('sesión legacy rechaza origen distinto de MN para no escribir amount_mn arbitrario',()=>assert.equal(arbitrarySource.status,400));
        const mxn=await api('POST','/api/cash-company/v1/fx-requests',TOKENS.owner,{...base,targetCurrency:'MXN',sourceAmount:1,targetAmount:1,manualRate:null,idempotencyKey:'fx-mxn-no-rate'});
        test('MXN sin tasa manual rechaza 400',()=>assert.equal(mxn.status,400));
        console.log(`Resultado FX: ${passed} PASS / 0 FAIL`);
    } finally {
        if (server) { server.kill(); await wait(300); }
        const cleanup = spawn(process.execPath, ['-e', `const fs=require('fs');fs.rmSync(${JSON.stringify(SANDBOX_DIR)},{recursive:true,force:true})`], { stdio: 'ignore' });
        await new Promise(resolve => cleanup.on('exit', resolve));
        test('SHA de producción no cambió',()=>assert.equal(sha(PROD_DB),before));
        console.log(`Resultado FX: ${passed} PASS / ${failures} FAIL; SHA-256 producción ${sha(PROD_DB)}; sandbox eliminado`);
    }
    if(failures)process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
