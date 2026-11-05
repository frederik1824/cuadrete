import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { Pencil, Plus, Trash2, Sparkles } from 'lucide-react';
import { api, newIdempotencyKey } from '../lib/api';
import { DOC_LABELS, EXPENSE_TYPES, INCOME_TYPES, fdate, money, orderedEntries, PAYMENT_METHODS, round2, today } from '../lib/format';
import { apiBase, calcTotals, kindOf, Line, newLine, taxIdsOf } from '../lib/docs';
import TaxPicker from '../components/TaxPicker';
import { Combo, ErrorBox, Field, Loading, PageHeader, useConfirm, useFetch, useToast } from '../components/ui';
import { AnimatedMoney } from '../components/AnimatedMoney';
import { useCan } from '../lib/permissions';
import { formatFiscalIdentification, isValidFiscalBuyer, requiresFiscalBuyer, splitSearchForContact } from '../lib/fiscal-buyer';
import { ContactFormModal } from './Contacts';
import { ItemFormModal } from './Items';
import MoreOptions from '../components/MoreOptions';
import { useUiMode } from '../lib/mode';

const addDays = (d: string, n: number) => {
  const x = new Date(d + 'T00:00:00Z');
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

export default function DocForm({ type }: { type: string }) {
  const idempotencyKey = useRef(newIdempotencyKey());
  const paymentIdempotencyKey = useRef(newIdempotencyKey());
  const { id } = useParams();
  useEffect(() => {
    idempotencyKey.current = newIdempotencyKey();
    paymentIdempotencyKey.current = newIdempotencyKey();
  }, [type, id]);
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const loc = useLocation();
  const toast = useToast();
  const can = useCan();
  const [editingContact, setEditingContact] = useState<any>(null);
  const [contactFocusField, setContactFocusField] = useState<'identification' | undefined>();
  const [loadingContact, setLoadingContact] = useState(false);
  const [fiscalBuyerError, setFiscalBuyerError] = useState(false);
  const [creditRefresh, setCreditRefresh] = useState(0);
  const { isSimple } = useUiMode();
  const kind = kindOf(type);
  const label = DOC_LABELS[type];
  const isSales = kind === 'sales';

  const { data: contacts, setData: setContacts } = useFetch<any[]>(`/contacts?type=${isSales ? 'client' : 'provider'}&limit=20`);
  const { data: items, setData: setItems } = useFetch<any[]>('/items?limit=20');
  const searchContacts = useCallback((q: string) => api.get<any[]>(`/contacts?type=${isSales ? 'client' : 'provider'}&limit=20${q ? `&q=${encodeURIComponent(q)}` : ''}`), [isSales]);
  const searchItems = useCallback((q: string) => api.get<any[]>(`/items?limit=20${q ? `&q=${encodeURIComponent(q)}` : ''}`), []);
  const { data: taxes } = useFetch<any[]>('/taxes');
  const { data: templates } = useFetch<any[]>('/number-templates');
  const { data: categories } = useFetch<any[]>(isSales ? null : '/expense-categories');
  const { data: accounts } = useFetch<any[]>('/bank-accounts');
  const { data: warehouses } = useFetch<any[]>('/warehouses');
  const { data: costCenters } = useFetch<any[]>('/cost-centers');
  const { data: priceLists } = useFetch<any[]>(isSales ? '/price-lists' : null);
  const isMinor = type === 'minor_expense';
  const usesStock = ['invoice', 'remission', 'credit_note', 'bill', 'debit_note', 'minor_expense'].includes(type);
  const usesPriceList = isSales && type !== 'credit_note';

  const [f, setF] = useState<any>({ date: today(), payment_method: 'credit', income_type: '01', expense_type: '02' });
  const [lines, setLines] = useState<Line[]>([newLine()]);
  // NM5: si el centro de costo es de un proyecto, cada línea de compra puede imputarse a una partida.
  const [projectLines, setProjectLines] = useState<{ project: any; lines: any[] } | null>(null);
  useEffect(() => {
    if (isSales || !f.cost_center_id) { setProjectLines(null); return; }
    let active = true;
    api.get(`/projects/cost-center/${f.cost_center_id}/lines`).then((r) => { if (active) setProjectLines(r); }).catch(() => { if (active) setProjectLines(null); });
    return () => { active = false; };
  }, [f.cost_center_id, isSales]);
  useEffect(() => {
    const keys = new Set((projectLines?.lines || []).map((x) => x.line_key));
    setLines((ls) => (ls.some((l) => l.project_line_key && !keys.has(l.project_line_key)) ? ls.map((l) => (l.project_line_key && !keys.has(l.project_line_key) ? { ...l, project_line_key: null } : l)) : ls));
  }, [projectLines]);
  const [cashAccount, setCashAccount] = useState<number | null>(null);
  // Pago registrado junto con la factura (cobro o pago a proveedor)
  const [pay, setPay] = useState<{ on: boolean; amount: string; method: string; date: string }>({ on: false, amount: '', method: 'cash', date: today() });
  const [showWithholding, setShowWithholding] = useState(false);
  const { data: retentionCatalog } = useFetch<any[]>('/retentions');
  const { confirm, dialog } = useConfirm();
  const [creditStatus, setCreditStatus] = useState<any | null>(null);

  useEffect(() => {
    if (isSales && f.contact_id) {
      let active = true;
      api.get<any>(`/contacts/${f.contact_id}/credit-status`)
        .then((st) => { if (active) setCreditStatus(st); })
        .catch(() => { if (active) setCreditStatus(null); });
      return () => { active = false; };
    } else {
      setCreditStatus(null);
    }
  }, [isSales, f.contact_id, creditRefresh]);

  const [rets, setRets] = useState<{ key: number; retention_id: number | null; amount: string; edited: boolean }[]>([]);
  const [legacyWithholding, setLegacyWithholding] = useState(false);
  const [globalDisc, setGlobalDisc] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(!id && !sp.get('from'));
  const [newContact, setNewContact] = useState<string | null>(null);
  const [newItem, setNewItem] = useState<{ key: number; name: string } | null>(null);
  const [contactDrawer, setContactDrawer] = useState<string | null>(null);
  const [itemDrawer, setItemDrawer] = useState<{ key: number; name: string } | null>(null);
  const [focusLineKey, setFocusLineKey] = useState<number | null>(null);

  // Estados de recuperación y autoguardado de borrador
  const [draftAvailable, setDraftAvailable] = useState<{
    timestamp: number;
    contactName?: string;
    total: number;
    data: any;
  } | null>(null);
  const [lastAutoSaved, setLastAutoSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!id && !sp.get('from') && !sp.get('contact') && !(loc.state as any)?.prefillLines) {
      try {
        const raw = localStorage.getItem(`devs_erp_draft_${type}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.timestamp && Date.now() - parsed.timestamp < 48 * 3600 * 1000) {
            setDraftAvailable({
              timestamp: parsed.timestamp,
              contactName: parsed.contactName,
              total: parsed.total || 0,
              data: parsed,
            });
          }
        }
      } catch {}
    }
  }, [type, id]);

  const quickCreateContact = async (name: string) => {
    if (splitSearchForContact(name).identification) {
      setContactDrawer(name);
      return;
    }
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      const res = await api.post<any>('/contacts', {
        name: trimmed,
        is_client: isSales ? 1 : 0,
        is_provider: isSales ? 0 : 1,
        id_type: 'RNC',
      });
      setContacts((old) => [...(old || []).filter((x) => x.id !== res.id), res]);
      onContact(res);
      toast(`${isSales ? 'Cliente' : 'Proveedor'} "${trimmed}" creado`);
    } catch (e: any) {
      toast(e.message || 'Error al crear contacto', 'error');
    }
  };

  const quickCreateItem = async (lineKey: number, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      const defaultTaxId = taxes?.find((t) => t.is_default)?.id || taxes?.[0]?.id || null;
      const res = await api.post<any>('/items', {
        name: trimmed,
        type: 'product',
        price: 0,
        cost: 0,
        tax_id: defaultTaxId,
        tax_ids: defaultTaxId ? [defaultTaxId] : [],
        track_inventory: 0,
      });
      setItems((old) => [...(old || []).filter((x) => x.id !== res.id), res]);
      pickItem(lineKey, res);
      toast(`Ítem "${trimmed}" creado`);
    } catch (e: any) {
      toast(e.message || 'Error al crear ítem', 'error');
    }
  };

  const addNewLine = () => {
    const k = Date.now() + Math.random();
    setLines((ls) => [...ls, newLine({ key: k })]);
    setFocusLineKey(k);
  };

  useEffect(() => {
    if (!focusLineKey) return;
    const timer = setTimeout(() => {
      const row = document.querySelector(`[data-line-key="${focusLineKey}"]`);
      if (row) {
        const input = row.querySelector('input') as HTMLInputElement;
        if (input) input.focus();
      }
      setFocusLineKey(null);
    }, 50);
    return () => clearTimeout(timer);
  }, [focusLineKey, lines.length]);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (busy) return;
        const target = e.target as HTMLElement;
        if (target?.closest('.drawer-backdrop, .overlay')) return;
        e.preventDefault();
        const saveBtn = document.querySelector('[data-tour="doc-save"]') as HTMLButtonElement;
        if (saveBtn && !saveBtn.disabled) saveBtn.click();
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [busy]);
  const set = (k: string, v: unknown) => setF((p: any) => ({ ...p, [k]: v }));
  const { data: pendingRemissions } = useFetch<any[]>(type === 'invoice' && f.contact_id ? `/sales/remissions/pending?contact_id=${f.contact_id}` : null);
  const [showRemissions, setShowRemissions] = useState(false);
  const [checkedRemissions, setCheckedRemissions] = useState<number[]>([]);

  const relatedType = type === 'credit_note' || type === 'sales_debit_note' ? 'invoice' : type === 'debit_note' ? 'bill' : null;
  // La nota de débito puede afectar facturas ya cobradas
  const { data: relatedDocs } = useFetch<any[]>(
    relatedType && f.contact_id ? `${apiBase(relatedType)}?contact_id=${f.contact_id}${type === 'sales_debit_note' ? '' : '&status=open'}` : null);

  const fromDocLines = (d: any) =>
    d.lines.map((l: any) => newLine({
      item_id: l.item_id, category_id: l.category_id, description: l.description, quantity: l.quantity,
      price: l.price, discount_pct: l.discount_pct, tax_id: l.tax_id, tax_ids: taxIdsOf(l),
      remission_line_id: l.remission_line_id || null, project_line_key: l.project_line_key || null, in_purchase_unit: !!l.unit_factor,
    }));

  // Al elegir la factura afectada en una nota de crédito se cargan sus líneas (editables) para acreditarla completa
  // o solo una parte. Si cambia la factura afectada o se limpia, se actualizan las líneas para evitar mezclar
  // productos de diferentes facturas o clientes (prevención de errores humanos).
  const [prefilledFor, setPrefilledFor] = useState<number | null>(null);
  const linesAreBlank = lines.every((l) => !l.item_id && !l.description && !Number(l.price));
  useEffect(() => {
    if (id || type !== 'credit_note') return;

    if (!f.related_id) {
      if (prefilledFor) {
        setLines([newLine()]);
        setPrefilledFor(null);
      }
      return;
    }

    if (f.related_id === prefilledFor) return;

    // Solo cargamos si las líneas estaban en blanco o si ya habían sido precargadas de otra factura
    if (!linesAreBlank && prefilledFor === null) return;

    let live = true;
    api.get(`${apiBase('invoice')}/${f.related_id}`).then((d) => {
      if (!live || !d?.lines?.length) return;
      setLines(fromDocLines(d));
      setPrefilledFor(d.id);
    }).catch(() => { /* el usuario puede escribir las líneas a mano */ });
    return () => { live = false; };
  }, [f.related_id, id, type, prefilledFor, linesAreBlank]);

  // Cargar documento existente o documento de origen (conversión)
  useEffect(() => {
    const from = sp.get('from');
    if (id) {
      api.get(`${apiBase(type)}/${id}`).then((d) => {
        setF({ ...d, draft: d.status === 'draft' });
        if (type === 'invoice') setF((p: any) => ({ ...p, ...d, remission_ids: d.remission_ids || [], draft: d.status === 'draft' }));
        if (d.retentions?.length) setRets(d.retentions.map((r: any, i: number) => ({ key: i + 1, retention_id: r.retention_id, amount: String(r.amount), edited: true })));
        else if (d.itbis_withheld || d.isr_withheld) setLegacyWithholding(true);
        setLines(fromDocLines(d));
        const selectedContact = d.contact_id ? api.get<any>(`/contacts/${d.contact_id}`).catch(() => null) : Promise.resolve(null);
        const selectedItems = [...new Set<number>((d.lines || []).map((line: any) => Number(line.item_id)).filter(Boolean))].map((itemId) => api.get<any>(`/items/${itemId}`).catch(() => null));
        Promise.all([selectedContact, ...selectedItems]).then(([contactRow, ...itemRows]) => {
          if (contactRow) setContacts((old) => [...(old || []).filter((row) => row.id !== contactRow.id), contactRow]);
          const found = itemRows.filter(Boolean);
          if (found.length) setItems((old) => [...(old || []).filter((row) => !found.some((item: any) => item.id === row.id)), ...found]);
        });
        setReady(true);
      }).catch((e) => setError(e.message));
    } else if (from) {
      const [srcType, srcId] = from.split(':');
      api.get(`${apiBase(srcType)}/${srcId}`).then((d) => {
        setF((p: any) => ({
          ...p, contact_id: d.contact_id, notes: d.notes, terms: d.terms, seller: d.seller,
          ...(type === 'credit_note' || type === 'debit_note' || type === 'sales_debit_note' ? { related_id: d.id } : { source_id: d.id }),
          ...(type === 'invoice' && srcType === 'remission' ? { remission_ids: [d.id] } : {}),
        }));
        // La nota de débito es un cargo nuevo (intereses, ajuste de precio): no copia las líneas
        if (type !== 'sales_debit_note') setLines(fromDocLines(srcType === 'remission' && type === 'invoice'
          ? { ...d, lines: d.lines.map((l: any) => ({ ...l, remission_line_id: l.id })) }
          : d));
        const selectedContact = d.contact_id ? api.get<any>(`/contacts/${d.contact_id}`).catch(() => null) : Promise.resolve(null);
        const selectedItems = [...new Set<number>((d.lines || []).map((line: any) => Number(line.item_id)).filter(Boolean))].map((itemId) => api.get<any>(`/items/${itemId}`).catch(() => null));
        Promise.all([selectedContact, ...selectedItems]).then(([contactRow, ...itemRows]) => {
          if (contactRow) setContacts((old) => [...(old || []).filter((row) => row.id !== contactRow.id), contactRow]);
          const found = itemRows.filter(Boolean);
          if (found.length) setItems((old) => [...(old || []).filter((row) => !found.some((item: any) => item.id === row.id)), ...found]);
        });
        setReady(true);
      }).catch((e) => setError(e.message));
    }
    const c = sp.get('contact');
    if (c) set('contact_id', Number(c));
    // Precarga de líneas desde el asistente de reorden u otros flujos
    const stateLines = (loc.state as any)?.prefillLines;
    if (stateLines && Array.isArray(stateLines) && stateLines.length > 0 && !id && !from) {
      setLines(stateLines.map((l: any) => newLine(l)));
      if ((loc.state as any)?.contact_id) {
        setF((p: any) => ({ ...p, contact_id: (loc.state as any).contact_id }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, type]);

  const docTemplates = useMemo(() => (templates || []).filter((t) => t.doc_type === type && t.active), [templates, type]);
  const contact = contacts?.find((c) => c.id === f.contact_id);
  const fiscalTemplate = templates?.find((t) => t.id === f.template_id);
  const needsFiscalBuyer = type === 'invoice' && ((requiresFiscalBuyer(fiscalTemplate) && !isValidFiscalBuyer(contact)) || fiscalBuyerError);
  useEffect(() => { setFiscalBuyerError(false); }, [f.contact_id, f.template_id]);
  const openContact = async (focusField?: 'identification') => {
    if (!can('contacts', 'write') || !f.contact_id || loadingContact) return;
    setContactFocusField(focusField);
    setLoadingContact(true);
    try { setEditingContact(await api.get(`/contacts/${f.contact_id}`)); }
    catch (err: any) { toast(err.message, 'error'); }
    finally { setLoadingContact(false); }
  };
  const addSelectedRemissions = () => {
    const selected = (pendingRemissions || []).filter((r) => checkedRemissions.includes(r.id));
    if (!selected.length) return;
    const sourceIds = new Set(lines.map((l) => l.remission_line_id).filter(Boolean));
    const additions = selected.flatMap((r) => r.lines.filter((l: any) => !sourceIds.has(l.id)).map((l: any) => newLine({
      item_id: l.item_id, description: l.description || l.item_name || '', quantity: l.quantity, price: l.price,
      discount_pct: l.discount_pct, tax_id: l.tax_id, tax_ids: taxIdsOf(l), remission_line_id: l.id,
    })));
    setLines((current) => [...current.filter((l) => l.item_id || l.category_id || l.description), ...additions]);
    setF((p: any) => ({ ...p, remission_ids: [...new Set([...(p.remission_ids || []), ...selected.map((r) => r.id)])] }));
    setCheckedRemissions([]); setShowRemissions(false);
  };

  // Al elegir cliente: plazo de pago y comprobante sugerido (B01 si tiene RNC, B02 si no)
  const onContact = (c: any) => {
    if (!c) {
      if (type === 'credit_note' && !id) {
        setLines([newLine()]);
        setPrefilledFor(null);
      }
      return setF((p: any) => ({ ...p, contact_id: null, related_id: null }));
    }
    const isDifferentContact = f.contact_id !== c.id;
    const next: any = { contact_id: c.id };
    if (!id && usesPriceList) {
      const defaultListId = (priceLists?.find((l) => l.is_default) || priceLists?.[0])?.id;
      next.price_list_id = c.price_list_id || defaultListId;
    }
    if (!id) {
      next.due_date = addDays(f.date, c.payment_term_days || 0);
      if (type === 'invoice') {
        const pref = c.default_template_id
          || docTemplates.find((t) => t.prefix === (c.id_type === 'RNC' && c.identification ? 'B01' : 'B02'))?.id;
        if (pref) next.template_id = pref;
        next.payment_method = c.payment_term_days ? 'credit' : f.payment_method;
      }
    }
    // Si cambia el cliente en una nota de crédito, se limpian las líneas y se reinicia prefilledFor
    // para evitar que se queden fijados los ítems del cliente anterior (prevención de errores humanos)
    if (isDifferentContact && type === 'credit_note' && !id) {
      setLines([newLine()]);
      setPrefilledFor(null);
    }
    setF((p: any) => ({ ...p, ...next, related_id: isDifferentContact ? null : p.related_id }));
  };

  // Al convertir (cotización → factura) o llegar con ?contact=, sugerir comprobante y vencimiento una sola vez
  const suggested = useRef(false);
  useEffect(() => {
    if (suggested.current || id || !f.contact_id || !contacts || !docTemplates.length) return;
    const c = contacts.find((x) => x.id === f.contact_id);
    if (c) { suggested.current = true; onContact(c); }
  }, [f.contact_id, contacts, docTemplates]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (docTemplates.length && type !== 'bill') {
      const def = (docTemplates.find((t) => t.is_default) || docTemplates[0]).id;
      setF((p: any) => (p.template_id ? p : { ...p, template_id: def }));
    }
  }, [docTemplates]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (warehouses?.length) setF((p: any) => (p.warehouse_id ? p : { ...p, warehouse_id: (warehouses.find((w) => w.is_default) || warehouses[0]).id }));
  }, [warehouses]);
  useEffect(() => {
    if (priceLists?.length && usesPriceList) setF((p: any) => (p.price_list_id ? p : { ...p, price_list_id: (priceLists.find((l) => l.is_default) || priceLists[0]).id }));
  }, [priceLists]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!cashAccount && accounts?.length) setCashAccount((accounts.find((a) => a.type === 'cash') || accounts[0]).id);
  }, [accounts]); // eslint-disable-line react-hooks/exhaustive-deps

  // Precios efectivos de la lista seleccionada
  const { data: listPrices } = useFetch<any>(usesPriceList && f.price_list_id ? `/price-lists/${f.price_list_id}/prices` : null);
  const priceFor = (it: any, qty = 1) => {
    if (!isSales) return it.cost;
    const p = listPrices?.prices?.find((x: any) => x.item_id === it.id);
    const base = p ? p.price : it.price;
    // Evaluar escalas de precio al por mayor por cantidad
    if (it.price_tiers && it.price_tiers.length && qty > 0) {
      const sorted = [...it.price_tiers].sort((a: any, b: any) => b.min_quantity - a.min_quantity);
      const match = sorted.find((t: any) => qty >= t.min_quantity && (!t.max_quantity || qty <= t.max_quantity));
      if (match) return match.price;
    }
    return base;
  };
  const applyPriceList = () => {
    if (!listPrices || !items) return;
    setLines((ls) => ls.map((l) => {
      const it = items.find((i) => i.id === l.item_id);
      return it ? { ...l, price: priceFor(it, l.quantity || 1) } : l;
    }));
  };
  useEffect(() => { if (listPrices && !id) applyPriceList(); }, [listPrices]); // eslint-disable-line react-hooks/exhaustive-deps
  const sellable = useMemo(() => (items || []).filter((i) => !i.has_variants && (isSales || i.type !== 'kit') && i.active), [items, isSales]);

  const [isCompact, setIsCompact] = useState(typeof window !== 'undefined' ? window.innerWidth <= 1120 : false);
  useEffect(() => {
    const onResize = () => setIsCompact(window.innerWidth <= 1120);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const updLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => {
    if (l.key !== key) return l;
    const updated = { ...l, ...patch };
    // Si cambió la cantidad y tiene un item_id seleccionado, verificar si cambia a precio mayorista
    if ('quantity' in patch && updated.item_id && isSales) {
      const it = items?.find((i) => i.id === updated.item_id);
      if (it && it.price_tiers && it.price_tiers.length && !('price' in patch)) {
        updated.price = priceFor(it, Number(patch.quantity) || 0);
      }
    }
    return updated;
  }));
  const pickItem = (key: number, it: any) => {
    if (!it) return updLine(key, { item_id: null });
    const currentLine = lines.find((l) => l.key === key);
    const qty = currentLine?.quantity || 1;
    updLine(key, {
      item_id: it.id, category_id: null, description: it.description || it.name,
      price: priceFor(it, qty), tax_id: it.tax_id, tax_ids: taxIdsOf(it),
    });
  };

  const totals = calcTotals(lines, taxes || []);
  const usesRetentions = type === 'invoice' || type === 'bill' || type === 'minor_expense';
  const retBase = (r: any) => (r?.type === 'ITBIS' ? totals.itbis : totals.subtotal - totals.discount);
  const retAmount = (x: { retention_id: number | null; amount: string; edited: boolean }) => {
    const r = retentionCatalog?.find((c) => c.id === x.retention_id);
    if (!r) return 0;
    return x.edited ? Number(x.amount) || 0 : round2((retBase(r) * r.percentage) / 100);
  };
  const withheld = legacyWithholding
    ? round2((Number(f.itbis_withheld) || 0) + (Number(f.isr_withheld) || 0))
    : round2(rets.reduce((s, x) => s + retAmount(x), 0));
  const payable = round2(totals.total - withheld);
  const canPay = !id && (type === 'invoice' || type === 'bill');
  const applyGlobalDiscount = () => {
    const v = Math.min(100, Math.max(0, Number(globalDisc) || 0));
    setLines((ls) => ls.map((l) => ({ ...l, discount_pct: v })));
  };

  useEffect(() => {
    if (id || !ready) return;
    const hasContent = f.contact_id || lines.some((l) => l.item_id || l.description || (Number(l.price) || 0) > 0);
    if (!hasContent) return;

    const timer = setTimeout(() => {
      try {
        const draftObj = {
          timestamp: Date.now(),
          contactName: contact?.name || null,
          total: totals.total,
          f,
          lines,
          globalDisc,
          pay,
        };
        localStorage.setItem(`devs_erp_draft_${type}`, JSON.stringify(draftObj));
        const d = new Date();
        setLastAutoSaved(d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      } catch {}
    }, 1500);

    return () => clearTimeout(timer);
  }, [f, lines, globalDisc, pay, id, ready, type, contact, totals.total]);

  const restoreDraft = () => {
    if (!draftAvailable) return;
    const { f: df, lines: dl, globalDisc: dgd, pay: dp } = draftAvailable.data;
    if (df) setF(df);
    if (dl && Array.isArray(dl) && dl.length > 0) setLines(dl);
    if (dgd !== undefined) setGlobalDisc(dgd);
    if (dp) setPay(dp);
    setDraftAvailable(null);
    toast('Borrador restaurado con éxito.', 'ok');
  };

  const discardDraft = () => {
    try {
      localStorage.removeItem(`devs_erp_draft_${type}`);
    } catch {}
    setDraftAvailable(null);
    toast('Borrador descartado.', 'ok');
  };

  // El error se muestra arriba del formulario; el botón de guardar está abajo, así que además se avisa con un mensaje y se lleva la vista hasta el error.
  const errorRef = useRef<HTMLDivElement>(null);
  const fail = (message: string) => {
    setError(message);
    toast(message, 'error');
    setTimeout(() => errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
  };
  const submit = async (e: FormEvent, draft = false) => {
    e.preventDefault();
    if (!draft && needsFiscalBuyer) return;
    setError('');
    if (!f.contact_id && !isMinor) return fail(`Selecciona un ${isSales ? 'cliente' : 'proveedor'}.`);
    if (isMinor && !cashAccount) return fail('Selecciona la cuenta de donde sale el gasto.');
    const valid = lines.filter((l) => l.item_id || l.category_id || l.description);
    if (!valid.length) return fail('Agrega al menos un ítem.');
    if (!isSales && valid.some((l) => !l.item_id && !l.category_id)) return fail('Cada línea debe tener un producto o una categoría de gasto.');
    if (relatedType && !f.related_id) return fail(`Selecciona el documento que afecta esta ${label.one.toLowerCase()}.`);

    const requestedPayment = canPay && pay.on ? Number(pay.amount) || payable : 0;
    const issuingOnCredit = type === 'invoice' && (!id || f.payment_method === 'credit') && requestedPayment < payable - 0.005;
    let overrideCredit = false;
    if (!draft && isSales && issuingOnCredit && creditStatus?.is_blocked) {
      overrideCredit = await confirm(`Restricción de crédito del cliente:\n\n${creditStatus.block_reason}\n\n¿Confirmas solicitar una excepción de crédito? Solo un administrador puede autorizarla.`);
      if (!overrideCredit) return;
    }

    setBusy(true);
    try {
      const paidNow = canPay && pay.on ? Number(pay.amount) || payable : 0;
      const body = {
        ...f, draft, lines: valid.map(({ key, ...l }) => ({ ...l, in_purchase_unit: !isSales && l.in_purchase_unit && Number((items || []).find((i) => i.id === l.item_id)?.purchase_factor) > 0 ? true : undefined })),
        ...(type === 'invoice' ? { remission_ids: f.remission_ids || [] } : {}),
        ...(isMinor ? { account_id: cashAccount, method: pay.method } : {}),
        ...(usesRetentions && !legacyWithholding
          ? { retentions: rets.filter((x) => x.retention_id).map((x) => ({ retention_id: x.retention_id, amount: x.edited ? Number(x.amount) || 0 : undefined })) }
          : {}),
        payment_method: type === 'invoice' && !id ? (paidNow >= payable - 0.005 ? 'cash' : 'credit') : f.payment_method,
        ...(overrideCredit ? { override_credit: true } : {}),
      };
      const saved = id ? await api.put(`${apiBase(type)}/${id}`, body) : await api.post(apiBase(type), body, { idempotencyKey: idempotencyKey.current });
      // Pago recibido / realizado junto con el documento
      if (canPay && pay.on && !draft && cashAccount && saved.balance > 0) {
        const amount = Math.min(Number(pay.amount) || saved.balance, saved.balance);
        try {
          await api.post(`/payments/${isSales ? 'in' : 'out'}`, {
            contact_id: saved.contact_id, account_id: cashAccount, date: pay.date, method: pay.method,
            allocations: [{ doc_id: saved.id, amount }],
          }, { idempotencyKey: paymentIdempotencyKey.current });
        } catch (pe: any) { toast(`El documento se guardó, pero el pago no: ${pe.message}`, 'error'); }
      }
      try { localStorage.removeItem(`devs_erp_draft_${type}`); } catch {}
      toast(`${label.one} ${id ? 'actualizada' : 'guardada'}${saved.number ? ` · ${saved.number}` : ''}`);
      nav(`${label.path}/${saved.id}`);
    } catch (err: any) {
      if (err.code === 'fiscal_buyer_required') setFiscalBuyerError(true);
      fail(err.message);
    } finally { setBusy(false); }
  };

  if (!ready || !contacts || !items || !taxes) return error ? <ErrorBox error={error} /> : <Loading />;
  const selTemplate = docTemplates.find((t) => t.id === f.template_id);

  return (
    <form onSubmit={(e) => submit(e)}>
      <PageHeader title={`${id ? 'Editar' : 'Nueva'} ${label.one.toLowerCase()}`}
        sub={f.number ? `Número ${f.number}` : selTemplate ? `Se asignará el siguiente número de "${selTemplate.name}"` : undefined} />
      {isSimple && selTemplate && !selTemplate.is_fiscal && type === 'invoice' && <div className="badge gray" style={{ marginBottom: 12 }}>Documento interno · no es comprobante fiscal</div>}

      {draftAvailable && !id && (
        <div style={{
          background: 'var(--amber-bg)',
          border: '1px solid var(--amber)',
          borderRadius: 14,
          padding: '14px 18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 18,
          flexWrap: 'wrap',
          gap: 12,
          boxShadow: '0 2px 6px var(--surface-2)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--amber)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--amber)' }}>
              <Sparkles size={18} />
            </div>
            <div>
              <strong style={{ color: 'var(--amber)', fontSize: 14, display: 'block' }}>
                Borrador sin guardar recuperado
              </strong>
              <span style={{ fontSize: 13, color: 'var(--amber)' }}>
                Guardado el {new Date(draftAvailable.timestamp).toLocaleDateString()} a las {new Date(draftAvailable.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                {draftAvailable.contactName ? ` · Contacto: ${draftAvailable.contactName}` : ''}
                {draftAvailable.total > 0 ? ` · Total: RD$ ${draftAvailable.total.toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ''}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={restoreDraft}
              className="btn primary"
              style={{ background: 'var(--amber)', borderColor: 'var(--amber)', padding: '6px 14px', fontSize: 13, fontWeight: 700 }}
            >
              Restaurar Borrador
            </button>
            <button
              type="button"
              onClick={discardDraft}
              className="btn secondary"
              style={{ padding: '6px 12px', fontSize: 13 }}
            >
              Descartar
            </button>
          </div>
        </div>
      )}

      {error && <div ref={errorRef} className="alert error" role="alert" style={{ marginBottom: 16 }}>{error}</div>}

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div className="grid g4" data-tour="doc-contact">
          {!isMinor && (
            <Field label={isSales ? 'Cliente *' : 'Proveedor *'} className="span2">
              <Combo items={contacts} value={f.contact_id} onChange={(c) => { if (c) setContacts((old) => [...(old || []).filter((x) => x.id !== c.id), c]); onContact(c); }} label={(c) => c.name} search={searchContacts}
                meta={(c) => (c.identification ? `${c.id_type} ${c.identification}` : '')}
                placeholder={`Buscar ${isSales ? 'cliente' : 'proveedor'}…`}
                onCreate={(t) => quickCreateContact(t)}
                onCreateDetail={(t) => setContactDrawer(t)} />
              {isSales && contact && <div className="client-summary">
                {isValidFiscalBuyer(contact)
                  ? <span>{contact.id_type === 'RNC' ? 'RNC' : 'Cédula'} {formatFiscalIdentification(contact.identification)}{contact.phone ? ` · Tel. ${contact.phone}` : ''}</span>
                  : can('contacts', 'write')
                    ? <button type="button" className="badge warning" disabled={loadingContact} onClick={() => openContact('identification')}>Sin RNC · Completar</button>
                    : <span className="badge warning">Sin RNC</span>}
                {can('contacts', 'write') && <button type="button" className="btn ghost sm" aria-label="Editar datos del cliente" disabled={loadingContact} onClick={() => openContact()}><Pencil size={14} aria-hidden="true" />Editar</button>}
              </div>}
              {needsFiscalBuyer && <div className="alert warning" role="alert">
                <span>Este comprobante requiere un cliente con RNC o cédula.</span>
                {can('contacts', 'write') && <button type="button" className="btn sm" disabled={!contact || loadingContact} onClick={() => openContact('identification')}>Completar datos del cliente</button>}
                {!can('contacts', 'write') && <span>Pide a un administrador que complete el RNC del cliente</span>}
              </div>}
            </Field>
          )}

          {isSales && creditStatus && (creditStatus.credit_limit > 0 || creditStatus.total_balance > 0 || creditStatus.overdue_count > 0) && (
            <div
              className="span4"
              style={{
                marginTop: 2,
                padding: '9px 14px',
                borderRadius: 8,
                fontSize: 12.5,
                border: creditStatus.is_blocked ? '1px solid var(--red)' : creditStatus.is_overdue ? '1px solid var(--amber)' : '1px solid var(--blue-border)',
                background: creditStatus.is_blocked ? 'var(--red-bg)' : creditStatus.is_overdue ? 'var(--surface)BEB' : 'var(--blue-bg)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                {creditStatus.is_blocked ? (
                  <span style={{ color: 'var(--red)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    Bloqueado para crédito:
                  </span>
                ) : creditStatus.is_overdue ? (
                  <span style={{ color: 'var(--amber)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    Alerta de mora:
                  </span>
                ) : (
                  <span style={{ color: 'var(--blue)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    Control de Crédito:
                  </span>
                )}
                <span style={{ color: creditStatus.is_blocked ? 'var(--red)' : 'var(--ink-2)' }}>
                  {creditStatus.block_reason || (creditStatus.credit_limit > 0
                    ? `Límite: ${money(creditStatus.credit_limit)} · Deuda: ${money(creditStatus.total_balance)} · Disponible: ${money(creditStatus.available_credit)}`
                    : `Deuda pendiente acumulada: ${money(creditStatus.total_balance)}`)}
                </span>
              </div>

              {creditStatus.overdue_count > 0 && (
                <span className="badge-tag" style={{ background: 'var(--red-bg)', color: 'var(--red)', fontSize: 11, padding: '2px 8px', borderRadius: 6, fontWeight: 600 }}>
                  {creditStatus.overdue_count} factura(s) vencida(s) · {creditStatus.oldest_overdue_days}d de atraso
                </span>
              )}
            </div>
          )}
          {type === 'invoice' && f.contact_id && (pendingRemissions?.length || f.remissions?.length) ? (
            <div className="span2">
              {f.remissions?.length > 0 && <div className="muted small" style={{ marginBottom: 6 }}>Conduces asociados: {f.remissions.map((r: any) => r.number).join(', ')}</div>}
              {!!pendingRemissions?.length && <button type="button" className="btn small" onClick={() => setShowRemissions((v) => !v)}>
                Asociar conduces pendientes ({pendingRemissions.length} disponibles)
              </button>}
              {showRemissions && !!pendingRemissions?.length && <div className="stack" style={{ marginTop: 8 }}>
                {pendingRemissions.map((r) => <label key={r.id} className="row small" style={{ gap: 8 }}>
                  <input type="checkbox" checked={checkedRemissions.includes(r.id)} onChange={(e) => setCheckedRemissions((v) => e.target.checked ? [...v, r.id] : v.filter((id) => id !== r.id))} />
                  <span>{r.number} · {r.date} · {money(r.total)} ({r.lines.length} líneas)</span>
                </label>)}
                <button type="button" className="btn primary" disabled={!checkedRemissions.length} onClick={addSelectedRemissions}>Cargar líneas en la factura</button>
              </div>}
            </div>
          ) : null}
          {isMinor && (
            <>
              <Field label="Cuenta bancaria *">
                <select className="input" value={cashAccount || ''} onChange={(e) => setCashAccount(Number(e.target.value))}>
                  {(accounts || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </Field>
              <Field label="Método de pago">
                <select className="input" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                  {Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
            </>
          )}
          {type !== 'bill' && type !== 'debit_note' && type !== 'purchase_order' && (
            <Field label="Numeración" hint={selTemplate?.is_fiscal ? `NCF válido hasta ${selTemplate.valid_until || '—'}` : undefined}>
              <select className="input" data-tour="doc-ncf" value={f.template_id || ''} disabled={!!f.number} onChange={(e) => set('template_id', Number(e.target.value))}>
                {docTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
          )}
          {(type === 'bill' || type === 'debit_note') && (
            <Field label="NCF del proveedor" hint="Ej. B0100000001">
              <input className="input" value={f.ncf || ''} maxLength={13} onChange={(e) => set('ncf', e.target.value.toUpperCase())} />
            </Field>
          )}
          <Field label="Fecha">
            <input className="input" type="date" value={f.date} onChange={(e) => {
              const date = e.target.value;
              setF((p: any) => ({ ...p, date, due_date: contact && !id ? addDays(date, contact.payment_term_days || 0) : p.due_date }));
            }} />
          </Field>
          {type !== 'credit_note' && type !== 'debit_note' && !isMinor && !isSimple && (
            <Field label={type === 'quote' ? 'Válida hasta' : 'Vencimiento'}>
              <input className="input" type="date" value={f.due_date || ''} onChange={(e) => set('due_date', e.target.value)} />
            </Field>
          )}
          {relatedType && (
            <Field label={type === 'debit_note' ? 'Factura de proveedor afectada *' : 'Factura afectada *'} className="span2">
              <select className="input" value={f.related_id || ''} onChange={(e) => set('related_id', Number(e.target.value) || null)}>
                <option value="">{f.contact_id ? 'Selecciona…' : 'Primero elige el contacto'}</option>
                {f.related_id && !(relatedDocs || []).some((d) => d.id === f.related_id) && (
                  <option value={f.related_id}>{f.related_number || `#${f.related_id}`}</option>
                )}
                {(relatedDocs || []).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.ncf || d.number} · {fdate(d.date)} · {type === 'sales_debit_note' ? `total ${money(d.total)}` : `saldo ${money(d.balance)}`}
                  </option>
                ))}
              </select>
              {f.contact_id && relatedDocs && relatedDocs.length === 0 && (
                <div className="muted small" role="status">
                  {type === 'credit_note'
                    ? 'Este cliente no tiene facturas con saldo pendiente. Si la factura ya fue cobrada, usa «Devolución» desde la propia factura.'
                    : type === 'debit_note' ? 'Este proveedor no tiene facturas con saldo pendiente.' : 'Este cliente no tiene facturas emitidas.'}
                </div>
              )}
              {type === 'sales_debit_note' && f.related_id && (
                <div className="muted small" role="status">
                  La nota de débito agrega un cargo a esta factura: escribe las líneas del cargo (intereses, ajuste de precio, flete).
                </div>
              )}
              {type === 'credit_note' && f.related_id && prefilledFor === f.related_id && (
                <div className="muted small" role="status">
                  Se cargaron las líneas de la factura. Ajusta las cantidades o elimina líneas para acreditar solo una parte.
                </div>
              )}
            </Field>
          )}
          {type === 'invoice' && (
            <Field label="Tipo de ingreso (607)" className="span2">
              <select className="input" value={f.income_type} onChange={(e) => set('income_type', e.target.value)}>
                {orderedEntries(INCOME_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
          )}
          {(type === 'bill' || isMinor) && (
            <Field label="Tipo de gasto (606)" className="span2">
              <select className="input" value={f.expense_type} onChange={(e) => set('expense_type', e.target.value)}>
                {orderedEntries(EXPENSE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
          )}
          {!isSimple && isSales && <Field label="Vendedor"><input className="input" value={f.seller || ''} onChange={(e) => set('seller', e.target.value)} /></Field>}
          {!isSimple && usesStock && (warehouses?.length || 0) > 1 && (
            <Field label="Almacén">
              <select className="input" value={f.warehouse_id || ''} onChange={(e) => set('warehouse_id', Number(e.target.value))}>
                {(warehouses || []).filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
          )}
          {!isSimple && usesPriceList && (priceLists?.length || 0) > 1 && (
            <Field label="Lista de precios">
              <select className="input" value={f.price_list_id || ''} onChange={(e) => set('price_list_id', Number(e.target.value))}>
                {(priceLists || []).filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
          )}
          {!isSimple && (costCenters?.length || 0) > 0 && (
            <Field label="Centro de costo">
              <select className="input" value={f.cost_center_id || ''} onChange={(e) => set('cost_center_id', Number(e.target.value) || null)}>
                <option value="">Ninguno</option>
                {(costCenters || []).filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.code ? `${c.code} · ` : ''}{c.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        {isSimple && <MoreOptions defaultOpen={!!id && !!(f.seller || f.warehouse_id || f.price_list_id || f.cost_center_id || f.due_date || f.terms || f.footer || f.notes)}>
          <div className="grid g4" style={{ marginTop: 12 }}>
            {type !== 'credit_note' && type !== 'debit_note' && !isMinor && <Field label={type === 'quote' ? 'Válida hasta' : 'Vencimiento'}><input className="input" type="date" value={f.due_date || ''} onChange={(e) => set('due_date', e.target.value)} /></Field>}
            {isSales && <Field label="Vendedor"><input className="input" value={f.seller || ''} onChange={(e) => set('seller', e.target.value)} /></Field>}
            {usesStock && (warehouses?.length || 0) > 1 && <Field label="Almacén"><select className="input" value={f.warehouse_id || ''} onChange={(e) => set('warehouse_id', Number(e.target.value))}>{(warehouses || []).filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>}
            {usesPriceList && (priceLists?.length || 0) > 1 && <Field label="Lista de precios"><select className="input" value={f.price_list_id || ''} onChange={(e) => set('price_list_id', Number(e.target.value))}>{(priceLists || []).filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>}
            {(costCenters?.length || 0) > 0 && <Field label="Centro de costo"><select className="input" value={f.cost_center_id || ''} onChange={(e) => set('cost_center_id', Number(e.target.value) || null)}><option value="">Ninguno</option>{(costCenters || []).filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.code ? `${c.code} · ` : ''}{c.name}</option>)}</select></Field>}
          </div>
        </MoreOptions>}
      </div>

      <div className="card" style={{ marginBottom: 16 }} data-tour="doc-lines">
        {usesPriceList && f.price_list_id && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 16px', background: 'var(--surface-2, var(--bg))', borderBottom: '1px solid var(--line, var(--line))', fontSize: 13 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span>Lista de Precios activa:</span>
              <strong style={{ color: 'var(--brand)' }}>{priceLists?.find((l) => l.id === f.price_list_id)?.name || 'General'}</strong>
              {contact?.price_list_id === f.price_list_id && (
                <span className="badge-tag" style={{ background: 'var(--green-bg)', color: 'var(--green)', fontSize: 11, padding: '1px 6px', borderRadius: 4 }}>
                  Asignada al cliente
                </span>
              )}
            </span>
            {(priceLists?.length || 0) > 1 && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                <span className="muted">Cambiar lista:</span>
                <select
                  className="input sm"
                  style={{ width: 'auto', minWidth: 150, padding: '3px 8px' }}
                  value={f.price_list_id || ''}
                  onChange={(e) => set('price_list_id', Number(e.target.value))}
                >
                  {(priceLists || []).filter((l) => l.active).map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        <div className="doc-lines-desktop">
          <div className="table-wrap">
            <table className="table doc-lines">
              <thead>
                <tr>
                  <th style={{ width: isCompact ? '28%' : '24%' }}>{isSales ? 'Producto / servicio' : 'Producto o categoría de gasto'}</th>
                  <th>{isCompact ? 'Descripción e impuesto' : 'Descripción'}</th>
                  <th className="num" style={{ width: 85 }}>Cantidad</th>
                  <th className="num" style={{ width: 110 }}>{isSales ? 'Precio' : 'Costo'}</th>
                  <th className="num" style={{ width: 75 }}>Desc. %</th>
                  {!isCompact && <th style={{ width: 130 }}>Impuesto</th>}
                  <th className="num" style={{ width: 115 }}>Total</th>
                  <th style={{ width: 36 }} />
                </tr>
              </thead>
              <tbody>
                {lines.map((l, idx) => {
                  const gross = l.quantity * l.price;
                  const sub = gross - (gross * (l.discount_pct || 0)) / 100;
                  return (
                    <tr key={l.key} data-line-key={l.key} className="doc-line-row-enter">
                      <td>
                        {!isSales && l.category_id ? (
                          <select className="input sm" aria-label={`Categoría de gasto, línea ${idx + 1}`} value={l.category_id} onChange={(e) => updLine(l.key, { category_id: Number(e.target.value) || null })}>
                            <option value="">— Producto —</option>
                            {(categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        ) : (
                          <Combo items={sellable} value={l.item_id} onChange={(it) => { if (it) setItems((old) => [...(old || []).filter((x) => x.id !== it.id), it]); pickItem(l.key, it); }} label={(i) => i.name} search={searchItems} ariaLabel={`Producto o servicio, línea ${idx + 1}`}
                            meta={(i) => [i.type === 'kit' ? 'Combo' : '', i.reference, money(priceFor(i)), i.type === 'product' && i.track_inventory ? `Disp. ${i.quantity}` : ''].filter(Boolean).join(' · ')}
                            placeholder="Buscar ítem…"
                            onCreate={(t) => quickCreateItem(l.key, t)}
                            onCreateDetail={(t) => setItemDrawer({ key: l.key, name: t })} />
                        )}
                        {!isSales && !l.item_id && !l.category_id && (
                          <select className="input sm" style={{ marginTop: 6 }} aria-label={`Categoría de gasto, línea ${idx + 1}`} value="" onChange={(e) => updLine(l.key, { category_id: Number(e.target.value) || null })}>
                            <option value="">o elige categoría de gasto…</option>
                            {(categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        )}
                        {!isSales && l.item_id && Number((items || []).find((i) => i.id === l.item_id)?.purchase_factor) > 0 && (() => { const it = (items || []).find((i) => i.id === l.item_id); return (
                          <label className="row small" style={{ marginTop: 6 }}><input type="checkbox" checked={!!l.in_purchase_unit} onChange={(e) => updLine(l.key, { in_purchase_unit: e.target.checked })} /> Cantidad y precio por {it.purchase_unit} (1 {it.purchase_unit} = {it.purchase_factor} {String(it.unit || '').toLowerCase()})</label>); })()}
                        {projectLines && projectLines.lines.length > 0 && (
                          <select className="input sm" style={{ marginTop: 6 }} aria-label={`Partida del proyecto, línea ${idx + 1}`} value={l.project_line_key || ''} onChange={(e) => updLine(l.key, { project_line_key: e.target.value || null })}>
                            <option value="">Sin partida ({projectLines.project.code})</option>
                            {projectLines.lines.map((x) => <option key={x.line_key} value={x.line_key}>{x.code} · {x.description}</option>)}
                          </select>
                        )}
                      </td>
                      <td>
                        <input className="input sm" value={l.description} placeholder="Descripción" aria-label={`Descripción, línea ${idx + 1}`} onChange={(e) => updLine(l.key, { description: e.target.value })} />
                        {isCompact && (
                          <div style={{ marginTop: 6 }}>
                            <TaxPicker small taxes={taxes} value={l.tax_ids || []} onChange={(ids) => updLine(l.key, { tax_ids: ids, tax_id: ids[0] || null })} />
                          </div>
                        )}
                      </td>
                      <td><input className="input sm num" type="number" step="any" min={0} aria-label={`Cantidad, línea ${idx + 1}`} value={l.quantity} onChange={(e) => updLine(l.key, { quantity: Number(e.target.value) })} /></td>
                      <td>
                        <input className="input sm num" type="number" step="any" min={0} aria-label={`Precio, línea ${idx + 1}`} value={l.price} onChange={(e) => updLine(l.key, { price: Number(e.target.value) })} />
                        {(() => {
                          const it = items?.find((i) => i.id === l.item_id);
                          const matchingTier = it?.price_tiers?.slice().sort((a: any, b: any) => b.min_quantity - a.min_quantity).find((t: any) => (l.quantity || 0) >= t.min_quantity && (!t.max_quantity || (l.quantity || 0) <= t.max_quantity));
                          if (matchingTier && isSales) {
                            return (
                              <div className="badge-pop-in" style={{ fontSize: 10, color: 'var(--green)', fontWeight: 600, marginTop: 2, whiteSpace: 'nowrap' }}>
                                Mayorista ({matchingTier.min_quantity}{matchingTier.max_quantity ? `–${matchingTier.max_quantity}` : '+'})
                              </div>
                            );
                          }
                          return null;
                        })()}
                      </td>
                      <td><input className="input sm num" type="number" step="any" min={0} max={100} aria-label={`Descuento %, línea ${idx + 1}`} value={l.discount_pct} onChange={(e) => updLine(l.key, { discount_pct: Number(e.target.value) })} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); addNewLine(); } }} /></td>
                      {!isCompact && (
                        <td>
                          <TaxPicker small taxes={taxes} value={l.tax_ids || []} onChange={(ids) => updLine(l.key, { tax_ids: ids, tax_id: ids[0] || null })} />
                        </td>
                      )}
                      <td className="num mono"><AnimatedMoney value={sub} /></td>
                      <td>
                        <button type="button" className="btn ghost icon sm" aria-label="Quitar línea" disabled={lines.length === 1}
                          onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={15} /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="doc-lines-mobile">
          {lines.map((l, idx) => {
            const gross = l.quantity * l.price;
            const sub = gross - (gross * (l.discount_pct || 0)) / 100;
            return (
              <div key={l.key} className="doc-line-card">
                <div className="doc-line-card-head">
                  <span className="badge gray" style={{ fontSize: 11 }}>#{idx + 1}</span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    {!isSales && l.category_id ? (
                      <select className="input sm" aria-label={`Categoría de gasto, línea ${idx + 1}`} value={l.category_id} onChange={(e) => updLine(l.key, { category_id: Number(e.target.value) || null })}>
                        <option value="">— Producto —</option>
                        {(categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    ) : (
                      <Combo items={sellable} value={l.item_id} onChange={(it) => { if (it) setItems((old) => [...(old || []).filter((x) => x.id !== it.id), it]); pickItem(l.key, it); }} label={(i) => i.name} search={searchItems} ariaLabel={`Producto o servicio, línea ${idx + 1}`}
                        meta={(i) => [i.reference, money(priceFor(i))].filter(Boolean).join(' · ')}
                        placeholder="Buscar ítem…"
                        onCreate={(t) => quickCreateItem(l.key, t)}
                        onCreateDetail={(t) => setItemDrawer({ key: l.key, name: t })} />
                    )}
                    {!isSales && !l.item_id && !l.category_id && (
                      <select className="input sm" style={{ marginTop: 6 }} aria-label={`Categoría de gasto, línea ${idx + 1}`} value="" onChange={(e) => updLine(l.key, { category_id: Number(e.target.value) || null })}>
                        <option value="">o elige categoría de gasto…</option>
                        {(categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    )}
                    {!isSales && l.item_id && Number((items || []).find((i) => i.id === l.item_id)?.purchase_factor) > 0 && (() => { const it = (items || []).find((i) => i.id === l.item_id); return (
                          <label className="row small" style={{ marginTop: 6 }}><input type="checkbox" checked={!!l.in_purchase_unit} onChange={(e) => updLine(l.key, { in_purchase_unit: e.target.checked })} /> Cantidad y precio por {it.purchase_unit} (1 {it.purchase_unit} = {it.purchase_factor} {String(it.unit || '').toLowerCase()})</label>); })()}
                        {projectLines && projectLines.lines.length > 0 && (
                      <select className="input sm" style={{ marginTop: 6 }} aria-label={`Partida del proyecto, línea ${idx + 1}`} value={l.project_line_key || ''} onChange={(e) => updLine(l.key, { project_line_key: e.target.value || null })}>
                        <option value="">Sin partida ({projectLines.project.code})</option>
                        {projectLines.lines.map((x) => <option key={x.line_key} value={x.line_key}>{x.code} · {x.description}</option>)}
                      </select>
                    )}
                  </div>
                  <button type="button" className="btn ghost icon sm" aria-label="Quitar línea" disabled={lines.length === 1}
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={16} /></button>
                </div>
                <input className="input sm" value={l.description} placeholder="Descripción de la línea" aria-label={`Descripción, línea ${idx + 1}`} onChange={(e) => updLine(l.key, { description: e.target.value })} />
                <div className="doc-line-card-grid">
                  <label>
                    <span>Cantidad</span>
                    <input className="input sm num" type="number" step="any" min={0} aria-label={`Cantidad, línea ${idx + 1}`} value={l.quantity} onChange={(e) => updLine(l.key, { quantity: Number(e.target.value) })} />
                  </label>
                  <label>
                    <span>{isSales ? 'Precio' : 'Costo'}</span>
                    <input className="input sm num" type="number" step="any" min={0} aria-label={`Precio, línea ${idx + 1}`} value={l.price} onChange={(e) => updLine(l.key, { price: Number(e.target.value) })} />
                  </label>
                  <label>
                    <span>Desc. %</span>
                    <input className="input sm num" type="number" step="any" min={0} max={100} aria-label={`Descuento %, línea ${idx + 1}`} value={l.discount_pct} onChange={(e) => updLine(l.key, { discount_pct: Number(e.target.value) })} />
                  </label>
                </div>
                <div className="doc-line-card-foot">
                  <TaxPicker small taxes={taxes} value={l.tax_ids || []} onChange={(ids) => updLine(l.key, { tax_ids: ids, tax_id: ids[0] || null })} />
                  <div className="num" style={{ fontSize: 14 }}><b>Total:</b> <span className="mono"><AnimatedMoney value={sub} /></span></div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="row wrap" style={{ padding: 14, justifyContent: 'space-between' }}>
          <button type="button" className="btn sm" onClick={() => setLines((ls) => [...ls, newLine()])}><Plus size={15} /> Agregar línea</button>
          {!isSimple && <div className="row" style={{ gap: 6 }}>
            <span className="small muted">Aplicar descuento a todas las líneas</span>
            <input className="input sm num" style={{ width: 80 }} type="number" min={0} max={100} placeholder="%" aria-label="Descuento global en porcentaje" value={globalDisc} onChange={(e) => setGlobalDisc(e.target.value)} />
            <button type="button" className="btn sm" onClick={applyGlobalDiscount}>Aplicar</button>
          </div>}
        </div>
      </div>

      <div className={`grid g2 ${isSimple ? 'doc-notes-simple' : ''}`} style={{ marginBottom: 16, alignItems: 'start' }}>
        <div className={`card card-pad stack ${isSimple ? 'doc-notes-options-source' : ''}`}>
          {!isSimple && <Field label={isSales ? 'Notas (visibles en el documento)' : 'Notas'}>
            <textarea className="input" value={f.notes || ''} onChange={(e) => set('notes', e.target.value)} />
          </Field>}
          {!isSimple && isSales && (
            <Field label="Términos y condiciones">
              <textarea className="input" value={f.terms || ''} onChange={(e) => set('terms', e.target.value)} />
            </Field>
          )}
          {!isSimple && isSales && (
            <Field label="Pie de factura" hint="Ej. cuentas bancarias para depósito. Visible en el documento impreso.">
              <textarea className="input" style={{ minHeight: 56 }} value={f.footer || ''} onChange={(e) => set('footer', e.target.value)} />
            </Field>
          )}
          {legacyWithholding && (
            <div className="grid g2">
              <Field label="ITBIS retenido"><input className="input num" type="number" min={0} step="any" value={f.itbis_withheld || ''} onChange={(e) => set('itbis_withheld', e.target.value)} /></Field>
              <Field label="ISR retenido"><input className="input num" type="number" min={0} step="any" value={f.isr_withheld || ''} onChange={(e) => set('isr_withheld', e.target.value)} /></Field>
            </div>
          )}
          {usesRetentions && !legacyWithholding && (rets.length > 0 || showWithholding || type !== 'invoice') && (
            <div className="stack" style={{ gap: 8 }}>
              <div className="row"><b className="grow" style={{ fontSize: 13 }}>Retenciones {isSales ? 'que te practica el cliente' : 'que practicas al proveedor'}</b></div>
              {rets.map((x) => {
                const r = retentionCatalog?.find((c) => c.id === x.retention_id);
                return (
                  <div key={x.key} className="row" style={{ gap: 6 }}>
                    <select className="input sm grow" value={x.retention_id || ''} onChange={(e) => setRets(rets.map((y) => (y.key === x.key ? { ...y, retention_id: Number(e.target.value) || null, edited: false } : y)))}>
                      <option value="">Selecciona la retención…</option>
                      {['ITBIS', 'ISR'].map((t) => (
                        <optgroup key={t} label={`Retención de ${t}`}>
                          {(retentionCatalog || []).filter((c) => c.type === t && (c.active || c.id === x.retention_id)).map((c) => <option key={c.id} value={c.id}>{c.name} ({c.percentage}%)</option>)}
                        </optgroup>
                      ))}
                    </select>
                    <input className="input sm num" style={{ width: 120 }} type="number" min={0} step="any" title={r ? `Base ${money(retBase(r))}` : ''}
                      value={x.edited ? x.amount : retAmount(x) || ''} onChange={(e) => setRets(rets.map((y) => (y.key === x.key ? { ...y, amount: e.target.value, edited: true } : y)))} />
                    <button type="button" className="btn ghost icon sm" aria-label="Quitar retención" onClick={() => setRets(rets.filter((y) => y.key !== x.key))}><Trash2 size={15} /></button>
                  </div>
                );
              })}
              <div><button type="button" className="btn sm" onClick={() => setRets([...rets, { key: Date.now(), retention_id: null, amount: '', edited: false }])}><Plus size={14} /> Agregar retención</button></div>
            </div>
          )}
        </div>
        <div className="card card-pad">
          <div className="totals">
            <div className="row"><span className="muted">Subtotal</span><span className="mono"><AnimatedMoney value={totals.subtotal} /></span></div>
            {totals.discount > 0 && <div className="row"><span className="muted">Descuento</span><span className="mono"><AnimatedMoney value={totals.discount} prefix="− " /></span></div>}
            {Object.entries(totals.byTax).map(([k, v]) => (
              <div className="row" key={k}><span className="muted">{k}</span><span className="mono"><AnimatedMoney value={v} /></span></div>
            ))}
            {type === 'invoice' && !showWithholding && !rets.length && !legacyWithholding && (
              <div className="row"><button type="button" className="btn ghost sm" style={{ color: 'var(--accent-600)', paddingLeft: 0 }}
                onClick={() => { setShowWithholding(true); setRets([{ key: Date.now(), retention_id: null, amount: '', edited: false }]); }}><Plus size={14} /> Agregar retención</button></div>
            )}
            {!legacyWithholding && rets.filter((x) => x.retention_id && retAmount(x)).map((x) => (
              <div className="row" key={x.key}><span className="muted">{retentionCatalog?.find((c) => c.id === x.retention_id)?.name}</span><span className="mono"><AnimatedMoney value={retAmount(x)} prefix="− " /></span></div>
            ))}
            {legacyWithholding && withheld > 0 && <div className="row"><span className="muted">Retenciones</span><span className="mono"><AnimatedMoney value={withheld} prefix="− " /></span></div>}
            <div className="row grand"><span>Total</span><span className="mono"><AnimatedMoney value={totals.total} /></span></div>
            {withheld > 0 && <div className="row"><span className="muted">{isSales ? 'A cobrar' : 'A pagar'} (neto de retenciones)</span><span className="mono"><AnimatedMoney value={payable} /></span></div>}
          </div>
        </div>
      </div>

      {isSimple && <div className="card card-pad" style={{ marginBottom: 16 }}>
        <MoreOptions defaultOpen={!!id && !!(f.notes || f.terms || f.footer)}>
          <div className="stack">
            <div className="row wrap" style={{ gap: 6 }}>
              <span className="small muted">Aplicar descuento a todas las líneas</span>
              <input className="input sm num" style={{ width: 80 }} type="number" min={0} max={100} placeholder="%" aria-label="Descuento global en porcentaje" value={globalDisc} onChange={(e) => setGlobalDisc(e.target.value)} />
              <button type="button" className="btn sm" onClick={applyGlobalDiscount}>Aplicar</button>
            </div>
            <Field label={isSales ? 'Notas (visibles en el documento)' : 'Notas'}><textarea className="input" value={f.notes || ''} onChange={(e) => set('notes', e.target.value)} /></Field>
            {isSales && <Field label="Términos y condiciones"><textarea className="input" value={f.terms || ''} onChange={(e) => set('terms', e.target.value)} /></Field>}
            {isSales && <Field label="Pie de factura" hint="Ej. cuentas bancarias para depósito. Visible en el documento impreso."><textarea className="input" style={{ minHeight: 56 }} value={f.footer || ''} onChange={(e) => set('footer', e.target.value)} /></Field>}
          </div>
        </MoreOptions>
      </div>}

      {canPay && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <div className="row">
            <div className="grow">
              <b>{isSales ? 'Pago recibido' : 'Pago realizado'}</b>
              <div className="muted small">{isSales ? 'Puedes agregar un pago ya recibido por esta venta.' : 'Registra el pago si ya le pagaste al proveedor.'}</div>
            </div>
            <button type="button" className={`switch ${pay.on ? 'on' : ''}`} aria-pressed={pay.on} aria-label="Agregar pago"
              onClick={() => setPay({ ...pay, on: !pay.on, amount: pay.amount || String(payable) })} />
          </div>
          {pay.on && (
            <>
              <div className="grid g4" style={{ marginTop: 16 }}>
                <Field label="Fecha"><input className="input" type="date" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} /></Field>
                <Field label="Cuenta bancaria">
                  <select className="input" value={cashAccount || ''} onChange={(e) => setCashAccount(Number(e.target.value))}>
                    {(accounts || []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </Field>
                <Field label="Método de pago">
                  <select className="input" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                    {Object.entries(PAYMENT_METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </Field>
                <Field label="Valor"><input className="input num" type="number" min={0} step="any" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
              </div>
              <div className="muted small" style={{ marginTop: 8 }}>Al guardar se creará un {isSales ? 'recibo de caja' : 'comprobante de egreso'} por {money(Math.min(Number(pay.amount) || payable, payable))}.</div>
            </>
          )}
        </div>
      )}

      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          {lastAutoSaved && !id && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)', background: 'var(--surface-2)', padding: '4px 10px', borderRadius: 8, border: '1px solid var(--line)' }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--green)', display: 'inline-block' }} />
              Borrador guardado automáticamente ({lastAutoSaved})
            </div>
          )}
        </div>

        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn" onClick={() => nav(-1)}>Cancelar</button>
          {type === 'invoice' && (!id || f.draft) && (
            <button type="button" className="btn" disabled={busy} onClick={(e) => submit(e as any, true)}>Guardar borrador</button>
          )}
          <button className="btn primary" data-tour="doc-save" disabled={busy || needsFiscalBuyer}>
            {busy ? 'Guardando…' : id && !f.draft ? 'Guardar cambios' : `Guardar ${label.one.toLowerCase()}`}
            <kbd className="shortcut-badge" title="Atajo de teclado">⌘↵</kbd>
          </button>
        </div>
      </div>

      {editingContact && can('contacts', 'write') && <ContactFormModal
        contact={editingContact} focusField={contactFocusField} asDrawer={false} onClose={() => setEditingContact(null)}
        onSaved={(c) => {
          setContacts((old) => [...(old || []).filter((x) => x.id !== c.id), c]);
          setCreditRefresh((n) => n + 1);
          if (fiscalBuyerError) setError('');
          setFiscalBuyerError(false);
          setEditingContact(null);
        }} />}
      {contactDrawer !== null && (
        <ContactFormModal
          asDrawer
          defaults={{ ...splitSearchForContact(contactDrawer), is_client: isSales ? 1 : 0, is_provider: isSales ? 0 : 1 }}
          onClose={() => setContactDrawer(null)}
          onSaved={(c) => {
            setContacts([...(contacts || []).filter((x) => x.id !== c.id), c]);
            onContact(c);
            setContactDrawer(null);
          }}
        />
      )}
      {itemDrawer !== null && (
        <ItemFormModal
          asDrawer
          defaults={{ name: itemDrawer.name }}
          onClose={() => setItemDrawer(null)}
          onSaved={(it) => {
            setItems([...(items || []).filter((x) => x.id !== it.id), it]);
            pickItem(itemDrawer.key, it);
            setItemDrawer(null);
          }}
        />
      )}
      {newContact !== null && (
        <ContactFormModal defaults={{ name: newContact, is_client: isSales ? 1 : 0, is_provider: isSales ? 0 : 1 }}
          onClose={() => setNewContact(null)}
          onSaved={(c) => { setContacts([...(contacts || []).filter((x) => x.id !== c.id), c]); onContact(c); setNewContact(null); }} />
      )}
      {newItem && (
        <ItemFormModal defaults={{ name: newItem.name }} onClose={() => setNewItem(null)}
          onSaved={(it) => { setItems([...(items || []).filter((x) => x.id !== it.id), it]); pickItem(newItem.key, it); setNewItem(null); }} />
      )}
      {dialog}
    </form>
  );
}
