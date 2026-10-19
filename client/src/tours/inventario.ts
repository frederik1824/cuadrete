import { TourDefinition } from './types';

export const inventario: TourDefinition = {
  id: 'inventario',
  title: 'Inventario',
  summary: 'Conoce el catálogo y los accesos de existencias.',
  route: '/inventario/items',
  requires: 'inventory',
  steps: [
    {
      id: 'catalog',
      target: '[data-tour="items-list"]',
      title: 'Productos y servicios',
      body: 'El catálogo reúne ítems, referencias, precios y existencias.',
      requires: 'inventory',
    },
    {
      id: 'create',
      target: '[data-tour="item-new"]',
      title: 'Nuevo ítem',
      body: 'Crea un producto o servicio con el botón Nuevo ítem.',
      requires: 'inventory',
      requiresWrite: 'inventory',
    },
    {
      id: 'stock',
      target: '[data-tour="item-stock"]',
      title: 'Existencias',
      body: 'El indicador Control de Stock resume alertas y productos agotados.',
      requires: 'inventory',
    },
    {
      id: 'warehouses',
      target: '[data-tour="inventory-warehouses"]',
      title: 'Almacenes',
      body: 'Usa Almacenes en el menú de Inventario para consultar bodegas.',
      route: '/inventario/almacenes',
      requires: 'inventory',
    },
    {
      id: 'adjustments',
      target: '[data-tour="inventory-adjustments"]',
      title: 'Ajustes físicos',
      body: 'Ajustes de inventario registra conteos y regularizaciones de existencias.',
      route: '/inventario/ajustes',
      requires: 'inventory',
    },
    {
      id: 'import',
      target: '[data-tour="item-import"]',
      title: 'Importar productos',
      body: 'El catálogo ofrece Importar productos para cargar datos desde archivo.',
      route: '/inventario/items',
      requires: 'inventory',
      requiresWrite: 'inventory',
    },
  ],
};
