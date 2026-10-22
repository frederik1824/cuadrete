import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoiceReturnState as state } from './invoice-return-state.mjs';

test('estado derivado de devolución de factura', () => {
  assert.equal(state({ status: 'closed', total: 200, credited: 200 }), 'full');
  assert.equal(state({ status: 'closed', total: 200, credited: 199.995 }), 'full');
  assert.equal(state({ status: 'closed', total: 200, credited: 80 }), 'partial');
  assert.equal(state({ status: 'closed', total: 200, credited: 0 }), 'none');
  assert.equal(state({ status: 'void', total: 200, credited: 200 }), 'none');
  assert.equal(state({ status: 'draft', total: 200, credited: 200 }), 'none');
  assert.equal(state({ status: 'closed', total: 200, credited: 0.004 }), 'none');
  assert.equal(state({ status: 'closed', total: 200, credited: 0.005 }), 'partial');
  assert.equal(state({ status: 'closed', total: 0, credited: 1 }), 'full');
  assert.equal(state({ status: 'closed', total: 0, credited: 0 }), 'none');
});
