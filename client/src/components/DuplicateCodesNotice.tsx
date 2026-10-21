import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useFetch } from './ui';

type Group = { field: string; label: string; code: string; items: { id: number; name: string; active: number }[] };

// Avisa de SKU o códigos de barras repetidos que ya existían antes de exigir códigos únicos por empresa.
// Al escanear o buscar por ese código el sistema no sabría cuál producto elegir, así que conviene corregirlos.
export default function DuplicateCodesNotice({ refreshKey }: { refreshKey: number }) {
  const report = useFetch<{ total: number; groups: Group[] }>('/items-duplicates', [refreshKey]);
  const [open, setOpen] = useState(false);
  if (!report.data || report.data.total === 0) return null;
  const { total, groups } = report.data;
  return <div className="alert warn dup-codes-notice" role="status">
    <AlertTriangle size={18} aria-hidden="true" />
    <div>
      <b>{total === 1 ? 'Hay 1 código repetido' : `Hay ${total} códigos repetidos`} en tus productos.</b>{' '}
      Cada SKU y código de barras debe ser único: corrige o desactiva los duplicados para evitar errores al vender.{' '}
      <button className="btn ghost sm" type="button" onClick={() => setOpen((value) => !value)}>
        {open ? 'Ocultar detalle' : 'Ver detalle'}
      </button>
      {open && <ul className="dup-codes-list">{groups.map((group) => <li key={`${group.field}-${group.code}`}>
        <b>{group.label} «{group.code}»:</b>{' '}
        {group.items.map((item, index) => <span key={item.id}>
          {index > 0 && ', '}<Link to={`/inventario/items?q=${encodeURIComponent(item.name)}`}>{item.name}</Link>
          {!item.active && ' (inactivo)'}
        </span>)}
      </li>)}</ul>}
    </div>
  </div>;
}
