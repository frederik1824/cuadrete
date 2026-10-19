import { TourDefinition } from './types';

export const bienvenida: TourDefinition = {
  id: 'bienvenida',
  title: 'Bienvenida',
  summary: 'Ubícate en el tablero y conoce los accesos principales.',
  steps: [
    {
      id: 'menu',
      target: '[data-tour="sidebar"]',
      title: 'Menú lateral',
      body: 'Aquí se agrupan las secciones de operaciones, catálogo, finanzas y sistema.',
      beforeShow: 'open-sidebar',
    },
    {
      id: 'search',
      target: '[data-tour="search"]',
      title: 'Búsqueda global',
      body: 'Busca facturas, clientes o productos. También puedes abrirla con ⌘K o Ctrl+K.',
    },
    {
      id: 'new',
      target: '[data-tour="new"]',
      title: 'Accesos rápidos',
      body: 'El botón Nuevo reúne accesos para crear registros según tus permisos.',
    },
    {
      id: 'kpis',
      target: '[data-tour="dashboard-kpis"]',
      title: 'Indicadores',
      body: 'El tablero resume ventas, cuentas por cobrar y otros datos recientes.',
      route: '/',
      requires: 'sales',
    },
    {
      id: 'company',
      target: '[data-tour="user-menu"]',
      title: 'Empresa y usuario',
      body: 'Desde este menú puedes abrir Mi perfil, Mi plan, Ayuda y soporte y las guías.',
    },
    {
      id: 'first-steps',
      target: '[data-tour="first-steps"]',
      title: 'Primeros pasos',
      body: 'Esta lista enlaza a tareas de configuración y a la creación de tu primera factura.',
      route: '/primeros-pasos',
      requires: 'sales',
    },
    {
      id: 'guides',
      target: '[data-tour="user-menu"]',
      title: 'Otras guías',
      body: 'Abre Guías y ayuda desde el menú de usuario para consultar los recorridos disponibles.',
    },
  ],
};
