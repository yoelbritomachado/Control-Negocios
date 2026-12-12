const Database = require('better-sqlite3');
const db = new Database('C:/Users/Yoe_Laptop/AppData/Local/Temp/crm_qa/inventory_qa.db', { readonly: true });
const rows = db.prepare("SELECT username, role, substr(session_token,1,12) AS tok FROM users WHERE username LIKE 'qa_%'").all();
console.log(JSON.stringify(rows));
