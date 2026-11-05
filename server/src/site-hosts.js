import path from 'node:path';

// LEGAL_ROUTES is the single list of public legal pages served on the landing host.
export const LEGAL_ROUTES = Object.freeze([
  '/terminos', '/privacidad', '/cookies', '/tratamiento-datos',
  '/uso-aceptable', '/pagos-reembolsos', '/sla',
]);

export function siteHosts({ LANDING_URL, APP_URL } = process.env) {
  if (!LANDING_URL || !APP_URL) return (_req, _res, next) => next();

  const landing = new URL(LANDING_URL);
  const landingHost = landing.hostname.toLowerCase();
  const wwwHost = `www.${landingHost}`;
  const appOrigin = new URL(APP_URL).origin;

  return (req, res, next) => {
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    if (host !== landingHost && host !== wwwHost) return next();
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (!req.originalUrl.startsWith('/')) return res.sendStatus(400);
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();

    // Concatenate the trusted origin: resolving a URL could accept a foreign //host.
    if (host === wwwHost) return res.redirect(301, landing.origin + req.originalUrl);
    if (req.path === '/' || req.path === '/precios' || req.path === '/ig' || LEGAL_ROUTES.includes(req.path) || path.posix.extname(req.path)) return next();
    return res.redirect(301, appOrigin + req.originalUrl);
  };
}
