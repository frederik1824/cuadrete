import { TourDefinition } from './types';

export const reportes: TourDefinition = {
  id: 'reportes',
  title: 'Reportes',
  summary: 'Encuentra reportes operativos y fiscales.',
  route: '/reportes',
  requires: 'reports',
  steps: [
    {
      id: 'center',
      target: '[data-tour="reports-center"]',
      title: 'Centro de Reportes',
      body: 'Explora los reportes disponibles desde este centro.',
      requires: 'reports',
    },
    {
      id: 'search',
      target: '[data-tour="reports-search"]',
      title: 'Buscar reporte',
      body: 'Filtra el catálogo por nombre o descripción.',
      requires: 'reports',
    },
    {
      id: 'fiscal',
      target: '[data-tour="reports-fiscal"]',
      title: 'Reportes fiscales',
      body: 'Busca los reportes 606, 607 y 608 en las categorías fiscales.',
      requires: 'reports',
    },
    {
      id: 'export',
      target: '[data-tour="reports-export"]',
      title: 'Exportar',
      body: 'En un reporte puedes usar Imprimir o descargar un archivo CSV.',
      route: '/reportes/ventas-por-cliente',
      requires: 'reports',
    },
  ],
};
