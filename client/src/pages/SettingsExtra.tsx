import { ChangeEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FileText, Printer, QrCode, Receipt, RotateCcw, Scissors, ShieldCheck, Sparkles, Upload } from 'lucide-react';
import { api, getToken, setToken } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fdate, fdatetime, money } from '../lib/format';
import { ErrorBox, Field, Loading, useFetch, useToast } from '../components/ui';
import { useQr } from '../components/Ecf';

const LEGAL_TITLES: Record<string, string> = {
  terminos: 'Términos y condiciones de uso', privacidad: 'Política de privacidad', 'tratamiento-datos': 'Acuerdo de tratamiento de datos',
};

const readAsDataUrl = (file: File) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result));
  r.onerror = rej;
  r.readAsDataURL(file);
});

export function PrivacyTab() {
  const { user, logout } = useAuth(); const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [exportPassword, setExportPassword] = useState('');
  const [closePassword, setClosePassword] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [deletedConfirm, setDeletedConfirm] = useState(''); const [mfaCode, setMfaCode] = useState(''); const [ack, setAck] = useState(false);
  const reload = () => api.get('/account/status').then(setData).catch((err) => setError(err.message));
  useEffect(() => { reload(); }, []);
  if (!data) return <Loading />;
  const request = async (action: 'close' | 'reopen') => {
    setBusy(true); setError(''); setMessage('');
    try {
      await api.post(`/account/${action}`, action === 'close' ? { password: closePassword, confirm } : { password: closePassword });
      setMessage(action === 'close' ? 'Cuenta cerrada. La fecha límite para reabrir o exportar es visible abajo.' : 'La cuenta fue reabierta.');
      setConfirm(''); await reload();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const download = async () => {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/account/export', { headers: { Authorization: `Bearer ${getToken()}`, 'X-Account-Password': exportPassword } });
      if (!response.ok) { const body = await response.json(); throw new Error(body.error || 'No se pudo descargar la exportación.'); }
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement('a');
      link.href = url; link.download = 'devs-erp-mis-datos.json'; link.click(); URL.revokeObjectURL(url);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const deleteAccount = async () => {
    setBusy(true); setError('');
    try { await api.post('/account/delete', { password: deletePassword, confirm: deletedConfirm, ...(user?.mfa_enabled ? { mfa_code: mfaCode } : {}) }); setToken(null); logout(); localStorage.clear(); navigate('/login', { state: { notice: 'Tu cuenta y tus datos fueron eliminados.' }, replace: true }); }
    catch (err: any) { setError(err.message); } finally { setBusy(false); }
  };
  const deleteMissing = [
    !ack && 'marcar la casilla',
    !deletePassword && 'escribir tu contraseña',
    deletedConfirm !== 'ELIMINAR MI CUENTA' && 'escribir ELIMINAR MI CUENTA',
    user?.mfa_enabled && mfaCode.length !== 6 && 'ingresar el código 2FA',
  ].filter(Boolean);
  const canDelete = !busy && deleteMissing.length === 0;
  return <section className="stack acct-settings">
    <ErrorBox error={error} />{message && <div className="alert success" role="status">{message}</div>}
    {user?.role !== 'admin' ? <div className="card card-pad"><h3>Privacidad y datos</h3><p className="muted">Solo el administrador de la empresa puede cerrar o eliminar la cuenta.</p></div> : <>
      <div className="card card-pad stack"><div><h3>Descargar mis datos</h3><p className="muted">Descarga una copia de los datos de la empresa. Confirma tu contraseña para generar el archivo.</p></div><Field label="Contraseña"><input className="input" type="password" autoComplete="current-password" value={exportPassword} onChange={(event) => setExportPassword(event.target.value)} /></Field><div><button className="btn" disabled={busy || !exportPassword} onClick={download}>Descargar mis datos</button></div></div>
      <div className="card card-pad stack"><div><h3>Cerrar cuenta (reversible durante 90 días)</h3><p className="muted">La empresa pasará a solo lectura y se programará su eliminación 90 días después del cierre. Durante ese plazo, un administrador puede reabrirla desde esta sección.</p>{data.subscription?.status === 'canceled' && <div className="alert info">Fecha límite para reabrir: {data.subscription.deletion_due_at ? fdate(data.subscription.deletion_due_at) : 'no disponible'}.</div>}</div><Field label="Contraseña"><input className="input" type="password" autoComplete="current-password" value={closePassword} onChange={(event) => setClosePassword(event.target.value)} /></Field>{data.subscription?.status === 'canceled' ? <button className="btn primary" disabled={busy || !closePassword} onClick={() => request('reopen')}>Reabrir cuenta</button> : <><div className="field"><label htmlFor="acct-close-confirm">Escribe CERRAR MI CUENTA para confirmar</label><input id="acct-close-confirm" className="input" autoComplete="off" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></div><button className="btn danger" disabled={busy || !closePassword || confirm !== 'CERRAR MI CUENTA'} onClick={() => request('close')}>{busy ? 'Procesando…' : 'Cerrar cuenta'}</button></>}</div>
      <div className="card card-pad stack acct-danger"><div><h3>Eliminar cuenta y datos (permanente)</h3><p>Se eliminarán la empresa, usuarios, facturas, clientes, productos, contabilidad, configuración, documentos y adjuntos. Esta acción no se puede deshacer.</p><p>Descarga tus datos antes de continuar. La ley puede exigir conservar registros contables y fiscales; esa conservación es responsabilidad de la empresa. Los respaldos pueden conservar copias hasta completar la rotación de respaldos.</p></div><Field label="Contraseña"><input className="input" type="password" autoComplete="current-password" value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} /></Field><label className="check"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> Entiendo que es permanente y que descargué mis datos o no los necesito</label><div className="field"><label htmlFor="acct-delete-confirm">Escribe ELIMINAR MI CUENTA</label><input id="acct-delete-confirm" className="input" autoComplete="off" value={deletedConfirm} onChange={(e) => setDeletedConfirm(e.target.value)} /></div>{user.mfa_enabled && <Field label="Código de verificación 2FA"><input className="input" inputMode="numeric" autoComplete="one-time-code" value={mfaCode} onChange={(e) => setMfaCode(e.target.value)} /></Field>}<div><button className="btn danger" disabled={!canDelete} onClick={deleteAccount}>{busy ? 'Eliminando…' : 'Eliminar mi cuenta definitivamente'}</button>{!canDelete && !busy && <p className="muted small" role="status">Para continuar, {deleteMissing.join(', ')}.</p>}</div></div>
    </>}
    <div className="card card-pad"><h3>Aceptaciones registradas</h3>{data.acceptances.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Documento</th><th>Versión</th><th>Fecha</th></tr></thead><tbody>{data.acceptances.map((item: any) => <tr key={`${item.slug}-${item.version}`}><td>{LEGAL_TITLES[item.slug] || item.slug}</td><td>{item.version}</td><td>{fdatetime(item.accepted_at)}</td></tr>)}</tbody></table></div> : <p className="muted">Aún no hay aceptaciones registradas.</p>}</div>
  </section>;
}

const TEMPLATES: [string, string, string][] = [
  ['classic', 'Clásica', 'Sobria, con líneas finas y el color en el número del comprobante.'],
  ['modern', 'Moderna', 'Encabezado y tabla con tu color de marca.'],
  ['compact', 'Compacta', 'Menos espacios, ideal para facturas con muchas líneas.'],
  ['esencia', 'Esencia Minimalista', 'Diseño limpio y aireado, tipografía refinada y acentos sutiles de la marca.'],
  ['vanguardia', 'Vanguardia', 'Estilo corporativo prémium con acentos geométricos y contraste elevado.'],
  ['fiscalpro', 'Rubí DGII', 'Estructura formal de alta densidad certificada para cumplimiento tributario.'],
];

function printTestThermalTicket(f: any, company: any) {
  const is58 = (f.ticket_width || '80mm') === '58mm';
  const widthMm = is58 ? '58mm' : '80mm';
  const bodyWidth = is58 ? '48mm' : '72mm';
  const iframe = document.createElement('iframe');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument!;
  doc.open();
  const fontSize = f.ticket_font_size || 12;
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>Ticket de Prueba POS</title><style>
    @page { size: ${widthMm} auto; margin: ${is58 ? '2mm' : '3mm'}; }
    body { width: ${bodyWidth}; margin: 0 auto; font: ${fontSize}px/1.35 'SF Mono', Menlo, Consolas, 'Courier New', monospace; color: #000; }
    h1 { font-size: ${fontSize + 2}px; margin: 0 0 4px; text-align: center; }
    .c { text-align: center; } .r { text-align: right; }
    hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
    table { width: 100%; border-collapse: collapse; font-size: inherit; }
    td { vertical-align: top; padding: 2px 0; }
    .b { font-weight: 700; }
    .big { font-size: ${fontSize + 3}px; }
    .policy { font-size: 0.85em; text-align: center; margin: 8px 0; white-space: pre-line; }
    .cut { border-top: 1px dashed #000; margin-top: 12px; padding-top: 4px; text-align: center; font-size: 10px; }
  </style></head><body>
    ${f.ticket_show_logo && company?.logo ? `<div class="c"><img src="${company.logo}" style="max-height:44px;max-width:120px;filter:grayscale(100%);"></div>` : ''}
    <h1>${company?.name || '—'}</h1>
    <div class="c">RNC: ${company?.rnc || '—'}<br>${company?.address || '—'}<br>Tel: ${company?.phone || '—'}</div>
    <hr>
    <div class="c b">FACTURA DE CONSUMO</div>
    <div>NCF: <b>—</b></div>
    <div>Fecha: —</div>
    <div>Cliente: —</div>
    ${f.ticket_show_seller ? '<div>Caja: —</div>' : ''}
    <hr>
    <table>
      <tr><td colspan="2">—</td></tr>
      <tr><td>—</td><td class="r">—</td></tr>
      <tr><td colspan="2">—</td></tr>
      <tr><td>—</td><td class="r">—</td></tr>
    </table>
    <hr>
    <table>
      <tr><td>Subtotal</td><td class="r">—</td></tr>
      ${f.ticket_show_taxes ? '<tr><td>Impuestos</td><td class="r">—</td></tr>' : ''}
      <tr class="b big"><td>TOTAL</td><td class="r">—</td></tr>
    </table>
    <hr>
    <table>
      <tr><td>Efectivo recibido</td><td class="r">—</td></tr>
      <tr class="b"><td>Cambio devuelto</td><td class="r">—</td></tr>
    </table>
    ${f.ticket_footer_msg ? `<hr><div class="c b">${f.ticket_footer_msg}</div>` : ''}
    ${f.ticket_policy ? `<div class="policy">${f.ticket_policy}</div>` : ''}
    ${f.ticket_auto_cut ? '<div class="cut">--- CORTE DE PAPEL ---</div>' : ''}
  </body></html>`);
  doc.close();
  setTimeout(() => { iframe.contentWindow?.focus(); iframe.contentWindow?.print(); setTimeout(() => iframe.remove(), 1000); }, 250);
}

export function PrintTab() {
  const toast = useToast();
  const { company } = useAuth();
  const { data } = useFetch<any>('/print-settings');
  const [formatMode, setFormatMode] = useState<'ticket' | 'invoice'>('ticket');
  const [f, setF] = useState<any>(null);

  useEffect(() => {
    if (data) {
      setF({
        ...data,
        ticket_width: data.ticket_width || '80mm',
        ticket_show_logo: data.ticket_show_logo ?? true,
        ticket_show_qr: data.ticket_show_qr ?? true,
        ticket_show_seller: data.ticket_show_seller ?? true,
        ticket_show_taxes: data.ticket_show_taxes ?? true,
        ticket_font_size: data.ticket_font_size || 12,
        ticket_footer_msg: data.ticket_footer_msg ?? '¡Gracias por su compra!',
        ticket_policy: data.ticket_policy ?? '',
        ticket_auto_cut: data.ticket_auto_cut ?? true,
      });
    }
  }, [data]);

  // Simular QR Fiscal con DGII
  const sampleQr = useQr('https://dgii.gov.do/consultaTimbre?RncEmisor=131000001&RncComprador=224000000&eNCF=E310000000001&MontoTotal=7198.00');

  if (!f) return <Loading />;
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v });

  const save = async () => {
    try {
      await api.put('/print-settings', f);
      toast('Configuración de impresión guardada correctamente');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };

  const is58 = f.ticket_width === '58mm';

  return (
    <div className="stack" style={{ gap: 20 }}>
      {/* Selector de Modo: Facturas Carta / A4 vs Tickets Térmicos POS */}
      <div className="designer-mode-nav">
        <button
          type="button"
          className={`designer-mode-btn ${formatMode === 'ticket' ? 'active' : ''}`}
          onClick={() => setFormatMode('ticket')}
        >
          <Receipt size={17} />
          <span>Diseñador de Tickets Térmicos POS (80mm & 58mm)</span>
        </button>
        <button
          type="button"
          className={`designer-mode-btn ${formatMode === 'invoice' ? 'active' : ''}`}
          onClick={() => setFormatMode('invoice')}
        >
          <FileText size={17} />
          <span>Plantillas de Factura Formal (Carta / A4)</span>
        </button>
      </div>

      {formatMode === 'ticket' ? (
        /* =========================================================================
           DISEÑADOR DE TICKETS TÉRMICOS (80mm y 58mm)
           ========================================================================= */
        <div className="grid g2" style={{ alignItems: 'start', gap: 24 }}>
          {/* Controles de Configuración de Ticket */}
          <div className="card card-pad stack" style={{ gap: 18 }}>
            <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ margin: 0 }}>Parámetros de Ticket Térmico</h3>
                <div className="muted small">Configura el diseño de recibo para tus impresoras de punto de venta.</div>
              </div>
              <span className="badge blue">POS Térmico</span>
            </div>

            {/* Selector de Ancho de Papel */}
            <Field label="Formato y Ancho de Rollo">
              <div className="grid g2" style={{ gap: 10 }}>
                <button
                  type="button"
                  className={`btn ${f.ticket_width === '80mm' ? 'primary' : 'outline'}`}
                  style={{ justifyContent: 'center', fontWeight: 600, padding: '10px 14px' }}
                  onClick={() => set('ticket_width', '80mm')}
                >
                  80 mm (Estándar POS)
                </button>
                <button
                  type="button"
                  className={`btn ${f.ticket_width === '58mm' ? 'primary' : 'outline'}`}
                  style={{ justifyContent: 'center', fontWeight: 600, padding: '10px 14px' }}
                  onClick={() => set('ticket_width', '58mm')}
                >
                  58 mm (Mini / Portátil)
                </button>
              </div>
            </Field>

            {/* Opciones de Visualización */}
            <div className="stack" style={{ gap: 10 }}>
              <div className="muted small font-semibold" style={{ textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Elementos Visibles del Recibo
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!f.ticket_show_logo}
                  onChange={(e) => set('ticket_show_logo', e.target.checked)}
                />
                Mostrar Logotipo corporativo en el encabezado
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!f.ticket_show_qr}
                  onChange={(e) => set('ticket_show_qr', e.target.checked)}
                />
                Incluir Código QR Fiscal (DGII e-CF / Verificación)
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!f.ticket_show_seller}
                  onChange={(e) => set('ticket_show_seller', e.target.checked)}
                />
                Mostrar datos del Cajero y Nombre de la Caja
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!f.ticket_show_taxes}
                  onChange={(e) => set('ticket_show_taxes', e.target.checked)}
                />
                Desglose detallado de ITBIS e Impuestos
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!f.ticket_auto_cut}
                  onChange={(e) => set('ticket_auto_cut', e.target.checked)}
                />
                Imprimir guía de corte de papel (Tijera ✂ / Corte automático)
              </label>
            </div>

            {/* Tipografía y Densidad */}
            <div className="grid g2" style={{ gap: 12 }}>
              <Field label="Tamaño de Fuente">
                <select
                  className="input"
                  value={f.ticket_font_size}
                  onChange={(e) => set('ticket_font_size', Number(e.target.value))}
                >
                  <option value={10}>10px — Condensado</option>
                  <option value={11}>11px — Compacto</option>
                  <option value={12}>12px — Estándar (Recomendado)</option>
                  <option value={13}>13px — Grande</option>
                  <option value={14}>14px — Muy Grande</option>
                </select>
              </Field>
              <Field label="Mensaje de Despedida">
                <input
                  className="input"
                  value={f.ticket_footer_msg || ''}
                  onChange={(e) => set('ticket_footer_msg', e.target.value)}
                  placeholder="Ej. ¡Gracias por su compra!"
                />
              </Field>
            </div>

            {/* Políticas de Garantía y Términos */}
            <Field label="Políticas de Garantía / Condiciones al Pie">
              <textarea
                className="input"
                rows={3}
                value={f.ticket_policy || ''}
                onChange={(e) => set('ticket_policy', e.target.value)}
                placeholder="Indica plazos de cambio, garantía en piezas o condiciones fiscales..."
              />
              <span className="muted small">Aparecerá formateado en letra pequeña al final del comprobante.</span>
            </Field>

            {/* Acciones */}
            <div className="row wrap" style={{ gap: 10, paddingTop: 8, borderTop: '1px solid var(--line)' }}>
              <button type="button" className="btn primary" onClick={save}>
                Guardar Configuración
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => printTestThermalTicket(f, company)}
                title="Abre el cuadro de diálogo de impresión con el tamaño de papel configurado"
              >
                <Printer size={15} /> Imprimir Ticket de Prueba
              </button>
            </div>
          </div>

          {/* Mesa de Previsualización WYSIWYG en Vivo */}
          <div style={{ minWidth: 0 }}>
            <div className="ticket-designer-stage">
              <div className="ticket-designer-stage-bar">
                <span className="ticket-stage-pill">
                  <Receipt size={14} /> Rollo {f.ticket_width} ({is58 ? '236px' : '320px'})
                </span>
                <span className="ticket-stage-pill">
                  {f.ticket_font_size}px · 203 DPI Térmico
                </span>
              </div>

              {/* Hoja de Ticket Térmico en Vivo */}
              <div
                className={`thermal-receipt-sheet ${is58 ? 'width-58mm' : 'width-80mm'}`}
                style={{ fontSize: `${f.ticket_font_size || 12}px` }}
              >
                <div className="thermal-teeth-top" />

                {/* Encabezado */}
                <div className="thermal-head">
                  {f.ticket_show_logo && company?.logo && (
                    <img src={company.logo} alt="Logo" className="thermal-logo" />
                  )}
                  <div className="thermal-biz-name">{company?.name || '—'}</div>
                  <div className="thermal-biz-meta">
                    <div>RNC: {company?.rnc || '—'}</div>
                    {company?.address && <div>{company.address}</div>}
                    {company?.phone && <div>Tel: {company.phone}</div>}
                  </div>
                </div>

                <div className="thermal-divider" />

                {/* Tipo de Documento y NCF */}
                <div className="thermal-doc-title">FACTURA DE CONSUMO</div>
                <div className="thermal-meta-list">
                  <div>NCF: <b>—</b></div>
                  <div>Fecha: —</div>
                  <div>Cliente: —</div>
                  {f.ticket_show_seller && (
                    <div>Caja: — · Cajero: —</div>
                  )}
                </div>

                <div className="thermal-divider" />

                {/* Tabla de Artículos */}
                <table className="thermal-items-table">
                  <tbody>
                    <tr>
                      <td colSpan={2}><b>— Preventivo</b></td>
                    </tr>
                    <tr>
                      <td className="item-qty-price">— {'—'}</td>
                      <td style={{ textAlign: 'right' }}>{'—'}</td>
                    </tr>
                    <tr>
                      <td colSpan={2}><b>Memoria RAM DDR4 16GB Kingston</b></td>
                    </tr>
                    <tr>
                      <td className="item-qty-price">— {'—'}</td>
                      <td style={{ textAlign: 'right' }}>{'—'}</td>
                    </tr>
                  </tbody>
                </table>

                <div className="thermal-divider" />

                {/* Totales e Impuestos */}
                <table className="thermal-totals-table">
                  <tbody>
                    <tr>
                      <td>Subtotal</td>
                      <td style={{ textAlign: 'right' }}>{'—'}</td>
                    </tr>
                    {f.ticket_show_taxes && (
                      <tr>
                        <td>Impuestos</td>
                        <td style={{ textAlign: 'right' }}>{'—'}</td>
                      </tr>
                    )}
                    <tr className="thermal-grand-total">
                      <td>TOTAL</td>
                      <td style={{ textAlign: 'right' }}>{'—'}</td>
                    </tr>
                  </tbody>
                </table>

                <div className="thermal-divider" />

                {/* Forma de Pago y Cambio */}
                <table className="thermal-totals-table">
                  <tbody>
                    <tr>
                      <td>Efectivo recibido</td>
                      <td style={{ textAlign: 'right' }}>{'—'}</td>
                    </tr>
                    <tr style={{ fontWeight: 700 }}>
                      <td>Cambio devuelto</td>
                      <td style={{ textAlign: 'right' }}>{'—'}</td>
                    </tr>
                  </tbody>
                </table>

                {/* Código QR Fiscal DGII */}
                {f.ticket_show_qr && (
                  <div className="thermal-qr-container">
                    {sampleQr ? (
                      <img src={sampleQr} alt="QR Fiscal" className="thermal-qr-img" />
                    ) : (
                      <div className="muted small"><QrCode size={40} /></div>
                    )}
                    <span style={{ fontSize: '0.75em', color: 'var(--muted)', marginTop: 3 }}>
                      Comprobante Fiscal Electrónico (e-CF)
                    </span>
                  </div>
                )}

                {/* Mensaje de Despedida */}
                {f.ticket_footer_msg && (
                  <div className="thermal-footer-msg">{f.ticket_footer_msg}</div>
                )}

                {/* Política y Garantía */}
                {f.ticket_policy && (
                  <div className="thermal-policy-box">{f.ticket_policy}</div>
                )}

                {/* Corte de Papel */}
                {f.ticket_auto_cut && (
                  <div className="thermal-cut-indicator">
                    <Scissors size={12} /> Corte de papel automático <Scissors size={12} />
                  </div>
                )}

                <div className="thermal-teeth-bottom" />
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* =========================================================================
           PLANTILLAS DE FACTURA FORMAL (CARTA / A4)
           ========================================================================= */
        <div className="grid g2" style={{ alignItems: 'start', gap: 24 }}>
          <div className="card card-pad stack">
            <h3>Estilo de Plantilla Carta / A4</h3>
            <div className="stack" style={{ gap: 8 }}>
              {TEMPLATES.map(([k, l, d]) => (
                <label key={k} className="card" style={{ padding: 12, cursor: 'pointer', borderColor: f.template === k ? 'var(--brand)' : undefined }}>
                  <div className="row"><input type="radio" name="tpl" checked={f.template === k} onChange={() => set('template', k)} style={{ accentColor: 'var(--brand)' }} /><b>{l}</b></div>
                  <div className="muted small" style={{ marginLeft: 26 }}>{d}</div>
                </label>
              ))}
            </div>
            <div className="grid g2">
              <Field label="Color principal"><input className="input" type="color" value={f.color} onChange={(e) => set('color', e.target.value)} style={{ padding: 4 }} /></Field>
              <Field label="Tamaño de letra">
                <select className="input" value={f.font_size} onChange={(e) => set('font_size', Number(e.target.value))}>
                  {[11, 12, 13, 14, 15].map((n) => <option key={n} value={n}>{n}px</option>)}
                </select>
              </Field>
            </div>
            {[['show_logo', 'Mostrar logo'], ['show_reference', 'Mostrar referencia de los ítems'], ['show_discount', 'Mostrar columna de descuento'], ['show_signatures', 'Agregar líneas de firma (entregado / recibido)']].map(([k, l]) => (
              <label key={k} className="check"><input type="checkbox" checked={!!f[k]} onChange={(e) => set(k, e.target.checked)} /> {l}</label>
            ))}
            <div><button className="btn primary" onClick={save}>Guardar plantilla</button></div>
          </div>
          <div style={{ minWidth: 0, overflowX: 'auto' }}>
            <div className="muted small" style={{ marginBottom: 8 }}>Vista previa Carta / A4</div>
            <div className={`paper tpl-${f.template}`} style={{ ['--doc' as any]: f.color, fontSize: f.font_size, padding: f.template === 'modern' ? '0 28px 28px' : 28 }}>
              <div className="doc-head" style={f.template === 'modern' ? { margin: '0 -28px', padding: '20px 28px' } : undefined}>
                <div>
                  {f.show_logo && company?.logo && <img src={company.logo} alt="" className="print-logo-preview" />}
                  <b>{company?.name}</b><div className="muted small">RNC {company?.rnc || '—'}</div>
                </div>
                <div className="doc-title"><div className="muted small" style={{ fontWeight: 600 }}>FACTURA DE CRÉDITO FISCAL</div><div className="ncf">NCF de ejemplo</div></div>
              </div>
              <table className="table" style={{ marginTop: 18 }}>
                <thead><tr><th>Descripción</th><th className="num">Cant.</th>{f.show_discount && <th className="num">Desc.</th>}<th className="num">Total</th></tr></thead>
                <tbody>
                  <tr><td>Servicio de consultoría{f.show_reference && <div className="muted small">Ref. SRV-01</div>}</td><td className="num">2</td>{f.show_discount && <td className="num">—</td>}<td className="num">{money(5900)}</td></tr>
                  <tr><td>Licencia anual{f.show_reference && <div className="muted small">Ref. LIC-12</div>}</td><td className="num">1</td>{f.show_discount && <td className="num">5%</td>}<td className="num">{money(11210)}</td></tr>
                </tbody>
              </table>
              <div className="totals" style={{ marginTop: 12 }}><div className="row grand"><span>Total</span><span>{money(17110)}</span></div></div>
              {f.show_signatures && <div className="row" style={{ marginTop: 32, gap: 24 }}>{['Entregado por', 'Recibido conforme'].map((t) => <div key={t} className="grow center small" style={{ borderTop: '1px solid var(--ink)', paddingTop: 4 }}>{t}</div>)}</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function EcfTab() {
  const toast = useToast();
  const { data, reload } = useFetch<any>('/ecf/settings');
  const [cert, setCert] = useState<string | null>(null);
  const [certName, setCertName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  if (!data) return <Loading />;
  const save = async (patch: any) => {
    setError('');
    try { await api.put('/ecf/settings', patch); toast('Configuración guardada'); setCert(null); setPassword(''); reload(); } catch (e: any) { setError(e.message); }
  };
  const onCert = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCert(await readAsDataUrl(file)); setCertName(file.name);
  };
  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <div className="alert info">
        Para emitir e-CF necesitas estar autorizado por la DGII como emisor electrónico y tener un certificado digital para procedimientos tributarios (.p12)
        emitido por una entidad certificadora autorizada. Valida tus comprobantes en el ambiente de <b>Pruebas</b> y completa la <b>Certificación</b> antes de pasar a Producción.
      </div>
      <ErrorBox error={error} />
      <div className="card card-pad row">
        <div className="grow"><h3>Habilitación como emisor electrónico <span className="badge amber">Beta</span></h3><div className="muted small">Te guiamos paso a paso en la postulación, pruebas de simulación, declaración jurada y configuración de NCF ante la DGII.</div></div>
        <Link className="btn primary" to="/habilitacion-facturacion-electronica">{data.enabled ? 'Ver habilitación' : 'Iniciar habilitación'}</Link>
      </div>
      <div className="card card-pad stack">
        <div className="row">
          <div className="grow"><h3>Facturación electrónica</h3><div className="muted small">Al habilitarla se activan las numeraciones E31, E32, E34, E44 y E45.</div></div>
          <button className={`switch ${data.enabled ? 'on' : ''}`} aria-pressed={data.enabled} aria-label="Habilitar facturación electrónica" onClick={() => save({ enabled: !data.enabled })} />
        </div>
        <Field label="Ambiente de la DGII">
          <select className="input" value={data.environment} onChange={(e) => save({ environment: e.target.value })}>
            {Object.entries(data.environments).map(([k, v]) => <option key={k} value={k}>{v as string}</option>)}
          </select>
        </Field>
      </div>
      <div className="card card-pad stack">
        <h3>Certificado digital</h3>
        {data.cert && !data.cert.error && (
          <div className="row"><ShieldCheck size={20} color="var(--green)" /><div><b>{data.cert.subject}</b><div className="muted small">Válido hasta {data.cert.valid_to}</div></div></div>
        )}
        {data.cert?.error && <div className="alert error">{data.cert.error}</div>}
        <div className="grid g2">
          <Field label="Archivo .p12 / .pfx">
            <label className="btn"><Upload size={15} /> {certName || (data.has_certificate ? 'Reemplazar certificado' : 'Seleccionar archivo')}
              <input type="file" accept=".p12,.pfx,application/x-pkcs12" hidden onChange={onCert} /></label>
          </Field>
          <Field label="Contraseña del certificado"><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" /></Field>
        </div>
        <div><button className="btn primary" disabled={!cert && !password} onClick={() => save({ ...(cert ? { cert_p12: cert } : {}), cert_password: password })}>Guardar certificado</button></div>
        <div className="muted small">El certificado se almacena en la base de datos del sistema y se utiliza para firmar comprobantes y autenticarse ante la DGII.</div>
      </div>
    </div>
  );
}

const SMTP_PRESETS: Record<string, { host: string; port: number; secure: boolean }> = {
  'Gmail / Google Workspace': { host: 'smtp.gmail.com', port: 465, secure: true },
  'Outlook / Microsoft 365': { host: 'smtp.office365.com', port: 587, secure: false },
  Zoho: { host: 'smtp.zoho.com', port: 465, secure: true },
};

export function MailTab() {
  const toast = useToast();
  const { user } = useAuth();
  const { data, reload } = useFetch<any>('/mail-settings');
  const [f, setF] = useState<any>(null);
  const [testTo, setTestTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (data) setF({ port: 587, secure: false, ...data, pass: '' }); }, [data]);
  if (!f) return <Loading />;
  const set = (k: string) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value });
  const save = async () => {
    setError('');
    try { await api.put('/mail-settings', { ...f, port: Number(f.port) || 587 }); toast('Configuración de correo guardada'); reload(); }
    catch (e: any) { setError(e.message); }
  };
  const test = async () => {
    setBusy(true); setError('');
    try { await api.post('/mail-settings/test', { to: testTo || user?.email }); toast('Correo de prueba enviado'); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <div className="alert info">
        Las facturas se envían desde tu propio correo mediante SMTP. En Gmail o Microsoft 365 usa una <b>contraseña de aplicación</b>, no la contraseña normal de la cuenta.
      </div>
      <ErrorBox error={error} />
      <div className="card card-pad stack">
        <div className="row"><h3 className="grow">Servidor de correo (SMTP)</h3>
          <select className="input sm" style={{ width: 'auto' }} value="" aria-label="Proveedor"
            onChange={(e) => { const p = SMTP_PRESETS[e.target.value]; if (p) setF({ ...f, ...p }); }}>
            <option value="">Autocompletar…</option>
            {Object.keys(SMTP_PRESETS).map((k) => <option key={k}>{k}</option>)}
          </select>
        </div>
        <div className="grid g2">
          <Field label="Servidor"><input className="input" value={f.host || ''} placeholder="smtp.tudominio.com" onChange={set('host')} /></Field>
          <div className="grid g2">
            <Field label="Puerto"><input className="input" type="number" value={f.port || ''} onChange={set('port')} /></Field>
            <label className="check" style={{ alignSelf: 'end', paddingBottom: 10 }}><input type="checkbox" checked={!!f.secure} onChange={set('secure')} /> SSL/TLS directo</label>
          </div>
          <Field label="Usuario"><input className="input" value={f.user || ''} autoComplete="off" onChange={set('user')} /></Field>
          <Field label="Contraseña" hint={f.has_password ? 'Déjala vacía para conservar la actual' : undefined}>
            <input className="input" type="password" value={f.pass} autoComplete="new-password" onChange={set('pass')} />
          </Field>
        </div>
      </div>
      <div className="card card-pad stack">
        <h3>Remitente</h3>
        <div className="grid g2">
          <Field label="Nombre"><input className="input" value={f.from_name || ''} placeholder="Mi Empresa SRL" onChange={set('from_name')} /></Field>
          <Field label="Correo remitente"><input className="input" type="email" value={f.from_email || ''} onChange={set('from_email')} /></Field>
          <Field label="Responder a (opcional)"><input className="input" type="email" value={f.reply_to || ''} onChange={set('reply_to')} /></Field>
          <Field label="Copia oculta a (opcional)" hint="Recibe una copia de cada envío"><input className="input" value={f.bcc || ''} onChange={set('bcc')} /></Field>
        </div>
        <Field label="Dirección pública del sistema (opcional)" hint="Se usa en los enlaces de WhatsApp. Ej.: https://erp.miempresa.com — si la dejas vacía se usa la dirección con la que entras.">
          <input className="input" value={f.public_url || ''} placeholder="https://" onChange={set('public_url')} />
        </Field>
        <div><button className="btn primary" onClick={save}>Guardar</button></div>
      </div>
      <div className="card card-pad stack">
        <h3>Probar envío</h3>
        <div className="row">
          <input className="input grow" type="email" placeholder={user?.email} aria-label="Correo para la prueba de envío" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
          <button className="btn" disabled={busy || !data?.host} onClick={test}>{busy ? 'Enviando…' : 'Enviar prueba'}</button>
        </div>
      </div>
    </div>
  );
}
