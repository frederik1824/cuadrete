import { FormEvent, useEffect, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import TaxPicker from '../components/TaxPicker';
import { taxIdsOf } from '../lib/docs';
import { AlertTriangle, Download, History, SlidersHorizontal, Layers, Package, Pencil, Plus, Tag, Trash2, Upload, Wrench, UploadCloud, CheckCircle2, Sparkles, FileSpreadsheet, ShoppingCart } from 'lucide-react';
import { api, getToken, qs } from '../lib/api';
import { fdate, money, num, orderedEntries, round2, today } from '../lib/format';
import { useCan } from '../lib/permissions';
import { DataColumn, DataTable } from '../components/DataTable';
import {
  Combo, DateRangePicker, Drawer, Empty, ErrorBox, Field, Loading, Modal, PageHeader, SearchInput, useConfirm, useDebounced, useFetch, useToast,
} from '../components/ui';
import MoreOptions from '../components/MoreOptions';
import { useUiMode } from '../lib/mode';
import DuplicateCodesNotice from '../components/DuplicateCodesNotice';

type StagedImage = { image: string; thumb: string } | 'remove' | null;

/** Redimensiona en el navegador: versión mostrable (480 px) y miniatura (96 px), JPG sobre fondo blanco. */
async function prepareImage(file: File): Promise<{ image: string; thumb: string }> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Usa una imagen PNG, JPG o WEBP.');
  if (file.size > 8 * 1024 * 1024) throw new Error('La imagen es demasiado grande (máximo 8 MB).');
  const bitmap = await createImageBitmap(file);
  const render = (max: number, quality: number) => {
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  };
  return { image: render(480, 0.82), thumb: render(96, 0.8) };
}

function ItemImageField({ itemId, thumb, staged, onStage }: { itemId?: number; thumb?: string | null; staged: StagedImage; onStage: (v: StagedImage) => void }) {
  const toast = useToast();
  const { data: full } = useFetch<{ image: string | null }>(itemId && thumb ? `/items/${itemId}/image` : null);
  const shown = staged === 'remove' ? null : staged ? staged.image : full?.image || thumb || null;
  const pick = async (file?: File) => {
    if (!file) return;
    try { onStage(await prepareImage(file)); } catch (err: any) { toast(err.message || 'No se pudo leer la imagen'); }
  };
  return (
    <div className="item-image-field">
      <div className="item-image-box">{shown ? <img src={shown} alt="Imagen del producto" /> : <Package size={28} />}</div>
      <div className="stack" style={{ gap: 6 }}>
        <label className="btn sm" style={{ cursor: 'pointer' }}>
          <UploadCloud size={15} /> {shown ? 'Cambiar imagen' : 'Subir imagen'}
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {shown && <button type="button" className="btn ghost sm" onClick={() => onStage('remove')}><Trash2 size={14} /> Quitar</button>}
        <span className="muted small">PNG, JPG o WEBP. Se ajusta automáticamente.</span>
      </div>
    </div>
  );
}

