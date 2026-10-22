import { Router } from 'express';
import { all, get, insert, run } from '../db.js';
import { h, HttpError } from '../lib.js';
import { MailDeliveryError, sendPlatformMail } from '../mailer.js';
import { audit, requirePlatformAdmin } from './auth.js';
import {
  CLOSE_STATUSES,
  TASK_KINDS,
  TEMPLATE_VARIABLES,
  adminContact,
  applyOptOut,
  blockedReason,
  cleanText,
  contactSummary,
  daysWithoutActivity,
  ensureDefaultTemplates,
  findCustomerCompany,
  listTasks,
  maskEmail,
  optOutUrl,
  readOptOutToken,
  renderTemplate,
  validateDueDate,
  validateTemplateInput,
} from '../analytics/retention.js';

ensureDefaultTemplates();

const helpUrl = () => `${String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '')}/ayuda`;

function templateOr404(key) {
  const template = get('SELECT key, subject, body, active FROM retention_templates WHERE key=?', String(key || ''));
  if (!template) throw new HttpError(404, 'No existe esa plantilla.');
  return template;
}

function messageFor(company, contact, template) {
  return renderTemplate(template, {
    empresa: company.name,
    contacto: contact?.name || 'equipo',
    dias_sin_operar: daysWithoutActivity(company.id) || 'varios',
    enlace_ayuda: helpUrl(),
  });
}

export const platformRetention = Router();
platformRetention.use(requirePlatformAdmin);

// ---- Plantillas ----
platformRetention.get('/templates', h((_req, res) => {
  res.json({
    variables: TEMPLATE_VARIABLES,
    templates: all('SELECT key, subject, body, active FROM retention_templates ORDER BY key'),
  });
}));

platformRetention.put('/templates/:key', h((req, res) => {
  const template = templateOr404(req.params.key);
  const input = validateTemplateInput(req.body || {});
  run('UPDATE retention_templates SET subject=?, body=?, active=? WHERE key=?',
    input.subject, input.body, input.active, template.key);
  audit(req, 'platform.retention.template_updated', null, { key: template.key, active: input.active });
  res.json({ key: template.key, ...input });
}));

// ---- Tareas de seguimiento ----
platformRetention.get('/tasks', h((req, res) => {
  const status = String(req.query.status || 'open');
  if (!['open', ...CLOSE_STATUSES].includes(status)) throw new HttpError(400, 'Estado no válido.');
  const companyId = req.query.company_id ? findCustomerCompany(req.query.company_id).id : null;
  res.json({ tasks: listTasks({ status, companyId }) });
}));

platformRetention.post('/tasks', h((req, res) => {
  const company = findCustomerCompany(req.body?.company_id);
  const kind = String(req.body?.kind || '');
  if (!TASK_KINDS.includes(kind)) throw new HttpError(400, 'Tipo de tarea no válido.');
  const dueAt = validateDueDate(req.body?.due_at);
  const note = cleanText(req.body?.note, 500, 'La nota') || null;
  if (get("SELECT 1 FROM retention_tasks WHERE company_id=? AND kind=? AND status='open'", company.id, kind)) {
    throw new HttpError(409, 'Ya existe una tarea abierta de este tipo para la empresa.');
  }
  const id = insert('retention_tasks', {
    company_id: company.id, kind, status: 'open', due_at: dueAt, note, created_by: req.user.id,
  });
  audit(req, 'platform.retention.task_created', company.id, { task_id: id, kind });
  res.status(201).json({ id });
}));

platformRetention.post('/tasks/:id/close', h((req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Identificador no válido.');
  const task = get('SELECT id, company_id, status FROM retention_tasks WHERE id=?', id);
  if (!task) throw new HttpError(404, 'Tarea no encontrada.');
  if (task.status !== 'open') throw new HttpError(409, 'La tarea ya está cerrada.');
  const status = String(req.body?.status || 'done');
  if (!CLOSE_STATUSES.includes(status)) throw new HttpError(400, 'Estado de cierre no válido.');
  const note = cleanText(req.body?.note, 500, 'La nota');
  run(`UPDATE retention_tasks SET status=?, closed_at=?, note=COALESCE(NULLIF(?, ''), note) WHERE id=?`,
    status, new Date().toISOString(), note, id);
  audit(req, 'platform.retention.task_closed', task.company_id, { task_id: id, status });
  res.json({ id, status });
}));

