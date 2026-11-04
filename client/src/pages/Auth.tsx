import { FormEvent, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LegalFooter } from './Legal';
import { CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Field } from '../components/ui';
import { api } from '../lib/api';
import { CuadrateLogo } from '../components/Brand';

function Side() {
  return (
    <div className="auth-side">
      <CuadrateLogo tone="dark" size="lg" tagline animate />
      <div>
        <h2>Factura, controla tu inventario y lleva tus cuentas en un solo lugar.</h2>
        <ul>
          {['Facturación con NCF (B01, B02, B14, B15) y notas de crédito',
            'Cuentas por cobrar y por pagar al día',
            'Inventario con costo promedio y alertas de stock',
            'Reportes 606, 607 y resumen de ITBIS para revisión'].map((t) => (
            <li key={t}><CheckCircle2 size={18} color="#36d5be" /> {t}</li>
          ))}
        </ul>
      </div>
      <div className="small auth-credit">
        <span>CUÁDRATE — Un producto de</span>
        <img src="/brand/logo-devsdesign.png" alt="DevsDesign" width={121} height={18} style={{ height: 18, filter: 'brightness(0) invert(1)', opacity: 0.9 }} />
      </div>
    </div>
  );
}

export function Login() {
  const { login, finishLogin } = useAuth();
  const nav = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mfaToken, setMfaToken] = useState('');
  const [mfaSetupRequired, setMfaSetupRequired] = useState(false);
  const [code, setCode] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await login(email, password);
      if (result.mfa_required && result.mfa_setup_required) {
        // Aún no tiene 2FA: no hay código que pedir; se abre una sesión restringida para activarla.
        finishLogin(await api.post('/auth/login/mfa', { mfa_token: result.mfa_token }));
        nav('/seguridad/2fa');
      } else if (result.mfa_required) {
        setMfaToken(result.mfa_token);
        setMfaSetupRequired(false);
      } else nav('/');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const submitMfa = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { const result = await api.post('/auth/login/mfa', { mfa_token: mfaToken, ...(recoveryMode ? { recovery_code: code } : { code }) }); finishLogin(result); nav(mfaSetupRequired ? '/seguridad/2fa' : '/'); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <Side />
      <div className="auth-form">
        <form onSubmit={mfaToken ? submitMfa : submit}>
          <CuadrateLogo size="md" tagline animate className="auth-form-logo" />
          <div>
            <h1>{mfaToken ? 'Verificación en dos pasos' : 'Ingresa a tu cuenta'}</h1>
            <p className="muted" style={{ margin: '6px 0 0' }}>{mfaToken ? (mfaSetupRequired ? 'Inicia sesión y activa 2FA para continuar.' : 'Ingresa el código de tu aplicación de autenticación.') : 'Bienvenido de nuevo a CUÁDRATE'}</p>
          </div>
          {location.state?.notice && <div className="alert success" role="status">{location.state.notice}</div>}
          {error && <div className="alert error">{error}</div>}
          {!mfaToken && <Field label="Correo electrónico">
            <input className="input" type="email" required autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tu@empresa.com" />
          </Field>}
          {!mfaToken && <Field label="Contraseña">
            <div style={{ position: 'relative' }}>
              <input className="input" type={show ? 'text' : 'password'} required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              <button type="button" className="btn ghost icon sm" style={{ position: 'absolute', right: 4, top: 4 }}
                onClick={() => setShow(!show)} aria-label="Mostrar contraseña">{show ? <EyeOff size={16} /> : <Eye size={16} />}</button>
            </div>
          </Field>}
          {mfaToken && <Field label={recoveryMode ? 'Código de recuperación' : 'Código de verificación'}><input className="input" inputMode={recoveryMode ? 'text' : 'numeric'} autoComplete={recoveryMode ? 'off' : 'one-time-code'} pattern={recoveryMode ? '[A-Fa-f0-9]{12}' : '[0-9]{6}'} minLength={recoveryMode ? 12 : 6} maxLength={recoveryMode ? 12 : 6} required autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></Field>}
          {mfaToken && !mfaSetupRequired && <button type="button" className="btn ghost" onClick={() => { setRecoveryMode(!recoveryMode); setCode(''); }}>{recoveryMode ? 'Usar código de autenticación' : 'Usar código de recuperación'}</button>}
          <button className="btn primary" style={{ height: 42 }} disabled={busy}>{busy ? 'Ingresando…' : mfaToken ? 'Verificar' : 'Ingresar'}</button>
          {mfaToken ? <button type="button" className="btn ghost" onClick={() => { setMfaToken(''); setCode(''); }}>Volver al inicio de sesión</button> : <><p className="center muted"><Link to="/olvidaste-contrasena">¿Olvidaste tu contraseña?</Link></p><p className="center muted">¿Aún no tienes cuenta? <Link to="/registro">Crea una cuenta</Link></p></>}
        </form>
        <LegalFooter />
      </div>
    </div>
  );
}