/** Ajuste rápido de existencias de un producto: indica cuántas unidades hay realmente y el sistema registra la diferencia como ajuste. */
export function StockAdjustModal({ item, onClose, onSaved }: { item: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { data: detail } = useFetch<any>(`/items/${item.id}/detail`);
  const [warehouseId, setWarehouseId] = useState<number | ''>('');
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('conteo_fisico');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const stock: any[] = detail?.stock || [];
  const current = stock.find((w) => w.id === (warehouseId || stock[0]?.id));
  const system = Number(current?.quantity || 0);
  const diff = counted === '' ? null : Math.round((Number(counted) - system) * 100) / 100;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (counted === '' || Number(counted) < 0) return setError('Indica la cantidad real que hay en existencia.');
    if (!diff) return setError('La cantidad indicada es igual a la que ya tiene el sistema.');
    setBusy(true);
    try {
      await api.post('/inventory-adjustments', { warehouse_id: current?.id, reason, notes, lines: [{ item_id: item.id, counted_qty: Number(counted) }] });
      toast('Existencias ajustadas');
      onSaved();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Ajustar existencias · ${item.name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorBox error={error} />
        {!detail ? <Loading /> : <>
          {stock.length > 1 && (
            <Field label="Almacén">
              <select className="input" value={current?.id || ''} onChange={(e) => setWarehouseId(Number(e.target.value))}>
                {stock.map((w) => <option key={w.id} value={w.id}>{w.name} · {num(w.quantity)}</option>)}
              </select>
            </Field>
          )}
          <div className="row wrap" style={{ gap: 10 }}>
            <div className="card" style={{ padding: '8px 14px' }}><div className="muted small">En el sistema</div><b>{num(system)}</b></div>
            <div className="card" style={{ padding: '8px 14px' }}><div className="muted small">Diferencia</div><b style={{ color: !diff ? 'inherit' : diff < 0 ? 'var(--red)' : 'var(--green)' }}>{diff === null ? '—' : `${diff > 0 ? '+' : ''}${num(diff)}`}</b></div>
          </div>
          <Field label="Cantidad real (nueva existencia) *"><input className="input num" type="number" step="any" min={0} autoFocus value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
          <Field label="Motivo">
            <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="conteo_fisico">Conteo físico</option><option value="merma">Merma</option><option value="danio">Daño</option><option value="sobrante">Sobrante</option><option value="otro">Otro</option>
            </select>
          </Field>
          <Field label="Nota (opcional)"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <div className="muted small">Queda registrado como un ajuste de inventario con su asiento contable, y se ve en Inventario → Ajustes.</div>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button className="btn primary" disabled={busy}>{busy ? 'Guardando…' : 'Guardar ajuste'}</button>
          </div>
        </>}
      </form>
    </Modal>
  );
}

export type PriceTierForm = {
  min_quantity: string;
  max_quantity: string;
  mode: 'fixed' | 'pct' | 'diff';
  value: string;
  price: string;
};

export function WholesaleTiersEditor({
  tiers,
  onChange,
  basePrice = 0,
  cost = 0,
  unit = 'ud',
}: {
  tiers: PriceTierForm[];
  onChange: (t: PriceTierForm[]) => void;
  basePrice?: number;
  cost?: number;
  unit?: string;
}) {
  const updateTier = (idx: number, patch: Partial<PriceTierForm>) => {
    onChange(tiers.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
  };

  const updateTierMode = (idx: number, mode: 'fixed' | 'pct' | 'diff') => {
    const t = tiers[idx];
    let val = t.value;
    let price = t.price;
    if (mode === 'pct') {
      const currentP = Number(price) || basePrice;
      const pct = basePrice > 0 ? round2(((basePrice - currentP) / basePrice) * 100) : 10;
      val = String(Math.max(0, pct));
      price = String(round2(basePrice * (1 - (Number(val) || 0) / 100)));
    } else if (mode === 'diff') {
      const currentP = Number(price) || basePrice;
      const diff = basePrice > 0 ? round2(basePrice - currentP) : 0;
      val = String(Math.max(0, diff));
      price = String(round2(basePrice - (Number(val) || 0)));
    } else {
      val = t.price || String(basePrice);
      price = val;
    }
    onChange(tiers.map((item, i) => (i === idx ? { ...item, mode, value: val, price } : item)));
  };

  const updateTierValue = (idx: number, valueStr: string) => {
    const t = tiers[idx];
    let price = t.price;
    const v = Number(valueStr) || 0;
    if (t.mode === 'pct') {
      price = String(Math.max(0, round2(basePrice * (1 - v / 100))));
    } else if (t.mode === 'diff') {
      price = String(Math.max(0, round2(basePrice - v)));
    } else {
      price = valueStr;
    }
    onChange(tiers.map((item, i) => (i === idx ? { ...item, value: valueStr, price } : item)));
  };

  const addTier = () => {
    const last = tiers[tiers.length - 1];
    let nextMin = 6;
    let nextMax = '';
    if (last) {
      const lastMax = Number(last.max_quantity);
      const lastMin = Number(last.min_quantity);
      if (lastMax && lastMax >= lastMin) {
        nextMin = lastMax + 1;
        nextMax = String(nextMin + (lastMax - lastMin));
      } else {
        nextMin = (lastMin * 2) || 12;
      }
    }
    const defaultPrice = round2(basePrice > 0 ? basePrice * 0.9 : 0);
    onChange([
      ...tiers,
      {
        min_quantity: String(nextMin),
        max_quantity: nextMax,
        mode: 'fixed',
        value: String(defaultPrice),
        price: String(defaultPrice),
      },
    ]);
  };

  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row justify-between" style={{ alignItems: 'center' }}>
        <div>
          <b style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
            Escalas y Topes de Precios al por Mayor
          </b>
          <div className="muted small" style={{ marginTop: 2 }}>
            Define rangos de cantidad (desde y tope) y montos automáticos para facturas y POS.
          </div>
        </div>
        <button
          type="button"
          className="btn sm"
          style={{ gap: 4 }}
          onClick={addTier}
        >
          <Plus size={14} /> Agregar escala
        </button>
      </div>

      {!tiers.length ? (
        <div className="muted small" style={{ fontStyle: 'italic', padding: '6px 0' }}>
          Sin escalas configuradas. El producto se venderá al precio regular de lista independientemente de las unidades.
        </div>
      ) : (
        <div className="table-wrap" style={{ border: '1px solid var(--line)', borderRadius: 8, background: 'var(--card)' }}>
          <table className="table" style={{ margin: 0 }}>
            <thead>
              <tr>
                <th style={{ width: '34%' }}>Rango de Cantidad (Desde – Tope)</th>
                <th style={{ width: '38%' }}>Definición del Monto</th>
                <th style={{ width: '22%' }} className="num">Precio Resultante</th>
                <th style={{ width: '6%' }} />
              </tr>
            </thead>
            <tbody>
              {tiers.map((t, idx) => {
                const unitP = Number(t.price) || 0;
                const isBelowCost = cost > 0 && unitP < cost;
                const margin = cost > 0 ? round2(((unitP - cost) / cost) * 100) : null;
                return (
                  <tr key={idx}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span className="muted small">De</span>
                        <input
                          className="input sm num"
                          type="number"
                          min="2"
                          placeholder="Desde"
                          style={{ width: 64 }}
                          value={t.min_quantity}
                          onChange={(e) => updateTier(idx, { min_quantity: e.target.value })}
                        />
                        <span className="muted small">a</span>
                        <input
                          className="input sm num"
                          type="number"
                          min={Number(t.min_quantity) || 2}
                          placeholder="Tope (∞)"
                          title="Tope máximo para este precio (deja vacío si no tiene tope / en adelante)"
                          style={{ width: 78 }}
                          value={t.max_quantity}
                          onChange={(e) => updateTier(idx, { max_quantity: e.target.value })}
                        />
                        <span className="muted small">{unit}</span>
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <select
                          className="input sm"
                          style={{ width: 115, fontSize: 12 }}
                          value={t.mode}
                          onChange={(e) => updateTierMode(idx, e.target.value as any)}
                        >
                          <option value="fixed">Precio fijo (RD$)</option>
                          <option value="pct">% Descuento</option>
                          <option value="diff">$ Descuento</option>
                        </select>
                        <input
                          className="input sm num"
                          type="number"
                          step="any"
                          min="0"
                          style={{ width: 85 }}
                          placeholder={t.mode === 'pct' ? 'Ej. 10%' : '0.00'}
                          value={t.value}
                          onChange={(e) => updateTierValue(idx, e.target.value)}
                        />
                      </div>
                    </td>
                    <td className="num">
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                        <span className="mono" style={{ fontWeight: 700, color: 'var(--brand)', fontSize: 13.5 }}>
                          {money(unitP)}
                        </span>
                        {isBelowCost ? (
                          <span style={{ fontSize: 10, color: 'var(--red)', fontWeight: 600 }}>
                            Menor al costo ({money(cost)})
                          </span>
                        ) : margin !== null ? (
                          <span className="muted small" style={{ fontSize: 10 }}>
                            Margen: +{margin}%
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="center">
                      <button
                        type="button"
                        className="btn ghost icon sm"
                        aria-label="Quitar escala"
                        title="Eliminar escala"
                        onClick={() => onChange(tiers.filter((_, j) => j !== idx))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function ItemFormModal({ item, defaults, onClose, onSaved, asDrawer = false }: { item?: any; defaults?: any; onClose: () => void; onSaved: (i: any) => void; asDrawer?: boolean }) {
  const toast = useToast();
  const { isSimple } = useUiMode();
  const { data: taxes } = useFetch<any[]>('/taxes');
  const { data: cats } = useFetch<any[]>('/item-categories');
  const { data: allItems } = useFetch<any[]>('/items');
  const { data: attrs } = useFetch<any[]>('/variant-attributes');
  const { data: detail } = useFetch<any>(item?.id ? `/items/${item.id}/detail` : null);
  const [f, setF] = useState<any>(item || { type: 'product', unit: 'Unidad', price: 0, cost: 0, track_inventory: 1, allow_negative: 0, ...defaults });
  const [adjusting, setAdjusting] = useState(false);
  const [stagedImage, setStagedImage] = useState<StagedImage>(null);
  const [initial, setInitial] = useState({ quantity: '', unit_cost: '' });
  const [components, setComponents] = useState<{ item_id: number | null; quantity: string }[]>([{ item_id: null, quantity: '1' }]);
  const [withVariants, setWithVariants] = useState(false);
  const [selAttrs, setSelAttrs] = useState<Record<number, string[]>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [priceTiers, setPriceTiers] = useState<PriceTierForm[]>([]);
  useEffect(() => {
    if (detail?.components?.length) setComponents(detail.components.map((c: any) => ({ item_id: c.item_id, quantity: String(c.quantity) })));
    if (detail?.price_tiers?.length) {
      setPriceTiers(detail.price_tiers.map((t: any) => ({
        min_quantity: String(t.min_quantity || ''),
        max_quantity: t.max_quantity ? String(t.max_quantity) : '',
        mode: 'fixed',
        value: String(t.price || ''),
        price: String(t.price || ''),
      })));
    }
  }, [detail]);
  const set = (k: string, v: unknown) => setF((p: any) => ({ ...p, [k]: v }));
  const [taxIds, setTaxIds] = useState<number[]>(() => taxIdsOf(item || defaults || {}));
  const taxRate = taxIds.reduce((s, id) => s + (taxes?.find((t) => t.id === id)?.percentage || 0), 0);
  const tax = { percentage: taxRate };
  const isKit = f.type === 'kit';
  const compItems = (allItems || []).filter((i) => i.type !== 'kit' && !i.has_variants && i.id !== item?.id);
  const kitCost = components.reduce((s, c) => s + (compItems.find((i) => i.id === c.item_id)?.cost || 0) * (Number(c.quantity) || 0), 0);
  const variantAttrs = Object.entries(selAttrs).filter(([, v]) => v.length)
    .map(([id, values]) => ({ name: attrs?.find((a) => a.id === Number(id))?.name, values }));
  const combos = variantAttrs.reduce((n, a) => n * a.values.length, variantAttrs.length ? 1 : 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (isKit && !components.some((c) => c.item_id && Number(c.quantity) > 0)) return setError('Agrega al menos un componente al combo.');
    if (withVariants && !combos) return setError('Selecciona al menos un valor de atributo para generar las variantes.');
    setBusy(true);
    try {
      const cleanTiers = priceTiers
        .filter((t) => Number(t.min_quantity) > 0 && Number(t.price) >= 0)
        .map((t) => ({
          min_quantity: Number(t.min_quantity),
          max_quantity: t.max_quantity !== '' && t.max_quantity !== null && t.max_quantity !== undefined ? Number(t.max_quantity) : null,
          price: Number(t.price),
        }));
      const body = {
        ...f,
        tax_ids: taxIds,
        tax_id: taxIds[0] || null,
        track_inventory: f.type === 'product' && !withVariants ? f.track_inventory : 0,
        price_tiers: cleanTiers,
      };
      let saved = item ? await api.put(`/items/${item.id}`, body) : await api.post('/items', body);
      if (isKit) await api.put(`/items/${saved.id}/components`, { components: components.map((c) => ({ ...c, quantity: Number(c.quantity) })) });
      if (!item && withVariants) await api.post(`/items/${saved.id}/variants`, { attributes: variantAttrs });
      if (!item && !isKit && !withVariants && f.type === 'product' && Number(initial.quantity) > 0)
        saved = await api.post(`/items/${saved.id}/initial-stock`, { quantity: Number(initial.quantity), unit_cost: Number(initial.unit_cost) || f.cost });
      // Si la imagen falla (p. ej. cupo del plan lleno), el producto ya quedó guardado: se avisa y no se repite el guardado.
      try {
        if (stagedImage === 'remove' && item?.thumb) { await api.del(`/items/${saved.id}/image`); saved = { ...saved, thumb: null }; }
        else if (stagedImage && stagedImage !== 'remove') { const r = await api.put(`/items/${saved.id}/image`, { image: stagedImage.image }); saved = { ...saved, thumb: r.thumb }; }
      } catch (imgErr: any) { toast(`El producto se guardó, pero la imagen no: ${imgErr.message}`, 'error'); }
      toast(item ? 'Ítem actualizado' : withVariants ? `Producto creado con ${combos} variantes` : 'Ítem creado');
      onSaved({ ...saved, tax_rate: tax?.percentage, price_tiers: cleanTiers });
    } catch (err: any) { setError(err.message); toast(err.message || 'No se pudieron guardar las escalas de precio.', 'error'); } finally { setBusy(false); }
  };
  const title = item ? 'Editar ítem' : 'Nuevo producto/servicio';
  const footer = (
    <>
      <button type="button" className="btn" onClick={onClose}>Cancelar</button>
      <button type="submit" className="btn primary" form="item-form" disabled={busy}>Guardar</button>
    </>
  );

  const formElement = (
    <form id="item-form" onSubmit={submit} className="stack">
        <ErrorBox error={error} />
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          {(isSimple ? [['product', 'Producto'], ['service', 'Servicio']] : [['product', 'Producto'], ['service', 'Servicio'], ['kit', 'Combo']]).map(([v, l]) => (
            <button type="button" key={v} disabled={!!item} className={f.type === v ? 'active' : ''} onClick={() => set('type', v)}>{l}</button>
          ))}
        </div>
        {!isSimple && !item && <div className="muted small">{f.type === 'product' ? 'Un bien físico que se puede comprar, vender y almacenar.' : f.type === 'service' ? 'Una actividad que ofreces sin control de inventario.' : 'Un conjunto de productos que se vende como uno solo; descuenta el inventario de cada componente.'} El tipo no se puede cambiar después.</div>}
        {item?.parent_name && <div className="alert info">Variante de <b>{item.parent_name}</b> ({item.variant_label})</div>}
        {!isSimple && <ItemImageField itemId={item?.id} thumb={item?.thumb} staged={stagedImage} onStage={setStagedImage} />}
        <div className="grid g3">
          <Field label="Nombre *" className="span2"><input className="input" required value={f.name || ''} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Referencia / SKU"><input className="input" value={f.reference || ''} onChange={(e) => set('reference', e.target.value)} /></Field>
          <Field label="Precio de venta"><input className="input num" type="number" step="any" min={0} value={f.price} onChange={(e) => set('price', Number(e.target.value))} /></Field>
          <div className="field" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontWeight: 500, fontSize: 13, color: 'var(--ink-2)' }}>
            <span>Impuestos</span>
            <TaxPicker taxes={taxes || []} value={taxIds} onChange={setTaxIds} />
            <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>Puedes combinar ITBIS con propina, ISC u otros</span>
          </div>
          <Field label="Precio con impuesto">
            <input className="input num" type="number" step="any" min={0}
              value={Math.round(f.price * (1 + (tax?.percentage || 0) / 100) * 100) / 100}
              onChange={(e) => set('price', Math.round((Number(e.target.value) / (1 + (tax?.percentage || 0) / 100)) * 10000) / 10000)} />
          </Field>
          {!isSimple && !isKit && <Field label="Costo"><input className="input num" type="number" step="any" min={0} value={f.cost} onChange={(e) => set('cost', Number(e.target.value))} /></Field>}
          <Field label="Unidad de medida">
            <select className="input" value={f.unit || 'Unidad'} onChange={(e) => set('unit', e.target.value)}>
              {['Unidad', 'Servicio', 'Hora', 'Caja', 'Paquete', 'Kilogramo', 'Libra', 'Litro', 'Galón', 'Metro', 'Docena', 'Combo', 'Mililitro', 'Onza', 'Gramo'].map((u) => <option key={u}>{u}</option>)}
            </select>
          </Field>
          {!isKit && f.type === 'product' && <>
            <Field label="Unidad de compra (opcional)" hint="Cómo lo compras: botella, caja, galón…"><input className="input" maxLength={30} value={f.purchase_unit || ''} onChange={(e) => set('purchase_unit', e.target.value)} /></Field>
            <Field label={`Cada unidad de compra trae (${f.unit || 'unidades'})`} hint="Ej.: una botella de 750 ml → 750. El inventario se lleva en la unidad de medida."><input className="input num" type="number" step="any" min={0} value={f.purchase_factor || ''} onChange={(e) => set('purchase_factor', e.target.value === '' ? null : Number(e.target.value))} /></Field>
          </>}
          <Field label="Categoría">
            <select className="input" value={f.category_id || ''} onChange={(e) => set('category_id', Number(e.target.value) || null)}>
              <option value="">Sin categoría</option>
              {(cats || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Código de barras"><input className="input" value={f.barcode || ''} onChange={(e) => set('barcode', e.target.value)} /></Field>
          {!isSimple && <Field label="Descripción" className={isKit ? 'span2' : ''}><input className="input" value={f.description || ''} onChange={(e) => set('description', e.target.value)} /></Field>}
        </div>

        {/* Precios al por mayor por cantidad */}
        <div className="card card-pad stack" style={{ background: 'var(--surface-2, #F8FAFC)', border: '1px solid var(--line, #E2E8F0)', marginTop: 4 }}>
          <WholesaleTiersEditor
            tiers={priceTiers}
            onChange={setPriceTiers}
            basePrice={Number(f.price) || 0}
            cost={Number(f.cost) || 0}
            unit={f.unit || 'ud'}
          />
        </div>

        {isSimple && <MoreOptions defaultOpen={!!item && (item.cost > 0 || item.description || item.type === 'kit' || item.has_variants || item.thumb || detail?.components?.length || detail?.variants?.length)}>
          <div className="stack">
            {!item && <div className="row wrap"><b className="small">Tipo avanzado:</b><button type="button" className={`btn sm ${isKit ? 'primary' : ''}`} onClick={() => set('type', isKit ? 'product' : 'kit')}>{isKit ? 'Producto' : 'Crear como combo'}</button></div>}
            <ItemImageField itemId={item?.id} thumb={item?.thumb} staged={stagedImage} onStage={setStagedImage} />
            {!isKit && <Field label="Costo"><input className="input num" type="number" step="any" min={0} value={f.cost} onChange={(e) => set('cost', Number(e.target.value))} /></Field>}
            <Field label="Descripción"><input className="input" value={f.description || ''} onChange={(e) => set('description', e.target.value)} /></Field>
            {!item && f.type === 'product' && <label className="check"><input type="checkbox" checked={withVariants} onChange={(e) => setWithVariants(e.target.checked)} /> Producto con variantes</label>}
            {withVariants && !attrs?.length && <div className="muted small">Primero crea atributos en <a href="/inventario/atributos">Inventario → Atributos</a>.</div>}
            {withVariants && (attrs || []).map((a) => <div key={a.id}><div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>{a.name}</div><div className="row wrap" style={{ gap: 6 }}>{a.options.map((o: string) => { const on = (selAttrs[a.id] || []).includes(o); return <button type="button" key={o} className={`btn sm ${on ? 'primary' : ''}`} onClick={() => setSelAttrs({ ...selAttrs, [a.id]: on ? selAttrs[a.id].filter((x) => x !== o) : [...(selAttrs[a.id] || []), o] })}>{o}</button>; })}</div></div>)}
            {withVariants && <div className="muted small">Se crearán {combos} variantes.</div>}
            {item?.has_variants && detail?.variants && <div className="card card-pad"><b>Variantes y atributos</b><div className="row wrap" style={{ gap: 6, marginTop: 8 }}>{detail.variants.map((v: any) => <span key={v.id} className="badge gray">{v.variant_label} · {num(v.quantity)}</span>)}</div></div>}
            {detail?.stock?.length > 0 && <div className="small"><b>Existencias por almacén:</b> {detail.stock.map((s: any) => `${s.name}: ${num(s.quantity)}`).join(' · ')}</div>}
          </div>
        </MoreOptions>}

        {isSimple && isKit && <MoreOptions defaultOpen><div className="stack">
          <b>Componentes del combo</b>
          {components.map((c, idx) => <div key={idx} className="row wrap">
            <Combo items={compItems} value={c.item_id} onChange={(i) => setComponents(components.map((x, j) => j === idx ? { ...x, item_id: i?.id ?? null } : x))} label={(i) => i.name} />
            <input className="input sm num" aria-label="Cantidad del componente" type="number" min={0} step="any" value={c.quantity} onChange={(e) => setComponents(components.map((x, j) => j === idx ? { ...x, quantity: e.target.value } : x))} />
            <button type="button" className="btn ghost icon sm" aria-label="Quitar componente" disabled={components.length === 1} onClick={() => setComponents(components.filter((_, j) => j !== idx))}><Trash2 size={15} /></button>
          </div>)}
          <button type="button" className="btn sm" onClick={() => setComponents([...components, { item_id: null, quantity: '1' }])}><Plus size={15} /> Agregar componente</button>
        </div></MoreOptions>}

        {isKit && !isSimple && (
          <div className="card card-pad stack" style={{ background: 'var(--surface-2)' }}>
            <b>Componentes del combo</b>
            <table className="table doc-lines">
              <thead><tr><th>Producto o servicio</th><th className="num" style={{ width: 120 }}>Cantidad</th><th className="num">Costo</th><th /></tr></thead>
              <tbody>
                {components.map((c, idx) => {
                  const it = compItems.find((i) => i.id === c.item_id);
                  return (
                    <tr key={idx}>
                      <td><Combo items={compItems} value={c.item_id} onChange={(i) => setComponents(components.map((x, j) => (j === idx ? { ...x, item_id: i?.id ?? null } : x)))} label={(i) => i.name} /></td>
                      <td><input className="input sm num" type="number" min={0} step="any" value={c.quantity} onChange={(e) => setComponents(components.map((x, j) => (j === idx ? { ...x, quantity: e.target.value } : x)))} /></td>
                      <td className="num">{it ? money(it.cost * (Number(c.quantity) || 0)) : '—'}</td>
                      <td><button type="button" className="btn ghost icon sm" aria-label="Quitar" disabled={components.length === 1} onClick={() => setComponents(components.filter((_, j) => j !== idx))}><Trash2 size={15} /></button></td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><td colSpan={2}>Costo del combo</td><td className="num">{money(kitCost)}</td><td /></tr></tfoot>
            </table>
            <div><button type="button" className="btn sm" onClick={() => setComponents([...components, { item_id: null, quantity: '1' }])}><Plus size={15} /> Agregar componente</button></div>
          </div>
        )}

        {f.type === 'product' && !item?.has_variants && !withVariants && (
          <div className="card card-pad stack" style={{ background: 'var(--surface-2)' }}>
            {!isSimple && !item && (
              <label className="check"><input type="checkbox" checked={withVariants} onChange={(e) => setWithVariants(e.target.checked)} /> Producto con variantes (ej. color, talla)</label>
            )}
            {withVariants ? (
              !attrs?.length ? <div className="muted small">Primero crea atributos en <a href="/inventario/atributos">Inventario → Atributos</a>.</div> : (
                <>
                  {attrs.map((a) => (
                    <div key={a.id}>
                      <div className="small" style={{ fontWeight: 600, marginBottom: 6 }}>{a.name}</div>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {a.options.map((o: string) => {
                          const on = (selAttrs[a.id] || []).includes(o);
                          return (
                            <button type="button" key={o} className={`btn sm ${on ? 'primary' : ''}`}
                              onClick={() => setSelAttrs({ ...selAttrs, [a.id]: on ? selAttrs[a.id].filter((x) => x !== o) : [...(selAttrs[a.id] || []), o] })}>{o}</button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <div className="muted small">Se crearán {combos} variantes, cada una con su propio inventario.</div>
                </>
              )
            ) : (
              <>
                <label className="check"><input type="checkbox" checked={!!f.track_inventory} onChange={(e) => set('track_inventory', e.target.checked ? 1 : 0)} /> Inventariable: llevar el control de costos y cantidades</label>
                {!!f.track_inventory && (
                  <>
                    <label className="check"><input type="checkbox" checked={!!f.allow_negative} onChange={(e) => set('allow_negative', e.target.checked ? 1 : 0)} /> Venta en negativo: permitir vender sin unidades disponibles</label>
                    <div className="grid g3">
                      {!item && <Field label="Cantidad inicial"><input className="input num" type="number" step="any" min={0} value={initial.quantity} onChange={(e) => setInitial({ ...initial, quantity: e.target.value })} /></Field>}
                      {!isSimple && !item && <Field label="Costo unitario inicial"><input className="input num" type="number" step="any" min={0} value={initial.unit_cost} placeholder={String(f.cost || '')} onChange={(e) => setInitial({ ...initial, unit_cost: e.target.value })} /></Field>}
                      <Field label="Cantidad mínima" hint="Recibirás una alerta al llegar a este nivel">
                        <input className="input num" type="number" step="any" min={0} value={f.min_quantity ?? ''} onChange={(e) => set('min_quantity', e.target.value === '' ? null : Number(e.target.value))} />
                      </Field>
                    </div>
                  </>
                )}
                {!isSimple && detail?.stock?.length > 0 && !!f.track_inventory && (
                  <div className="small"><b>Existencias por almacén:</b> {detail.stock.map((s: any) => `${s.name}: ${num(s.quantity)}`).join(' · ')}</div>
                )}
                {item?.id && !!f.track_inventory && <div><button type="button" className="btn sm" onClick={() => setAdjusting(true)}>Ajustar existencias</button></div>}
              </>
            )}
          </div>
        )}
        {!isSimple && item?.has_variants && detail?.variants && (
          <div className="card card-pad" style={{ background: 'var(--surface-2)' }}>
            <b>Variantes</b>
            <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>{detail.variants.map((v: any) => <span key={v.id} className="badge gray">{v.variant_label} · {num(v.quantity)}</span>)}</div>
          </div>
        )}
        {item && <label className="check"><input type="checkbox" checked={!!f.active} onChange={(e) => set('active', e.target.checked ? 1 : 0)} /> Activo</label>}
      </form>
  );

  if (asDrawer) {
    return (
      <Drawer title={title} onClose={onClose} width={540} footer={footer}>
        {formElement}
        {adjusting && item?.id && <StockAdjustModal item={item} onClose={() => setAdjusting(false)} onSaved={() => { setAdjusting(false); onSaved(item); }} />}
      </Drawer>
    );
  }

  return (
    <Modal title={title} onClose={onClose} size="lg" footer={footer}>
      {formElement}
      {adjusting && item?.id && <StockAdjustModal item={item} onClose={() => setAdjusting(false)} onSaved={() => { setAdjusting(false); onSaved(item); }} />}
    </Modal>
  );
}

function ItemNameCell({ item }: { item: any }) {
  const itemType = item.type === 'service' ? 'service' : item.type === 'kit' ? 'kit' : 'product';
  const kind = item.type === 'service' ? 'Servicio' : item.type === 'kit' ? 'Combo'
    : item.has_variants ? 'Con variantes' : item.parent_id ? 'Variante' : 'Producto';
  return <div className={`item-identity ${item.parent_id ? 'item-variant' : ''}`}>
    <div className={`item-icon item-icon-${itemType}`}>
      {item.thumb ? <img src={item.thumb} alt="" className="item-thumb" /> : item.type === 'service' ? <Wrench size={16} /> : item.type === 'kit' ? <Layers size={16} /> : <Package size={16} />}
    </div>
    <div className="item-identity-copy">
      <div className="item-name">{item.parent_id ? `↳ ${item.variant_label}` : item.name}</div>
      <div className="muted small">{kind}{item.category_name ? ` · ${item.category_name}` : ''}</div>
    </div>
  </div>;
}

function ItemStockCell({ item }: { item: any }) {
  if (item.type !== 'product' || !item.track_inventory) return <span className="muted small">No inventariable</span>;
  if (item.quantity <= 0) return <span className="badge danger mono item-stock-out">Agotado ({num(item.quantity)})</span>;
  if (item.min_quantity != null && item.quantity <= item.min_quantity)
    return <span className="badge warning mono item-stock-low">Bajo stock ({num(item.quantity)} {item.unit || ''})</span>;
  return <span className="badge success mono item-stock-ok">{num(item.quantity)} {item.unit || ''}</span>;
}

function ReorderAssistantModal({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const { data: providers } = useFetch<any[]>('/contacts?type=provider&limit=50');
  const [items, setItems] = useState<any[] | null>(null);
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [providerId, setProviderId] = useState<number | ''>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    // Buscar todos los productos con bajo stock o agotados
    api.getPage<any>('/items?type=low_stock&limit=100').then((res) => {
      const list = res.rows || [];
      setItems(list);
      const sel: Record<number, boolean> = {};
      const qtys: Record<number, number> = {};
      for (const it of list) {
        sel[it.id] = true;
        const current = Math.max(0, Number(it.quantity) || 0);
        const min = Number(it.min_quantity) || 0;
        const suggested = Math.max(1, (min * 2) - current);
        qtys[it.id] = suggested;
      }
      setSelected(sel);
      setQuantities(qtys);
    }).catch((e: any) => setError(e.message)).finally(() => setLoading(false));
  }, []);

  const toggleSelectAll = (check: boolean) => {
    if (!items) return;
    const next: Record<number, boolean> = {};
    for (const it of items) next[it.id] = check;
    setSelected(next);
  };

  const selectedCount = items ? items.filter(it => selected[it.id]).length : 0;
  const totalUnits = items ? items.filter(it => selected[it.id]).reduce((s, it) => s + (quantities[it.id] || 0), 0) : 0;
  const totalEstimatedCost = items ? items.filter(it => selected[it.id]).reduce((s, it) => s + (quantities[it.id] || 0) * (it.cost || 0), 0) : 0;

  const generateOrder = () => {
    if (!items) return;
    const linesToOrder = items
      .filter(it => selected[it.id] && (quantities[it.id] || 0) > 0)
      .map(it => ({
        item_id: it.id,
        description: it.name,
        quantity: quantities[it.id] || 1,
        price: it.cost || 0,
        tax_id: it.tax_id || null,
      }));
    if (!linesToOrder.length) return;
    onClose();
    nav('/gastos/ordenes/nueva', {
      state: {
        prefillLines: linesToOrder,
        contact_id: providerId || undefined,
      }
    });
  };

  return (
    <Modal
      title="Asistente de Reorden de Inventario"
      size="xl"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button
            className="btn primary"
            disabled={loading || selectedCount === 0}
            onClick={generateOrder}
          >
            <ShoppingCart size={16} /> Generar Orden de Compra ({selectedCount} ítems · {money(totalEstimatedCost)})
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 16 }}>
        <ErrorBox error={error} />
        <div style={{ background: 'var(--surface-2, #F8FAFC)', border: '1px solid var(--line, #E2E8F0)', borderRadius: 8, padding: '12px 16px', fontSize: 13, color: 'var(--slate-600)', lineHeight: 1.5 }}>
          Este asistente detecta automáticamente todos los productos con existencias por debajo del punto de reorden (stock mínimo). Ajusta las cantidades sugeridas y genera una <strong>Orden de Compra</strong> pre-llenada en un solo clic.
        </div>

        <div className="row wrap justify-between" style={{ alignItems: 'center', gap: 12 }}>
          <div style={{ minWidth: 260, flex: 1 }}>
            <label className="label" style={{ fontSize: 12, marginBottom: 4, display: 'block' }}>Proveedor sugerido (opcional):</label>
            <select
              className="input sm"
              value={providerId}
              onChange={(e) => setProviderId(e.target.value ? Number(e.target.value) : '')}
            >
              <option value="">Seleccionar proveedor posterior en la orden</option>
              {(providers || []).map((p: any) => (
                <option key={p.id} value={p.id}>{p.name} {p.identification ? `(${p.identification})` : ''}</option>
              ))}
            </select>
          </div>
          <div className="row" style={{ gap: 16 }}>
            <div className="card" style={{ padding: '6px 12px', minWidth: 100 }}>
              <div className="muted small">Ítems a pedir</div>
              <b className="mono">{selectedCount} de {items?.length || 0}</b>
            </div>
            <div className="card" style={{ padding: '6px 12px', minWidth: 100 }}>
              <div className="muted small">Unidades totales</div>
              <b className="mono">{totalUnits} ud</b>
            </div>
            <div className="card" style={{ padding: '6px 12px', minWidth: 120 }}>
              <div className="muted small">Inversión estimada</div>
              <b className="mono font-semibold" style={{ color: 'var(--brand)' }}>{money(totalEstimatedCost)}</b>
            </div>
          </div>
        </div>

        {loading ? <Loading /> : !items?.length ? (
          <div className="empty" style={{ padding: 24, textAlign: 'center' }}>
            <CheckCircle2 size={36} style={{ color: 'var(--green)', margin: '0 auto 8px' }} />
            <div style={{ fontWeight: 600 }}>¡Inventario saludable!</div>
            <div className="muted small">No hay productos con existencias por debajo del stock mínimo configurado.</div>
          </div>
        ) : (
          <div className="table-wrap" style={{ maxHeight: 380, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 6 }}>
            <table className="table">
              <thead style={{ position: 'sticky', top: 0, background: 'var(--card)', zIndex: 1 }}>
                <tr>
                  <th style={{ width: 40, textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      aria-label="Seleccionar todos"
                      checked={selectedCount === items.length && items.length > 0}
                      onChange={(e) => toggleSelectAll(e.target.checked)}
                    />
                  </th>
                  <th>Producto / SKU</th>
                  <th className="num" style={{ width: 100 }}>Stock Actual</th>
                  <th className="num" style={{ width: 100 }}>Stock Mín.</th>
                  <th className="num" style={{ width: 130 }}>Cantidad a Pedir</th>
                  <th className="num" style={{ width: 110 }}>Costo Estimado</th>
                  <th className="num" style={{ width: 120 }}>Subtotal</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => {
                  const isChecked = !!selected[it.id];
                  const qty = quantities[it.id] || 0;
                  const lineTotal = (it.cost || 0) * qty;
                  const isZero = Number(it.quantity) <= 0;

                  return (
                    <tr key={it.id} style={{ background: isChecked ? (isZero ? '#FEF2F2' : undefined) : 'var(--surface-2, #FAFBFD)' }}>
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => setSelected({ ...selected, [it.id]: e.target.checked })}
                        />
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, color: 'var(--slate-900)' }}>{it.name}</div>
                        <div className="muted small mono">{it.reference ? `SKU: ${it.reference}` : 'Sin SKU'}</div>
                      </td>
                      <td className="num">
                        <span className={`badge-tag mono font-semibold ${isZero ? 'item-stock-danger' : 'item-stock-warn'}`} style={{ fontSize: 12 }}>
                          {num(it.quantity)} {it.unit || 'ud'}
                        </span>
                      </td>
                      <td className="num mono muted">{num(it.min_quantity || 0)}</td>
                      <td className="num">
                        <input
                          className="input sm num"
                          type="number"
                          min="1"
                          step="1"
                          style={{ width: 90, textAlign: 'right', fontWeight: 600 }}
                          value={qty || ''}
                          disabled={!isChecked}
                          onChange={(e) => setQuantities({ ...quantities, [it.id]: Math.max(1, Number(e.target.value) || 1) })}
                        />
                      </td>
                      <td className="num mono">{money(it.cost)}</td>
                      <td className="num mono font-semibold" style={{ color: isChecked ? 'var(--brand)' : 'var(--muted)' }}>
                        {money(lineTotal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function WholesaleTiersModal({ item, onClose, onSaved }: { item: any; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [priceTiers, setPriceTiers] = useState<PriceTierForm[]>([]);

  useEffect(() => {
    let active = true;
    api.get<any[]>(`/items/${item.id}/price-tiers`)
      .then((tiers) => {
        if (!active) return;
        setPriceTiers((tiers || []).map((t) => ({
          min_quantity: String(t.min_quantity ?? ''),
          max_quantity: t.max_quantity != null ? String(t.max_quantity) : '',
          mode: 'fixed',
          value: String(t.price ?? ''),
          price: String(t.price ?? ''),
        })));
      })
      .catch((e: any) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [item.id]);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const cleanTiers = priceTiers
        .filter((t) => Number(t.min_quantity) > 1 && Number(t.price) >= 0)
        .map((t) => ({
          min_quantity: Number(t.min_quantity),
          max_quantity: t.max_quantity !== '' && t.max_quantity !== null && t.max_quantity !== undefined ? Number(t.max_quantity) : null,
          price: Number(t.price),
        }));
      await api.put(`/items/${item.id}/price-tiers`, { price_tiers: cleanTiers });
      toast('Escalas al por mayor actualizadas con éxito');
      onSaved();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Escalas al por Mayor · ${item.name}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="button" className="btn primary" onClick={save} disabled={busy || loading}>
            {busy ? 'Guardando…' : 'Guardar escalas'}
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        <ErrorBox error={error} />
        <div style={{ display: 'flex', gap: 16, background: 'var(--surface-2, #F8FAFC)', padding: '10px 14px', borderRadius: 6, border: '1px solid var(--line, #E2E8F0)', fontSize: 13, flexWrap: 'wrap' }}>
          <div><span className="muted">Precio base:</span> <b>{money(item.price)}</b></div>
          <div><span className="muted">Costo:</span> <span className="mono">{money(item.cost)}</span></div>
          <div><span className="muted">Unidad:</span> <span>{item.unit || 'Unidad'}</span></div>
        </div>

        {loading ? (
          <Loading />
        ) : (
          <WholesaleTiersEditor
            tiers={priceTiers}
            onChange={setPriceTiers}
            basePrice={Number(item.price) || 0}
            cost={Number(item.cost) || 0}
            unit={item.unit || 'ud'}
          />
        )}
      </div>
    </Modal>
  );
}

export function ItemsList() {
  const can = useCan(); const writable = can('inventory', 'write');
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [sp, setSp] = useSearchParams();
  const page = Math.max(1, Number(sp.get('page')) || 1);
  const requestedSize = Number(sp.get('size')) || 25;
  const size = [25, 50, 100].includes(requestedSize) ? requestedSize : 25;
  const sort = sp.get('sort') || '';
  const dir = sp.get('dir') === 'asc' ? 'asc' : 'desc';
  const type = sp.get('type') || '';
  const q = sp.get('q') || '';
  const [searchText, setSearchText] = useState(q);
  const debouncedSearch = useDebounced(searchText);
  const [rows, setRows] = useState<any[] | null>(null);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [error, setError] = useState<any>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [tiersItem, setTiersItem] = useState<any | null>(null);
  const updateParams = (changes: Record<string, string | number | null>, resetPage = false) => {
    const next = new URLSearchParams(sp);
    if (resetPage) next.delete('page');
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setSp(next);
  };
  const [edit, setEdit] = useState<any>(null);
  const [requestedItemHandled, setRequestedItemHandled] = useState('');
  useEffect(() => {
    const requested = sp.get('item');
    if (!requested || requestedItemHandled === requested) return;
    setRequestedItemHandled(requested);
    const next = new URLSearchParams(sp); next.delete('item'); setSp(next, { replace: true });
    api.get<any>(`/items/${encodeURIComponent(requested)}`).then((product) => {
      if (writable) setEdit(product);
      else {
        setSearchText(product.name || '');
        const params = new URLSearchParams(sp); params.delete('item'); params.set('q', product.name || ''); params.delete('page');
        setSp(params, { replace: true });
      }
    }).catch(() => toast('No se encontró el producto solicitado', 'error'));
  }, [sp, requestedItemHandled, writable, setSp, toast]);
  useEffect(() => {
    if (!sp.get('nuevo')) return;
    if (writable) setEdit({});
    const next = new URLSearchParams(sp);
    next.delete('nuevo');
    setSp(next, { replace: true });
  }, [sp, writable, setSp]);
  useEffect(() => setSearchText(q), [q]);
  useEffect(() => {
    if (searchText === debouncedSearch && debouncedSearch !== q) {
      updateParams({ q: debouncedSearch }, true);
    }
  }, [debouncedSearch, searchText, q]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      api.getPage<any>(`/items${qs({ limit: size, offset: (page - 1) * size, sort, dir, type, q })}`),
      api.get<any>(`/items/summary${qs({ type, q })}`),
    ]).then(([result, totals]) => {
      if (!active) return;
      setRows(result.rows);
      setTotal(result.total);
      setSummary(totals);
    }).catch((reason) => {
      if (active) setError(reason);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [page, size, sort, dir, type, q, reloadKey]);
  const reload = () => setReloadKey((key) => key + 1);
  const exportItems = async () => {
    setExportBusy(true);
    try {
      const token = getToken();
      const response = await fetch(`/api/items/export${qs({ type, q })}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || 'No se pudo exportar el catálogo.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url; link.download = `productos-${today()}.csv`; link.style.display = 'none';
      document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
      toast('Listado de productos exportado en CSV');
    } catch (err: any) { toast(err.message || 'No se pudo exportar el catálogo.', 'error'); }
    finally { setExportBusy(false); }
  };
  const [history, setHistory] = useState<any>(null);
  const [adjust, setAdjust] = useState<any>(null);
  const [reorderOpen, setReorderOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importSummary, setImportSummary] = useState<any>(null);
  const [importError, setImportError] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const downloadTemplate = async () => {
    try {
      const template = await api.get<{ filename: string; csv: string }>('/catalog/items/template');
      const url = URL.createObjectURL(new Blob([template.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = template.filename || 'plantilla-productos.csv'; a.click(); URL.revokeObjectURL(url);
    } catch (e: any) { setImportError(e.message); }
  };
  const runImport = async () => {
    setImportBusy(true); setImportError(''); setImportSummary(null);
    try {
      const result = await api.post('/catalog/items/import', { csv: importText });
      setImportSummary(result); reload();
    } catch (e: any) { setImportError(e.message); }
    finally { setImportBusy(false); }
  };
  const del = async (i: any) => {
    if (!(await confirm(`¿Eliminar "${i.name}"?`))) return;
    try { await api.del(`/items/${i.id}`); toast('Ítem eliminado'); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };

  const value = Number(summary?.inventory_value || 0);
  const totalProducts = Number(summary?.products || 0);
  const totalServices = Number(summary?.services || 0);
  const totalKits = Number(summary?.kits || 0);
  const lowStockCount = Number(summary?.low_stock || 0);
  const outOfStockCount = Number(summary?.out_of_stock || 0);
  const columns: DataColumn<any>[] = [
    {
      key: 'name', label: 'Ítem / Tipo', className: 'item-name-cell', sortable: true,
      render: (item) => <ItemNameCell item={item} />,
    },
    {
      key: 'reference', label: 'Referencia (SKU)', sortable: true,
      render: (item) => item.reference
        ? <span className="badge-tag mono item-reference">{item.reference}</span>
        : <span className="muted">—</span>,
    },
    {
      key: 'price', label: 'Precio', className: 'num', sortable: true,
      render: (item) => (
        <div>
          <span className="mono font-semibold">{money(item.price)}</span>
          {item.price_tiers && item.price_tiers.length > 0 ? (
            <div style={{ marginTop: 2 }}>
              <button
                type="button"
                className="badge-tag"
                onClick={(e) => { e.stopPropagation(); setTiersItem(item); }}
                style={{
                  background: '#EFF6FF',
                  color: 'var(--blue)',
                  fontSize: 10,
                  padding: '1px 6px',
                  borderRadius: 4,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  cursor: writable ? 'pointer' : 'default',
                  border: '1px solid #BFDBFE'
                }}
                title={item.price_tiers.map((t: any) => `${t.min_quantity}${t.max_quantity ? `–${t.max_quantity}` : '+'} ${item.unit || 'ud'}: ${money(t.price)}`).join(', ')}
              >
                {item.price_tiers.length} escala{item.price_tiers.length > 1 ? 's' : ''} ({money(item.price_tiers[0].price)})
              </button>
            </div>
          ) : writable ? (
            <div style={{ marginTop: 2 }}>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setTiersItem(item); }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--muted)',
                  fontSize: 10,
                  padding: 0,
                  cursor: 'pointer',
                  textDecoration: 'underline'
                }}
              >
                + Escalas por mayor
              </button>
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'tax_name', label: 'Impuesto',
      render: (item) => <span className="badge-tag item-tax">{item.tax_name || 'Exento'}</span>,
    },
    {
      key: 'cost', label: 'Costo', className: 'num',
      render: (item) => <span className="mono muted">{money(item.cost)}</span>,
    },
    {
      key: 'quantity', label: 'Disponibilidad', className: 'num', sortable: true,
      render: (item) => <ItemStockCell item={item} />,
    },
    {
      key: 'actions', label: '', className: 'nowrap right', render: (item) => <span className="item-actions">
        {item.type === 'product' && !!item.track_inventory && (
          <button className="btn ghost icon sm item-movements" aria-label="Movimientos" title="Movimientos" onClick={() => setHistory(item)}><History size={15} /></button>
        )}
        {writable && item.type === 'product' && !!item.track_inventory && !item.has_variants && (
          <button className="btn ghost icon sm item-adjust" aria-label="Ajustar stock" title="Ajustar stock" onClick={() => setAdjust(item)}><SlidersHorizontal size={15} /></button>
        )}
        {writable && (
          <button
            className="btn ghost icon sm"
            aria-label="Escalas al por mayor"
            title="Configurar escalas y topes al por mayor"
            onClick={() => setTiersItem(item)}
          >
            <Tag size={15} />
          </button>
        )}
        {writable && <button className="btn ghost icon sm" aria-label="Editar" title="Editar" onClick={() => setEdit(item)}><Pencil size={15} /></button>}
        {writable && <button className="btn ghost icon sm" aria-label="Eliminar" title="Eliminar" onClick={() => del(item)}><Trash2 size={15} /></button>}
      </span>,
    },
  ];

  return (
    <>
      <PageHeader title="Catálogo de Productos y Servicios" sub="Inventario, listas de precios y control de costos"
        actions={<>
          <button className="btn" onClick={exportItems} disabled={exportBusy} title="Exportar el catálogo filtrado a CSV">
            <Download size={15} /> {exportBusy ? 'Exportando…' : 'Exportar CSV'}
          </button>
          {writable && <>
          <button className="btn" onClick={() => setReorderOpen(true)} title="Sugerir orden de compra para productos con bajo stock">
            <ShoppingCart size={16} /> Asistente de Reorden {lowStockCount > 0 && <span className="badge-tag mono font-semibold" style={{ background: '#FEE2E2', color: 'var(--red)', marginLeft: 4, padding: '1px 6px', borderRadius: 10, fontSize: 11 }}>{lowStockCount}</span>}
          </button>
          <button className="btn" data-tour="item-import" onClick={() => { setImportOpen(true); setImportSummary(null); setImportError(''); }}><Upload size={16} /> Importar productos</button>
          <button className="btn primary" data-tour="item-new" onClick={() => setEdit({})}><Plus size={16} /> Nuevo ítem</button>
        </>}</>} />

      <DuplicateCodesNotice refreshKey={reloadKey} />

      <div className="doc-kpis-bar items-kpis">
        <div className="card doc-kpi-card item-kpi-value">
          <div className="doc-kpi-label">Valor del Inventario</div>
          <div className="doc-kpi-value mono">{money(value)}</div>
          <div className="doc-kpi-sub muted">Existencias valuadas al costo unitario</div>
        </div>
        <div className="card doc-kpi-card item-kpi-catalog">
          <div className="doc-kpi-label">Catálogo Activo</div>
          <div className="doc-kpi-value mono">{summary?.count || 0}</div>
          <div className="doc-kpi-sub muted">{totalProducts} productos · {totalServices} servicios · {totalKits} combos</div>
        </div>
        <div className={`card doc-kpi-card ${lowStockCount > 0 ? 'item-kpi-alert' : 'item-kpi-clear'}`} data-tour="item-stock">
          <div className="doc-kpi-label">Control de Stock</div>
          <div className="doc-kpi-value mono item-kpi-stock-value">
            {lowStockCount} alertas
          </div>
          <div className="doc-kpi-sub muted">{outOfStockCount > 0 ? `${outOfStockCount} agotados` : 'Stock dentro del límite establecido'}</div>
        </div>
      </div>

      <div className="card" data-tour="items-list">
        <div className="card-head">
          <div className="tabs items-tabs">
            {[
              ['', 'Todos'],
              ['product', 'Productos'],
              ['service', 'Servicios'],
              ['kit', 'Combos'],
              ['low_stock', `Bajo Stock (${lowStockCount})`],
              ['out_of_stock', `Agotados (${outOfStockCount})`]
            ].map(([v, l]) => (
              <button
                key={v}
                className={`${type === v ? 'active' : ''} ${v === 'low_stock' && lowStockCount > 0 ? 'badge-tab-warn' : ''} ${v === 'out_of_stock' && outOfStockCount > 0 ? 'badge-tab-danger' : ''}`}
                onClick={() => updateParams({ type: v }, true)}
              >
                {l}
              </button>
            ))}
          </div>
          <SearchInput value={searchText} onChange={setSearchText} placeholder="Buscar por nombre, referencia o código" />
        </div>
        <ErrorBox error={error} />
        {loading && !rows ? <Loading /> : !rows?.length && !loading ? (
          <Empty icon={<Package size={44} />} title="No hay productos ni servicios" text="Crea los ítems que vendes o compras."
            action={writable ? <button className="btn primary" onClick={() => setEdit({})}><Plus size={16} /> Nuevo ítem</button> : undefined} />
        ) : <DataTable
          rows={rows || []}
          columns={columns}
          total={total}
          page={page}
          size={size}
          sort={sort}
          dir={dir}
          loading={loading}
          rowClassName={(item) => item.active ? undefined : 'item-row-inactive'}
          onPage={(nextPage) => updateParams({ page: nextPage })}
          onSize={(nextSize) => updateParams({ size: nextSize, page: 1 })}
          onSort={(key) => updateParams({ sort: key, dir: sort === key && dir === 'asc' ? 'desc' : 'asc', page: 1 })}
        />}
      </div>
      {writable && edit && <ItemFormModal item={edit.id ? edit : undefined} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {writable && tiersItem && <WholesaleTiersModal item={tiersItem} onClose={() => setTiersItem(null)} onSaved={() => { setTiersItem(null); reload(); }} />}
      {reorderOpen && <ReorderAssistantModal onClose={() => setReorderOpen(false)} />}
      {importOpen && <Modal title="Importador Masivo de Catálogo e Inventario" onClose={() => setImportOpen(false)} size="lg"
        footer={importSummary ? (
          <>
            <button className="btn" onClick={() => { setImportSummary(null); setImportText(''); }}>Importar otro archivo</button>
            <button className="btn primary" onClick={() => setImportOpen(false)}>Entendido, cerrar</button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => setImportOpen(false)}>Cancelar</button>
            <button className="btn primary" disabled={importBusy || !importText.trim()} onClick={runImport}>
              <Sparkles size={16} /> {importBusy ? 'Procesando catálogo…' : 'Procesar e Importar'}
            </button>
          </>
        )}>
        <div className="stack" style={{ gap: 18 }}>
          <ErrorBox error={importError} />

          {!importSummary ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, background: 'var(--surface-2)', padding: '12px 16px', borderRadius: 'var(--radius-md)', border: '1px solid var(--line)' }}>
                <div style={{ fontSize: 13, color: 'var(--slate-600)' }}>
                  Descarga la plantilla con las columnas oficiales: <span className="mono font-semibold">nombre, sku, precio, costo, itbis, etc.</span>
                </div>
                <button type="button" className="btn sm" onClick={downloadTemplate} style={{ gap: 6 }}>
                  <Download size={14} /> Descargar plantilla CSV
                </button>
              </div>

              <div className="recon-dropzone">
                <UploadCloud size={38} style={{ color: 'var(--brand)', margin: '0 auto 10px' }} />
                <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--slate-800)', marginBottom: 4 }}>
                  Arrastra tu archivo CSV aquí o haz clic para seleccionarlo
                </div>
                <div className="muted small">
                  Admite delimitadores por coma, punto y coma o tabulador. Codificación UTF-8.
                </div>
                <input
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) setImportText(await file.text());
                  }}
                />
              </div>

              <div className="field">
                <div className="row justify-between" style={{ marginBottom: 6 }}>
                  <label className="label" style={{ fontWeight: 600, fontSize: 13 }}>O pega el texto CSV directamente:</label>
                  <span className="muted small">
                    {importText.trim() ? `${importText.trim().split(/\r?\n/).length - 1} filas detectadas` : 'Vacío'}
                  </span>
                </div>
                <textarea
                  className="input mono"
                  rows={6}
                  style={{ fontSize: 12, lineHeight: 1.5 }}
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder="nombre,sku,codigo_barra,precio,costo,tasa_itbis,tipo,categoria,cantidad_inicial&#10;Resma Papel Bond,RES-01,779001,350.00,220.00,18,product,Papelería,25"
                />
              </div>

              <div className="muted small" style={{ lineHeight: 1.5 }}>
                💡 <strong>Regla de actualización:</strong> Si un producto tiene un <strong>SKU</strong> que ya existe en tu empresa, se actualizarán su precio, costo, código de barra y categoría. Si el SKU no existe, se creará como nuevo ítem.
              </div>
            </>
          ) : (
            <>
              {/* Resumen de importación */}
              <div className="recon-metrics">
                <div className="recon-metric-card matched">
                  <span className="small" style={{ color: 'var(--green)', fontWeight: 600 }}>Nuevos Importados</span>
                  <span className="font-semibold mono" style={{ fontSize: 20, color: 'var(--green)' }}>
                    +{importSummary.imported}
                  </span>
                </div>
                <div className="recon-metric-card" style={{ borderLeft: '3px solid #0284C7', background: '#F0F9FF' }}>
                  <span className="small" style={{ color: 'var(--blue)', fontWeight: 600 }}>Existentes Actualizados</span>
                  <span className="font-semibold mono" style={{ fontSize: 20, color: 'var(--blue)' }}>
                    {importSummary.updated}
                  </span>
                </div>
                <div className={`recon-metric-card ${importSummary.failed > 0 ? 'unmatched' : ''}`}>
                  <span className="small" style={{ color: importSummary.failed > 0 ? 'var(--amber)' : 'var(--slate-600)', fontWeight: 600 }}>Filas con Error</span>
                  <span className="font-semibold mono" style={{ fontSize: 20, color: importSummary.failed > 0 ? 'var(--amber)' : 'var(--slate-700)' }}>
                    {importSummary.failed}
                  </span>
                </div>
              </div>

              {!!importSummary.errors?.length && (
                <div className="stack" style={{ gap: 8 }}>
                  <div style={{ fontWeight: 650, fontSize: 13, color: 'var(--red)' }}>
                    Detalle de filas con errores (no se importaron):
                  </div>
                  <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 'var(--radius-md)' }}>
                    <table className="table">
                      <thead>
                        <tr>
                          <th style={{ width: 80 }}>Fila</th>
                          <th>Producto</th>
                          <th>Motivo del Error</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importSummary.errors.map((err: any, i: number) => (
                          <tr key={`${err.row}-${i}`}>
                            <td className="mono font-semibold">{err.row}</td>
                            <td>{err.name || <span className="muted">(Sin nombre)</span>}</td>
                            <td style={{ color: 'var(--red)', fontSize: 12 }}>{err.error}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </Modal>}
      {history && <MovementsModal item={history} onClose={() => setHistory(null)} />}
      {writable && adjust && <StockAdjustModal item={adjust} onClose={() => setAdjust(null)} onSaved={() => { setAdjust(null); reload(); }} />}
      {dialog}
    </>
  );
}

const REF_LABEL: Record<string, string> = {
  sale: 'Venta', purchase: 'Compra', adjustment: 'Ajuste', credit_note: 'Devolución de cliente', debit_note: 'Devolución a proveedor',
  remission: 'Conduce', transfer: 'Transferencia',
};

function MovementsModal({ item, onClose }: { item: any; onClose: () => void }) {
  const { data } = useFetch<any[]>(`/inventory/movements?item_id=${item.id}`);
  const { data: detail } = useFetch<any>(`/items/${item.id}/detail`);
  return (
    <Modal title={`Movimientos · ${item.name}`} onClose={onClose} size="lg">
      {detail && (
        <div className="row wrap" style={{ gap: 10, marginBottom: 14 }}>
          {detail.stock.map((s: any) => <div key={s.id} className="card" style={{ padding: '8px 14px' }}><div className="muted small">{s.name}</div><b>{num(s.quantity)}</b></div>)}
        </div>
      )}
      {!data ? <Loading /> : !data.length ? <div className="empty">Sin movimientos.</div> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Fecha</th><th>Tipo</th><th>Almacén</th><th>Detalle</th><th className="num">Cantidad</th><th className="num">Costo unit.</th></tr></thead>
            <tbody>
              {data.map((m) => (
                <tr key={m.id}><td>{fdate(m.date)}</td><td>{REF_LABEL[m.ref_type] || m.ref_type}</td><td>{m.warehouse_name}</td><td className="muted">{m.note}</td>
                  <td className="num" style={{ color: m.quantity < 0 ? 'var(--red)' : 'var(--green)' }}>{m.quantity > 0 ? '+' : ''}{num(m.quantity)}</td>
                  <td className="num">{money(m.unit_cost)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export function Adjustments() {
  const can = useCan(); const writable = can('inventory','write');
  const toast = useToast();
  const { data: warehouses } = useFetch<any[]>('/warehouses');
  const [warehouse, setWarehouse] = useState<number | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filterWarehouse, setFilterWarehouse] = useState<number | ''>('');
  const [open, setOpen] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const { data: adjustments, reload } = useFetch<any[]>(`/inventory-adjustments${qs({ from, to, warehouse_id: filterWarehouse })}`);
  const reasonLabel: Record<string, string> = { conteo_fisico: 'Conteo físico', merma: 'Merma', danio: 'Daño', sobrante: 'Sobrante', otro: 'Otro' };

  const totalAdjustments = adjustments?.length || 0;
  const totalValue = (adjustments || []).reduce((s, a) => s + (a.total_cost || 0), 0);

  return (
    <>
      <PageHeader title="Ajustes Físicos de Inventario" sub="Tomas físicas de bodega, mermas, conteos periódicos y regularización de existencias"
        actions={writable ? <button className="btn primary" onClick={() => setOpen(true)}><Plus size={16} /> Nuevo ajuste</button> : undefined} />

      <div className="doc-kpis-bar" style={{ marginBottom: 20 }}>
        <div className="card doc-kpi-card" style={{ borderLeftColor: 'var(--c-brand-500, var(--identity-teal))' }}>
          <div className="doc-kpi-label">Ajustes Registrados</div>
          <div className="doc-kpi-value mono">{totalAdjustments}</div>
          <div className="doc-kpi-sub muted">Comprobantes correlativos AJ emitidos</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: totalValue < 0 ? '#DC2626' : totalValue > 0 ? '#10B981' : '#64748B' }}>
          <div className="doc-kpi-label">Impacto Neto en Costo</div>
          <div className="doc-kpi-value mono" style={{ color: totalValue < 0 ? 'var(--red)' : totalValue > 0 ? 'var(--green)' : 'inherit' }}>
            {money(totalValue)}
          </div>
          <div className="doc-kpi-sub muted">Efecto en el valor del inventario</div>
        </div>
        <div className="card doc-kpi-card" style={{ borderLeftColor: '#0284C7' }}>
          <div className="doc-kpi-label">Almacenes Activos</div>
          <div className="doc-kpi-value mono">{(warehouses || []).filter((w) => w.active).length}</div>
          <div className="doc-kpi-sub muted">Ubicaciones sujetas a conteo físico</div>
        </div>
      </div>

      <div className="card">
        <div className="card-head doc-list-head">
          <div className="row wrap doc-filter-actions" style={{ width: '100%', justifyContent: 'space-between' }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <DateRangePicker
                from={from}
                to={to}
                onFromChange={setFrom}
                onToChange={setTo}
                onClear={() => { setFrom(''); setTo(''); }}
                fromAriaLabel="Fecha desde"
                toAriaLabel="Fecha hasta"
              />
              <select
                className="input"
                style={{ width: 'auto', minWidth: 190 }}
                value={filterWarehouse}
                onChange={(e) => setFilterWarehouse(Number(e.target.value) || '')}
                aria-label="Filtrar por almacén"
              >
                <option value="">Todos los almacenes</option>
                {(warehouses || []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          </div>
        </div>
        {!adjustments ? <Loading /> : !adjustments.length ? (
          <Empty title="Sin ajustes de inventario" text="Aquí verás el historial de ajustes y tomas físicas de existencias." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Fecha</th><th>Comprobante</th><th>Almacén</th><th>Motivo</th><th className="num">Productos</th><th className="num">Impacto en Costo</th><th /></tr></thead>
              <tbody>
                {adjustments.map((a) => (
                  <tr key={a.id} className="click" onClick={() => setDetailId(a.id)}>
                    <td><span className="mono">{fdate(a.date)}</span></td>
                    <td><span className="badge-tag mono" style={{ fontWeight: 650 }}>{a.number}</span></td>
                    <td style={{ fontWeight: 600 }}>{a.warehouse_name}</td>
                    <td>
                      <span className={`badge ${a.reason === 'merma' || a.reason === 'danio' ? 'danger' : a.reason === 'sobrante' ? 'success' : 'info'}`} style={{ fontSize: 11 }}>
                        {reasonLabel[a.reason] || a.reason}
                      </span>
                    </td>
                    <td className="num"><span className="mono">{a.line_count} ítems</span></td>
                    <td className="num">
                      <span className="mono font-semibold" style={{ color: a.total_cost < 0 ? 'var(--red)' : a.total_cost > 0 ? 'var(--green)' : 'inherit' }}>
                        {money(a.total_cost)}
                      </span>
                    </td>
                    <td className="right nowrap"><button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setDetailId(a.id); }}>Ver detalle</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {writable && open && <PhysicalAdjustmentForm warehouses={warehouses || []} onClose={() => setOpen(false)} onSaved={() => { setOpen(false); reload(); }} />}
      {detailId && <AdjustmentDetail id={detailId} onClose={() => setDetailId(null)} />}
    </>
  );
}

function PhysicalAdjustmentForm({ warehouses, onClose, onSaved }: { warehouses: any[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [warehouseId, setWarehouseId] = useState<number | ''>('');
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState('conteo_fisico');
  const [notes, setNotes] = useState('');
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [error, setError] = useState('');
  useEffect(() => {
    if (!warehouseId && warehouses.length) setWarehouseId(warehouses.find((w) => w.is_default)?.id || warehouses[0].id);
  }, [warehouseId, warehouses]);
  const { data: items } = useFetch<any[]>(warehouseId ? `/inventory-adjustments/stock${qs({ warehouse_id: warehouseId })}` : null);
  const rows = (items || []).filter((i) => counts[i.id] !== undefined && counts[i.id] !== '')
    .map((i) => ({ ...i, counted_qty: Number(counts[i.id]), diff_qty: Number(counts[i.id]) - i.system_qty }));
  const value = rows.reduce((sum, i) => sum + i.diff_qty * i.cost, 0);
  const save = async () => {
    setError('');
    if (!rows.length) return setError('Escribe la cantidad contada de al menos un producto.');
    try {
      await api.post('/inventory-adjustments', { warehouse_id: warehouseId, date, reason, notes, lines: rows.map(({ id, counted_qty }) => ({ item_id: id, counted_qty })) });
      toast('Ajuste físico registrado'); onSaved();
    } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title="Nuevo Ajuste Físico de Inventario" size="lg" onClose={onClose}
      footer={<>
        <div className="grow" style={{ fontWeight: 650 }}>
          Valor del ajuste: <span className="mono" style={{ color: value < 0 ? 'var(--red)' : value > 0 ? 'var(--green)' : 'var(--ink)' }}>{money(value)}</span>
        </div>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" onClick={save}>Guardar ajuste</button>
      </>}>
      <div className="stack">
        <ErrorBox error={error} />
        <div className="grid g3">
          <Field label="Almacén">
            <select className="input" value={warehouseId} onChange={(e) => { setWarehouseId(Number(e.target.value)); setCounts({}); }}>
              {warehouses.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </Field>
          <Field label="Fecha"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Motivo">
            <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="conteo_fisico">Conteo físico anual / periódico</option>
              <option value="merma">Merma o pérdida natural</option>
              <option value="danio">Daño o rotura de mercancía</option>
              <option value="sobrante">Sobrante de inventario</option>
              <option value="otro">Otro ajuste justificado</option>
            </select>
          </Field>
        </div>
        <div className="table-wrap">
          {!items ? <Loading /> : !items.length ? <Empty title="Sin productos inventariables en este almacén" /> : (
            <table className="table doc-lines">
              <thead><tr><th>Producto</th><th className="num">Stock en Sistema</th><th className="num" style={{ width: 150 }}>Cantidad Contada</th><th className="num">Diferencia</th><th className="num">Impacto en Costo</th></tr></thead>
              <tbody>{items.map((item) => {
                const counted = counts[item.id] === undefined || counts[item.id] === '' ? null : Number(counts[item.id]);
                const diff = counted === null ? 0 : counted - item.system_qty;
                return (
                  <tr key={item.id}>
                    <td>
                      <div style={{ fontWeight: 650, color: 'var(--ink)' }}>{item.name}</div>
                      {item.reference && <span className="badge-tag mono" style={{ fontSize: 10.5 }}>SKU: {item.reference}</span>}
                    </td>
                    <td className="num"><span className="mono">{num(item.system_qty)}</span></td>
                    <td>
                      <input className="input sm num mono" type="number" min={0} step="any" value={counts[item.id] ?? ''}
                        onChange={(e) => setCounts({ ...counts, [item.id]: e.target.value })} placeholder={num(item.system_qty)} />
                    </td>
                    <td className="num">
                      <span className="mono font-semibold" style={{ color: diff < 0 ? 'var(--red)' : diff > 0 ? 'var(--green)' : 'var(--muted)' }}>
                        {diff > 0 ? '+' : ''}{num(diff)}
                      </span>
                    </td>
                    <td className="num">
                      <span className="mono" style={{ fontWeight: 600, color: diff < 0 ? 'var(--red)' : diff > 0 ? 'var(--green)' : 'inherit' }}>
                        {money(diff * item.cost)}
                      </span>
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          )}
        </div>
        <Field label="Observaciones o Justificación">
          <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ej. Conteo trimestral de bodega principal" />
        </Field>
      </div>
    </Modal>
  );
}

function AdjustmentDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const { data, error } = useFetch<any>(`/inventory-adjustments/${id}`);
  const reasonLabel: Record<string, string> = { conteo_fisico: 'Conteo físico', merma: 'Merma', danio: 'Daño', sobrante: 'Sobrante', otro: 'Otro' };
  return (
    <Modal title={data ? `Comprobante de Ajuste ${data.number}` : 'Detalle del ajuste'} size="lg" onClose={onClose}>
      {!data ? <ErrorBox error={error} /> : (
        <div className="stack">
          <div className="doc-meta-cards" style={{ margin: '0 0 16px' }}>
            <div className="doc-meta-card">
              <div className="doc-meta-card-title">Datos del Ajuste</div>
              <div className="doc-meta-details-grid">
                <span className="muted">Fecha:</span>
                <span className="mono">{fdate(data.date)}</span>
                <span className="muted">Almacén:</span>
                <span style={{ fontWeight: 600 }}>{data.warehouse_name}</span>
                <span className="muted">Motivo:</span>
                <span className="badge info">{reasonLabel[data.reason] || data.reason}</span>
              </div>
            </div>
            <div className="doc-meta-card">
              <div className="doc-meta-card-title">Resumen de Impacto</div>
              <div className="doc-meta-details-grid">
                <span className="muted">Productos:</span>
                <span className="mono">{data.lines?.length || 0} ítems</span>
                <span className="muted">Valor total:</span>
                <span className="mono font-semibold" style={{ color: data.total_cost < 0 ? 'var(--red)' : data.total_cost > 0 ? 'var(--green)' : 'inherit' }}>
                  {money(data.total_cost)}
                </span>
              </div>
            </div>
          </div>
          {data.notes && (
            <div style={{ padding: '10px 14px', background: 'var(--slate-50)', borderRadius: 'var(--radius-md)', border: '1px solid var(--line)', fontSize: 13 }}>
              <b>Observaciones:</b> {data.notes}
            </div>
          )}
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Producto</th><th className="num">Stock Sistema</th><th className="num">Stock Contado</th><th className="num">Diferencia</th><th className="num">Costo Total</th></tr></thead>
              <tbody>{data.lines.map((l: any) => (
                <tr key={l.id}>
                  <td style={{ fontWeight: 600 }}>{l.item_name}</td>
                  <td className="num"><span className="mono">{num(l.system_qty)}</span></td>
                  <td className="num"><span className="mono">{num(l.counted_qty)}</span></td>
                  <td className="num">
                    <span className="mono font-semibold" style={{ color: l.diff_qty < 0 ? 'var(--red)' : l.diff_qty > 0 ? 'var(--green)' : 'inherit' }}>
                      {l.diff_qty > 0 ? '+' : ''}{num(l.diff_qty)}
                    </span>
                  </td>
                  <td className="num"><span className="mono font-semibold">{money(l.total_cost)}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {data.journal_entry ? (
            <div style={{ marginTop: 16 }}>
              <div className="card-head" style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
                <h4 style={{ margin: 0 }}>Asiento Contable Generado</h4>
                <Link to={`/contabilidad/entradas/${data.journal_entry.id}`} className="badge-tag mono">
                  {data.journal_entry.description} · {data.journal_entry.date}
                </Link>
              </div>
              <table className="table" style={{ marginTop: 8 }}>
                <thead><tr><th>Cuenta</th><th className="num">Débito</th><th className="num">Crédito</th></tr></thead>
                <tbody>{data.journal_entry.lines.map((l: any) => (
                  <tr key={l.id}>
                    <td><span className="mono" style={{ fontWeight: 600 }}>{l.account_code}</span> · {l.account_name}</td>
                    <td className="num"><span className="mono">{l.debit ? money(l.debit) : '—'}</span></td>
                    <td className="num"><span className="mono">{l.credit ? money(l.credit) : '—'}</span></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : (
            <div className="muted small" style={{ marginTop: 8 }}>Sin diferencias en cantidades, no se generó asiento contable.</div>
          )}
        </div>
      )}
    </Modal>
  );
}

/** CRUD simple de nombre/descripción (categorías de ítems, categorías de gasto). */
export function SimpleCrud({ path, title, sub, fields }: {
  path: string; title: string; sub?: string; fields: { key: string; label: string; options?: Record<string, string> }[];
}) {
  const can = useCan(); const writable = can(path.startsWith('/expense') || path.startsWith('/cost') ? 'settings' : 'inventory','write');
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data, reload } = useFetch<any[]>(path);
  const [edit, setEdit] = useState<any>(null);
  const save = async () => {
    try {
      edit.id ? await api.put(`${path}/${edit.id}`, edit) : await api.post(path, edit);
      toast('Guardado'); setEdit(null); reload();
    } catch (e: any) { toast(e.message, 'error'); }
  };
  const del = async (r: any) => {
    if (!(await confirm(`¿Eliminar "${r.name}"?`))) return;
    try { await api.del(`${path}/${r.id}`); toast('Eliminado'); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  return (
    <>
      <PageHeader title={title} sub={sub} actions={writable ? <button className="btn primary" onClick={() => setEdit({})}><Plus size={16} /> Nueva</button> : undefined} />
      <div className="card">
        {!data ? <Loading /> : !data.length ? <Empty title="Sin registros" /> : (
          <table className="table">
            <thead><tr>{fields.map((f) => <th key={f.key}>{f.label}</th>)}<th /></tr></thead>
            <tbody>
              {data.map((r) => (
                <tr key={r.id}>
                  {fields.map((f) => <td key={f.key}>{f.options ? f.options[r[f.key]] || r[f.key] || '—' : r[f.key] || '—'}</td>)}
                  <td className="right nowrap">
                    {writable && <button className="btn ghost icon sm" aria-label="Editar" onClick={() => setEdit(r)}><Pencil size={15} /></button>}
                    {writable && <button className="btn ghost icon sm" aria-label="Eliminar" onClick={() => del(r)}><Trash2 size={15} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {writable && edit && (
        <Modal title={edit.id ? 'Editar' : 'Nueva'} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" onClick={save}>Guardar</button></>}>
          <div className="stack">
            {fields.map((f) => (
              <Field key={f.key} label={f.label}>
                {f.options ? (
                  <select className="input" value={edit[f.key] || ''} onChange={(e) => setEdit({ ...edit, [f.key]: e.target.value })}>
                    <option value="">—</option>
                    {orderedEntries(f.options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                ) : (
                  <input className="input" value={edit[f.key] || ''} onChange={(e) => setEdit({ ...edit, [f.key]: e.target.value })} />
                )}
              </Field>
            ))}
          </div>
        </Modal>
      )}
      {dialog}
    </>
  );
}
