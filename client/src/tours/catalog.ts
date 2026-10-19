import { TourDefinition } from './types';
import { bienvenida } from './bienvenida';
import { facturacion } from './facturacion';
import { contactos } from './contactos';
import { inventario } from './inventario';
import { pos } from './pos';
import { reportes } from './reportes';
import { configuracion } from './configuracion';

export const TOUR_CATALOG: TourDefinition[] = [bienvenida, facturacion, contactos, inventario, pos, reportes, configuracion];
