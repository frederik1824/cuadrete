import { Router } from 'express';
import { salesReports } from './reports-sales.js';
import { adminReports } from './reports-admin.js';
import { ledgerReports } from './reports-ledger.js';
import { exportReports } from './reports-export.js';

// Reportes nuevos agrupados por familia. Se monta bajo /api/reports (permisos: módulo reports).
export const reportsExtra = Router();
reportsExtra.use(salesReports);
reportsExtra.use(adminReports);
reportsExtra.use(ledgerReports);
reportsExtra.use(exportReports);
