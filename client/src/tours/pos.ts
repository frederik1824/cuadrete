import { TourDefinition } from './types';

export const pos: TourDefinition = {
  id: 'pos',
  title: 'Punto de Venta',
  summary: 'Ubica las acciones de turno, venta y cierre de caja.',
  route: '/pos',
  requires: 'pos',
  steps: [
    {
      id: 'shift',
      target: '[data-tour="pos-shift"]',
      title: 'Turno',
      body: 'Al iniciar, abre un turno para la caja disponible.',
      requires: 'pos',
    },
    {
      id: 'catalog',
      target: '[data-tour="pos-catalog"]',
      title: 'Productos',
      body: 'Busca o escanea un producto para agregarlo a la venta.',
      route: '/pos',
      requires: 'pos',
    },
    {
      id: 'charge',
      target: '[data-tour="pos-charge"]',
      title: 'Cobrar',
      body: 'Revisa el total y registra los medios de pago en la ventana Cobrar.',
      route: '/pos',
      requires: 'pos',
    },
    {
      id: 'close',
      target: '[data-tour="pos-close"]',
      title: 'Cerrar turno',
      body: 'La acción Cerrar turno abre el resumen y los datos de cierre de caja.',
      route: '/pos',
      requires: 'pos',
    },
  ],
};
