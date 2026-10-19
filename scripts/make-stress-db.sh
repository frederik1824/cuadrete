#!/bin/bash
# Crea una copia de una base de datos con volumen sintético para medir rendimiento a escala:
# 5 000 clientes, 5 000 productos, 60 000 facturas, 120 000 líneas y 120 000 movimientos de inventario (empresa COMPANY_ID).
# Uso: scripts/make-stress-db.sh <origen.db> <destino.db> [company_id=1]
# El origen debe ser una base de PRUEBA (con la empresa y sus usuarios ya creados); nunca la base real.
set -euo pipefail
SRC="${1:?origen.db}"; DEST="${2:?destino.db}"; CID="${3:-1}"
[ "$SRC" = "$DEST" ] && { echo "El destino debe ser otro archivo" >&2; exit 1; }
cp "$SRC" "$DEST"
sqlite3 "$DEST" <<SQL
PRAGMA foreign_keys=OFF;
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5000)
INSERT INTO contacts (company_id,is_client,is_provider,name,id_type,identification,email,phone)
  SELECT $CID,1,0,'Cliente '||i,'RNC',printf('%09d',100000000+i),'c'||i||'@x.com','809555'||printf('%04d',i%10000) FROM n;
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<5000)
INSERT INTO items (company_id,type,name,reference,price,cost,track_inventory,quantity,unit,allow_negative)
  SELECT $CID,'product','Producto '||i,'SKU-'||i,(i%900)+50,(i%500)+20,1,(i%200),'Unidad',0 FROM n;
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<60000)
INSERT INTO sales_docs (company_id,doc_type,number,contact_id,date,status,subtotal,tax,total,paid,income_type,payment_method,created_at,itbis)
  SELECT $CID,'invoice','B02'||printf('%08d',100+i),
    (SELECT min(id) FROM contacts WHERE company_id=$CID AND name LIKE 'Cliente %')+(i%5000),
    date('now','-'||(i%400)||' day'),CASE WHEN i%7=0 THEN 'open' ELSE 'closed' END,1000,180,1180,
    CASE WHEN i%7=0 THEN 0 ELSE 1180 END,'01','credit',datetime('now','-'||(i%400)||' day'),180 FROM n;
INSERT INTO sales_doc_lines (doc_id,item_id,description,quantity,price,subtotal,tax_amount,total,tax_rate)
  SELECT d.id,(SELECT min(id) FROM items WHERE company_id=$CID AND name LIKE 'Producto %')+(d.id%5000),'x',1,1000,1000,180,1180,18
  FROM sales_docs d WHERE d.company_id=$CID AND d.number LIKE 'B02%' AND d.id>12;
INSERT INTO sales_doc_lines (doc_id,item_id,description,quantity,price,subtotal,tax_amount,total,tax_rate)
  SELECT d.id,(SELECT min(id) FROM items WHERE company_id=$CID AND name LIKE 'Producto %')+((d.id*7)%5000),'y',2,500,1000,180,1180,18
  FROM sales_docs d WHERE d.company_id=$CID AND d.number LIKE 'B02%' AND d.id>12;
INSERT INTO inventory_movements (company_id,item_id,date,quantity,unit_cost,ref_type,ref_id,warehouse_id)
  SELECT $CID,l.item_id,date('now','-5 day'),-l.quantity,100,'sale',l.doc_id,
    (SELECT id FROM warehouses WHERE company_id=$CID AND is_default=1) FROM sales_doc_lines l WHERE l.doc_id IN (SELECT id FROM sales_docs WHERE number LIKE 'B02%');
SQL
echo "Listo: $DEST"
sqlite3 "$DEST" "select 'facturas',count(*) from sales_docs; select 'lineas',count(*) from sales_doc_lines; select 'movimientos',count(*) from inventory_movements; select 'productos',count(*) from items; select 'clientes',count(*) from contacts;"
