/**
 * Comportamiento global de los campos numéricos para que un «0» inicial no se mezcle con lo que se escribe:
 *  - al entrar al campo se selecciona su contenido (escribir reemplaza el 0);
 *  - si el valor queda como «05», se quita el cero sobrante («5»), sin tocar «0.5».
 */
export function installNumberInputBehavior() {
  const nativeSet = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  let justFocused: EventTarget | null = null;

  document.addEventListener('focusin', (event) => {
    const el = event.target;
    if (!(el instanceof HTMLInputElement) || el.type !== 'number' || el.readOnly || el.disabled) return;
    justFocused = el;
    el.select();
  });
  // El clic que da el foco no debe deshacer la selección.
  document.addEventListener('mouseup', (event) => {
    if (justFocused && event.target === justFocused) event.preventDefault();
    justFocused = null;
  }, true);

  document.addEventListener('input', (event) => {
    const el = event.target;
    if (!(el instanceof HTMLInputElement) || el.type !== 'number' || !nativeSet) return;
    if (/^-?0\d/.test(el.value)) nativeSet.call(el, el.value.replace(/^(-?)0+(?=\d)/, '$1'));
  }, true);
}
