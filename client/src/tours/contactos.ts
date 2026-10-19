import { TourDefinition } from './types';

export const contactos: TourDefinition = {
  id: 'contactos',
  title: 'Clientes',
  summary: 'Consulta y agrega clientes o proveedores.',
  route: '/contactos',
  requires: 'contacts',
  steps: [
    {
      id: 'directory',
      target: '[data-tour="contacts-list"]',
      title: 'Clientes',
      body: 'Busca clientes y proveedores por nombre, RNC o correo y revisa los saldos mostrados.',
      requires: 'contacts',
    },
    {
      id: 'create',
      target: '[data-tour="contact-new"]',
      title: 'Nuevo cliente',
      body: 'Crea un registro y marca si es Cliente, Proveedor o ambos.',
      requires: 'contacts',
      requiresWrite: 'contacts',
    },
    {
      id: 'id',
      target: '[data-tour="contact-identification"]',
      title: 'Identificación',
      body: 'El formulario incluye el campo de RNC o cédula para los datos fiscales.',
      beforeShow: 'open-contact-form',
      requires: 'contacts',
      requiresWrite: 'contacts',
    },
    {
      id: 'import',
      target: '[data-tour="settings-import"]',
      title: 'Importar clientes',
      body: 'Importar datos está en Configuración; allí puedes cargar clientes y proveedores desde un archivo.',
      route: '/configuracion',
      requires: 'settings',
      requiresRole: 'admin',
    },
  ],
};
