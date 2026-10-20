// Plantilla de correos de la plataforma CUÁDRATE: HTML con tablas y estilos en línea (compatible con Gmail, Outlook y móviles)
// y una versión de texto plano equivalente. Sin imágenes obligatorias: el nombre se escribe como texto y el logotipo es opcional.

const COLOR = { petrol: '#132c35', turquoise: '#36d5be', bg: '#f6f9fa', ink: '#19323a', muted: '#5a737b', line: '#dee8ea', white: '#ffffff' };
// El logotipo viaja dentro del correo (adjunto en línea con este identificador) para que se vea aunque el cliente
// de correo bloquee las imágenes remotas. El archivo se adjunta en mailer.js.
export const LOGO_CID = 'cuadrate-logo@cuadrate.cloud';

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const appUrl = () => String(process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '');

/** Cuerpo en HTML a partir de párrafos (cada uno puede ser texto plano; se escapa). */
const paragraphsHtml = (items) => items.map((text) =>
  `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:${COLOR.ink};font-family:${FONT}">${escapeHtml(text)}</p>`).join('');

function buttonHtml(button) {
  if (!button?.url) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td align="center" bgcolor="${COLOR.petrol}" style="border-radius:10px">
    <a href="${escapeHtml(button.url)}" target="_blank" style="display:inline-block;padding:14px 30px;font-family:${FONT};font-size:16px;font-weight:700;color:${COLOR.white};text-decoration:none;border-radius:10px;border:1px solid ${COLOR.petrol}">${escapeHtml(button.label)}</a>
  </td></tr></table>
  <p style="margin:0 0 20px;font-size:13px;line-height:1.5;color:${COLOR.muted};font-family:${FONT}">Si el botón no funciona, copia y pega este enlace en tu navegador:<br><a href="${escapeHtml(button.url)}" style="color:#0b7a6b;word-break:break-all">${escapeHtml(button.url)}</a></p>`;
}

/** Marco de marca alrededor de un cuerpo HTML ya construido. */
export function layoutHtml({ preheader = '', bodyHtml, entity, year, helpUrl }) {
  const base = appUrl();
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>CUÁDRATE</title></head>
<body style="margin:0;padding:0;background:${COLOR.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${COLOR.bg}">${escapeHtml(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.bg}"><tr><td align="center" style="padding:24px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">
    <tr><td style="background:${COLOR.petrol};border-radius:14px 14px 0 0;padding:22px 28px;border-bottom:4px solid ${COLOR.turquoise}">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td style="vertical-align:middle;padding-right:12px"><img src="cid:${LOGO_CID}" width="40" height="40" alt="CUÁDRATE" style="display:block;border:0;border-radius:9px;color:#ffffff;font-size:12px"></td>
        <td style="vertical-align:middle"><div style="font-family:${FONT};font-size:22px;font-weight:800;letter-spacing:.3px;color:${COLOR.white}">CUÁDRATE</div>
          <div style="font-family:${FONT};font-size:13px;color:#a8c0c5">Tu negocio al día.</div></td>
      </tr></table>
    </td></tr>
    <tr><td style="background:${COLOR.white};border:1px solid ${COLOR.line};border-top:0;border-radius:0 0 14px 14px;padding:32px 28px 12px">${bodyHtml}</td></tr>
    <tr><td style="padding:20px 8px 8px;text-align:center;font-family:${FONT};font-size:12px;line-height:1.6;color:${COLOR.muted}">
      <div><b style="color:${COLOR.ink}">CUÁDRATE</b> · Un producto de DevsDesign</div>
      <div>© ${escapeHtml(year)} ${escapeHtml(entity)}. Todos los derechos reservados.</div>
      <div><a href="${escapeHtml(helpUrl)}" style="color:#0b7a6b">Centro de ayuda</a></div>
      <div style="margin-top:8px;color:#8ca3a9">Recibes este correo porque se usó esta dirección en CUÁDRATE.</div>
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

/** Enlace de baja para mensajes de seguimiento (no se usa en correos transaccionales). */
function unsubscribeHtml(unsubscribe) {
  if (!unsubscribe?.url) return '';
  return `<p style="margin:8px 0 16px;font-size:13px;line-height:1.5;color:${COLOR.muted};font-family:${FONT}">Si no quieres recibir estos mensajes de seguimiento, <a href="${escapeHtml(unsubscribe.url)}" style="color:#0b7a6b">date de baja aquí</a>. Los correos de tu cuenta (seguridad y facturación) seguirán llegando.</p>`;
}

/** Correo transaccional con título, párrafos, botón opcional y nota (p. ej. vencimiento del enlace). */
export function renderEmail({ preheader, title, paragraphs = [], button, note, afterNote, unsubscribe }, ctx) {
  const bodyHtml = [
    title ? `<h1 style="margin:0 0 18px;font-family:${FONT};font-size:24px;line-height:1.3;color:${COLOR.petrol}">${escapeHtml(title)}</h1>` : '',
    paragraphsHtml(paragraphs),
    buttonHtml(button),
    note ? `<p style="margin:0 0 16px;padding:12px 14px;background:${COLOR.bg};border-left:3px solid ${COLOR.turquoise};border-radius:6px;font-family:${FONT};font-size:14px;line-height:1.5;color:${COLOR.muted}">${escapeHtml(note)}</p>` : '',
    afterNote ? paragraphsHtml([afterNote]) : '',
    unsubscribeHtml(unsubscribe),
  ].join('');
  const unsubscribeText = unsubscribe?.url ? `Si no quieres recibir estos mensajes de seguimiento: ${unsubscribe.url}` : '';
  const text = [title, ...paragraphs, button?.url ? `${button.label}: ${button.url}` : '', note, afterNote, unsubscribeText].filter(Boolean).join('\n\n');
  return { html: layoutHtml({ preheader: preheader || title || '', bodyHtml, ...ctx }), text };
}

/** Convierte un texto plano en párrafos dentro del marco (para correos sencillos sin plantilla propia). */
export function wrapPlainText(text, ctx) {
  const paragraphs = String(text || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const bodyHtml = paragraphs.map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:${COLOR.ink};font-family:${FONT}">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
  return layoutHtml({ preheader: paragraphs[0] || '', bodyHtml, ...ctx });
}
