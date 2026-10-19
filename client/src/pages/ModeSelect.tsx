import { KeyboardEvent, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, LoaderCircle } from 'lucide-react';
import { CuadrateLogo } from '../components/Brand';
import { useToast } from '../components/ui';
import { UiMode, useUiMode } from '../lib/mode';

const options: { mode: UiMode; title: string; description: string; image: string; alt: string; features: string[]; action: string }[] = [
  { mode: 'simple', title: 'CUÁDRATE SIMPLE', description: 'Vende, cobra y organiza tu negocio sin complicaciones.', image: '/brand/modos/simple.png', alt: 'Vista previa de la experiencia CUÁDRATE SIMPLE', features: ['Vender y cobrar en segundos', 'Clientes y productos', 'Inventario básico', 'Gastos y caja del día', 'Reportes esenciales'], action: 'Elegir Simple' },
  { mode: 'advanced', title: 'CUÁDRATE AVANZADO', description: 'Todas las herramientas para una gestión empresarial integral.', image: '/brand/modos/advanced.png', alt: 'Vista previa de la experiencia CUÁDRATE AVANZADO', features: ['Facturación fiscal completa (NCF y e-CF)', 'Compras, bancos y contabilidad', 'Inventario multialmacén y listas de precios', 'Reportes DGII y avanzados', 'Roles, permisos y automatización'], action: 'Elegir Avanzado' },
];

export default function ModeSelect() {
  const { mode, setMode } = useUiMode();
  const [selected, setSelected] = useState<UiMode>(mode);
  const [saving, setSaving] = useState<UiMode | null>(null);
  const nav = useNavigate();
  const toast = useToast();
  const refs = useRef<(HTMLDivElement | null)[]>([]);

  const choose = async (value: UiMode) => {
    if (saving) return;
    setSelected(value);
    setSaving(value);
    try {
      await setMode(value);
      nav('/', { replace: true });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'No se pudo guardar el modo. Inténtalo de nuevo.', 'error');
    } finally {
      setSaving(null);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    let next = index;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % options.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index + options.length - 1) % options.length;
    else if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setSelected(options[index].mode); return; }
    else return;
    event.preventDefault();
    setSelected(options[next].mode);
    refs.current[next]?.focus();
  };

  return (
    <main className="mode-page">
      <header className="mode-header"><CuadrateLogo size="md" tagline /></header>
      <section className="mode-content" aria-labelledby="mode-title">
        <div className="mode-intro">
          <p className="mode-eyebrow">Tu negocio, a tu manera</p>
          <h1 id="mode-title">¿Cómo quieres gestionar tu negocio?</h1>
          <p>Elige la experiencia que mejor se adapta a tu forma de trabajar.</p>
        </div>
        <div className="mode-options" role="radiogroup" aria-labelledby="mode-title">
          {options.map((option, index) => (
            <div key={option.mode} ref={(el) => { refs.current[index] = el; }} className={`mode-card${selected === option.mode ? ' is-selected' : ''}`}
              role="radio" aria-checked={selected === option.mode} tabIndex={selected === option.mode ? 0 : -1}
              onClick={() => setSelected(option.mode)} onKeyDown={(event) => onKeyDown(event, index)}>
              <div className="mode-preview"><img src={option.image} width="640" height="360" loading="lazy" alt={option.alt} /></div>
              <div className="mode-card-body">
                <div className="mode-title-row"><h2>{option.title}</h2>{selected === option.mode && <span className="mode-check" aria-label="Seleccionado"><Check size={16} /></span>}</div>
                <p className="mode-description">{option.description}</p>
                <ul>{option.features.map((feature) => <li key={feature}><Check size={16} aria-hidden="true" />{feature}</li>)}</ul>
                <button type="button" className="btn primary mode-action" disabled={saving !== null} onClick={(event) => { event.stopPropagation(); void choose(option.mode); }}>
                  {saving === option.mode && <LoaderCircle size={16} className="mode-spinner" aria-hidden="true" />}
                  {saving === option.mode ? 'Guardando…' : option.action}
                </button>
              </div>
            </div>
          ))}
        </div>
        <footer className="mode-footnote">
          <p>Puedes cambiar de modo cuando quieras en Configuración. No pierdes ningún dato.</p>
          <p>El modo cambia cómo se ve CUÁDRATE; no cambia tus obligaciones fiscales (NCF, ITBIS, e-CF).</p>
        </footer>
      </section>
    </main>
  );
}
