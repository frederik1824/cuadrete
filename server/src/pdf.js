import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { get } from './db.js';
import { entity } from './legal.js';

const FISCAL_TITLES = {
  B01: 'Factura de crédito fiscal', B02: 'Factura de consumo', B03: 'Nota de débito', B04: 'Nota de crédito',
  B14: 'Factura de régimen especial', B15: 'Factura gubernamental',
  E31: 'Factura de crédito fiscal electrónica', E32: 'Factura de consumo electrónica', E33: 'Nota de débito electrónica',
  E34: 'Nota de crédito electrónica', E44: 'Régimen especial electrónica', E45: 'Gubernamental electrónica',
};
const DOC_TITLES = {
  invoice: 'Factura de venta', quote: 'Cotización', order: 'Orden de venta', credit_note: 'Nota de crédito',
  remission: 'Conduce', sales_debit_note: 'Nota de débito',
};
const PRINT_DEFAULTS = { color: '#002D5D', show_logo: true, show_reference: true, show_discount: true, show_signatures: false };

const nf = new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n) => `RD$ ${nf.format(Number(n) || 0)}`;
const qty = (n) => new Intl.NumberFormat('es-DO', { maximumFractionDigits: 2 }).format(Number(n) || 0);
const fdate = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');

export const formatRnc = (v) => {
  if (!v) return '';
  const s = String(v).replace(/\D/g, '');
  if (s.length === 9) return `${s[0]}-${s.slice(1, 3)}-${s.slice(3, 8)}-${s[8]}`;
  if (s.length === 11) return `${s.slice(0, 3)}-${s.slice(3, 10)}-${s[10]}`;
  return String(v);
};

export const docTitle = (d) => (d.number && FISCAL_TITLES[d.number.slice(0, 3)]) || DOC_TITLES[d.doc_type] || 'Documento';

export function invoicePdfReturnState({ status, total, credited, doc_type = 'invoice' }) {
  const credit = Number(credited) || 0;
  if (doc_type !== 'invoice' || status === 'void' || status === 'draft' || credit <= 0.004) return 'none';
  return credit >= Number(total) - 0.005 ? 'full' : 'partial';
}

export function invoicePdfStatusLabel(document) {
  const state = invoicePdfReturnState(document);
  if (state === 'full') return 'DEVUELTA';
  const docType = document.doc_type || 'invoice';
  return document.status === 'closed' ? (docType === 'invoice' ? 'COBRADA' : 'COMPLETADA')
    : document.status === 'void' ? 'ANULADA' : document.status === 'draft' ? 'BORRADOR' : 'PENDIENTE';
}

/** Imagen del logo como Buffer (pdfkit solo admite PNG y JPG). */
function logoBuffer(dataUrl) {
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/.exec(dataUrl || '');
  return m ? Buffer.from(m[2], 'base64') : null;
}

function lineTaxes(l) {
  if (l.taxes) { try { return JSON.parse(l.taxes); } catch { /* formato inválido */ } }
  return l.tax_amount ? [{ name: `ITBIS ${l.tax_rate}%`, amount: l.tax_amount }] : [];
}

/**
 * Genera el PDF de un documento de venta (objeto devuelto por loadDoc) y resuelve con un Buffer.
 */
