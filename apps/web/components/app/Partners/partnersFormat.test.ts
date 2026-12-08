import { test } from 'node:test';
import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import type { PartnerMeResponse } from '@gensmart/shared';
import { commissionStatusInfo, formatPartnerUsd, partnerLink, partnerView, qrFileName } from './partnersFormat';

test('enlace de socio: la raíz del sitio con ?ref=', () => {
  assert.equal(partnerLink('GENNER-4K7'), 'https://www.gensmart.co/?ref=GENNER-4K7');
});

test('montos en USD con dos decimales y signo en los ajustes', () => {
  assert.equal(formatPartnerUsd(7.25, 'en'), '$7.25');
  assert.equal(formatPartnerUsd(20, 'en'), '$20.00');
  assert.equal(formatPartnerUsd(-7.25, 'en'), '-$7.25');
  assert.equal(formatPartnerUsd(1234.5, 'es'), 'US$1.234,50');
  assert.equal(formatPartnerUsd(0, 'es'), 'US$0,00');
});

const program = { percent: 25, invoices: 12, bonusUsd: 20, bonusOnInvoice: 2 };
const partner = (status: 'applied' | 'approved' | 'rejected' | 'suspended') =>
  ({ partner: { status, tier: 'referral', code: '', createdAt: '', terms: program, termsVersion: 'v' }, program, termsVersion: 'v', dashboard: null }) as PartnerMeResponse;

test('estados del panel', () => {
  assert.equal(partnerView(null, false), 'loading');
  assert.equal(partnerView(null, true), 'error');
  assert.equal(partnerView({ partner: null, program, termsVersion: 'v' }, false), 'join');
  for (const s of ['applied', 'approved', 'rejected', 'suspended'] as const) assert.equal(partnerView(partner(s), false), s);
});

test('estado de cada comisión: pendiente con fecha, anulada con motivo, ajuste sin fecha', () => {
  assert.deepEqual(commissionStatusInfo({ status: 'pending', kind: 'commission', voidReason: null }), { key: 'pending', showHoldDate: true });
  assert.deepEqual(commissionStatusInfo({ status: 'pending', kind: 'adjustment', voidReason: null }), { key: 'adjustmentPending', showHoldDate: false });
  assert.deepEqual(commissionStatusInfo({ status: 'voided', kind: 'bonus', voidReason: 'refunded' }), { key: 'voidedRefunded', showHoldDate: false });
  assert.deepEqual(commissionStatusInfo({ status: 'paid', kind: 'commission', voidReason: null }), { key: 'paid', showHoldDate: false });
});

test('QR: SVG y PNG del enlace, con nombre de archivo', async () => {
  const link = partnerLink('GENNER-4K7');
  const svg = await QRCode.toString(link, { type: 'svg', margin: 2 });
  assert.match(svg, /^<svg[^>]+viewBox/);
  const png = await QRCode.toDataURL(link, { margin: 2, width: 512 });
  assert.match(png, /^data:image\/png;base64,/);
  assert.equal(qrFileName('GENNER-4K7', 'svg'), 'gensmart-genner-4k7.svg');
});