export function Register() {
  const { register } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ name: '', email: '', password: '', company_name: '', rnc: '', demo: false, accept_terms: false });
  const [registryMatch, setRegistryMatch] = useState<{ rnc: string; status: string } | null>(null);
  useEffect(() => {
    const rnc = f.rnc.replace(/\D/g, '');
    setRegistryMatch(null);
    if (!/^\d{9}$/.test(rnc)) return;
    const remainder = 11 - [7, 9, 8, 6, 5, 4, 3, 2].reduce((sum, w, i) => sum + Number(rnc[i]) * w, 0) % 11;
    if (Number(rnc[8]) !== (remainder === 11 ? 2 : remainder === 10 ? 1 : remainder)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/public/rnc/${rnc}`, { signal: controller.signal }).then(async (res) => {
        if (!res.ok) return;
        const result = await res.json();
        if (controller.signal.aborted || !result.found) return;
        setRegistryMatch(result);
        setF((current) => current.rnc.replace(/\D/g, '') === rnc && !current.company_name.trim() ? { ...current, company_name: result.name } : current);
      }).catch(() => {});
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [f.rnc]);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password !== confirm) { setError('Las contraseñas no coinciden.'); return; }
    setBusy(true); setError('');
    try { if (await register(f)) setPendingEmail(f.email); else nav('/'); } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <Side />
      <div className="auth-form">
        {pendingEmail ? (
          <div role="status">
            <h1>Revisa tu correo</h1>
            <p className="muted">Enviamos un enlace de verificación a <strong>{pendingEmail}</strong>. Confírmalo para poder iniciar sesión.</p>
            <Link className="btn primary" to="/login">Ir al inicio de sesión</Link>
          </div>
        ) : (
        <form onSubmit={submit}>
          <CuadrateLogo size="md" tagline animate className="auth-form-logo" />
          <div>
            <h1>Crea tu cuenta</h1>
            <p className="muted" style={{ margin: '6px 0 0' }}>Completa los datos de tu cuenta y empresa</p>
          </div>
          {error && <div className="alert error">{error}</div>}
          <Field label="Tu nombre"><input className="input" required value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Nombre de la empresa"><input className="input" required value={f.company_name} onChange={(e) => set('company_name', e.target.value)} /></Field>
          <Field label="RNC" hint="Opcional, puedes agregarlo luego"><input className="input" value={f.rnc} onChange={(e) => set('rnc', e.target.value)} /></Field>
          {registryMatch?.rnc === f.rnc.replace(/\D/g, '') && <p className={registryMatch.status === 'ACTIVO' ? 'muted small' : 'alert warning'} role="status">{registryMatch.status === 'ACTIVO' ? 'DGII: ACTIVO' : `La DGII reporta este RNC como ${registryMatch.status}`}</p>}
          <Field label="Correo electrónico"><input className="input" type="email" autoComplete="email" required value={f.email} onChange={(e) => set('email', e.target.value)} /></Field>
          <Field label="Contraseña" hint="Mínimo 8 caracteres"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={f.password} onChange={(e) => set('password', e.target.value)} /></Field>
          <Field label="Confirmar contraseña"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          <label className="check"><input type="checkbox" required checked={f.accept_terms} onChange={(e) => set('accept_terms', e.target.checked)} /><span>Acepto los <Link target="_blank" rel="noreferrer" to="/terminos">Términos</Link>, la <Link target="_blank" rel="noreferrer" to="/privacidad">Política de privacidad</Link> y el <Link target="_blank" rel="noreferrer" to="/tratamiento-datos">Tratamiento de datos</Link>.</span></label>
          <button className="btn primary" style={{ height: 42 }} disabled={busy}>{busy ? 'Creando…' : 'Crear cuenta'}</button>
          <Link className="btn" style={{ height: 42 }} to="/login">Ya tengo una cuenta, iniciar sesión</Link>
        </form>
        )}
        <LegalFooter />
      </div>
    </div>
  );
}

function PublicAuthPage({ title, children }: { title: string; children: React.ReactNode }) {
  return <main className="public-auth"><section className="public-auth-card"><h1>{title}</h1>{children}<LegalFooter /></section></main>;
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    try { const result = await api.post('/auth/forgot-password', { email }); setMessage(result.message); }
    catch (err: any) { setError(err.message); }
  };
  return <PublicAuthPage title="¿Olvidaste tu contraseña?"><form onSubmit={submit}>
    <p className="muted">Te enviaremos instrucciones al correo asociado a tu cuenta.</p>
    {error && <div className="alert error">{error}</div>}{message && <div className="alert success">{message}</div>}
    <Field label="Correo electrónico"><input className="input" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
    <button className="btn primary">Enviar instrucciones</button><p><Link to="/login">Volver al inicio de sesión</Link></p>
  </form></PublicAuthPage>;
}

export function ResetPassword() {
  const token = new URLSearchParams(window.location.search).get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    if (password !== confirm) { setError('Las contraseñas no coinciden.'); return; }
    try { const result = await api.post('/auth/reset-password', { token, password }); setMessage(result.message); }
    catch (err: any) { setError(err.message); }
  };
  return <PublicAuthPage title="Restablecer contraseña"><form onSubmit={submit}>
    {error && <div className="alert error">{error}</div>}{message && <div className="alert success">{message}</div>}
    <Field label="Nueva contraseña" hint="Mínimo 8 caracteres"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
    <Field label="Confirmar contraseña"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(event) => setConfirm(event.target.value)} /></Field>
    <button className="btn primary" disabled={!token}>Guardar contraseña</button><p><Link to="/login">Volver al inicio de sesión</Link></p>
  </form></PublicAuthPage>;
}

export function AcceptInvitation() {
  const token = new URLSearchParams(window.location.search).get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    if (password !== confirm) { setError('Las contraseñas no coinciden.'); return; }
    try { const result = await api.post('/auth/accept-invitation', { token, password }); setMessage(result.message); }
    catch (err: any) { setError(err.message); }
  };
  return <PublicAuthPage title="Aceptar invitación"><form onSubmit={submit}>
    <p className="muted">Define una contraseña para activar tu cuenta.</p>
    {error && <div className="alert error" role="alert">{error}</div>}{message && <div className="alert success" role="status">{message}</div>}
    <Field label="Nueva contraseña" hint="Mínimo 8 caracteres; distinta del correo y el nombre."><input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} /></Field>
    <Field label="Confirmar contraseña"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={confirm} onChange={(event) => setConfirm(event.target.value)} /></Field>
    <button className="btn primary" disabled={!token || !!message}>Activar cuenta</button><p><Link to="/login">Ir al inicio de sesión</Link></p>
  </form></PublicAuthPage>;
}

export function VerifyEmail() {
  const token = new URLSearchParams(window.location.search).get('token') || '';
  const [message, setMessage] = useState('Verificando tu correo…');
  const [error, setError] = useState('');
  useState(() => { if (token) api.get(`/auth/verify-email?token=${encodeURIComponent(token)}`).then((result) => setMessage(result.message)).catch((err: any) => { setError(err.message); setMessage('No se pudo verificar el correo.'); }); else setMessage('Falta el enlace de verificación.'); });
  return <PublicAuthPage title="Verificación de correo"><p role="status">{message}</p>{error && <div className="alert error">{error}</div>}<Link to="/login">Ir al inicio de sesión</Link></PublicAuthPage>;
}
