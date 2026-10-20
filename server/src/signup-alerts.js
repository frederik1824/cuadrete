import { all } from './db.js';
import { getInternalCompanyIds } from './analytics/internal-companies.js';
import { sendPlatformMail } from './mailer.js';

const WEEK_DAYS = 7;

const platformRecipients = () => String(process.env.PLATFORM_ADMIN_EMAILS || '')
  .split(',')
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean);

const appUrl = () => String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '');

// Aviso por correo a los superadministradores cuando alguien crea una cuenta. Nunca interrumpe el registro:
// se envía en segundo plano y un fallo solo se registra (sin datos personales) en el log del servidor.
export function notifyPlatformOfSignup({ companyName, rnc, contactName, contactEmail }) {
  if (process.env.PLATFORM_SIGNUP_ALERTS === '0') return;
  const recipients = platformRecipients();
  if (!recipients.length) return;
  const lines = [
    `Empresa: ${companyName}`,
    `RNC: ${rnc || 'sin RNC'}`,
    `Contacto: ${contactName} (${contactEmail})`,
    'Plan: Gratis',
  ];
  sendPlatformMail({
    to: recipients.join(','),
    subject: `Nuevo registro en CUÁDRATE: ${companyName}`,
    template: {
      preheader: `${companyName} acaba de crear una cuenta.`,
      title: 'Nuevo registro',
      paragraphs: ['Una empresa acaba de crear su cuenta en CUÁDRATE.', lines.join('\n')],
      button: { label: 'Ver clientes', url: `${appUrl()}/plataforma/clientes` },
      note: 'Puedes desactivar este aviso con PLATFORM_SIGNUP_ALERTS=0.',
    },
  }).catch(() => console.error('[aviso de registro] no se pudo enviar el correo a la plataforma'));
}

// Elemento de la campana para el superadministrador: registros de los últimos 7 días (sin la empresa interna).
// El id cambia con cada registro nuevo, así que vuelve a aparecer como no leído cuando llega alguien más.
export function signupNotification() {
  const internal = new Set(getInternalCompanyIds());
  const recent = all(`SELECT id, COALESCE(trade_name, name) AS name, created_at FROM companies
    WHERE created_at >= datetime('now', ?) ORDER BY id DESC LIMIT 20`, `-${WEEK_DAYS} days`)
    .filter((company) => !internal.has(company.id));
  if (!recent.length) return null;
  const [latest] = recent;
  const names = recent.slice(0, 3).map((company) => company.name).join(', ');
  const more = recent.length > 3 ? ` y ${recent.length - 3} más` : '';
  return {
    id: `platform-signup-${latest.id}`,
    type: 'info',
    category: 'Plataforma',
    category_key: 'platform_signup',
    title: recent.length === 1 ? `Nuevo registro: ${latest.name}` : `${recent.length} registros nuevos esta semana`,
    message: `${names}${more}.`,
    link: '/plataforma/clientes',
    action_label: 'Ver clientes',
    created_at: `${String(latest.created_at).replace(' ', 'T')}Z`,
    priority: 3,
  };
}