export async function salesDocPdf(cid, d) {
  const credited = d.doc_type === 'invoice' ? get(`SELECT COALESCE(SUM(total),0) total FROM sales_docs
    WHERE company_id=? AND related_id=? AND doc_type='credit_note' AND status<>'void'`, cid, d.id).total : 0;
  const returnState = invoicePdfReturnState({ status: d.status, total: d.total, credited, doc_type: d.doc_type });
  const company = get('SELECT * FROM companies WHERE id=?', cid);
  const ps = { ...PRINT_DEFAULTS, ...JSON.parse(company.print_settings || '{}') };
  const brandColor = /^#[0-9a-f]{6}$/i.test(ps.color) ? ps.color : PRINT_DEFAULTS.color;
  const qr = d.timbre_url ? await QRCode.toBuffer(d.timbre_url, { margin: 0, width: 220 }) : null;

  const doc = new PDFDocument({
    size: 'LETTER',
    margin: 36,
    bufferPages: true,
    info: { Title: `${docTitle(d)} ${d.number || ''}`.trim(), Author: company.name }
  });

  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const L = 36;
  const R = doc.page.width - 36; // 612 - 36 = 576
  const W = R - L; // 540

  const ink = '#0f172a';
  const inkSecondary = '#334155';
  const muted = '#64748b';
  const borderCol = '#e2e8f0';
  const borderLight = '#f1f5f9';
  const cardBg = '#f8fafc';

  // ==========================================
  // 1. ENCABEZADO: EMPRESA (IZQ) + CAJA FISCAL (DER)
  // ==========================================
  const startY = 36;
  const fiscalBoxWidth = 224;
  const fiscalBoxX = R - fiscalBoxWidth;
  const companyWidth = W - fiscalBoxWidth - 20;

  const fiscalTitle = docTitle(d).toUpperCase();
  const boxPad = 12;

  let fiscalBoxH = 88;
  if (d.number && /^[BE]\d/.test(d.number) && d.template_valid_until && !['credit_note', 'sales_debit_note'].includes(d.doc_type)) {
    fiscalBoxH += 14;
  }
  if (d.status) fiscalBoxH += 18;

  // Contenedor caja fiscal
  doc.roundedRect(fiscalBoxX, startY, fiscalBoxWidth, fiscalBoxH, 6)
    .fillAndStroke(cardBg, borderCol);

  // Barra de acento superior
  doc.save();
  doc.roundedRect(fiscalBoxX, startY, fiscalBoxWidth, 4, 3).clip();
  doc.rect(fiscalBoxX, startY, fiscalBoxWidth, 4).fill(brandColor);
  doc.restore();

  // Contenido caja fiscal
  let fy = startY + 12;
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(brandColor)
    .text(fiscalTitle, fiscalBoxX + boxPad, fy, { width: fiscalBoxWidth - boxPad * 2, align: 'center', characterSpacing: 0.4 });
  fy += 15;

  const docNum = d.number || 'BORRADOR';
  doc.font('Helvetica-Bold').fontSize(16).fillColor(ink)
    .text(docNum, fiscalBoxX + boxPad, fy, { width: fiscalBoxWidth - boxPad * 2, align: 'center' });
  fy += 22;

  if (d.number && /^[BE]\d/.test(d.number) && d.template_valid_until && !['credit_note', 'sales_debit_note'].includes(d.doc_type)) {
    doc.font('Helvetica').fontSize(8).fillColor(muted)
      .text(`Válido hasta: ${fdate(d.template_valid_until)}`, fiscalBoxX + boxPad, fy, { width: fiscalBoxWidth - boxPad * 2, align: 'center' });
    fy += 15;
  }

  // Estado del documento con badge
  const statusLabels = {
    closed: { text: invoicePdfStatusLabel({ ...d, credited }), bg: returnState === 'full' ? '#f1f5f9' : '#ecfdf5', textCol: returnState === 'full' ? '#64748b' : '#059669', border: returnState === 'full' ? '#cbd5e1' : '#a7f3d0' },
    open: { text: 'PENDIENTE', bg: '#fffbeb', textCol: '#b45309', border: '#fde68a' },
    void: { text: 'ANULADA', bg: '#fef2f2', textCol: '#dc2626', border: '#fecaca' },
    draft: { text: 'BORRADOR', bg: '#f1f5f9', textCol: '#64748b', border: '#cbd5e1' },
  };
  const st = returnState === 'full' ? statusLabels.closed : statusLabels[d.status] || statusLabels.open;
  const badgeW = 90;
  const badgeH = 15;
  const badgeX = fiscalBoxX + (fiscalBoxWidth - badgeW) / 2;
  doc.roundedRect(badgeX, fy, badgeW, badgeH, 4).fillAndStroke(st.bg, st.border);
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(st.textCol)
    .text(st.text, badgeX, fy + 3.5, { width: badgeW, align: 'center', characterSpacing: 0.5 });
  if (returnState === 'partial') {
    doc.font('Helvetica').fontSize(7).fillColor(muted)
      .text(`DEVOLUCIÓN PARCIAL · ${money(credited)}`, fiscalBoxX + boxPad, fy + 18, { width: fiscalBoxWidth - boxPad * 2, align: 'center' });
  }

  // Datos de la empresa (lado izquierdo)
  let cy = startY;
  const logo = ps.show_logo && logoBuffer(company.logo_pdf || company.logo);
  if (logo) {
    try {
      doc.image(logo, L, cy, { fit: [companyWidth, 54] });
      cy += 58;
    } catch { /* ignorar logo si no es válido */ }
  }

  const companyDisplayName = company.trade_name || company.name;
  doc.font('Helvetica-Bold').fontSize(16).fillColor(ink)
    .text(companyDisplayName, L, cy, { width: companyWidth });
  cy = doc.y + 3;

  if (company.trade_name && company.trade_name !== company.name) {
    doc.font('Helvetica').fontSize(9).fillColor(muted)
      .text(company.name, L, cy, { width: companyWidth });
    cy = doc.y + 2;
  }

  if (company.rnc) {
    const rncFormatted = formatRnc(company.rnc);
    const rncText = `RNC: ${rncFormatted}`;
    doc.font('Helvetica-Bold').fontSize(8.5);
    const rncWidth = doc.widthOfString(rncText) + 12;
    doc.roundedRect(L, cy, rncWidth, 14, 3).fillAndStroke('#f1f5f9', '#e2e8f0');
    doc.fillColor(inkSecondary).text(rncText, L + 6, cy + 3);
    cy += 18;
  }

  const addressLine = [company.address, company.city].filter(Boolean).join(', ');
  if (addressLine) {
    doc.font('Helvetica').fontSize(8.5).fillColor(muted)
      .text(addressLine, L, cy, { width: companyWidth });
    cy = doc.y + 2;
  }
  const contactLine = [company.phone, company.email].filter(Boolean).join('  ·  ');
  if (contactLine) {
    doc.font('Helvetica').fontSize(8.5).fillColor(muted)
      .text(contactLine, L, cy, { width: companyWidth });
    cy = doc.y + 2;
  }

  let y = Math.max(cy, startY + fiscalBoxH) + 16;

  // ==========================================
  // 2. TARJETAS DE CLIENTE Y CONDICIONES
  // ==========================================
  const cardW = (W - 14) / 2;
  const cardH = 88;

  // Tarjeta 1: Facturado A
  const c1X = L;
  doc.roundedRect(c1X, y, cardW, cardH, 6).fillAndStroke(cardBg, borderCol);
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(brandColor)
    .text('FACTURADO A', c1X + 10, y + 8, { characterSpacing: 0.5 });

  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(ink)
    .text(d.contact_name || 'Cliente general', c1X + 10, y + 21, { width: cardW - 20, ellipsis: true });

  let c1SubY = y + 36;
  if (d.contact_identification) {
    const idType = d.contact_id_type || 'RNC';
    const idFormatted = idType === 'RNC' || idType === 'Cédula' ? formatRnc(d.contact_identification) : d.contact_identification;
    doc.font('Helvetica').fontSize(8.5).fillColor(muted).text(`${idType}: `, c1X + 10, c1SubY, { continued: true });
    doc.font('Helvetica-Bold').fillColor(inkSecondary).text(idFormatted);
    c1SubY = doc.y + 2;
  }
  const custAddr = [d.contact_address, d.contact_city].filter(Boolean).join(', ');
  if (custAddr) {
    doc.font('Helvetica').fontSize(8).fillColor(muted).text(custAddr, c1X + 10, c1SubY, { width: cardW - 20, maxLines: 1 });
    c1SubY = doc.y + 2;
  }
  const custPhone = [d.contact_phone, d.contact_email].filter(Boolean).join('  ·  ');
  if (custPhone) {
    doc.font('Helvetica').fontSize(8).fillColor(muted).text(custPhone, c1X + 10, c1SubY, { width: cardW - 20, maxLines: 1 });
  }

  // Tarjeta 2: Detalles del Documento
  const c2X = L + cardW + 14;
  doc.roundedRect(c2X, y, cardW, cardH, 6).fillAndStroke(cardBg, borderCol);
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(brandColor)
    .text('DETALLES DEL DOCUMENTO', c2X + 10, y + 8, { characterSpacing: 0.5 });

  const kvList = [
    ['Fecha de emisión:', fdate(d.date)],
    [d.doc_type === 'quote' ? 'Válida hasta:' : 'Vencimiento:', ['credit_note'].includes(d.doc_type) ? null : fdate(d.due_date)],
    ['Condición:', d.doc_type === 'invoice' ? (d.payment_method === 'credit' ? 'Crédito' : 'Contado') : null],
    ['Vendedor:', d.seller || null],
    ['NCF modificado:', ['credit_note', 'sales_debit_note'].includes(d.doc_type) ? d.related_number : null],
  ].filter(([_, v]) => Boolean(v));

  let c2RowY = y + 22;
  for (const [lbl, val] of kvList) {
    doc.font('Helvetica').fontSize(8).fillColor(muted).text(lbl, c2X + 10, c2RowY, { width: 95 });
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(inkSecondary).text(String(val), c2X + 108, c2RowY, { width: cardW - 118, align: 'right' });
    c2RowY += 14;
  }

  y += cardH + 16;

  // ==========================================
  // 3. TABLA DE PRODUCTOS / SERVICIOS
  // ==========================================
  const showDisc = ps.show_discount !== false;
  const cols = [
    { k: 'desc', label: 'DESCRIPCIÓN', w: W - (showDisc ? 315 : 275), align: 'left' },
    { k: 'qty', label: 'CANT.', w: 36, align: 'right' },
    { k: 'price', label: 'PRECIO', w: 75, align: 'right' },
    ...(showDisc ? [{ k: 'disc', label: 'DESC.', w: 44, align: 'right' }] : []),
    { k: 'tax', label: 'IMPUESTOS', w: 75, align: 'right' },
    { k: 'total', label: 'TOTAL', w: 85, align: 'right' },
  ];

  const headerH = 22;
  const isVanguardia = ps.template === 'vanguardia';
  const isEsencia = ps.template === 'esencia';
  const isFiscalPro = ps.template === 'fiscalpro';

  const renderTableHeader = (curY) => {
    const tableBg = isVanguardia ? '#0F172A' : isFiscalPro ? '#f1f5f9' : cardBg;
    doc.rect(L, curY, W, headerH).fill(tableBg);
    doc.moveTo(L, curY).lineTo(R, curY).lineWidth(1).strokeColor(isVanguardia ? '#0F172A' : borderCol).stroke();
    doc.moveTo(L, curY + headerH).lineTo(R, curY + headerH).lineWidth(1).strokeColor(isEsencia ? brandColor : '#cbd5e1').stroke();

    let cx = L;
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(isVanguardia ? '#ffffff' : inkSecondary);
    for (const c of cols) {
      doc.text(c.label, cx + 4, curY + 7, { width: c.w - 8, align: c.align, characterSpacing: 0.2 });
      cx += c.w;
    }
    return curY + headerH;
  };

  y = renderTableHeader(y);

  for (let idx = 0; idx < d.lines.length; idx++) {
    const l = d.lines[idx];
    const name = l.item_name || l.category_name || l.description || '';
    const subParts = [
      ps.show_reference !== false && l.item_reference ? `Ref. ${l.item_reference}` : null,
      l.description && l.description !== name ? l.description : null,
    ].filter(Boolean);
    const subText = subParts.join('  ·  ');

    const taxes = lineTaxes(l);
    const vals = {
      qty: qty(l.quantity),
      price: money(l.price),
      disc: l.discount_pct ? `${qty(l.discount_pct)}%` : '—',
      tax: l.tax_amount ? money(l.tax_amount) : taxes.length || l.tax_id ? 'Exento' : '—',
      total: money(l.total),
    };

    doc.font('Helvetica-Bold').fontSize(8.5);
    const nameH = doc.heightOfString(name, { width: cols[0].w - 16 });
    let subH = 0;
    if (subText) {
      doc.font('Helvetica').fontSize(7.5);
      subH = doc.heightOfString(subText, { width: cols[0].w - 16 }) + 2;
    }
    const rowContentH = Math.max(nameH + subH, 14);
    const rowPadding = 8;
    const totalRowH = rowContentH + rowPadding * 2;

    if (y + totalRowH > doc.page.height - 70) {
      doc.addPage();
      y = 36;
      y = renderTableHeader(y);
    }

    if (idx % 2 === 1) {
      doc.rect(L, y, W, totalRowH).fill('#fafafa');
    }

    let cx = L;
    const itemX = cx + 8;
    const textY = y + rowPadding;

    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(ink)
      .text(name, itemX, textY, { width: cols[0].w - 12 });
    if (subText) {
      doc.font('Helvetica').fontSize(7.5).fillColor(muted)
        .text(subText, itemX, doc.y + 1, { width: cols[0].w - 12 });
    }
    cx += cols[0].w;

    for (let cIdx = 1; cIdx < cols.length; cIdx++) {
      const c = cols[cIdx];
      const isTotal = c.k === 'total';
      doc.font(isTotal ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(isTotal ? 9 : 8.5)
        .fillColor(isTotal ? ink : inkSecondary)
        .text(vals[c.k], cx + 4, textY + (nameH > 14 ? 1 : 0), { width: c.w - 8, align: c.align });
      cx += c.w;
    }

    y += totalRowH;
    doc.moveTo(L, y).lineTo(R, y).lineWidth(0.5).strokeColor(borderLight).stroke();
  }

  y += 12;

  // ==========================================
  // 4. TOTALES (DER) + TÉRMINOS / NOTAS (IZQ)
  // ==========================================
  const totalsWidth = 230;
  const totalsX = R - totalsWidth;
  const notesWidth = W - totalsWidth - 20;

  const groups = {};
  for (const l of d.lines) for (const t of lineTaxes(l)) if (t.amount) groups[t.name] = (groups[t.name] || 0) + t.amount;

  const totalsRows = [
    ['Subtotal', money(d.subtotal), false],
    ...(d.discount > 0 ? [['Descuento', `- ${money(d.discount)}`, false, '#d97706']] : []),
    ...Object.entries(groups).map(([k, v]) => [k, money(v), false]),
  ];

  const retentions = d.retentions?.length ? d.retentions.map((r) => [r.name, `- ${money(r.amount)}`])
    : [...(d.itbis_withheld > 0 ? [['ITBIS retenido', `- ${money(d.itbis_withheld)}`]] : []), ...(d.isr_withheld > 0 ? [['ISR retenido', `- ${money(d.isr_withheld)}`]] : [])];

  const totalsBoxHeight = (totalsRows.length + retentions.length) * 17 + 42 + (d.balance > 0 && d.paid > 0 ? 18 : 0);

  // La tarjeta de notas y términos crece con su contenido (antes tenía la altura del cuadro de totales y el texto
  // largo se salía de ella). Solo si no cabe ni en una página completa se recorta el último bloque con «…».
  const termsText = d.terms || company.invoice_terms;
  const noteBlocks = [
    d.void_reason && { label: 'MOTIVO DE ANULACIÓN', text: d.void_reason, color: '#dc2626', bold: true, size: 8 },
    d.notes && { label: 'NOTAS', text: d.notes, color: '#475569', size: 8 },
    termsText && { label: 'TÉRMINOS Y CONDICIONES', text: termsText, color: '#475569', size: 8 },
    d.footer && { label: null, text: d.footer, color: muted, size: 7.5 },
  ].filter(Boolean);
  const notesTextWidth = notesWidth - 24;
  const noteFont = (block) => (block.bold ? 'Helvetica-Bold' : 'Helvetica');
  const blockHeight = (block, maxLines) => {
    doc.font(noteFont(block)).fontSize(block.size);
    const lineHeight = doc.currentLineHeight(true);
    const full = doc.heightOfString(block.text, { width: notesTextWidth });
    const height = maxLines ? Math.min(full, lineHeight * maxLines) : full;
    return (block.label ? 12 : 0) + height + 8;
  };
  const notesNaturalHeight = noteBlocks.length ? 10 + noteBlocks.reduce((sum, block) => sum + blockHeight(block), 0) + 2 : 0;
  const pageUsable = doc.page.height - 60 - 36;
  const notesBoxH = noteBlocks.length ? Math.max(totalsBoxHeight, 70, Math.min(notesNaturalHeight, pageUsable)) : 0;

  if (y + Math.max(totalsBoxHeight, notesBoxH) > doc.page.height - 60) {
    doc.addPage();
    y = 36;
  }

  const totalsStartY = y;
  doc.roundedRect(totalsX, totalsStartY, totalsWidth, totalsBoxHeight, 6)
    .fillAndStroke(cardBg, borderCol);

  let ty = totalsStartY + 10;
  const rowPad = 12;

  for (const [k, v, _isBold, color] of totalsRows) {
    doc.font('Helvetica').fontSize(8.5).fillColor(muted)
      .text(k, totalsX + rowPad, ty, { width: 105 });
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(color || inkSecondary)
      .text(v, totalsX + 110, ty, { width: totalsWidth - 110 - rowPad, align: 'right' });
    ty += 16;
  }

  for (const [k, v] of retentions) {
    doc.font('Helvetica').fontSize(8.5).fillColor(muted)
      .text(k, totalsX + rowPad, ty, { width: 105 });
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#d97706')
      .text(v, totalsX + 110, ty, { width: totalsWidth - 110 - rowPad, align: 'right' });
    ty += 16;
  }

  doc.moveTo(totalsX, ty + 2).lineTo(totalsX + totalsWidth, ty + 2).lineWidth(1).strokeColor(borderCol).stroke();
  ty += 6;

  doc.save();
  doc.roundedRect(totalsX + 6, ty, totalsWidth - 12, 26, 4).fill(brandColor);
  doc.font('Helvetica-Bold').fontSize(9).fillColor('#ffffff')
    .text('TOTAL A PAGAR', totalsX + 14, ty + 8, { characterSpacing: 0.5 });
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#ffffff')
    .text(money(d.total), totalsX + 110, ty + 7, { width: totalsWidth - 122, align: 'right' });
  doc.restore();
  ty += 32;

  if (d.doc_type === 'invoice' && d.status !== 'void' && d.paid > 0) {
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(muted)
      .text('Saldo pendiente:', totalsX + rowPad, ty, { width: 105 });
    doc.font('Helvetica-Bold').fontSize(9).fillColor(d.balance > 0 ? '#d97706' : '#059669')
      .text(money(d.balance), totalsX + 110, ty, { width: totalsWidth - 110 - rowPad, align: 'right' });
    ty += 16;
  }

  // Notas, términos y condiciones
  const ny = y;
  if (noteBlocks.length) {
    doc.roundedRect(L, ny, notesWidth, notesBoxH, 6).fillAndStroke(cardBg, borderCol);

    let nContentY = ny + 10;
    const bottomLimit = ny + notesBoxH - 8;
    for (const block of noteBlocks) {
      if (block.label) {
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(block.color === '#dc2626' ? block.color : brandColor)
          .text(block.label, L + 12, nContentY, { characterSpacing: 0.5 });
        nContentY += 12;
      }
      doc.font(noteFont(block)).fontSize(block.size).fillColor(block.color);
      const lineHeight = doc.currentLineHeight(true);
      const fits = Math.floor((bottomLimit - nContentY) / lineHeight);
      const needed = Math.ceil(doc.heightOfString(block.text, { width: notesTextWidth }) / lineHeight);
      const options = { width: notesTextWidth };
      if (needed > fits) { options.height = Math.max(lineHeight, fits * lineHeight); options.ellipsis = true; }
      doc.text(block.text, L + 12, nContentY, options);
      nContentY = doc.y + 8;
    }
  }

  y = Math.max(ty, ny + totalsBoxHeight, noteBlocks.length ? ny + notesBoxH : 0) + 14;

  // ==========================================
  // 5. TIMBRE ELECTRÓNICO (e-CF) Y FIRMAS
  // ==========================================
  if (qr) {
    if (y + 80 > doc.page.height - 45) { doc.addPage(); y = 36; }
    doc.roundedRect(L, y, W, 72, 6).fillAndStroke(cardBg, borderCol);
    doc.image(qr, L + 10, y + 8, { width: 56 });
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(inkSecondary)
      .text('COMPROBANTE FISCAL ELECTRÓNICO (e-CF)', L + 76, y + 12);
    doc.font('Helvetica').fontSize(8).fillColor(muted)
      .text('Código de seguridad: ', L + 76, doc.y + 4, { continued: true })
      .font('Helvetica-Bold').fillColor(ink).text(d.ecf_security_code || '—');
    if (d.ecf_signed_at) {
      doc.font('Helvetica').fontSize(7.5).fillColor(muted)
        .text(`Firmado digitalmente: ${d.ecf_signed_at}`, L + 76, doc.y + 2);
    }
    doc.font('Helvetica').fontSize(7.5).fillColor(muted)
      .text('Escanee este código QR para verificar la validez y autenticidad fiscal en el portal de la DGII.', L + 76, doc.y + 3);
    y += 82;
  }

  if (ps.show_signatures) {
    if (y + 60 > doc.page.height - 45) { doc.addPage(); y = 36; }
    y += 32;
    const sw = (W - 40) / 2;
    for (const [i, t] of ['Entregado por / Firma autorizada', 'Recibido conforme / Firma cliente'].entries()) {
      const sx = L + i * (sw + 40);
      doc.moveTo(sx, y).lineTo(sx + sw, y).lineWidth(0.8).strokeColor(borderCol).stroke();
      doc.font('Helvetica').fontSize(8).fillColor(muted).text(t, sx, y + 4, { width: sw, align: 'center' });
    }
    y += 24;
  }

  // ==========================================
  // 6. PIE DE PÁGINA EN TODAS LAS HOJAS
  // ==========================================
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    const footY = doc.page.height - 28;

    doc.moveTo(L, footY - 6).lineTo(R, footY - 6).lineWidth(0.5).strokeColor(borderCol).stroke();

    const companyPart = `${company.name}${company.rnc ? `  ·  RNC ${company.rnc}` : ''}`;
    doc.font('Helvetica').fontSize(7.5).fillColor(muted)
      .text(companyPart, L, footY, { width: W / 2, align: 'left' });

    doc.font('Helvetica').fontSize(7.5).fillColor(muted)
      .text(`Página ${i + 1} de ${range.count}`, R - 100, footY, { width: 100, align: 'right' });
  }

  doc.end();
  return done;
}