// ---- Contacto manual (uno a uno, nunca automático) ----
platformRetention.get('/companies/:id', h((req, res) => {
  const company = findCustomerCompany(req.params.id);
  res.json({ ...contactSummary(company.id), tasks: listTasks({ status: 'open', companyId: company.id }) });
}));

platformRetention.post('/companies/:id/preview', h((req, res) => {
  const company = findCustomerCompany(req.params.id);
  const template = templateOr404(req.body?.template_key);
  const contact = adminContact(company.id);
  const summary = contactSummary(company.id);
  audit(req, 'platform.retention.contact_previewed', company.id, { template_key: template.key });
  res.json({
    ...messageFor(company, contact, template),
    recipient: contact ? { name: contact.name, email: maskEmail(contact.email) } : null,
    template_active: Boolean(template.active),
    blocked_reason: template.active ? blockedReason(summary, contact) : 'La plantilla está desactivada.',
  });
}));

platformRetention.post('/companies/:id/send', h(async (req, res) => {
  const company = findCustomerCompany(req.params.id);
  const template = templateOr404(req.body?.template_key);
  if (!template.active) throw new HttpError(409, 'La plantilla está desactivada.');
  const contact = adminContact(company.id);
  const reason = blockedReason(contactSummary(company.id), contact);
  if (reason) throw new HttpError(409, reason);

  const message = messageFor(company, contact, template);
  let result;
  try {
    result = await sendPlatformMail({
      to: contact.email,
      subject: message.subject,
      template: {
        preheader: message.paragraphs[0] || message.subject,
        title: message.subject,
        paragraphs: message.paragraphs,
        unsubscribe: { url: optOutUrl(company.id) },
      },
    });
  } catch (error) {
    const reason = error instanceof MailDeliveryError ? ` ${error.adminMessage}` : '';
    throw new HttpError(502, `No se pudo enviar el correo. No se registró el contacto.${reason}`);
  }
  if (result?.skipped) throw new HttpError(409, 'Envío omitido: el destinatario no está permitido en este entorno.');

  insert('retention_contacts', {
    company_id: company.id, template_key: template.key, sent_at: new Date().toISOString(),
    sent_by: req.user.id, channel: 'email',
  });
  const taskId = Number(req.body?.task_id) || null;
  if (taskId) {
    run(`UPDATE retention_tasks SET status='done', closed_at=? WHERE id=? AND company_id=? AND status='open'`,
      new Date().toISOString(), taskId, company.id);
  }
  audit(req, 'platform.retention.contact_sent', company.id, { template_key: template.key, task_id: taskId });
  res.json({ ok: true, ...contactSummary(company.id) });
}));

// ---- Baja pública (enlace firmado incluido en cada mensaje de seguimiento) ----
export const publicRetention = Router();

const PAGE = (title, text) => `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>CUÁDRATE</title></head>
<body style="margin:0;background:#f6f9fa;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#19323a">
<main style="max-width:520px;margin:12vh auto;padding:32px;background:#fff;border:1px solid #dee8ea;border-radius:14px">
<h1 style="margin:0 0 12px;font-size:22px;color:#132c35">${title}</h1>
<p style="margin:0;line-height:1.6">${text}</p></main></body></html>`;

publicRetention.get('/retention/opt-out', (req, res) => {
  const companyId = readOptOutToken(req.query.token);
  res.set('Cache-Control', 'no-store');
  if (!companyId || !get('SELECT 1 FROM companies WHERE id=?', companyId)) {
    return res.status(400).type('html').send(PAGE('Enlace no válido', 'Este enlace no es válido o ya no está disponible.'));
  }
  applyOptOut(companyId);
  return res.type('html').send(PAGE(
    'Listo, no te enviaremos más mensajes de seguimiento',
    'Los correos de tu cuenta (seguridad, facturación y avisos del servicio) seguirán llegando con normalidad.',
  ));
});
