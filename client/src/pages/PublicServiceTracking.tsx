import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Wrench } from 'lucide-react';
import { api } from '../lib/api';
import { fdate } from '../lib/format';
import { ErrorBox, Loading } from '../components/ui';
const statuses: Record<string, string> = { received: 'Recibido', diagnosing: 'En diagnóstico', budgeted: 'Presupuestado', repairing: 'En reparación', ready: 'Listo para entregar', delivered: 'Entregado' };
export default function PublicServiceTracking() {
  const { token } = useParams();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const meta = document.createElement('meta'); meta.name = 'robots'; meta.content = 'noindex, nofollow'; document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  useEffect(() => {
    let live = true; setLoading(true);
    api.get(`/public/service-tracking/${encodeURIComponent(token || '')}`).then((value) => { if (live) { setData(value); setError(''); } })
      .catch((e) => { if (live) { setData(null); setError(e.message); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [token]);
  return <main className="module-page" style={{ maxWidth: 720, margin: '32px auto', padding: 16 }}>
    <h1 className="row wrap"><Wrench aria-hidden size={24} /> Seguimiento de servicio</h1>
    {loading ? <Loading /> : error ? <ErrorBox error={error} /> : data && <section className="card">
      <p>{data.company_name || '—'}</p><h2>Orden {data.number || '—'}</h2>
      <p role="status">{statuses[data.status] || '—'}</p>
      <dl><dt>Equipo</dt><dd>{data.equipment_type || '—'}</dd><dt>Fecha de recepción</dt><dd>{data.date ? fdate(data.date) : '—'}</dd>
        <dt>Entrega estimada</dt><dd>{data.due_date ? fdate(data.due_date) : '—'}</dd>
        {data.delivered_at && <><dt>Entregado</dt><dd>{fdate(data.delivered_at)}</dd></>}
      </dl>
    </section>}
  </main>;
}
