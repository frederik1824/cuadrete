import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Field } from '../components/ui';

const ticketStatusLabel: Record<string, string> = { open: 'Abierto', in_progress: 'En curso', waiting_customer: 'Esperando al cliente', resolved: 'Resuelto', closed: 'Cerrado' };
const ticketPriorityLabel: Record<string, string> = { low: 'Baja', normal: 'Normal', high: 'Alta', urgent: 'Urgente' };
const dateLabel = (value?: string) => value ? new Intl.DateTimeFormat('es-DO', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '—';

export function MfaSetup() {
  const { user } = useAuth();
  const [setup, setSetup] = useState<any>(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => { if (!user?.mfa_enabled) api.post('/auth/mfa/setup').then(setSetup).catch((err) => setError(err.message)); }, [user?.mfa_enabled]);
  const enable = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    try { const result = await api.post('/auth/mfa/enable', { code }); setRecovery(result.recovery_codes); }
    catch (err: any) { setError(err.message); }
  };
  const copy = async (value: string, label: string) => { try { await navigator.clipboard.writeText(value); setCopied(label); } catch { setError('No se pudo copiar. Selecciona y copia el texto manualmente.'); } };
  const downloadCodes = () => { const blob = new Blob([recovery.join('\n')], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'codigos-recuperacion.txt'; a.click(); URL.revokeObjectURL(url); };
  return <section className="card card-pad mfa-card">
    <h1>Verificación en dos pasos</h1>
    <p className="muted">Añade esta cuenta a una aplicación de autenticación y confirma el código de seis dígitos.</p>
    {user?.mfa_enabled && <div className="alert success" role="status">La verificación en dos pasos está activada.</div>}
    {error && <div className="alert error" role="alert">{error}</div>}
    {setup && !recovery.length && <>
      <div className="mfa-qr"><img src={setup.qr_data_url} alt="Código QR para configurar la aplicación de autenticación" width={220} height={220} /></div>
      <Field label="Secreto de configuración"><div className="row mfa-secret-row"><code className="mfa-secret-code">{setup.secret}</code><button className="btn" type="button" onClick={() => copy(setup.secret,'secreto')}>Copiar secreto</button></div></Field>
      <form onSubmit={enable}>
        <Field label="Código de seis dígitos"><input className="input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} /></Field>
        <button className="btn primary">Activar 2FA</button>
      </form>
    </>}
    {recovery.length > 0 && <div role="status"><h2>Guarda tus códigos de recuperación</h2><p>Cada código funciona una sola vez. Esta lista solo se muestra ahora.</p><div className="recovery-grid">{recovery.map((item) => <div className="recovery-code" key={item}><code>{item}</code><button className="btn sm" onClick={() => copy(item,item)}>Copiar</button></div>)}</div><div className="row"><button className="btn" onClick={downloadCodes}>Descargar .txt</button><button className="btn primary" onClick={() => { window.location.href = '/'; }}>Listo</button></div>{copied&&<span className="muted" role="status">Copiado.</span>}</div>}
  </section>;
}

export function SupportTickets() {
  const [data, setData] = useState<any>(null); const [error, setError] = useState('');
  useEffect(() => { api.get('/support/tickets').then(setData).catch((err) => setError(err.message)); }, []);
  return <section className="card card-pad"><div className="row between"><div><h1>Ayuda</h1><p className="muted">Tus conversaciones con soporte.</p></div><Link className="btn primary" to="/ayuda/nuevo">Nuevo ticket</Link></div>
    {error && <div role="alert" className="alert error">{error}</div>}
    {data?.tickets?.length ? <div className="stack">{data.tickets.map((ticket: any) => <Link className="list-row" key={ticket.id} to={`/ayuda/${ticket.id}`}><strong>#{ticket.id} · {ticket.subject}</strong><span className="badge blue">{ticketStatusLabel[ticket.status] || ticket.status}</span><span className="muted small">{dateLabel(ticket.last_message_at)}</span></Link>)}</div> : data && <p className="muted">Todavía no hay tickets de soporte.</p>}
  </section>;
}

export function SupportTicketNew() {
  const navigate = useNavigate(); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError('');
    const form = new FormData(event.currentTarget);
    try { const result = await api.post('/support/tickets', { subject: form.get('subject'), category: form.get('category'), message: form.get('message') }); navigate(`/ayuda/${result.ticket.id}`); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return <section className="card card-pad"><Link to="/ayuda">← Volver a ayuda</Link><h1>Nuevo ticket</h1>{error && <div role="alert" className="alert error">{error}</div>}
    <form onSubmit={submit}><Field label="Asunto"><input className="input" name="subject" required maxLength={180} /></Field><Field label="Categoría"><select className="input" name="category"><option value="general">General</option><option value="facturacion">Facturación</option><option value="cuenta">Cuenta</option><option value="tecnico">Problema técnico</option><option value="ventas">Ventas</option></select></Field><Field label="¿En qué podemos ayudarte?"><textarea className="input" name="message" required maxLength={5000} rows={6} /></Field><button className="btn primary" disabled={busy}>{busy ? 'Enviando…' : 'Enviar ticket'}</button></form>
  </section>;
}

export function SupportTicketDetail() {
  const { id } = useParams(); const [data, setData] = useState<any>(null); const [error, setError] = useState(''); const [body, setBody] = useState('');
  const refresh = () => api.get(`/support/tickets/${id}`).then(setData).catch((err) => setError(err.message));
  useEffect(() => { refresh(); }, [id]);
  const send = async (event: FormEvent) => { event.preventDefault(); try { await api.post(`/support/tickets/${id}/messages`, { body }); setBody(''); refresh(); } catch (err: any) { setError(err.message); } };
  const close = async () => { try { await api.post(`/support/tickets/${id}/close`); refresh(); } catch (err: any) { setError(err.message); } };
  return <section className="card card-pad"><Link to="/ayuda">← Volver a ayuda</Link>{error && <div role="alert" className="alert error">{error}</div>}{data && <><h1>#{data.ticket.id} · {data.ticket.subject}</h1><p className="muted">Estado: {ticketStatusLabel[data.ticket.status] || data.ticket.status}</p><div className="stack">{data.messages.map((message: any) => <article className="card card-pad" key={message.id}><strong>{message.author_type === 'platform' ? 'Soporte' : 'Tu empresa'}</strong><p>{message.body}</p><span className="muted small">{dateLabel(message.created_at)}</span></article>)}</div>{data.ticket.status !== 'closed' && <><form onSubmit={send}><Field label="Responder"><textarea className="input" required maxLength={5000} rows={4} value={body} onChange={(e) => setBody(e.target.value)} /></Field><button className="btn primary">Enviar respuesta</button></form><button className="btn ghost" onClick={close}>Cerrar ticket</button></>}</>}</section>;
}

export function PlatformInbox() {
  const [data, setData] = useState<any>(null); const [selected, setSelected] = useState<any>(null); const [body, setBody] = useState(''); const [error, setError] = useState('');
  const [filters, setFilters] = useState({ status: '', priority: '', company_id: '', search: '' });
  const [applied, setApplied] = useState(filters);
  const query = new URLSearchParams(Object.entries(applied).filter(([, value]) => value));
  const refresh = () => api.get(`/platform/support/tickets${query.size ? `?${query}` : ''}`).then(setData).catch((err) => setError(err.message));
  useEffect(() => { refresh(); }, [applied]);
  const openTicket = (id: number) => api.get(`/platform/support/tickets/${id}`).then(setSelected).catch((err) => setError(err.message));
  const reply = async (event: FormEvent) => { event.preventDefault(); try { await api.post(`/platform/support/tickets/${selected.ticket.id}/messages`, { body }); setBody(''); await openTicket(selected.ticket.id); refresh(); } catch (err: any) { setError(err.message); } };
  return <section className="card card-pad"><h1>Soporte de plataforma</h1>{error && <div role="alert" className="alert error">{error}</div>}<p className="muted">Tickets: {data?.total ?? '…'} · Abiertos: {data?.counts?.open ?? 0}</p><form className="row" onSubmit={(event) => { event.preventDefault(); setApplied(filters); }}><Field label="Buscar"><input className="input" value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} placeholder="Asunto o empresa" /></Field><Field label="Estado"><select className="input" value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="">Todos</option>{['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'].map((value) => <option key={value} value={value}>{ticketStatusLabel[value]}</option>)}</select></Field><Field label="Prioridad"><select className="input" value={filters.priority} onChange={(event) => setFilters({ ...filters, priority: event.target.value })}><option value="">Todas</option>{['low', 'normal', 'high', 'urgent'].map((value) => <option key={value} value={value}>{ticketPriorityLabel[value]}</option>)}</select></Field><Field label="Empresa (ID)"><input className="input" inputMode="numeric" value={filters.company_id} onChange={(event) => setFilters({ ...filters, company_id: event.target.value })} /></Field><button className="btn primary">Filtrar</button></form><div className="stack platform-ticket-list">{data?.tickets?.map((ticket: any) => <button className="list-row" key={ticket.id} onClick={() => openTicket(ticket.id)}>#{ticket.id} · {ticket.company_name} · {ticket.subject} <span className="badge blue">{ticketStatusLabel[ticket.status] || ticket.status}</span></button>)}</div>
    {selected && <article className="card card-pad"><h2>#{selected.ticket.id} · {selected.ticket.subject}</h2><p>{selected.ticket.company_name} · {selected.ticket.company_email}</p>{selected.messages.map((message: any) => <p key={message.id}><strong>{message.author_type === 'platform' ? 'Plataforma' : 'Cliente'}:</strong> {message.body}</p>)}<form onSubmit={reply}><Field label="Respuesta"><textarea className="input" rows={4} maxLength={5000} required value={body} onChange={(e) => setBody(e.target.value)} /></Field><button className="btn primary">Responder</button></form></article>}
  </section>;
}

export function PlatformAudit() {
  const [data, setData] = useState<any>(null); const [error, setError] = useState('');
  useEffect(() => { api.get('/platform/audit').then(setData).catch((err) => setError(err.message)); }, []);
  return <section className="card"><h1>Bitácora de plataforma</h1>{error && <div role="alert" className="alert error">{error}</div>}<div className="stack">{data?.entries?.map((entry: any) => <article className="list-row" key={entry.id}><strong>{entry.action}</strong><span>Actor {entry.actor_user_id} · Empresa {entry.target_company_id ?? '—'}</span><time>{dateLabel(entry.created_at)}</time><code>{JSON.stringify(entry.detail)}</code></article>)}</div></section>;
}
