import { ReactNode, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

type LegalDoc = { slug: string; title: string; version: string; draft: boolean; missing: string[]; body: string };
const slugs = ['terminos', 'privacidad', 'cookies', 'tratamiento-datos', 'uso-aceptable', 'pagos-reembolsos', 'sla'];
const labels: Record<string, string> = { terminos: 'Términos', privacidad: 'Privacidad', cookies: 'Cookies', 'tratamiento-datos': 'Tratamiento de datos', 'uso-aceptable': 'Uso aceptable', 'pagos-reembolsos': 'Pagos y reembolsos', sla: 'SLA' };

function inline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)]+)\)/g;
  let cursor = 0; let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    if (match[1]) nodes.push(<strong key={match.index}>{match[1]}</strong>);
    else {
      const href = match[3].trim();
      if (/^https?:\/\//i.test(href) || /^\/(?!\/)/.test(href)) nodes.push(<a key={match.index} href={href}>{match[2]}</a>);
      else nodes.push(match[2]);
    }
    cursor = pattern.lastIndex;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function Markdown({ source }: { source: string }) {
  const lines = source.split(/\r?\n/); const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i].trim();
    if (!line) { i += 1; continue; }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) { const Tag = `h${heading[1].length + 1}` as 'h2' | 'h3' | 'h4'; blocks.push(<Tag key={i}>{inline(heading[2])}</Tag>); i += 1; continue; }
    if (line.startsWith('>')) { blocks.push(<blockquote key={i}>{inline(line.replace(/^>\s?/, ''))}</blockquote>); i += 1; continue; }
    if (line.startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) { const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()); if (!cells.every((cell) => /^:?-{3,}:?$/.test(cell))) rows.push(cells); i += 1; }
      blocks.push(<div className="legal-table-wrap" key={i}><table className="table"><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => rowIndex === 0 ? <th key={cellIndex}>{inline(cell)}</th> : <td key={cellIndex}>{inline(cell)}</td>)}</tr>)}</tbody></table></div>); continue;
    }
    if (line.startsWith('- ')) { const items: string[] = []; while (i < lines.length && lines[i].trim().startsWith('- ')) { items.push(lines[i].trim().slice(2)); i += 1; } blocks.push(<ul key={i}>{items.map((item, index) => <li key={index}>{inline(item)}</li>)}</ul>); continue; }
    const paragraph = [line]; i += 1;
    while (i < lines.length && lines[i].trim() && !/^(#{1,3})\s|^>\s?|^-\s|^\|/.test(lines[i].trim())) { paragraph.push(lines[i].trim()); i += 1; }
    blocks.push(<p key={i}>{inline(paragraph.join(' '))}</p>);
  }
  return <div className="legal-markdown">{blocks}</div>;
}

export function LegalFooter() {
  return <footer className="legal-footer"><nav aria-label="Documentos legales">{slugs.map((slug) => <Link key={slug} to={`/${slug}`}>{labels[slug]}</Link>)}</nav><small>© {new Date().getFullYear()} DEVSDESIGN SRL. Todos los derechos reservados.</small></footer>;
}

export function LegalPage() {
  // Las rutas legales son estáticas (/terminos, /privacidad…): el documento se toma del nombre de la ruta.
  const slug = useLocation().pathname.replace(/^\/+|\/+$/g, '');
  const [doc, setDoc] = useState<LegalDoc | null>(null); const [error, setError] = useState('');
  useEffect(() => {
    setDoc(null); setError('');
    api.get<LegalDoc>(`/public/legal/${slug}`)
      .then((data) => (data && typeof data.body === 'string' ? setDoc(data) : setError('No se pudo cargar el documento.')))
      .catch((e) => setError(e.message));
  }, [slug]);
  return <main className="legal-page"><article className="card card-pad"><Link to="/login">← Volver</Link>{error && <div className="alert error">{error}</div>}{!doc && !error && <p role="status">Cargando documento…</p>}{doc && <><h1>{doc.title}</h1><p className="muted">Versión {doc.version}</p>{doc.draft && <div className="alert info" role="status">Borrador pendiente de revisión legal</div>}<Markdown source={doc.body} /></>}</article><LegalFooter /></main>;
}

export function LegalAcceptanceModal() {
  const { user } = useAuth();
  const [pending, setPending] = useState<any[]>(user?.legal_pending || []); const [checked, setChecked] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  useEffect(() => { if (user) api.get('/legal/status').then((data: any) => setPending(data.pending || [])).catch(() => {}); }, [user]);
  if (!user || !pending.length) return null;
  const accept = async () => { if (!checked) return; setBusy(true); setError(''); try { const result: any = await api.post('/legal/accept', { slugs: pending.map((item) => item.slug) }); setPending(result.pending || []); } catch (e: any) { setError(e.message); } finally { setBusy(false); } };
  return <div className="legal-modal-backdrop"><section className="legal-modal card card-pad" role="dialog" aria-modal="true" aria-labelledby="legal-modal-title"><h2 id="legal-modal-title">Actualizamos nuestros documentos legales</h2><p>Revísalos y acepta las versiones vigentes para continuar.</p><ul>{pending.map((item) => <li key={item.slug}><Link target="_blank" rel="noreferrer" to={`/${item.slug}`}>{item.title} · {item.version}</Link></li>)}</ul><label className="check"><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} /> He leído y acepto los documentos indicados.</label>{error && <div className="alert error" role="alert">{error}</div>}<button className="btn primary" disabled={!checked || busy} onClick={accept}>{busy ? 'Guardando…' : 'Aceptar y continuar'}</button></section></div>;
}

