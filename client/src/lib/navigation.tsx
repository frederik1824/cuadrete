import type { ReactNode } from 'react';
import { BarChart3, BookOpen, Briefcase, Calculator, HardHat, Utensils, CircleDollarSign, FileText, Home, Landmark, Package, Settings, ShoppingCart, Store, Users, Wrench, Gift, Tag } from 'lucide-react';

import type { ContractModuleKey } from './auth';
// contract: el elemento solo se muestra si la empresa tiene ese módulo contratado (NM2).
export type NavItem = { to: string; label: string; icon: ReactNode; contract?: ContractModuleKey | ContractModuleKey[]; children?: { to: string; label: string }[] };
export type NavSection = { domain: string; items: NavItem[] };

// Mantiene deliberadamente el orden y las rutas del menú avanzado original.
export const ADVANCED_NAV: NavSection[] = [
  { domain: 'Operaciones', items: [
    { to: '/', label: 'Tablero principal', icon: <Home size={17} /> },
    { to: '/ingresos', label: 'Ventas e Ingresos', icon: <CircleDollarSign size={17} />, children: [
      { to: '/ingresos/facturas', label: 'Facturas de venta' }, { to: '/ingresos/recurrentes', label: 'Facturas recurrentes' }, { to: '/ingresos/pagos', label: 'Pagos recibidos' }, { to: '/ingresos/notas-credito', label: 'Notas de crédito' }, { to: '/ingresos/notas-debito', label: 'Notas de débito' }, { to: '/ingresos/anticipos', label: 'Anticipos de clientes' }, { to: '/ingresos/cotizaciones', label: 'Cotizaciones' }, { to: '/ingresos/conduces', label: 'Conduces' }, { to: '/ingresos/ordenes', label: 'Órdenes de venta' },
    ] },
    { to: '/gastos', label: 'Compras y Gastos', icon: <ShoppingCart size={17} />, children: [
      { to: '/gastos/facturas', label: 'Facturas de proveedores' }, { to: '/gastos/pagos', label: 'Pagos / Gastos' }, { to: '/gastos/anticipos', label: 'Anticipos a proveedores' }, { to: '/gastos/gastos-menores', label: 'Gastos menores' }, { to: '/gastos/pagos-recurrentes', label: 'Pagos recurrentes' }, { to: '/gastos/notas-debito', label: 'Notas de crédito en compras' }, { to: '/gastos/ordenes', label: 'Órdenes de compra' },
    ] },
    { to: '/servicios', label: 'Taller & Servicios Técnicos', icon: <Wrench size={17} /> },
    { to: '/proyectos', label: 'Proyectos y presupuestos', icon: <HardHat size={17} />, contract: 'projects' },
    { to: '/apu', label: 'Análisis de precios (APU)', icon: <Calculator size={17} />, contract: 'apu' },
    { to: '/hosteleria', label: 'POS Restaurante y Bar', icon: <Utensils size={17} />, contract: ['hospitality_restaurant', 'hospitality_bar'] },
    { to: '/punto-de-venta', label: 'Punto de Venta (POS)', icon: <Store size={17} /> },
  ] },
  { domain: 'Catálogo & Terceros', items: [
    { to: '/contactos', label: 'Clientes', icon: <Users size={17} />, children: [
      { to: '/contactos', label: 'Lista de clientes' }, { to: '/fidelizacion', label: 'Club de Puntos & Fidelización' }
    ] },
    { to: '/nomina', label: 'Nómina & Recursos Humanos', icon: <Briefcase size={17} />, children: [
      { to: '/nomina', label: 'Directorio de Colaboradores' }, { to: '/nomina/periodos', label: 'Procesamiento de Nómina' }, { to: '/nomina/prestaciones', label: 'Prestaciones Ley 16-92' }
    ] },
    { to: '/inventario', label: 'Control de Inventario', icon: <Package size={17} />, children: [
      { to: '/inventario/items', label: 'Productos y servicios' }, { to: '/inventario/promociones', label: 'Ofertas y Promociones' }, { to: '/reportes/valor-inventario', label: 'Valor de inventario' }, { to: '/inventario/traslados', label: 'Traslados de almacén' }, { to: '/inventario/ajustes', label: 'Ajustes de inventario' }, { to: '/inventario/listas-precios', label: 'Listas de precios' }, { to: '/inventario/almacenes', label: 'Almacenes' }, { to: '/inventario/categorias', label: 'Categorías' }, { to: '/inventario/atributos', label: 'Atributos' },
    ] },
  ] },
  { domain: 'Finanzas & Contabilidad', items: [
    { to: '/bancos', label: 'Tesorería y Bancos', icon: <Landmark size={17} /> },
    { to: '/contabilidad', label: 'Contabilidad General', icon: <BookOpen size={17} />, children: [ { to: '/contabilidad/saldos-iniciales', label: 'Saldos iniciales' }, { to: '/contabilidad/catalogo', label: 'Catálogo de cuentas' }, { to: '/contabilidad/entradas', label: 'Entradas de diario' }, { to: '/contabilidad/libro-diario', label: 'Libro diario' }, { to: '/contabilidad/periodos', label: 'Períodos contables' }, { to: '/contabilidad/activos-fijos', label: 'Activos fijos' } ] },
    { to: '/reportes', label: 'Centro de Reportes', icon: <BarChart3 size={17} /> },
  ] },
  { domain: 'Sistema', items: [ { to: '/configuracion', label: 'Configuración Global', icon: <Settings size={17} /> }, { to: '/habilitacion-facturacion-electronica', label: 'Habilitación e-CF (Beta)', icon: <FileText size={17} /> } ] },
];

export const SIMPLE_NAV: NavSection[] = [{ domain: 'Menú', items: [
  { to: '/', label: 'Inicio', icon: <Home size={17} /> },
  { to: '/ingresos/facturas', label: 'Ventas', icon: <CircleDollarSign size={17} /> },
  { to: '/ingresos/pagos', label: 'Cobros', icon: <CircleDollarSign size={17} /> },
  { to: '/servicios', label: 'Taller / Servicios', icon: <Wrench size={17} /> },
  { to: '/proyectos', label: 'Proyectos', icon: <HardHat size={17} />, contract: 'projects' },
  { to: '/apu', label: 'APU', icon: <Calculator size={17} />, contract: 'apu' },
  { to: '/hosteleria', label: 'Restaurante y Bar', icon: <Utensils size={17} />, contract: ['hospitality_restaurant', 'hospitality_bar'] },
  { to: '/pos', label: 'Caja / Punto de venta', icon: <Store size={17} /> },
  { to: '/contactos', label: 'Clientes', icon: <Users size={17} /> },
  { to: '/nomina', label: 'Nómina & RRHH', icon: <Briefcase size={17} /> },
  { to: '/fidelizacion', label: 'Club de Puntos', icon: <Gift size={17} /> },
  { to: '/inventario/items', label: 'Productos', icon: <Package size={17} /> },
  { to: '/inventario/promociones', label: 'Promociones', icon: <Tag size={17} /> },
  { to: '/gastos/pagos', label: 'Gastos', icon: <ShoppingCart size={17} /> },
  { to: '/reportes', label: 'Reportes', icon: <BarChart3 size={17} /> },
  { to: '/contabilidad', label: 'Contabilidad General', icon: <BookOpen size={17} />, children: [{ to: '/contabilidad/saldos-iniciales', label: 'Saldos iniciales' }] },
  { to: '/configuracion', label: 'Configuración', icon: <Settings size={17} /> },
] }];
