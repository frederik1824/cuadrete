// Etiquetas legibles de los tipos de documento que devuelven los reportes (el servidor envía el código interno).
const DOC_TYPE_LABELS: Record<string, string> = {
  invoice: 'Factura',
  credit_note: 'Nota de crédito',
  sales_debit_note: 'Nota de débito',
  bill: 'Factura de compra',
  minor_expense: 'Gasto menor',
  debit_note: 'Nota de crédito de proveedor',
  payment: 'Cobro',
  advance: 'Anticipo aplicado',
};

export const docTypeLabel = (type: string) => DOC_TYPE_LABELS[type] || type;
