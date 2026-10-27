import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, CheckCircle2, Info, LoaderCircle, SlidersHorizontal, Zap } from 'lucide-react';
import { UiMode, useUiMode } from '../lib/mode';
import { useConfirm, useToast } from './ui';

export default function ModeSwitcher() {
  const { mode, setMode } = useUiMode();
  const { confirm, dialog } = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const [changing, setChanging] = useState<UiMode | null>(null);

  const changeTo = async (targetMode: UiMode) => {
    if (changing || targetMode === mode) return;
    const targetLabel = targetMode === 'simple' ? 'Simple' : 'Avanzado';
    const message = targetMode === 'simple'
      ? '¿Deseas activar CUÁDRATE Simple? La navegación se enfocará en facturación, cobros ágiles y caja diaria. Tus datos contables, compras y comprobantes fiscales (NCF/e-CF) permanecerán disponibles.'
      : '¿Deseas activar CUÁDRATE Avanzado? Tendrás acceso al catálogo de cuentas contable, compras a crédito, conciliación bancaria, inventario multialmacén y reportes fiscales DGII completos.';

    if (!await confirm(message, false)) return;

    setChanging(targetMode);
    try {
      await setMode(targetMode);
      toast(`Modo cambiado con éxito a CUÁDRATE ${targetLabel}`);
      navigate('/', { replace: true });
    } catch (error) {
      toast(error instanceof Error ? error.message : 'No se pudo cambiar el modo. Inténtalo de nuevo.', 'error');
    } finally {
      setChanging(null);
    }
  };

  return (
    <section className="card card-pad modesw-panel" aria-labelledby="modesw-title">
      <div className="modesw-panel-head">
        <div className="modesw-panel-badge">Nivel Operativo</div>
        <h2 id="modesw-title" className="modesw-panel-title">Modo de la interfaz</h2>
        <p className="modesw-panel-desc">
          Elige la profundidad operativa de los menús y formularios para tu equipo. Puedes alternar en cualquier momento sin perder datos.
        </p>
      </div>

      <div className="modesw-grid-2" role="radiogroup" aria-labelledby="modesw-title">
        {/* Tarjeta Simple */}
        <article
          className={`mode-feature-card ${mode === 'simple' ? 'is-active' : ''}`}
          role="radio"
          aria-checked={mode === 'simple'}
          tabIndex={0}
          onClick={() => void changeTo('simple')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              void changeTo('simple');
            }
          }}
        >
          <div className="mode-card-top">
            <div className="mode-icon-pill simple">
              <Zap size={20} />
            </div>
            <span className="mode-tag-pill simple">Ágil & Directo</span>
            {mode === 'simple' && (
              <span className="mode-active-pill">
                <Check size={13} /> Modo actual
              </span>
            )}
          </div>

          <div className="mode-card-title-wrap">
            <h3 className="mode-card-title">CUÁDRATE Simple</h3>
            <p className="mode-card-subtitle">
              Para negocios, comercios y profesionales que necesitan vender y cobrar sin fricción contable.
            </p>
          </div>

          <ul className="mode-features-list">
            <li>
              <CheckCircle2 size={15} className="feat-check-icon" />
              <span>Emisión de facturas y cobros rápidos en segundos</span>
            </li>
            <li>
              <CheckCircle2 size={15} className="feat-check-icon" />
              <span>Control esencial de clientes, caja y artículos de inventario</span>
            </li>
            <li>
              <CheckCircle2 size={15} className="feat-check-icon" />
              <span>Resumen ejecutivo y flujo de ingresos sin asientos manuales</span>
            </li>
          </ul>

          <div className="mode-card-footer">
            {mode === 'simple' ? (
              <button type="button" className="btn sm ghost mode-btn-active" disabled>
                <Check size={14} /> Modo activo
              </button>
            ) : (
              <button
                type="button"
                className="btn sm primary mode-btn-action"
                disabled={changing !== null}
                onClick={(e) => {
                  e.stopPropagation();
                  void changeTo('simple');
                }}
              >
                {changing === 'simple' && <LoaderCircle size={14} className="modesw-spinner" />}
                {changing === 'simple' ? 'Cambiando…' : 'Cambiar a CUÁDRATE Simple'}
              </button>
            )}
          </div>
        </article>

        {/* Tarjeta Avanzado */}
        <article
          className={`mode-feature-card ${mode === 'advanced' ? 'is-active' : ''}`}
          role="radio"
          aria-checked={mode === 'advanced'}
          tabIndex={0}
          onClick={() => void changeTo('advanced')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              void changeTo('advanced');
            }
          }}
        >
          <div className="mode-card-top">
            <div className="mode-icon-pill advanced">
              <SlidersHorizontal size={20} />
            </div>
            <span className="mode-tag-pill advanced">Potencia Empresarial</span>
            {mode === 'advanced' && (
              <span className="mode-active-pill">
                <Check size={13} /> Modo actual
              </span>
            )}
          </div>

          <div className="mode-card-title-wrap">
            <h3 className="mode-card-title">CUÁDRATE Avanzado</h3>
            <p className="mode-card-subtitle">
              Para empresas que requieren contabilidad formal, compras, bancos y cumplimiento fiscal DGII completo.
            </p>
          </div>

          <ul className="mode-features-list">
            <li>
              <CheckCircle2 size={15} className="feat-check-icon" />
              <span>Facturación con NCF, e-CF y formatos de envío DGII (606, 607)</span>
            </li>
            <li>
              <CheckCircle2 size={15} className="feat-check-icon" />
              <span>Contabilidad por partida doble, asientos automáticos y conciliación bancaria</span>
            </li>
            <li>
              <CheckCircle2 size={15} className="feat-check-icon" />
              <span>Gestión de compras, órdenes, centros de costo y permisos avanzados</span>
            </li>
          </ul>

          <div className="mode-card-footer">
            {mode === 'advanced' ? (
              <button type="button" className="btn sm ghost mode-btn-active" disabled>
                <Check size={14} /> Modo activo
              </button>
            ) : (
              <button
                type="button"
                className="btn sm primary mode-btn-action"
                disabled={changing !== null}
                onClick={(e) => {
                  e.stopPropagation();
                  void changeTo('advanced');
                }}
              >
                {changing === 'advanced' && <LoaderCircle size={14} className="modesw-spinner" />}
                {changing === 'advanced' ? 'Cambiando…' : 'Cambiar a CUÁDRATE Avanzado'}
              </button>
            )}
          </div>
        </article>
      </div>

      <div className="mode-safe-notice">
        <Info size={16} className="mode-safe-icon" />
        <span>
          <strong>Garantía de integridad de datos:</strong> Alternar entre el Modo Simple y el Modo Avanzado no modifica ni elimina ninguna de tus facturas, cobros ni obligaciones fiscales. Solo adapta la navegación y las herramientas que se muestran en el menú lateral.
        </span>
      </div>

      {dialog}
    </section>
  );
}
