import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, LoaderCircle } from 'lucide-react';
import { UiMode, useUiMode } from '../lib/mode';
import { useConfirm, useToast } from './ui';

const modes: { mode: UiMode; title: string }[] = [
  { mode: 'simple', title: 'CUÁDRATE SIMPLE' },
  { mode: 'advanced', title: 'CUÁDRATE AVANZADO' },
];

export default function ModeSwitcher() {
  const { mode, setMode } = useUiMode();
  const { confirm, dialog } = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const [changing, setChanging] = useState(false);
  const nextMode: UiMode = mode === 'simple' ? 'advanced' : 'simple';
  const nextTitle = modes.find((option) => option.mode === nextMode)!.title;

  const change = async () => {
    if (changing || !await confirm(`Cambiar a modo ${nextMode === 'simple' ? 'Simple' : 'Avanzado'}. No se borra ni se modifica ningún dato. Cambia cómo se ve CUÁDRATE; no cambia tus permisos ni tus obligaciones fiscales (NCF, ITBIS, e-CF).`, false)) return;
    setChanging(true);
    try {
      await setMode(nextMode);
      toast(`Ahora usas CUÁDRATE ${nextMode === 'simple' ? 'Simple' : 'Avanzado'}`);
      navigate('/', { replace: true });
    } catch (error) {
      toast(error instanceof Error ? error.message : 'No se pudo cambiar el modo. Inténtalo de nuevo.', 'error');
    } finally { setChanging(false); }
  };

  return <section className="card card-pad modesw" aria-labelledby="modesw-title">
    <div className="modesw-heading"><div><h2 id="modesw-title">Modo de la interfaz</h2><p>Elige cómo se muestran los menús y formularios de CUÁDRATE.</p></div></div>
    <div className="modesw-options" role="list">
      {modes.map((option) => <div className={`modesw-option${option.mode === mode ? ' is-current' : ''}`} key={option.mode}>
        <span>{option.title}</span>{option.mode === mode && <span className="modesw-current"><Check size={15} /> Modo actual</span>}
      </div>)}
    </div>
    <button type="button" className="btn primary" disabled={changing} onClick={() => void change()}>
      {changing && <LoaderCircle size={16} className="modesw-spinner" />}{changing ? 'Cambiando…' : `Cambiar a ${nextTitle}`}
    </button>
    {dialog}
  </section>;
}