export async function subscriptionReceiptPdf(payment) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 54, info: { Title: `Recibo ${payment.receipt_number}`, Author: entity.ENTIDAD || 'DevsDesign' } });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const entityName = entity.ENTIDAD || 'DEVSDESIGN SRL';
  doc.font('Helvetica-Bold').fontSize(19).fillColor('#14233a').text(entityName);
  doc.font('Helvetica').fontSize(10).fillColor('#64748b').text(`RNC ${entity.RNC || '—'} · ${entity.DIRECCION || ''}`);
  doc.moveDown(2).font('Helvetica-Bold').fontSize(17).fillColor('#14233a').text('Recibo de pago de suscripción');
  doc.moveDown().font('Helvetica').fontSize(11).fillColor('#334155');
  const rows = [
    ['Número', payment.receipt_number], ['Fecha de pago', String(payment.paid_at).slice(0, 10)],
    ['Cliente', payment.company_name], ['RNC del cliente', payment.company_rnc || '—'],
    ['Plan', payment.plan_name], ['Período', `${payment.period_start} al ${payment.period_end}`],
    ['Monto', `USD ${Number(payment.amount_usd).toFixed(2)}`], ['Referencia', payment.reference || '—'],
  ];
  for (const [label, value] of rows) {
    doc.font('Helvetica-Bold').text(`${label}: `, { continued: true });
    doc.font('Helvetica').text(String(value));
    doc.moveDown(0.5);
  }
  doc.moveDown().fontSize(9).fillColor('#64748b').text('Este recibo corresponde al pago del servicio de suscripción y no es un comprobante fiscal.');
  doc.end();
  return done;
}
