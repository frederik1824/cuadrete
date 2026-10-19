import { ChangeEvent, ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, BadgeCheck, Check, ChevronDown, ChevronUp, Copy, Download, FileCode2, FileText, KeyRound, Loader2, ShieldCheck,
  TrendingUp, Upload, X, Zap,
} from 'lucide-react';
import { api, getToken } from '../lib/api';
import { today } from '../lib/format';
import { ErrorBox, Loading, useConfirm, useFetch, useToast } from '../components/ui';

const PORTAL_URL = 'https://ecf.dgii.gov.do/certecf/portalcertificacion/Login?ReturnUrl=%2Fcertecf%2Fportalcertificacion';

/** Pasos y sub-pasos del asistente de habilitación. */
const STEPS: { label: string; substeps: { id: string; label: string }[] }[] = [
  { label: 'Generación de la postulación', substeps: [
    { id: 'postulation-creation', label: 'Creación de la postulación' },
    { id: 'postulation-sign-and-send', label: 'Firma y envío de la postulación' },
    { id: 'postulation-validation', label: 'Validación de la postulación' },
  ] },
  { label: 'Pruebas de simulación e-CF', substeps: [
    { id: 'test-data-creation', label: 'Creación de datos de pruebas' },
    { id: 'ecf-simulation-tests-send', label: 'Envío de pruebas de simulación e-CF' },
    { id: 'consumption-invoice-send', label: 'Envío de factura de consumo < DOP250.000' },
  ] },
  { label: 'Representaciones impresas', substeps: [
    { id: 'printed-representations-send', label: 'Envío de representaciones impresas' },
    { id: 'printed-representations-validation', label: 'Validación de representaciones impresas' },
  ] },
  { label: 'URL Servicios de Producción', substeps: [{ id: 'production-services-urls', label: 'URL Servicios de Producción' }] },
  { label: 'Declaración jurada', substeps: [
    { id: 'sworn-declaration-creation', label: 'Creación de declaración jurada' },
    { id: 'sworn-declaration-sign-and-send', label: 'Firma y envío de declaración jurada' },
  ] },
  { label: 'Asignación de roles y NCF', substeps: [
    { id: 'roles-assignment', label: 'Asignación de roles' },
    { id: 'ncf-creation', label: 'Creación de NCFs' },
  ] },
];

// Texto de la casilla de confirmación de cada sub-paso que la requiere
const CONFIRM_LABEL: Record<string, string> = {
  'postulation-sign-and-send': 'Confirmo haber enviado el documento de postulación firmado a la DGII.',
  'postulation-validation': 'Confirmo que la DGII aceptó mi postulación.',
  'ecf-simulation-tests-send': 'Confirmo que la DGII recibió mis pruebas de simulación correctamente.',
  'consumption-invoice-send': 'Confirmo que subí con éxito la factura al portal de la DGII',
  'printed-representations-validation': 'Confirmo que la DGII ya aprobó las representaciones impresas enviadas.',
  'sworn-declaration-sign-and-send': 'Confirmo haber enviado el documento de declaración jurada firmado a la DGII.',
  'roles-assignment': 'Confirmo que ya he asignado todos los roles al Representante Legal',
};

const TAX_OPTIONS: [string, string][] = [
  ['none', 'Exento (0%)'], ['itbis18', 'ITBIS 18%- (18.00%)'], ['itbis16', 'ITBIS 16%- (16.00%)'], ['itbis0', 'ITBIS 0%- (0.00%)'],
];

type Wizard = {
  state: { current: string; completed: string[]; signed: Record<string, boolean>; test_item: any; ncf_configured: number[]; finished_at: string | null };
  substeps: string[];
  software: { type: string; name: string; version: string };
  urls: { reception: string; commercial_approval: string; authentication: string };
  provider: { rnc: string; name: string; trade_name: string };
  has_certificate: boolean;
  suggested_item: any;
  simulation_docs: { key: string; label: string }[];
  ecf_templates: { id: number; name: string; prefix: string; next_number: number; valid_until: string | null }[];
};

