import { NOT_OPENING } from '../lib/opening.js';
import { Router } from 'express';
import { get } from '../db.js';
import { h } from '../lib.js';
import { requireAdmin } from './auth.js';

// Guía de inicio de 3 pasos para administradores de empresas nuevas. Se calcula con datos reales
// y nunca bloquea nada: es una ayuda que se oculta sola al completarse.
export const startGuide = Router();
startGuide.use(requireAdmin);

const STEPS = [
  {
    key: 'configure',
    title: 'Configura tu negocio',
    detail: 'Completa el RNC y los datos de tu empresa.',
    to: '/configuracion?tab=empresa',
  },
  {
    key: 'product',
    title: 'Agrega tu primer producto',
    detail: 'Registra lo que vendes para facturar más rápido.',
    to: '/inventario/items?nuevo=1',
  },
  {
    key: 'sale',
    title: 'Registra tu primera venta',
    detail: 'Emite tu primera factura o venta en el punto de venta.',
    to: '/ingresos/facturas/nueva',
  },
];

function stepStatus(companyId) {
  const company = get('SELECT rnc FROM companies WHERE id=?', companyId);
  return {
    configure: Boolean(String(company?.rnc || '').trim()),
    product: Boolean(get('SELECT 1 FROM items WHERE company_id=? LIMIT 1', companyId)),
    sale: Boolean(get(`SELECT 1 FROM sales_docs WHERE ${NOT_OPENING} AND company_id=? AND doc_type='invoice'
      AND status NOT IN ('draft','void') LIMIT 1`, companyId)),
  };
}

startGuide.get('/', h((req, res) => {
  const done = stepStatus(req.cid);
  const steps = STEPS.map((step) => ({ ...step, done: done[step.key] }));
  res.json({ steps, completed: steps.every((step) => step.done) });
}));
