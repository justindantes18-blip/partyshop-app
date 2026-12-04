// Read-only inventory of the owner-managed schema. Never creates or migrates it.
require('dotenv').config({ quiet: true });
const mysql = require('mysql2/promise');
const tables = ['product_stock_hold_batches', 'product_stock_hold_lines', 'refund_requests', 'refund_request_allocations'];

async function inspect() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'partyshop_db'
  });
  try {
    const results = [];
    for (const table of tables) {
      try {
        const [definition] = await connection.query(`SHOW CREATE TABLE ${table}`);
        const [columns] = await connection.query(`SHOW FULL COLUMNS FROM ${table}`);
        const [indexes] = await connection.query(`SHOW INDEX FROM ${table}`);
        results.push({ table, exists: true, definition: definition[0]['Create Table'], columns, indexes });
      } catch (error) {
        if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
        results.push({ table, exists: false, error: error.code });
      }
    }
    console.log(JSON.stringify({ read_only: true, tables: results }, null, 2));
    if (results.some(row => !row.exists)) process.exitCode = 2;
  } finally { await connection.end(); }
}
inspect().catch(error => { console.error(JSON.stringify({ error: error.code || 'SCHEMA_INSPECTION_FAILED' })); process.exitCode = 1; });
