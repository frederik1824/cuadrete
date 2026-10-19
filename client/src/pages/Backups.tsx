import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { api, getToken } from '../lib/api';
import { Empty, Loading, useFetch, useToast } from '../components/ui';

type Backup = { file: string; size_bytes: number; created_at: string; kind: 'auto' | 'manual'; status: 'ok' | 'error'; detail?: string | null };
type BackupData = { dir_configured: boolean; last_ok_at: string | null; next_due_at: string | null; backups: Backup[] };
const localDate = (value?: string | null) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
const size = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${(bytes / 1024).toFixed(1)} KB`;

async function download(file: string, base: string) {
  const res = await fetch(`/api${base}/${encodeURIComponent(file)}/download`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'No se pudo descargar el respaldo.');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = file; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function Backups({ platform = false }: { platform?: boolean }) {
  const base = platform ? '/platform/backups' : '/backups';
  const { data, loading, error, reload } = useFetch<BackupData>(base);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const stale = !data?.last_ok_at || Date.now() - new Date(data.last_ok_at).getTime() > 48 * 60 * 60 * 1000;
  const run = async () => {
    setBusy(true);
    try { await api.post(base); toast('Respaldo creado correctamente'); reload(); }
    catch (e: any) { toast(e.message || 'No se pudo crear el respaldo.', 'error'); }
    finally { setBusy(false); }
  };
  const save = async (file: string) => { try { await download(file, base); } catch (e: any) { toast(e.message, 'error'); } };
  if (loading && !data) return <Loading />;
  return <div className="stack">
    {error && <div className="alert error" role="alert">{error}</div>}
    {data && (stale || !data.dir_configured) && <div className="alert error" role="alert">{!data.dir_configured ? 'La carpeta de respaldos no está configurada o no es escribible.' : 'No hay un respaldo exitoso en las últimas 48 horas.'}</div>}
    <div className="grid g3">
      <div className="card card-pad"><div className="muted small">Último respaldo correcto</div><strong>{localDate(data?.last_ok_at)}</strong></div>
      <div className="card card-pad"><div className="muted small">Próximo respaldo programado</div><strong>{localDate(data?.next_due_at)}</strong></div>
      <div className="card card-pad"><div className="muted small">Carpeta de respaldos</div><strong>{data?.dir_configured ? 'Escribible' : 'No disponible'}</strong></div>
    </div>
    <div className="row"><button className="btn primary" aria-label="Respaldar ahora" disabled={busy} onClick={run}>{busy && <Loader2 size={16} className="spin" aria-hidden="true" />}{busy ? 'Creando respaldo…' : 'Respaldar ahora'}</button></div>
    <div className="card table-wrap"><table className="table"><thead><tr><th>Fecha</th><th>Tipo</th><th>Tamaño</th><th>Estado</th><th>Descarga</th></tr></thead><tbody>
      {(data?.backups || []).map((backup) => <tr key={`${backup.file}-${backup.created_at}`}><td>{localDate(backup.created_at)}<div className="muted small">{backup.file}</div></td><td>{backup.kind === 'auto' ? 'Automático' : 'Manual'}</td><td>{size(backup.size_bytes)}</td><td><span className={`badge ${backup.status === 'ok' ? 'green' : 'red'}`}>{backup.status === 'ok' ? 'Correcto' : 'Error'}</span>{backup.status === 'error' && backup.detail && <div className="small">{backup.detail}</div>}</td><td>{backup.status === 'ok' && <button className="btn sm" aria-label={`Descargar ${backup.file}`} onClick={() => save(backup.file)}><Download size={14} /> Descargar</button>}</td></tr>)}
    </tbody></table>{!data?.backups?.length && <Empty title="Aún no hay respaldos" text="Los respaldos automáticos aparecerán aquí." />}</div>
    <p className="muted small">Guarda también copias fuera de este equipo (disco externo o nube). Los respaldos incluyen datos sensibles: protégelos.</p>
  </div>;
}
