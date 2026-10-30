import { Router } from 'express';
import { all, get, run } from '../db.js';
import { reviewEligibility } from '../reviews.js';
import { listHardCap, setTruncatedHeaders } from '../pagination.js';
import { signupNotification } from '../signup-alerts.js';
import { isPlatformAdmin } from './auth.js';

export const notifications = Router();

function buildNotifications(req) {
  const cid = req.cid;
  const uid = req.user.id;
  const items = [];

  if (reviewEligibility(req.user).eligible) items.push({
    id: `review-prompt-${uid}`,
    type: 'info',
    category: 'Tu opinión',
    category_key: 'review',
    title: '¿Cómo te va con CUÁDRATE?',
    message: 'Cuéntanos tu experiencia y ayuda a otros negocios a conocernos.',
    link: '/resena',
    action_label: 'Dejar mi reseña',
    created_at: new Date().toISOString(),
    priority: 4,
    fingerprint: 'fixed',
  });

  if (isPlatformAdmin(req.user) && req.mfaVerified) {
    const signups = signupNotification();
    if (signups) items.push({ ...signups, fingerprint: 'fixed' });
  }

  // 1. Suscripción y Período de gracia
  const sub = get(`
    SELECT s.status, s.grace_until, s.exceeded_at, p.name AS plan_name, p.max_invoices, p.max_amount
    FROM subscriptions s
    JOIN plans p ON p.id = s.plan_id
    WHERE s.company_id = ?
  `, cid);

  if (sub) {
    if (sub.status === 'exceeded' && sub.grace_until) {
      const graceTime = new Date(sub.grace_until).getTime();
      const nowTime = Date.now();
      const daysLeft = Math.max(0, Math.ceil((graceTime - nowTime) / (24 * 60 * 60 * 1000)));
      items.push({
        id: `subscription-grace-${cid}`,
        type: 'danger',
        category: 'Suscripción',
        category_key: 'subscription',
        title: 'Período de gracia activo',
        message: `Superaste el límite de tu plan ${sub.plan_name || ''}. Te quedan ${daysLeft} días para regularizar tu suscripción antes de pasar a solo lectura.`,
        link: '/plan',
        action_label: 'Cambiar de plan',
        created_at: sub.exceeded_at || new Date().toISOString(),
        priority: 1,
        fingerprint: 'gracia',
      });
    } else if (sub.status === 'warning') {
      items.push({
        id: `subscription-warning-${cid}`,
        type: 'warning',
        category: 'Suscripción',
        category_key: 'subscription',
        title: 'Límite de facturación cercano',
        message: `Tu empresa ha alcanzado el 80% del límite de facturación permitido en tu plan ${sub.plan_name || ''}.`,
        link: '/plan',
        action_label: 'Ver planes',
        created_at: new Date().toISOString(),
        priority: 2,
        fingerprint: 'aviso',
      });
    } else if (sub.status === 'readonly' || sub.status === 'suspended') {
      items.push({
        id: `subscription-readonly-${cid}`,
        type: 'danger',
        category: 'Suscripción',
        category_key: 'subscription',
        title: 'Cuenta en solo lectura',
        message: 'Tu cuenta ha pasado a modo de solo lectura por vencimiento de suscripción. Actualiza tu plan para continuar facturando.',
        link: '/plan',
        action_label: 'Reactivar cuenta',
        created_at: new Date().toISOString(),
        priority: 1,
        fingerprint: 'solo-lectura',
      });
    }
  }

  // 2. Facturas de venta por cobrar vencidas (Sales)
  const overdueSales = all(`
    SELECT s.id, s.number, s.due_date, s.total, s.paid, (s.total - s.paid) AS balance,
           c.name AS contact_name
    FROM sales_docs s
    JOIN contacts c ON c.id = s.contact_id
    WHERE s.company_id = ? AND s.doc_type = 'invoice' AND s.status = 'open'
      AND s.due_date IS NOT NULL AND date(s.due_date) <= date('now')
    ORDER BY s.due_date ASC
    LIMIT 500
  `, cid);

  for (const doc of overdueSales) {
    const balanceFmt = Number(doc.balance || 0).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    items.push({
      id: `sale-overdue-${doc.id}`,
      type: 'danger',
      category: 'Ventas',
      category_key: 'sales',
      title: 'Factura por cobrar vencida',
      message: `${doc.number ? 'Factura ' + doc.number : 'Factura de venta'} (${doc.contact_name || 'Cliente'}): venció el ${doc.due_date}. Balance pendiente: RD$ ${balanceFmt}.`,
      link: `/ingresos/facturas/${doc.id}`,
      action_label: 'Cobrar factura',
      created_at: doc.due_date,
      priority: 2,
      fingerprint: 'vencida',
    });
  }

  // 3. Facturas de compra por pagar a proveedores vencidas (Purchases)
  const overduePurchases = all(`
    SELECT p.id, p.number, p.due_date, p.total, p.paid, (p.total - p.paid) AS balance,
           c.name AS contact_name
    FROM purchase_docs p
    JOIN contacts c ON c.id = p.contact_id
    WHERE p.company_id = ? AND p.doc_type = 'bill' AND p.status = 'open'
      AND p.due_date IS NOT NULL AND date(p.due_date) <= date('now')
    ORDER BY p.due_date ASC
    LIMIT 500
  `, cid);

  for (const doc of overduePurchases) {
    const balanceFmt = Number(doc.balance || 0).toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    items.push({
      id: `purchase-overdue-${doc.id}`,
      type: 'warning',
      category: 'Compras',
      category_key: 'purchases',
      title: 'Cuenta por pagar vencida',
      message: `${doc.number ? 'Factura ' + doc.number : 'Factura de compra'} (${doc.contact_name || 'Proveedor'}): venció el ${doc.due_date}. Balance por pagar: RD$ ${balanceFmt}.`,
      link: `/gastos/facturas/${doc.id}`,
      action_label: 'Registrar pago',
      created_at: doc.due_date,
      priority: 3,
      fingerprint: 'vencida',
    });
  }

  // 4. Inventario: Stock bajo o agotado
  const lowStock = all(`
    SELECT id, name, reference, quantity, COALESCE(min_quantity, 5) AS min_qty, unit
    FROM items
    WHERE company_id = ? AND active = 1 AND track_inventory = 1 AND type = 'product'
      AND quantity <= COALESCE(min_quantity, 5)
    ORDER BY quantity ASC
    LIMIT 500
  `, cid);

  for (const item of lowStock) {
    const isOut = Number(item.quantity) <= 0;
    items.push({
      id: `stock-${item.id}`,
      type: isOut ? 'danger' : 'warning',
      category: 'Inventario',
      category_key: 'inventory',
      title: isOut ? 'Producto sin existencias' : 'Stock mínimo alcanzado',
      message: `${item.name}${item.reference ? ' [' + item.reference + ']' : ''}: quedan ${item.quantity} ${item.unit || 'uds'} (mínimo: ${item.min_qty}).`,
      link: `/inventario/items?item=${encodeURIComponent(item.id)}`,
      action_label: isOut ? 'Ver producto' : 'Reabastecer',
      created_at: new Date().toISOString(),
      priority: isOut ? 1 : 2,
      fingerprint: isOut ? 'agotado' : 'bajo',
    });
  }

  // 5. Comprobantes Fiscales NCF (DGII): Secuencias por agotarse o vencer
  const ncfSequences = all(`
    SELECT id, name, prefix, next_number, end_number, valid_until
    FROM number_templates
    WHERE company_id = ? AND is_fiscal = 1 AND active = 1
  `, cid);

  for (const ncf of ncfSequences) {
    if (ncf.end_number != null) {
      const left = Number(ncf.end_number) - Number(ncf.next_number) + 1;
      if (left <= 20) {
        items.push({
          id: `ncf-depleted-${ncf.id}`,
          type: left <= 5 ? 'danger' : 'warning',
          category: 'DGII / NCF',
          category_key: 'tax',
          title: 'Secuencia NCF por agotarse',
          message: `${ncf.name} (${ncf.prefix}): solo quedan ${Math.max(0, left)} comprobantes disponibles en la secuencia.`,
          link: '/configuracion?tab=numeraciones',
          action_label: 'Solicitar NCF',
          created_at: new Date().toISOString(),
          priority: left <= 5 ? 1 : 2,
          fingerprint: left <= 5 ? 'critico' : 'bajo',
        });
      }
    }
    if (ncf.valid_until) {
      const validDate = new Date(ncf.valid_until);
      const daysUntil = Math.ceil((validDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
      if (daysUntil <= 30) {
        items.push({
          id: `ncf-expiring-${ncf.id}`,
          type: daysUntil <= 7 ? 'danger' : 'warning',
          category: 'DGII / NCF',
          category_key: 'tax',
          title: daysUntil <= 0 ? 'Secuencia NCF vencida' : 'Secuencia NCF próxima a vencer',
          message: `${ncf.name} (${ncf.prefix}): ${daysUntil <= 0 ? 'venció el' : 'vence el'} ${ncf.valid_until} (${daysUntil <= 0 ? '¡Vencida!' : daysUntil + ' días restantes'}).`,
          link: '/configuracion?tab=numeraciones',
          action_label: 'Actualizar fecha',
          created_at: ncf.valid_until,
          priority: daysUntil <= 7 ? 1 : 2,
          fingerprint: daysUntil <= 0 ? 'vencida' : daysUntil <= 7 ? 'semana' : 'mes',
        });
      }
    }
  }

  // Ordenar por prioridad (1 = crítico, 2 = advertencia, etc.)
  return items.sort((a, b) => a.priority - b.priority);
}

notifications.get('/', (req, res) => {
  const cid = req.cid;
  const uid = req.user.id;
  const items = buildNotifications(req);
  const currentIds = new Set(items.map((item) => item.id));
  for (const row of all('SELECT notification_id FROM user_notification_dismissals WHERE user_id = ?', uid)) {
    if (!currentIds.has(row.notification_id)) run('DELETE FROM user_notification_dismissals WHERE user_id = ? AND notification_id = ?', uid, row.notification_id);
  }
  const dismissals = all('SELECT notification_id, fingerprint FROM user_notification_dismissals WHERE user_id = ?', uid);
  const dismissed = new Map(dismissals.map((row) => [row.notification_id, row.fingerprint]));
  let visibleItems = items.filter((item) => !dismissed.has(item.id) || dismissed.get(item.id) !== item.fingerprint);
  const caps = { sales: 8, purchases: 8, inventory: 10 };
  const used = new Map();
  visibleItems = visibleItems.filter((item) => {
    const cap = caps[item.category_key];
    if (!cap) return true;
    const count = used.get(item.category_key) || 0;
    if (count >= cap) return false;
    used.set(item.category_key, count + 1);
    return true;
  });
  const readRows = all('SELECT notification_id FROM user_notifications_read WHERE user_id = ?', uid);
  const readSet = new Set(readRows.map((r) => r.notification_id));
  const notificationsWithRead = visibleItems.map((item) => ({ ...item, read: readSet.has(item.id) }));
  const unreadCount = notificationsWithRead.filter((n) => !n.read).length;
  const cap = listHardCap();
  if (notificationsWithRead.length > cap) setTruncatedHeaders(res, notificationsWithRead.length, { route: '/notifications', companyId: cid, limit: cap });
  res.json({ unread_count: unreadCount, total_count: notificationsWithRead.length, notifications: notificationsWithRead.slice(0, cap) });
});

notifications.post('/dismiss', (req, res) => {
  const uid = req.user.id;
  const body = req.body || {};
  const ids = body.all === true ? (Array.isArray(body.ids) ? body.ids : []) : (body.id ? [body.id] : []);
  const generated = new Map(buildNotifications(req).map((item) => [item.id, item.fingerprint]));
  // «Limpiar todas» descarta también las que el tope por categoría deja fuera de la lista visible.
  const requested = body.clear_all === true ? [...generated.keys()] : [...new Set(ids.slice(0, 200).map(String))];
  if (!requested.length) return res.json({ ok: true });
  const current = [];
  for (const id of requested) {
    const fingerprint = generated.get(id);
    if (fingerprint) current.push([uid, id, fingerprint]);
  }
  for (const row of current) run('INSERT OR REPLACE INTO user_notification_dismissals (user_id, notification_id, fingerprint) VALUES (?, ?, ?)', ...row);
  res.json({ ok: true });
});

notifications.post('/read', (req, res) => {
  const uid = req.user.id;
  const { id, all: markAll, ids } = req.body || {};

  if (markAll) {
    const list = Array.isArray(ids) ? ids : [];
    for (const notifId of list) {
      run('INSERT OR IGNORE INTO user_notifications_read (user_id, notification_id) VALUES (?, ?)', uid, String(notifId));
    }
    return res.json({ ok: true });
  }

  if (id) {
    run('INSERT OR IGNORE INTO user_notifications_read (user_id, notification_id) VALUES (?, ?)', uid, String(id));
    return res.json({ ok: true });
  }

  res.status(400).json({ error: 'Debes proporcionar un ID de notificación o el parámetro all.' });
});

notifications.post('/unread', (req, res) => {
  const uid = req.user.id;
  const { id } = req.body || {};
  if (id) {
    run('DELETE FROM user_notifications_read WHERE user_id = ? AND notification_id = ?', uid, String(id));
    return res.json({ ok: true });
  }
  res.status(400).json({ error: 'Debes proporcionar un ID de notificación.' });
});
