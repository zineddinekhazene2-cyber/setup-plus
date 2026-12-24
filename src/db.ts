import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import Dexie, { type Table } from 'dexie';
import { d, roundMoneyStr, pickFefoBatches, allocatePurchaseLandedCosts } from './lib/money';
export const db = new Dexie('setupplus') as Dexie & Record<'products'|'batches'|'moves'|'sales'|'purchases'|'payments'|'expenses'|'parties'|'calcs'|'returns', Table<any, number>>;
db.version(1).stores({ products: '++id,name', batches: '++id,variantId', moves: '++id,variantId', sales: '++id', purchases: '++id', payments: '++id', expenses: '++id' });
db.version(2).stores({ parties: '++id,type' });
db.version(3).stores({ calcs: '++id' });
db.version(4).stores({ returns: '++id' });
const now = () => new Date().toISOString();
const check = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };

export function buy(lines: { id: number; qty: number; price: string }[], shipping: string, paid: string, partyId = 0) {
  check(lines.length > 0 && lines.every(l => l.id && Number.isInteger(l.qty) && l.qty > 0 && d(l.price || -1).gte(0)) && d(shipping || 0).gte(0), 'تحقق من المنتجات والكميات والأسعار');
  const a = allocatePurchaseLandedCosts({ items: lines.map(l => ({ variantId: l.id, qty: l.qty, unitPriceForeign: l.price })), exchangeRateUsed: 1, shippingCostDzd: shipping || 0, transportCostDzd: 0, extraFeesDzd: 0 });
  const p = d(paid || 0);
  check(p.gte(0) && p.lte(a.totalDzd), 'المبلغ المدفوع غير صالح');
  return db.transaction('rw', db.purchases, db.batches, db.moves, db.payments, async () => {
    const date = now();
    const ref = await db.purchases.add({ partyId, date, items: a.items, totalDzd: a.totalDzd, paidDzd: roundMoneyStr(p), remainingDzd: roundMoneyStr(d(a.totalDzd).minus(p)), status: 'RECEIVED' });
    for (const [i, l] of lines.entries()) {
      await db.batches.add({ variantId: l.id, remainingQty: l.qty, purchaseId: ref, qty: l.qty, landedUnitCostDzd: a.items[i].landedUnitCostDzd, receivedAt: date, expiryDate: null });
      await db.moves.add({ variantId: l.id, qty: l.qty, type: 'PURCHASE', ref, date });
    }
    if (p.gt(0)) await db.payments.add({ doc: 'purchases:' + ref, direction: 'OUTGOING', amountDzd: roundMoneyStr(p), isReversed: false, date });
  });
}
export function sell(cart: { id: number; qty: number; price: string }[], discount: string, paid: string, partyId = 0) {
  return db.transaction('rw', [db.sales, db.batches, db.moves, db.payments, db.products], async () => {
    check(cart.length > 0 && cart.every(l => Number.isInteger(l.qty) && l.qty > 0 && d(l.price || -1).gte(0)), 'السلة فارغة أو السعر غير صالح');
    const subtotal = cart.reduce((s, l) => s.plus(d(l.price).times(l.qty)), d(0));
    const disc = d(discount || 0);
    check(disc.gte(0) && disc.lte(subtotal), 'الخصم غير صالح');
    const total = subtotal.minus(disc), given = paid === '' ? total : d(paid), p = given.gt(total) ? total : given;
    check(p.eq(total) || partyId > 0, 'اختر الزبون عند البيع بالدين');
    check(p.gte(0), 'المبلغ المدفوع غير صالح');
    const date = now(); let cogs = d(0); const picks: { batchId: number; variantId: number; qty: number }[] = [];
    for (const l of cart) {
      const batches = await db.batches.where('variantId').equals(l.id).toArray();
      for (const s of pickFefoBatches(batches, l.qty)) {
        picks.push({ batchId: s.batchId, variantId: l.id, qty: s.qty });
        cogs = cogs.plus(d(s.unitCostDzd).times(s.qty));
        const b = batches.find(x => x.id === s.batchId);
        await db.batches.update(s.batchId, { remainingQty: b.remainingQty - s.qty });
      }
      await db.moves.add({ variantId: l.id, qty: -l.qty, type: 'SALE', date });
    }
    const ref = await db.sales.add({ picks, partyId, date, items: await Promise.all(cart.map(async l => ({ ...l, name: (await db.table('products').get(l.id))?.name }))), subtotalDzd: roundMoneyStr(subtotal), discountDzd: roundMoneyStr(disc), totalDzd: roundMoneyStr(total), paidDzd: roundMoneyStr(p), remainingDzd: roundMoneyStr(total.minus(p)), totalCogsDzd: roundMoneyStr(cogs) });
    if (p.gt(0)) await db.payments.add({ doc: 'sales:' + ref, direction: 'INCOMING', amountDzd: roundMoneyStr(p), isReversed: false, date });
  });
}
export async function exportData() {
  const out: Record<string, any[]> = {}, files: Record<string, Uint8Array> = {};
  for (const t of db.tables) out[t.name] = await t.toArray();
  for (const [table, key] of [['products', 'image'], ['expenses', 'attachment']]) for (const r of out[table]) {
    if (!r[key]?.startsWith('data:')) continue;
    const path = `images/${table}-${r.id}.jpg`;
    files[path] = Uint8Array.from(atob(r[key].split(',')[1]), c => c.charCodeAt(0));
    r[key] = path;
  }
  files['data.json'] = strToU8(JSON.stringify({ app: 'setupplus', version: 1, data: out, shop: globalThis.localStorage?.getItem('shop') }));
  return zipSync(files);
}
export async function importData(bytes: Uint8Array) {
  const zipped = bytes[0] === 0x50 && bytes[1] === 0x4b, files = zipped ? unzipSync(bytes) : {};
  const j = JSON.parse(strFromU8(zipped ? files['data.json'] : bytes));
  check(j.app === 'setupplus' && j.version === 1 && db.tables.every(t => Array.isArray(j.data?.[t.name] ?? (['parties', 'calcs', 'returns'].includes(t.name) ? [] : null))), 'ملف نسخة غير صالح');
  for (const r of [...j.data.products, ...j.data.expenses]) for (const key of ['image', 'attachment']) {
    if (!r[key]?.startsWith('images/')) continue;
    check(!!files[r[key]], 'صورة مفقودة في النسخة');
    let bin = ''; for (const x of files[r[key]]) bin += String.fromCharCode(x);
    r[key] = 'data:image/jpeg;base64,' + btoa(bin);
  }
  if (j.shop) globalThis.localStorage?.setItem('shop', j.shop);
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) { await t.clear(); await t.bulkAdd(j.data[t.name] ?? []); } });
}
export function payDebt(table: 'sales' | 'purchases', id: number, amount: string) {
  return db.transaction('rw', db[table], db.payments, async () => {
    const doc = await db[table].get(id), a = d(amount);
    check(doc.status !== 'CANCELLED' && a.gt(0) && a.lte(doc.remainingDzd), 'مبلغ غير صالح');
    await db[table].update(id, { paidDzd: roundMoneyStr(a.plus(doc.paidDzd)), remainingDzd: roundMoneyStr(d(doc.remainingDzd).minus(a)) });
    await db.payments.add({ doc: table + ':' + id, direction: table === 'sales' ? 'INCOMING' : 'OUTGOING', amountDzd: roundMoneyStr(a), isReversed: false, date: now() });
  });
}
export function adjust(variantId: number, qty: number, reason: string) {
  check(Number.isInteger(qty) && qty !== 0, 'كمية غير صالحة');
  return db.transaction('rw', db.batches, db.moves, async () => {
    const batches = await db.batches.where('variantId').equals(variantId).toArray(), date = now();
    if (qty < 0) for (const s of pickFefoBatches(batches, -qty)) await db.batches.update(s.batchId, { remainingQty: batches.find(b => b.id === s.batchId).remainingQty - s.qty });
    else await db.batches.add({ variantId, remainingQty: qty, landedUnitCostDzd: batches.at(-1)?.landedUnitCostDzd ?? '0', receivedAt: date, expiryDate: null });
    await db.moves.add({ variantId, qty, type: 'ADJUSTMENT', reason, date });
  });
}
export function cancelDoc(table: 'sales' | 'purchases', id: number) {
  return db.transaction('rw', [db.sales, db.purchases, db.batches, db.moves, db.payments], async () => {
    const doc = await db[table].get(id), date = now();
    check(doc && doc.status !== 'CANCELLED', 'العملية ملغاة مسبقا');
    check(!doc.returned, 'لا يمكن إلغاء بيع له مرتجعات');
    if (table === 'sales') {
      check(!!doc.picks, 'لا يمكن إلغاء بيع سجل بنسخة قديمة');
      for (const k of doc.picks) {
        await db.batches.where(':id').equals(k.batchId).modify(b => { b.remainingQty += k.qty; });
        await db.moves.add({ variantId: k.variantId, qty: k.qty, type: 'SALE_CANCEL', ref: id, date });
      }
    } else {
      const own = await db.batches.filter(b => b.purchaseId === id).toArray();
      check(own.length > 0 && own.every(b => b.remainingQty === b.qty), 'لا يمكن الإلغاء: استُعمل جزء من هذه الكمية أو أن الشراء قديم');
      for (const b of own) {
        await db.batches.delete(b.id);
        await db.moves.add({ variantId: b.variantId, qty: -b.qty, type: 'PURCHASE_CANCEL', ref: id, date });
      }
    }
    // old debt payments have no doc link, so they cannot be reversed safely
    const pays = await db.payments.filter(p => !p.isReversed && p.doc === table + ':' + id).toArray();
    check(pays.reduce((s, p) => s.plus(p.amountDzd), d(0)).eq(doc.paidDzd), 'دفعات قديمة غير مربوطة: لا يمكن الإلغاء');
    for (const p of pays) await db.payments.update(p.id!, { isReversed: true });
    await db[table].update(id, { status: 'CANCELLED', remainingDzd: '0' });
  });
}
export function returnSale(saleId: number, productId: number, qty: number, restock = true) {
  return db.transaction('rw', [db.sales, db.batches, db.moves, db.payments, db.returns], async () => {
    const s = await db.sales.get(saleId), date = now();
    check(s && s.status !== 'CANCELLED' && !!s.picks, 'لا يمكن إرجاع هذا البيع');
    const line = s.items.find((l: any) => l.id === productId), returned = { ...s.returned };
    check(!!line && Number.isInteger(qty) && qty > 0 && qty <= line.qty - (returned[productId] ?? 0), 'كمية الإرجاع غير صالحة');
    // refund = share of the discounted total, computed cumulatively so a full return refunds exactly the total
    const value = (r: any) => s.items.reduce((a: any, l: any) => a.plus(d(l.price).times(r[l.id] ?? 0)), d(0));
    const share = (r: any) => d(s.subtotalDzd).isZero() ? d(0) : d(roundMoneyStr(value(r).times(s.totalDzd).div(s.subtotalDzd)));
    const before = share(returned);
    returned[productId] = (returned[productId] ?? 0) + qty;
    const refund = share(returned).minus(before);
    let left = qty, cogs = d(0);
    for (const k of s.picks) {
      if (k.variantId !== productId || !left) continue;
      const n = Math.min(left, k.qty - (k.returned ?? 0));
      if (!n) continue;
      const b = await db.batches.get(k.batchId);
      if (restock) await db.batches.update(k.batchId, { remainingQty: b.remainingQty + n });
      cogs = cogs.plus(d(b.landedUnitCostDzd).times(n));
      k.returned = (k.returned ?? 0) + n; left -= n;
    }
    const debtCut = refund.lt(s.remainingDzd) ? refund : d(s.remainingDzd), cash = refund.minus(debtCut);
    await db.sales.update(saleId, { returned, status: s.items.every((l: any) => (returned[l.id] ?? 0) >= l.qty) ? 'RETURNED' : 'PARTIAL_RETURN', picks: s.picks, remainingDzd: roundMoneyStr(d(s.remainingDzd).minus(debtCut)), paidDzd: roundMoneyStr(d(s.paidDzd).minus(cash)) });
    if (cash.gt(0)) await db.payments.add({ doc: 'sales:' + saleId, direction: 'OUTGOING', amountDzd: roundMoneyStr(cash), isReversed: false, date });
    if (restock) await db.moves.add({ variantId: productId, qty, type: 'RETURN', ref: saleId, date });
    await db.returns.add({ saleId, productId, qty, date, refundAmountDzd: roundMoneyStr(refund), cogsReversedDzd: roundMoneyStr(cogs) });
  });
}