async function downloadFrom(path: string, filename: string) {
  const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'No se pudo descargar el archivo.');
  saveBlob(await res.blob(), filename);
}
function saveBlob(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const readAsDataUrl = (file: File) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result));
  r.onerror = rej;
  r.readAsDataURL(file);
});

// ---------- Piezas reutilizables ----------
function StepHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="wz-head">
      <h2>{title}</h2>
      {children && <div className="wz-desc">{children}</div>}
    </header>
  );
}

function CopyField({ label, value, className }: { label: string; value: string; className?: string }) {
  const toast = useToast();
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); toast('Copiado al portapapeles'); } catch { toast('No se pudo copiar', 'error'); }
  };
  return (
    <div className={`wz-copy ${className || ''}`}>
      <span className="wz-label">{label} <i>*</i></span>
      <div className="wz-copy-box">
        <input readOnly value={value} aria-label={label} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn ghost sm icon" onClick={copy} aria-label={`Copiar ${label}`} title="Copiar"><Copy size={16} /></button>
      </div>
    </div>
  );
}

function ConfirmBox({ id, checked, onChange }: { id: string; checked: boolean; onChange: (v: boolean) => void }) {
  if (!CONFIRM_LABEL[id]) return null;
  return (
    <label className="check wz-confirm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {CONFIRM_LABEL[id]}
    </label>
  );
}

function PortalLink({ children = 'portal de certificación' }: { children?: ReactNode }) {
  return <a href={PORTAL_URL} target="_blank" rel="noreferrer">{children}</a>;
}

function Howto({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="wz-howto">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>
        {title} {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>
      {open && <div className="wz-howto-body">{children}</div>}
    </div>
  );
}

/** Carga del certificado .p12 cuando aún no existe (necesario para firmar). */
function CertificateForm({ onSaved }: { onSaved: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!file) return toast('El certificado es requerido', 'error');
    if (!password) return toast('La contraseña es requerida', 'error');
    setBusy(true);
    try {
      await api.put('/ecf/settings', { cert_p12: await readAsDataUrl(file), cert_password: password });
      toast('Certificado cargado'); onSaved();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="wz-cert">
      <div className="row"><KeyRound size={18} /><b>Carga el certificado de procesos tributarios</b></div>
      <p className="muted small">Lo necesitamos para firmar tus documentos. Formato PFX o P12.</p>
      <div className="grid g2">
        <label className="btn"><Upload size={15} /> {file?.name || 'Selecciónalo desde tu computador'}
          <input type="file" accept=".p12,.pfx,application/x-pkcs12" hidden onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
        <input className="input" type="password" placeholder="Clave del certificado" aria-label="Clave del certificado" value={password}
          onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
      </div>
      <div><button className="btn primary" disabled={busy} onClick={save}>{busy && <Loader2 size={15} className="spin" />} Cargar certificado</button></div>
    </div>
  );
}

/** Sube un XML generado en el portal de la DGII, lo firma y lo descarga. */
function SignXml({ kind, w, reload }: { kind: 'postulation' | 'affidavit'; w: Wizard; reload: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f && !/\.xml$/i.test(f.name)) return toast('El formato del archivo debe ser .xml', 'error');
    setFile(f || null);
  };
  const sign = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await api.post<{ xml: string }>('/ecf/wizard/sign', { kind, xml: await file.text() });
      saveBlob(new Blob([r.xml], { type: 'application/xml' }), file.name.replace(/\.xml$/i, '') + '_firmado.xml');
      toast('Archivo firmado y descargado'); reload();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  if (!w.has_certificate) return <CertificateForm onSaved={reload} />;
  return (
    <div className="stack">
      <label className={`wz-drop ${file ? 'has-file' : ''}`}>
        <FileCode2 size={26} />
        <b>{file ? file.name : 'Archivo XML'}</b>
        <span className="muted small">{file ? 'Haz clic para cambiar el archivo' : 'Haz clic para seleccionar o arrastra el archivo. El formato del archivo debe ser .xml'}</span>
        <input type="file" accept=".xml,application/xml,text/xml" onChange={onFile} />
      </label>
      <div className="row">
        <button className="btn primary" disabled={!file || busy} onClick={sign}>
          {busy ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />} Firmar y descargar
        </button>
        {w.state.signed[kind] && <span className="wz-ok"><Check size={15} /> Documento firmado</span>}
      </div>
    </div>
  );
}

