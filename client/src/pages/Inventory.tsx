import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeftRight, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { money, num, today } from '../lib/format';
import {
  Combo, Empty, ErrorBox, Field, Loading, Modal, PageHeader, SearchInput, useConfirm, useFetch, useToast,
} from '../components/ui';

// ---------------- Almacenes ----------------
export function Warehouses() {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload } = useFetch<any[]>('/warehouses');
  const [edit, setEdit] = useState<any>(null);
  const [transfer, setTransfer] = useState(false);
  const save = async () => {
    try { edit.id ? await api.put(`/warehouses/${edit.id}`, edit) : await api.post('/warehouses', edit); toast('Almacén guardado'); setEdit(null); reload(); }
    catch (e: any) { toast(e.message, 'error'); }
  };
  const del = async (w: any) => {
    if (!(await confirm(`¿Eliminar el almacén "${w.name}"?`))) return;
    try { await api.del(`/warehouses/${w.id}`); toast('Almacén eliminado'); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  return (
    <>
      <PageHeader title="Almacenes" sub="Gestiona tu inventario en diferentes lugares de almacenamiento y distribución."
        actions={<>
          <button className="btn" onClick={() => setTransfer(true)} disabled={(data?.length || 0) < 2}><ArrowLeftRight size={16} /> Transferencia de almacenes</button>
          <button className="btn primary" onClick={() => setEdit({ active: 1 })}><Plus size={16} /> Nuevo almacén</button>
        </>} />
      <div className="card" data-tour="inventory-warehouses">
        {!data ? <Loading /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Nombre</th><th>Dirección</th><th>Observaciones</th><th className="num">Productos</th><th className="num">Valor</th><th /></tr></thead>
            <tbody>
              {data.map((w) => (
                <tr key={w.id} style={{ opacity: w.active ? 1 : 0.5 }}>
                  <td><b>{w.name}</b>{w.is_default ? <span className="badge blue" style={{ marginLeft: 8 }}>Principal</span> : null}</td>
                  <td>{w.address || '—'}</td><td className="muted">{w.notes || '—'}</td>
                  <td className="num">{w.items}</td><td className="num">{money(w.value)}</td>
                  <td className="right nowrap">
                    <Link className="btn ghost sm" to={`/reportes/valor-inventario?warehouse=${w.id}`}>Inventario</Link>
                    <button className="btn ghost icon sm" aria-label="Editar" onClick={() => setEdit(w)}><Pencil size={15} /></button>
                    {!w.is_default && <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => del(w)}><Trash2 size={15} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Editar almacén' : 'Nuevo almacén'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
          <div className="stack">
            <Field label="Nombre *"><input className="input" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Dirección"><input className="input" value={edit.address || ''} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
            <Field label="Observaciones"><input className="input" value={edit.notes || ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
            <div className="row">
              <label className="check"><input type="checkbox" checked={!!edit.is_default} onChange={(e) => setEdit({ ...edit, is_default: e.target.checked ? 1 : 0 })} /> Principal</label>
              <label className="check"><input type="checkbox" checked={!!edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked ? 1 : 0 })} /> Activo</label>
            </div>
          </div>
        </Modal>
      )}
      {transfer && data && <TransferModal warehouses={data} onClose={() => setTransfer(false)} onSaved={() => { setTransfer(false); reload(); }} />}
      {dialog}
    </>
  );
}

function TransferModal({ warehouses, onClose, onSaved }: { warehouses: any[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: items } = useFetch<any[]>('/items?type=product');
  const [f, setF] = useState<any>({ from_id: warehouses[0]?.id, to_id: warehouses[1]?.id, date: today(), note: '' });
  const [lines, setLines] = useState<{ item_id: number | null; quantity: string }[]>([{ item_id: null, quantity: '' }]);
  const [error, setError] = useState('');
  const stockItems = (items || []).filter((i) => i.track_inventory && !i.has_variants);
  const save = async () => {
    try { await api.post('/warehouses/transfer', { ...f, lines: lines.map((l) => ({ ...l, quantity: Number(l.quantity) })) }); toast('Transferencia registrada'); onSaved(); }
    catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title="Transferencia entre almacenes" size="lg" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save}>Transferir</button></>}>
      <div className="stack">
        <ErrorBox error={error} />
        <div className="grid g3">
          <Field label="Desde"><select className="input" value={f.from_id} onChange={(e) => setF({ ...f, from_id: Number(e.target.value) })}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
          <Field label="Hacia"><select className="input" value={f.to_id} onChange={(e) => setF({ ...f, to_id: Number(e.target.value) })}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
          <Field label="Fecha"><input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        </div>
        <table className="table doc-lines">
          <thead><tr><th>Producto</th><th className="num" style={{ width: 160 }}>Cantidad</th><th /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td><Combo items={stockItems} value={l.item_id} onChange={(it) => setLines(lines.map((x, j) => (j === i ? { ...x, item_id: it?.id ?? null } : x)))} label={(it) => it.name} meta={(it) => `Total disponible ${num(it.quantity)}`} /></td>
                <td><input className="input sm num" type="number" min={0} step="any" value={l.quantity} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} /></td>
                <td><button className="btn ghost icon sm" aria-label="Quitar" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={15} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div><button className="btn sm" onClick={() => setLines([...lines, { item_id: null, quantity: '' }])}><Plus size={15} /> Agregar producto</button></div>
        <Field label="Observaciones"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

// ---------------- Listas de precios ----------------
export function PriceLists() {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload } = useFetch<any[]>('/price-lists');
  const [edit, setEdit] = useState<any>(null);
  const save = async () => {
    try { edit.id ? await api.put(`/price-lists/${edit.id}`, edit) : await api.post('/price-lists', edit); toast('Lista guardada'); setEdit(null); reload(); }
    catch (e: any) { toast(e.message, 'error'); }
  };
  const del = async (l: any) => {
    if (!(await confirm(`¿Eliminar la lista "${l.name}"?`))) return;
    try { await api.del(`/price-lists/${l.id}`); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  return (
    <>
      <PageHeader title="Listas de precios" sub="Define precios especiales para tus productos de venta y asígnalos a tus clientes."
        actions={<button className="btn primary" onClick={() => setEdit({ type: 'value', percentage: 0, active: 1 })}><Plus size={16} /> Nueva lista de precios</button>} />
      <div className="card">
        {!data ? <Loading /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Nombre</th><th>Principal</th><th>Tipo</th><th className="num">Precios definidos</th><th /></tr></thead>
            <tbody>
              {data.map((l) => (
                <tr key={l.id} style={{ opacity: l.active ? 1 : 0.5 }}>
                  <td><b>{l.name}</b></td><td>{l.is_default ? 'Sí' : 'No'}</td>
                  <td>{l.type === 'percentage' ? `Porcentaje (${l.percentage > 0 ? '−' : '+'}${Math.abs(l.percentage)}%)` : 'Valor'}</td>
                  <td className="num">{l.is_default ? 'Precio general' : l.type === 'value' ? l.items : '—'}</td>
                  <td className="right nowrap">
                    {!l.is_default && l.type === 'value' && <Link className="btn ghost sm" to={`/inventario/listas-precios/${l.id}`}>Editar precios</Link>}
                    <button className="btn ghost icon sm" aria-label="Editar" onClick={() => setEdit(l)}><Pencil size={15} /></button>
                    {!l.is_default && <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => del(l)}><Trash2 size={15} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Editar lista de precios' : 'Nueva lista de precios'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
          <div className="stack">
            <Field label="Nombre *"><input className="input" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Ej. Mayorista" /></Field>
            {!edit.is_default && (
              <>
                <div className="seg">
                  <button className={edit.type === 'value' ? 'active' : ''} onClick={() => setEdit({ ...edit, type: 'value' })}>Valor</button>
                  <button className={edit.type === 'percentage' ? 'active' : ''} onClick={() => setEdit({ ...edit, type: 'percentage' })}>Porcentaje</button>
                </div>
                {edit.type === 'percentage'
                  ? <Field label="Porcentaje de descuento" hint="Se aplica sobre el precio general. Usa un valor negativo para un recargo."><input className="input num" type="number" step="any" value={edit.percentage} onChange={(e) => setEdit({ ...edit, percentage: Number(e.target.value) })} /></Field>
                  : <p className="muted small" style={{ margin: 0 }}>Define un precio fijo para cada producto después de crear la lista. Los productos sin precio usan el precio general.</p>}
              </>
            )}
            <label className="check"><input type="checkbox" checked={!!edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked ? 1 : 0 })} /> Activa</label>
          </div>
        </Modal>
      )}
      {dialog}
    </>
  );
}

export function PriceListEditor() {
  const { id } = useParams();
  const toast = useToast();
  const { data, reload } = useFetch<any>(`/price-lists/${id}/prices`);
  const [changes, setChanges] = useState<Record<number, string>>({});
  const [q, setQ] = useState('');
  const rows = useMemo(() => (data?.prices || []).filter((p: any) => !q || p.name.toLowerCase().includes(q.toLowerCase())), [data, q]);
  if (!data) return <Loading />;
  const save = async () => {
    const prices = Object.entries(changes).map(([item_id, v]) => ({ item_id: Number(item_id), price: v === '' ? null : Number(v) }));
    try { await api.put(`/price-lists/${id}/prices`, { prices }); toast('Precios guardados'); setChanges({}); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  return (
    <>
      <PageHeader title={`Precios · ${data.list.name}`} sub={<><Link to="/inventario/listas-precios">Listas de precios</Link> · Deja vacío para usar el precio general</>}
        actions={<button className="btn primary" disabled={!Object.keys(changes).length} onClick={save}>Guardar cambios</button>} />
      <div className="card">
        <div className="card-head"><SearchInput value={q} onChange={setQ} placeholder="Buscar producto" /></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Producto</th><th>Referencia</th><th className="num">Precio general</th><th className="num" style={{ width: 200 }}>Precio en esta lista</th></tr></thead>
            <tbody>
              {rows.map((p: any) => (
                <tr key={p.item_id}>
                  <td>{p.name}</td><td className="muted">{p.reference || '—'}</td><td className="num">{money(p.base)}</td>
                  <td><input className="input sm num" type="number" min={0} step="any" placeholder={String(p.base)}
                    value={changes[p.item_id] ?? (p.custom ?? '')} onChange={(e) => setChanges({ ...changes, [p.item_id]: e.target.value })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

// ---------------- Atributos (variantes) ----------------
export function Attributes() {
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload } = useFetch<any[]>('/variant-attributes');
  const [edit, setEdit] = useState<any>(null);
  const [opt, setOpt] = useState('');
  const save = async () => {
    try { edit.id ? await api.put(`/variant-attributes/${edit.id}`, edit) : await api.post('/variant-attributes', edit); toast('Atributo guardado'); setEdit(null); reload(); }
    catch (e: any) { toast(e.message, 'error'); }
  };
  const del = async (a: any) => {
    if (!(await confirm(`¿Eliminar el atributo "${a.name}"?`))) return;
    await api.del(`/variant-attributes/${a.id}`); reload();
  };
  const addOpt = () => { if (opt.trim() && !edit.options.includes(opt.trim())) setEdit({ ...edit, options: [...edit.options, opt.trim()] }); setOpt(''); };
  return (
    <>
      <PageHeader title="Atributos" sub="Configura atributos variables que definen las características de tus productos, como color y talla."
        actions={<button className="btn primary" onClick={() => setEdit({ options: [] })}><Plus size={16} /> Nuevo atributo</button>} />
      <div className="card">
        {!data ? <Loading /> : !data.length ? <Empty title="Sin atributos" text="Crea atributos como Color o Talla para generar variantes de tus productos." /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Atributo</th><th>Opciones</th><th /></tr></thead>
            <tbody>
              {data.map((a) => (
                <tr key={a.id}>
                  <td><b>{a.name}</b></td>
                  <td><div className="row wrap" style={{ gap: 6 }}>{a.options.map((o: string) => <span key={o} className="badge gray">{o}</span>)}</div></td>
                  <td className="right nowrap">
                    <button className="btn ghost icon sm" aria-label="Editar" onClick={() => setEdit(a)}><Pencil size={15} /></button>
                    <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => del(a)}><Trash2 size={15} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {edit && (
        <Modal title={edit.id ? 'Editar atributo' : 'Nuevo atributo'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
          <div className="stack">
            <Field label="Nombre *"><input className="input" value={edit.name || ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Ej. Color" /></Field>
            <Field label="Opciones">
              <div className="row">
                <input className="input" value={opt} onChange={(e) => setOpt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOpt(); } }} placeholder="Escribe y presiona Enter" />
                <button type="button" className="btn" onClick={addOpt}>Agregar</button>
              </div>
            </Field>
            <div className="row wrap" style={{ gap: 6 }}>
              {edit.options.map((o: string) => (
                <span key={o} className="badge gray">{o}
                  <button className="tree-toggle" style={{ width: 16, height: 16 }} aria-label={`Quitar ${o}`} onClick={() => setEdit({ ...edit, options: edit.options.filter((x: string) => x !== o) })}><X size={12} /></button>
                </span>
              ))}
            </div>
          </div>
        </Modal>
      )}
      {dialog}
    </>
  );
}
