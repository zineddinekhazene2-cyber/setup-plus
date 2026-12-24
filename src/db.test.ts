import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { db, buy, sell, cancelDoc, payDebt, returnSale, exportData, importData } from './db';

const stock = async (id: number) => (await db.batches.where('variantId').equals(id).toArray()).reduce((s, b) => s + b.remainingQty, 0);
test('purchase, sale, debt payment and cancellation stay consistent', async () => {
  await buy([{ id: 1, qty: 10, price: '100' }, { id: 2, qty: 10, price: '300' }], '400', '1000');
  const costs = (await db.batches.toArray()).map(b => Number(b.landedUnitCostDzd));
  assert.equal(costs[0] * 10 + costs[1] * 10, 4400);
  await assert.rejects(async () => sell([{ id: 1, qty: -1, price: '200' }], '', ''));
  await assert.rejects(sell([{ id: 1, qty: 11, price: '200' }], '', ''));
  assert.equal(await stock(1), 10);
  await sell([{ id: 1, qty: 3, price: '200' }], '50', '100', 1);
  const [s] = await db.sales.toArray();
  assert.equal(Number(s.totalDzd), 550);
  assert.equal(Number(s.remainingDzd), 450);
  assert.equal(Number(s.totalCogsDzd), costs[0] * 3);
  await assert.rejects(cancelDoc('purchases', 1));
  await payDebt('sales', s.id, '450');
  await cancelDoc('sales', s.id);
  assert.equal(await stock(1), 10);
  assert.ok((await db.payments.toArray()).filter(p => p.direction === 'INCOMING').every(p => p.isReversed));
  await assert.rejects(cancelDoc('sales', s.id));
  await cancelDoc('purchases', 1);
  assert.equal(await stock(1), 0);
});

test('partial returns cut debt first, refund exactly the total, and survive a ZIP backup', async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await db.products.add({ id: 1, name: 'x', image: 'data:image/jpeg;base64,AQID' });
  await buy([{ id: 1, qty: 3, price: '50' }], '', '');
  await sell([{ id: 1, qty: 3, price: '100' }], '100', '50', 1);
  const [s] = await db.sales.toArray();
  await returnSale(s.id, 1, 1);
  assert.equal(Number((await db.sales.get(s.id)).remainingDzd), 83.33);
  await returnSale(s.id, 1, 2);
  await assert.rejects(returnSale(s.id, 1, 1));
  const r = await db.returns.toArray();
  assert.equal(r.reduce((a, x) => a + Math.round(x.refundAmountDzd * 100), 0), 20000);
  assert.equal(await stock(1), 3);
  assert.equal(Number((await db.sales.get(s.id)).paidDzd), 0);
  const zip = await exportData();
  await db.products.clear();
  await importData(zip);
  assert.equal((await db.products.get(1)).image, 'data:image/jpeg;base64,AQID');
});

test('original POS and return rules', async () => {
  await Promise.all(db.tables.map(t => t.clear()));
  await buy([{ id: 1, qty: 2, price: '50' }], '', '');
  await assert.rejects(sell([{ id: 1, qty: 1, price: '100' }], '', '0'));
  await sell([{ id: 1, qty: 1, price: '100' }], '', '500');
  const [s] = await db.sales.toArray();
  assert.equal(Number(s.paidDzd), 100);
  await returnSale(s.id, 1, 1, false);
  assert.equal(await stock(1), 1);
  assert.equal((await db.sales.get(s.id)).status, 'RETURNED');
});