function DocDownloads({ w, format }: { w: Wizard; format: 'xml' | 'pdf' }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const get = async (key: string) => {
    setBusy(key);
    try { await downloadFrom(`/ecf/wizard/simulation/${key}/${format}`, `${w.provider.rnc}-${key}.${format}`); }
    catch (e: any) { toast(e.message, 'error'); } finally { setBusy(''); }
  };
  return (
    <div className="wz-files">
      <div className="wz-files-head"><span>Archivo</span><span /></div>
      {w.simulation_docs.map((d) => (
        <div key={d.key} className="wz-file">
          {format === 'pdf' ? <FileText size={18} /> : <FileCode2 size={18} />}
          <span className="grow">{format === 'pdf' ? d.label : d.label.replace('Representación para', 'XML de')}</span>
          <button className="btn sm" disabled={busy === d.key} onClick={() => get(d.key)}>
            {busy === d.key ? <Loader2 size={14} className="spin" /> : <Download size={14} />} Descargar
          </button>
        </div>
      ))}
    </div>
  );
}

// ---------- Contenido de cada sub-paso ----------
function EmisorData({ w }: { w: Wizard }) {
  return (
    <>
      <StepHeader title="Datos del proveedor electrónico">
        Copia estos datos cliqueando "<Copy size={13} className="inline-ico" />" y pégalos en el portal de la DGII (sección del menú Emisor Electrónico → <b>Crear postulación</b>)
      </StepHeader>
      <section className="wz-section">
        <h4>Datos del software de facturación</h4>
        <p className="muted">Los campos se ven iguales en el sitio de la DGII:</p>
        <div className="wz-grid3">
          <CopyField label="Tipo de software" value={w.software.type} />
          <CopyField label="Nombre del software" value={w.software.name} />
          <CopyField label="Versión" value={w.software.version} className="narrow" />
        </div>
        <CopyField label="URL de recepción" value={w.urls.reception} />
        <CopyField label="URL de aprobación comercial" value={w.urls.commercial_approval} />
        <CopyField label="URL de autenticación" value={w.urls.authentication} />
      </section>
      <section className="wz-section">
        <h4>Datos del proveedor electrónico</h4>
        <div className="wz-grid2">
          <CopyField label="RNC/Cédula" value={w.provider.rnc} />
          <CopyField label="Razón social" value={w.provider.name} />
        </div>
        <CopyField label="Nombre comercial" value={w.provider.trade_name} />
      </section>
    </>
  );
}

function TestDataForm({ w, value, onChange }: { w: Wizard; value: any; onChange: (v: any) => void }) {
  const set = (k: string) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...value, [k]: e.target.value });
  return (
    <>
      <StepHeader title="Pruebas de simulación e-CF">
        Completa la información con los datos de un producto o servicio que vendas para enviar las pruebas requeridas a la DGII.
      </StepHeader>
      {!w.state.test_item && (w.suggested_item
        ? <div className="alert info">Datos del producto o servicio cargados correctamente desde tu catálogo.</div>
        : <div className="alert warn">No se encontró ningún producto o servicio para cargar, te recomendamos que cargues manualmente los datos.</div>)}
      <div className="wz-form">
        <label className="wz-field"><span className="wz-label">Nombre detallado <i>*</i></span>
          <input className="input" value={value.name ?? ''} onChange={set('name')} /></label>
        <label className="wz-field"><span className="wz-label">Precio de venta <i>*</i></span>
          <input className="input" type="number" min="0" step="0.01" value={value.price ?? ''} onChange={set('price')} /></label>
        <label className="wz-field"><span className="wz-label">Tarifa ITBIS <i>*</i></span>
          <select className="input" value={value.tax ?? ''} onChange={set('tax')}>
            <option value="">Selecciona…</option>
            {TAX_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select></label>
        <label className="wz-field"><span className="wz-label">Tipo: Producto o Servicio <i>*</i></span>
          <select className="input" value={value.type ?? ''} onChange={set('type')}>
            <option value="">Selecciona…</option>
            <option value="product">Producto</option>
            <option value="service">Servicio</option>
          </select></label>
      </div>
    </>
  );
}

