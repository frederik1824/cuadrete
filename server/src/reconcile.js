import { NOT_OPENING } from './lib/opening.js';
// Conciliación de solo lectura: detecta descuadres entre encabezados, líneas, pagos y asientos.
// Recibe un `DatabaseSync` (no importa db.js, para no abrir ni migrar ninguna base). Solo ejecuta SELECT.
// Devuelve ids e importes; nunca nombres, correos ni otros datos personales.

const TOLERANCE = 0.02;
const SAMPLE = 10;

const CHECKS = [
  {
    id: 'sales_total_vs_lines',
    title: 'Venta: total del encabezado distinto de la suma de sus líneas',
    sql: `SELECT d.company_id, d.id AS doc_id, d.doc_type, d.status, d.total AS header, ROUND(SUM(l.total),2) AS lines
          FROM sales_docs d JOIN sales_doc_lines l ON l.doc_id=d.id
          GROUP BY d.id HAVING ABS(d.total - SUM(l.total)) > ?`,
  },
  {
    id: 'purchase_total_vs_lines',
    title: 'Compra: total del encabezado distinto de la suma de sus líneas',
    sql: `SELECT d.company_id, d.id AS doc_id, d.doc_type, d.status, d.total AS header, ROUND(SUM(l.total),2) AS lines
          FROM purchase_docs d JOIN purchase_doc_lines l ON l.doc_id=d.id
          GROUP BY d.id HAVING ABS(d.total - SUM(l.total)) > ?`,
  },
  {
    // Misma fórmula que recalcSalesDoc (lib.js): pagos + anticipos + notas de crédito - reembolsos + retenciones.
    id: 'sales_paid_vs_applications',
    title: 'Venta: "pagado" distinto de pagos + anticipos + notas de crédito - reembolsos + retenciones',
    sql: `SELECT d.company_id, d.id AS doc_id, d.doc_type, d.status, d.paid AS stored, ROUND(x.expected,2) AS expected
          FROM sales_docs d
          JOIN (SELECT s.id AS id,
            COALESCE((SELECT SUM(a.amount) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.sales_doc_id=s.id AND p.status<>'void'),0)
          + COALESCE((SELECT SUM(a.amount) FROM advance_applications a JOIN payments p ON p.id=a.payment_id WHERE a.sales_doc_id=s.id AND p.status<>'void'),0)
          + COALESCE((SELECT SUM(n.total) FROM sales_docs n WHERE n.related_id=s.id AND n.doc_type='credit_note' AND n.status<>'void'),0)
          - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id JOIN sales_docs n ON n.id=a.sales_doc_id
              WHERE n.related_id=s.id AND n.doc_type='credit_note' AND n.status<>'void' AND p.direction='out' AND p.status<>'void'),0)
          + COALESCE(s.itbis_withheld,0) + COALESCE(s.isr_withheld,0) AS expected
            FROM sales_docs s WHERE s.doc_type IN ('invoice','sales_debit_note')) x ON x.id=d.id
          WHERE ABS(d.paid - x.expected) > ?`,
  },
  {
    id: 'purchase_paid_vs_applications',
    title: 'Compra: "pagado" distinto de pagos + anticipos + notas de débito + retenciones',
    sql: `SELECT d.company_id, d.id AS doc_id, d.doc_type, d.status, d.paid AS stored, ROUND(x.expected,2) AS expected
          FROM purchase_docs d
          JOIN (SELECT s.id AS id,
            COALESCE((SELECT SUM(a.amount) FROM payment_allocations a JOIN payments p ON p.id=a.payment_id WHERE a.purchase_doc_id=s.id AND p.status<>'void'),0)
          + COALESCE((SELECT SUM(a.amount) FROM advance_applications a JOIN payments p ON p.id=a.payment_id WHERE a.purchase_doc_id=s.id AND p.status<>'void'),0)
          + COALESCE((SELECT SUM(n.total) FROM purchase_docs n WHERE n.related_id=s.id AND n.doc_type='debit_note' AND n.status<>'void'),0)
          + s.itbis_withheld + s.isr_withheld AS expected
            FROM purchase_docs s WHERE s.doc_type IN ('bill','minor_expense')) x ON x.id=d.id
          WHERE ABS(d.paid - x.expected) > ?`,
  },
  {
    id: 'sales_status_vs_paid',
    title: 'Venta: estado abierto/cerrado incoherente con lo pagado',
    sql: `SELECT company_id, id AS doc_id, doc_type, status, total AS header, paid AS stored FROM sales_docs
          WHERE doc_type IN ('invoice','sales_debit_note') AND status IN ('open','closed')
            AND ((status='closed' AND paid < total - 0.005) OR (status='open' AND paid >= total - 0.005)) AND ? >= 0`,
  },
  {
    id: 'journal_unbalanced',
    title: 'Asiento contable con débitos distintos de créditos',
    sql: `SELECT e.company_id, e.id AS entry_id, e.ref_type, e.date, ROUND(SUM(l.debit),2) AS debit, ROUND(SUM(l.credit),2) AS credit
          FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id
          GROUP BY e.id HAVING ABS(SUM(l.debit) - SUM(l.credit)) > ?`,
  },
  {
    id: 'journal_empty',
    title: 'Asiento contable sin líneas',
    sql: `SELECT e.company_id, e.id AS entry_id, e.ref_type, e.date FROM journal_entries e
          WHERE NOT EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id=e.id) AND ? >= 0`,
  },
  {
    id: 'payment_over_allocated',
    title: 'Pago con más importe asignado que su monto',
    sql: `SELECT p.company_id, p.id AS payment_id, p.direction, p.amount AS header, ROUND(SUM(a.amount),2) AS allocated
          FROM payments p JOIN payment_allocations a ON a.payment_id=p.id
          WHERE p.status<>'void' GROUP BY p.id HAVING SUM(a.amount) > p.amount + ?`,
  },
  {
    id: 'sales_number_duplicated',
    title: 'Número/NCF de venta repetido dentro de la misma empresa',
    sql: `SELECT company_id, doc_type, number, COUNT(*) AS copies
          FROM sales_docs WHERE number IS NOT NULL AND number<>'' AND status<>'void'
            AND ${NOT_OPENING} AND ? >= 0
          GROUP BY company_id, doc_type, number HAVING COUNT(*) > 1`,
  },
  {
    id: 'purchase_ncf_duplicated',
    title: 'NCF de compra repetido por proveedor dentro de la misma empresa',
    sql: `SELECT company_id, contact_id, ncf, COUNT(*) AS copies
          FROM purchase_docs WHERE ncf IS NOT NULL AND ncf<>'' AND status<>'void' AND ? >= 0
          GROUP BY company_id, contact_id, ncf HAVING COUNT(*) > 1`,
  },
  {
    id: 'payment_number_duplicated',
    title: 'Número de pago repetido por dirección dentro de la misma empresa',
    sql: `SELECT company_id, direction, number, COUNT(*) AS copies
          FROM payments WHERE number IS NOT NULL AND number<>'' AND status<>'void' AND ? >= 0
          GROUP BY company_id, direction, number HAVING COUNT(*) > 1`,
  },
  { id: 'inventory_vs_movements', title: 'Inventario: existencia distinta de sus movimientos', sql: `SELECT i.company_id, i.id AS item_id, i.quantity AS stored, COALESCE(SUM(m.quantity),0) AS expected FROM items i LEFT JOIN inventory_movements m ON m.item_id=i.id WHERE i.type='product' AND i.track_inventory=1 GROUP BY i.id HAVING ABS(i.quantity-COALESCE(SUM(m.quantity),0))>0.0001 AND ? >= 0` },
  { id: 'sales_doc_without_journal', title: 'Venta emitida sin asiento contable', sql: `SELECT d.company_id, d.id AS doc_id FROM sales_docs d WHERE d.doc_type IN ('invoice','credit_note','sales_debit_note') AND d.status NOT IN ('draft','void') AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.company_id=d.company_id AND e.ref_type='sales' AND e.ref_id=d.id) AND ? >= 0` },
  { id: 'purchase_doc_without_journal', title: 'Compra emitida sin asiento contable', sql: `SELECT d.company_id, d.id AS doc_id FROM purchase_docs d WHERE d.doc_type IN ('bill','minor_expense','debit_note') AND d.status NOT IN ('draft','void') AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.company_id=d.company_id AND e.ref_type='purchase' AND e.ref_id=d.id) AND ? >= 0` },
  { id: 'payment_without_journal', title: 'Pago vigente sin asiento contable', sql: `SELECT p.company_id, p.id AS payment_id FROM payments p WHERE p.status<>'void' AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.company_id=p.company_id AND e.ref_type='payment' AND e.ref_id=p.id) AND ? >= 0` },
  { id: 'payment_without_bank_tx', title: 'Pago vigente sin movimiento bancario', sql: `SELECT p.company_id, p.id AS payment_id FROM payments p WHERE p.status<>'void' AND NOT EXISTS (SELECT 1 FROM bank_transactions b WHERE b.company_id=p.company_id AND b.ref_type IN ('payment_in','payment_out') AND b.ref_id=p.id) AND ? >= 0` },
  { id: 'bank_tx_orphan_payment', title: 'Movimiento bancario de pago huérfano o anulado', sql: `SELECT b.company_id, b.id AS bank_transaction_id, b.ref_id AS payment_id FROM bank_transactions b WHERE b.ref_type IN ('payment_in','payment_out') AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.company_id=b.company_id AND p.id=b.ref_id AND p.status<>'void') AND ? >= 0` },
  { id: 'journal_orphan_document', title: 'Asiento de venta o compra sin documento', sql: `SELECT e.company_id, e.id AS entry_id FROM journal_entries e WHERE e.ref_type IN ('sales','purchase') AND ((e.ref_type='sales' AND NOT EXISTS (SELECT 1 FROM sales_docs d WHERE d.company_id=e.company_id AND d.id=e.ref_id)) OR (e.ref_type='purchase' AND NOT EXISTS (SELECT 1 FROM purchase_docs d WHERE d.company_id=e.company_id AND d.id=e.ref_id))) AND ? >= 0` },
  { id: 'inventory_movement_of_void_document', title: 'Movimiento de inventario de una venta anulada', sql: `SELECT m.company_id, m.id AS movement_id, d.id AS doc_id FROM inventory_movements m JOIN sales_docs d ON d.company_id=m.company_id AND d.id=m.ref_id WHERE m.ref_type IN ('sale','credit_note','remission') AND d.status='void' AND ? >= 0` },
  { id: 'sales_number_gaps', title: 'Huecos en la numeración de ventas por plantilla', sql: `SELECT d.company_id, t.prefix, COUNT(*) AS used, MIN(CAST(SUBSTR(d.number,LENGTH(t.prefix)+1) AS INTEGER)) AS min, MAX(CAST(SUBSTR(d.number,LENGTH(t.prefix)+1) AS INTEGER)) AS max FROM sales_docs d JOIN number_templates t ON t.id=d.template_id AND t.company_id=d.company_id WHERE d.number IS NOT NULL AND d.number<>'' AND ? >= 0 GROUP BY d.company_id,t.id HAVING COUNT(*) <> MAX(CAST(SUBSTR(d.number,LENGTH(t.prefix)+1) AS INTEGER))-MIN(CAST(SUBSTR(d.number,LENGTH(t.prefix)+1) AS INTEGER))+1` },
];

/** Ejecuta todas las comprobaciones. Solo lectura. */
export function reconcile(database, { tolerance = TOLERANCE, sample = SAMPLE } = {}) {
  const checks = CHECKS.map(({ id, title, sql }) => {
    const rows = database.prepare(sql).all(tolerance);
    const companies = [...new Set(rows.map((r) => r.company_id))];
    return { id, title, count: rows.length, companies: companies.length, sample: rows.slice(0, sample) };
  });
  const findings = checks.reduce((n, c) => n + c.count, 0);
  return { ok: findings === 0, findings, tolerance, checks };
}

export const RECONCILE_CHECK_IDS = CHECKS.map((c) => c.id);
