#!/usr/bin/env node
import path from 'node:path';
const filename = path.resolve(process.env.DB_PATH || 'server/staging.db');
process.env.DB_PATH = filename;
const { db } = await import('../server/src/db.js');
try {
  const exists = db.prepare('SELECT id FROM companies LIMIT 1').get();
  if (exists) throw new Error('La base de staging ya contiene empresas; no se agregaron datos sintéticos.');
  db.exec(`INSERT INTO companies(name,trade_name,rnc,address,city,phone,email) VALUES
    ('Comercial Sintética','Comercial Sintética','101000001','Calle de prueba 1','Santo Domingo','8095550001','demo1@example.invalid'),
    ('Servicios Sintéticos','Servicios Sintéticos','101000002','Calle de prueba 2','Santiago','8095550002','demo2@example.invalid')`);
  const companies = db.prepare('SELECT id FROM companies ORDER BY id DESC LIMIT 2').all();
  for (const [index, company] of companies.entries()) {
    db.prepare('INSERT INTO contacts(company_id,is_client,name,email,phone,address) VALUES(?,1,?,?,?,?)')
      .run(company.id, `Cliente Sintético ${index + 1}`, `cliente${index + 1}@example.invalid`, `809555000${index + 1}`, `Calle de prueba ${index + 1}`);
    db.prepare("INSERT INTO items(company_id,type,name,price,cost,track_inventory,quantity) VALUES(?,'product',?,1250,800,1,20)")
      .run(company.id, `Producto Sintético ${index + 1}`);
  }
  console.log('Se crearon dos empresas con clientes y productos sintéticos. Registra usuarios desde staging.');
} finally { db.close(); }