function NcfStep({ w, reload }: { w: Wizard; reload: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ template_id: '', initial_number: '1', due_date: `${new Date().getFullYear() + 1}-12-31` });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.post('/ecf/wizard/ncf', { template_id: Number(f.template_id), initial_number: Number(f.initial_number), due_date: f.due_date });
      toast('Tu NCF ha sido creado correctamente'); setF({ ...f, template_id: '' }); reload();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const configured = w.ecf_templates.filter((t) => w.state.ncf_configured.includes(t.id));
  return (
    <>
      <StepHeader title="Último paso">¡Solicita tus NCF y configúralos en CUÁDRATE para generar tus comprobantes fiscales electrónicos de forma rápida y sin errores!</StepHeader>
      <Howto title="¿Cómo solicitar NCF?">
        <ol>
          <li>Ingresa a la oficina virtual de la DGII e inicia sesión con usuario, contraseña y tarjeta (opcional).</li>
          <li>En el menú “Solicitudes”, selecciona la opción “Comprobantes fiscales”.</li>
          <li>Completa el formulario con la información solicitada y haz clic en el botón “Agregar”.</li>
          <li>Haz clic en el botón “Enviar solicitud”.</li>
        </ol>
      </Howto>
      <section className="wz-section">
        <h4>Configurar NCF</h4>
        <p className="muted">Configura las numeraciones para tus ventas electrónicas.</p>
        <div className="wz-form">
          <label className="wz-field"><span className="wz-label">Tipo <i>*</i></span>
            <select className="input" value={f.template_id} onChange={(e) => setF({ ...f, template_id: e.target.value })}>
              <option value="">Selecciona…</option>
              {w.ecf_templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select></label>
          <label className="wz-field"><span className="wz-label">Número inicial <i>*</i></span>
            <input className="input" type="number" min="1" step="1" value={f.initial_number} onChange={(e) => setF({ ...f, initial_number: e.target.value })} /></label>
          <label className="wz-field"><span className="wz-label">Fecha de vencimiento <i>*</i></span>
            <input className="input" type="date" min={today()} value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></label>
        </div>
        <div><button className="btn" disabled={busy || !f.template_id} onClick={save}>{busy && <Loader2 size={15} className="spin" />} Guardar NCF</button></div>
        {configured.length > 0 && (
          <div className="wz-files">
            {configured.map((t) => (
              <div key={t.id} className="wz-file"><BadgeCheck size={18} color="var(--green)" />
                <span className="grow">{t.name}</span>
                <span className="muted small">Desde {t.prefix}{String(t.next_number).padStart(10, '0')} · vence {t.valid_until}</span></div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function SubstepContent({ id, w, reload, testData, setTestData, onResetSimulation }: {
  id: string; w: Wizard; reload: () => void; testData: any; setTestData: (v: any) => void; onResetSimulation: () => void;
}) {
  const toast = useToast();
  switch (id) {
    case 'postulation-creation':
      return <EmisorData w={w} />;
    case 'postulation-sign-and-send':
      return (
        <>
          <StepHeader title="Firma">Sube el archivo XML que generaste en el paso anterior y haz clic en <b>"Firmar y descargar"</b>.</StepHeader>
          <SignXml kind="postulation" w={w} reload={reload} />
          {w.state.signed.postulation && <p className="wz-note">Ahora debes enviar a la DGII el archivo firmado desde la opción <b>'Enviar archivo'</b> al final del formulario de postulación. Luego, confirma para continuar la habilitación.</p>}
        </>
      );
    case 'postulation-validation':
      return (
        <>
          <StepHeader title="Validación de postulación" />
          <div className="wz-status"><Loader2 size={22} className="spin" /><div><b>En proceso</b>
            <p>La DGII revisa tu postulación; esto podría demorar hasta 10 minutos. Verifica en el <PortalLink /> que fue aceptada antes de continuar.</p></div></div>
        </>
      );
    case 'test-data-creation':
      return <TestDataForm w={w} value={testData} onChange={setTestData} />;
    case 'ecf-simulation-tests-send':
      return (
        <>
          <StepHeader title="Pruebas de simulación e-CF">
            Descarga los XML firmados de tus pruebas y cárgalos en el <PortalLink /> (sección de pruebas de datos e-CF). La DGII podría tomar unos minutos en recibirlos.
          </StepHeader>
          {w.has_certificate ? <DocDownloads w={w} format="xml" /> : <CertificateForm onSaved={reload} />}
        </>
      );
    case 'consumption-invoice-send':
      return (
        <>
          <StepHeader title="Pruebas validadas exitosamente">
            Para continuar, descarga tu factura de consumo (&lt;250 mil) y <b>súbela al portal de la DGII</b> en el campo correspondiente.
          </StepHeader>
          <div>
            <button className="btn primary" onClick={() => downloadFrom('/ecf/wizard/simulation/E32-FC/xml', `${w.provider.rnc}-E32-FC.xml`).catch((e) => toast(e.message, 'error'))}>
              <Download size={15} /> Descargar factura
            </button>
          </div>
          <div className="wz-careful">
            <div className="row"><AlertTriangle size={18} /><b>Para tener en cuenta</b></div>
            <p>Si la DGII rechaza tu factura de consumo o presenta errores, será necesario reiniciar tus pruebas de simulación.</p>
            <button className="btn sm" onClick={onResetSimulation}>Reiniciar el envío de pruebas</button>
          </div>
        </>
      );
    case 'printed-representations-send':
      return (
        <>
          <StepHeader title="Representaciones impresas de tu simulación">
            Descarga los archivos PDF de tus comprobantes de prueba.<br />Cárgalos en el portal de la DGII según el número indicado.
          </StepHeader>
          <h4 className="wz-sub">Descargar archivos individualmente</h4>
          {w.has_certificate ? <DocDownloads w={w} format="pdf" /> : <CertificateForm onSaved={reload} />}
        </>
      );
    case 'printed-representations-validation':
      return (
        <>
          <StepHeader title="Validación de las representaciones impresas" />
          <div className="wz-status"><Loader2 size={22} className="spin" /><div><b>Revisa en la DGII si ya aprobaron tu solicitud</b>
            <p>La aprobación podría tomar algunas horas, te recomendamos realizar el seguimiento desde el <PortalLink />.</p></div></div>
        </>
      );
    case 'production-services-urls':
      return (
        <>
          <StepHeader title="URL Servicios de producción">
            Ingresa al <PortalLink>portal de la DGII</PortalLink>, y en el flujo de certificación ve a la opción 12 e ingresa la URL para el servicio de autenticación y aprobación comercial, puedes copiarlos usando el botón.
          </StepHeader>
          <section className="wz-section">
            <CopyField label="URL de autenticación" value={w.urls.authentication} />
            <CopyField label="URL de recepción" value={w.urls.reception} />
            <CopyField label="URL de aprobación comercial" value={w.urls.commercial_approval} />
          </section>
        </>
      );
    case 'sworn-declaration-creation':
    case 'sworn-declaration-sign-and-send':
      return (
        <>
          <StepHeader title="Declaración jurada">
            Carga el archivo XML que obtienes desde el botón <b>"Generar archivo"</b> en el paso 13 del flujo de certificación para firmarlo.
          </StepHeader>
          <SignXml kind="affidavit" w={w} reload={reload} />
          {w.state.signed.affidavit && <p className="wz-note">Ahora debes enviar a la DGII el archivo firmado desde la opción <b>'Enviar archivo'</b> al final del formulario de la declaración jurada. Luego, confirma para continuar la habilitación.</p>}
        </>
      );
    case 'roles-assignment':
      return (
        <>
          <StepHeader title="Asignación de roles">
            Deberás esperar la notificación de la DGII por correo o por la OFV para poder realizar la asignación de roles.<br />
            Una vez recibida la notificación, deberás aceptar la asignación del rol Representante Legal y asignar los demás roles correspondientes.
          </StepHeader>
          <Howto title="¿Cómo asignar roles?">
            <ol>
              <li>Aceptación de rol de administrador por el representante legal desde su oficina virtual personal.</li>
              <li>Delegación de roles por el representante legal desde su oficina virtual personal.</li>
              <li>Aceptación de roles por los colaboradores delegados desde la oficina virtual de cada colaborador.</li>
              <li>Validación de los roles asignados en la oficina virtual del representante legal.</li>
            </ol>
          </Howto>
        </>
      );
    case 'ncf-creation':
      return <NcfStep w={w} reload={reload} />;
    default:
      return null;
  }
}

// ---------- Pantallas ----------
function Presentation({ onStart }: { onStart: () => void }) {
  return (
    <div className="wz-intro">
      <h1>¡Pásate a la facturación electrónica y recibe <strong>beneficios</strong> de la DGII!</h1>
      <div className="wz-intro-grid">
        <div className="card card-pad stack">
          <h3>Requisitos previos para comenzar</h3>
          <div className="wz-req"><KeyRound size={18} /><span>Nombre de usuario y contraseña del <PortalLink>portal de certificación</PortalLink></span></div>
          <div className="wz-req"><ShieldCheck size={18} /><span>Certificado de firma para procesos tributarios (.p12 / .pfx)</span></div>
          <button className="btn primary" onClick={onStart}>Comenzar</button>
        </div>
        <div className="stack">
          <div className="wz-benefit"><TrendingUp size={20} /><div><b>Beneficios económicos</b><p>Consulta con la DGII o tu asesor tributario si estos beneficios aplican a tu caso.</p></div></div>
          <div className="wz-benefit"><Zap size={20} /><div><b>Más agilidad</b><p>Flujos de trabajo más rápidos y transparentes.</p></div></div>
          <div className="wz-benefit"><BadgeCheck size={20} /><div><b>Pasos para la habilitación tributaria</b><p>Sigue las instrucciones del portal y revisa la información antes de enviarla.</p></div></div>
        </div>
      </div>
    </div>
  );
}

function Congratulations() {
  const nav = useNavigate();
  return (
    <div className="wz-done">
      <div className="wz-done-ico"><BadgeCheck size={44} /></div>
      <h1>¡Felicitaciones!</h1>
      <p>¡Finalizaste la activación de la facturación electrónica!<br />Ya puedes crear tu primera factura.</p>
      <div className="row" style={{ justifyContent: 'center' }}>
        <button className="btn" onClick={() => nav('/')}>Ir al Inicio</button>
        <button className="btn primary" onClick={() => nav('/ingresos/facturas/nueva')}>Crear factura</button>
      </div>
    </div>
  );
}

function Sidebar({ w }: { w: Wizard }) {
  const { current, completed } = w.state;
  const currentStep = STEPS.findIndex((s) => s.substeps.some((x) => x.id === current));
  const [open, setOpen] = useState<number>(currentStep);
  useEffect(() => setOpen(currentStep), [currentStep]);
  return (
    <nav className="wz-side" aria-label="Pasos de la habilitación">
      <h2>Pasos de la habilitación</h2>
      <ol>
        {STEPS.map((step, i) => {
          const done = step.substeps.every((x) => completed.includes(x.id));
          const status = done ? 'completed' : i === currentStep ? 'current' : 'pending';
          const expandable = step.substeps.length > 1;
          const isOpen = expandable && open === i;
          return (
            <li key={step.label} className={`wz-step ${status}`} aria-current={status === 'current' ? 'step' : undefined}>
              <span className="wz-dot">{done && <Check size={10} strokeWidth={3} />}</span>
              <div className="grow">
                <button type="button" className="wz-step-head" disabled={!expandable} onClick={() => setOpen(isOpen ? -1 : i)} aria-expanded={expandable ? isOpen : undefined}>
                  <span>{step.label}</span>
                  {expandable && (isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />)}
                </button>
                {status !== 'pending' && <div className="wz-step-status">{done ? 'Finalizado' : 'En proceso...'}</div>}
                {isOpen && (
                  <ul>
                    {step.substeps.map((x) => (
                      <li key={x.id} className={completed.includes(x.id) ? 'done' : x.id === current ? 'current' : ''}>{x.label}</li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export default function EcfWizard() {
  const nav = useNavigate();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const { data: w, error, reload } = useFetch<Wizard>('/ecf/wizard');
  const [started, setStarted] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [testData, setTestData] = useState<any>({});
  const [busy, setBusy] = useState(false);

  const current = w?.state.current;
  useEffect(() => { setConfirmed(false); }, [current]);
  useEffect(() => {
    if (w && current === 'test-data-creation') setTestData(w.state.test_item || w.suggested_item || {});
  }, [w, current]);

  if (error) return <div className="wz-page"><ErrorBox error={error} /></div>;
  if (!w) return <Loading />;

  const { state } = w;
  const index = w.substeps.indexOf(state.current);
  const progress = Math.round((state.completed.length / w.substeps.length) * 100);
  const showIntro = !started && !state.completed.length && !state.finished_at;

  const act = async (path: string, body?: unknown) => {
    setBusy(true);
    try { await api.post(`/ecf/wizard/${path}`, body); reload(); return true; }
    catch (e: any) { toast(e.message, 'error'); return false; } finally { setBusy(false); }
  };
  const goNext = () => act('continue', { confirmed, ...(state.current === 'test-data-creation' ? { data: testData } : {}) });
  const finish = () => act('finish');
  const resetSimulation = async () => {
    if (await confirm('Se reiniciarán tus pruebas de simulación desde la creación de datos de prueba. ¿Deseas continuar?', false)
      && await act('reset-simulation')) toast('Reinicio de pruebas de simulación exitoso');
  };
  const restart = async () => {
    if (await confirm('Esta acción reiniciará el flujo de habilitación desde el inicio. La información que ya se haya enviado a la DGII no se modificará. ¿Deseas continuar?')) {
      if (await act('restart')) setStarted(false);
    }
  };
  const needsConfirm = !!CONFIRM_LABEL[state.current];

  return (
    <div className="wz-page">
      <header className="wz-top">
        <img src="/brand/cuadrate/logo-horizontal.svg" alt="CUÁDRATE" className="wz-logo" />
        <span className="wz-beta" title="Módulo en versión beta: los servicios del proveedor electrónico se configurarán con la API propia">Beta</span>
        <div className="wz-progress" role="progressbar" aria-valuenow={state.finished_at ? 100 : progress} aria-valuemin={0} aria-valuemax={100} aria-label="Progreso de la habilitación">
          <span style={{ width: `${state.finished_at ? 100 : progress}%` }} />
        </div>
        {!showIntro && !state.finished_at && state.completed.length > 0 && <button className="btn ghost sm" onClick={restart}>Reiniciar proceso</button>}
        <button className="btn icon" aria-label="Cerrar" title="Cerrar" onClick={() => nav('/configuracion?tab=facturacion-electronica')}><X size={18} /></button>
      </header>

      {state.finished_at ? <Congratulations /> : showIntro ? <Presentation onStart={() => setStarted(true)} /> : (
        <main className="wz-card">
          <Sidebar w={w} />
          <section className="wz-main" data-test="wizard:main-content">
            <div className="wz-body">
              <SubstepContent id={state.current} w={w} reload={reload} testData={testData} setTestData={setTestData} onResetSimulation={resetSimulation} />
              {needsConfirm && <ConfirmBox id={state.current} checked={confirmed} onChange={setConfirmed} />}
            </div>
            <footer className="wz-foot">
              {index > 0 && <button className="btn" disabled={busy} onClick={() => act('back')}>Anterior</button>}
              <span className="grow" />
              {state.current === 'ncf-creation'
                ? <button className="btn primary" disabled={busy || !state.ncf_configured.length} onClick={finish}>{busy && <Loader2 size={15} className="spin" />} Finalizar</button>
                : <button className="btn primary" disabled={busy || (needsConfirm && !confirmed)} onClick={goNext}>{busy && <Loader2 size={15} className="spin" />} Continuar</button>}
            </footer>
          </section>
        </main>
      )}
      {dialog}
    </div>
  );
}
