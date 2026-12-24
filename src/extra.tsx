import { useState } from 'react';
import { db, payDebt, adjust, cancelDoc, returnSale } from './db';
import { BarChart, Bar, XAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { d } from './lib/money';

export const da = (n: number | string) => `${Number(n).toLocaleString('fr-DZ', { maximumFractionDigits: 2 })} دج`;
let busy = false;
export const run = async (f: () => unknown) => { if (busy) return; busy = true; try { await f(); alert('تم الحفظ'); } catch (e) { alert((e as Error).message); } finally { busy = false; } };
type D = Record<string, any[]>;
const add = (a: any[], k: string) => a.reduce((s, x) => s.plus(d(x[k])), d(0)).toString();
const ask = (q: string, v = '') => prompt(q, v);

export async function shrink(f: File) { const b = await createImageBitmap(f), k = Math.min(1, 600 / Math.max(b.width, b.height)), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; c.getContext('2d')!.drawImage(b, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', .8); }

export function Parties({ data }: { data: D }) {
  const [type, setType] = useState('customer'), [q, setQ] = useState('');
  const docs = type === 'customer' ? data.sales : data.purchases;
  const save = (p: any = {}) => run(async () => {
    const name = ask('الاسم', p.name)?.trim(); if (!name) throw new Error('الاسم مطلوب');
    await db.parties.put({ ...p, type, name, phone: ask('الهاتف', p.phone) ?? '', address: ask('العنوان', p.address) ?? '', notes: ask('ملاحظات', p.notes) ?? '' });
  });
  return <>
    <select value={type} onChange={e => setType(e.target.value)}><option value="customer">الزبائن</option><option value="supplier">الموردون</option></select>
    <input placeholder="بحث" value={q} onChange={e => setQ(e.target.value)} />
    <button onClick={() => save()}>إضافة</button>
    {data.parties.filter(p => p.type === type && `${p.name} ${p.phone}`.includes(q)).map(p => { const h = docs.filter(x => x.partyId === p.id); return <details key={p.id} className="border-b py-2">
      <summary>{p.name} | المتبقي {da(add(h, 'remainingDzd'))}</summary>
      <p>{p.phone} {p.address} {p.notes}</p>
      <p>الإجمالي {da(add(h, 'totalDzd'))} | المدفوع {da(add(h, 'paidDzd'))}</p>
      {h.map(x => <div key={x.id} className="row"><span>#{x.id} {x.date.slice(0, 10)} | {da(x.totalDzd)}</span>{Number(x.remainingDzd) > 0 && <button onClick={() => { const a = ask('مبلغ الدفعة', x.remainingDzd); if (a) run(() => payDebt(type === 'customer' ? 'sales' : 'purchases', x.id, a)); }}>دفع {da(x.remainingDzd)}</button>}</div>)}
      {type === 'supplier' && h.map(x => <button key={x.id} onClick={() => confirm('إلغاء الشراء؟') && run(() => cancelDoc('purchases', x.id))}>إلغاء شراء #{x.id}</button>)}
      <button onClick={() => save(p)}>تعديل</button> <button onClick={() => { if (h.length) alert('لا يمكن حذف طرف له عمليات'); else if (confirm('حذف؟')) db.parties.delete(p.id); }}>حذف</button>
    </details>; })}
  </>;
}

export function Invoices({ data }: { data: D }) {
  const [id, setId] = useState(0);
  const shop = JSON.parse(localStorage.getItem('shop') || '{}');
  const s = data.sales.find(x => x.id === id);
  if (!s) return <>{[...data.sales].reverse().map(x => <div key={x.id} className="row" onClick={() => setId(x.id)}><span>INV-{x.id} | {x.date.slice(0, 10)}</span><b>{da(x.totalDzd)}</b></div>)}{!data.sales.length && <p>لا توجد فواتير بعد. سجل عملية بيع.</p>}</>;
  const c = data.parties.find(p => p.id === s.partyId);
  return <article className="bg-white p-4">
    <h2 className="text-xl font-bold">{shop.name || 'SETUP+'}</h2><p>{shop.contact}</p>
    {s.status === 'CANCELLED' && <b className="text-red-700">ملغاة</b>}<p>فاتورة INV-{s.id} | {s.date.slice(0, 10)}</p><p>{c ? `${c.name} ${c.phone} ${c.address}` : 'زبون عابر'}</p>
    {s.items.map((l: any) => <div key={l.id} className="row"><span>{l.name ?? data.products.find(p => p.id === l.id)?.name} | {l.qty} × {da(l.price)}</span><b>{da(d(l.price).times(l.qty).toString())}</b></div>)}
    {[['المجموع الفرعي', s.subtotalDzd], ['الخصم', s.discountDzd], ['الإجمالي', s.totalDzd], ['المدفوع', s.paidDzd], ['المتبقي', s.remainingDzd]].map(([k, v]) => <div key={k} className="row"><span>{k}</span><b>{da(v)}</b></div>)}
    {s.status !== 'CANCELLED' && s.items.map((l: any) => { const max = l.qty - (s.returned?.[l.id] ?? 0); return <div key={l.id} className="text-sm">{s.returned?.[l.id] ? <p>مرتجع {l.name}: {s.returned[l.id]}</p> : null}{max > 0 && <button className="print:hidden" onClick={() => { const q = ask(`كمية الإرجاع من ${l.name} (حتى ${max})`); if (q) { const back = confirm('إعادة القطع إلى المخزون؟ (إلغاء = تالفة)'); run(() => returnSale(s.id, l.id, Number(q), back)); } }}>إرجاع {l.name}</button>}</div>; })}
    <p>{shop.footer}</p>
    <div className="mt-3 flex gap-2 print:hidden"><button onClick={() => print()}>طباعة / PDF</button><button onClick={() => setId(0)}>رجوع</button>{s.status !== 'CANCELLED' && <button onClick={() => confirm('إلغاء البيع وإرجاع المخزون والمبلغ؟') && run(() => cancelDoc('sales', s.id))}>إلغاء البيع</button>}</div>
  </article>;
}

export function Reports({ data }: { data: D }) {
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const day = (x: any) => new Date(x.date).toLocaleDateString('en-CA');
  const inR = (x: any) => (!from || day(x) >= from) && (!to || day(x) <= to);
  const [prod, setProd] = useState(0), [party, setParty] = useState(0), [cat, setCat] = useState('');
  const match = (id: number) => (!prod || id === prod) && (!cat || data.products.find(p => p.id === id)?.category === cat);
  const sales = data.sales.filter(x => inR(x) && (!party || x.partyId === party) && (!(prod || cat) || x.items.some((l: any) => match(l.id))));
  const rets = data.returns.filter(r => inR(r) && match(r.productId) && (!party || data.sales.find(s => s.id === r.saleId)?.partyId === party));
  const byItem = !!(prod || cat);
  const lines = sales.flatMap(s => s.items.filter((l: any) => match(l.id)).map((l: any) => ({ ...l, day: day(s) })));
  const group = (rows: [string, number][]) => Object.entries(rows.reduce<Record<string, number>>((o, [k, v]) => ({ ...o, [k]: d(o[k] ?? 0).plus(v).toNumber() }), {})).sort((a, b) => b[1] - a[1]);
  const name = (id: number) => data.products.find(p => p.id === id)?.name ?? 'محذوف';
  const block = (title: string, rows: [string, number][], fmt = da as (n: number) => string) => { const max = Math.max(1, ...rows.map(r => r[1])); return <section><h2 className="mt-4 font-bold">{title}</h2>{rows.map(([k, v]) => <div key={k} className="py-1"><div className="flex justify-between text-sm"><span>{k}</span><b>{fmt(v)}</b></div><div className="h-1.5 rounded bg-[#c9ad73]" style={{ width: `${v / max * 100}%` }} /></div>)}{!rows.length && <p className="text-neutral-400">لا توجد بيانات</p>}</section>; };
  return <>
    <div className="flex gap-2"><input type="date" aria-label="من" value={from} onChange={e => setFrom(e.target.value)} /><input type="date" aria-label="إلى" value={to} onChange={e => setTo(e.target.value)} /></div>
    <select value={prod} onChange={e => setProd(+e.target.value)}><option value={0}>كل المنتجات</option>{data.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
    <select value={cat} onChange={e => setCat(e.target.value)}><option value="">كل الفئات</option>{[...new Set(data.products.map(p => p.category).filter(Boolean))].map(c => <option key={c}>{c}</option>)}</select>
    <select value={party} onChange={e => setParty(+e.target.value)}><option value={0}>كل الزبائن والموردين</option>{data.parties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
    <h2 className="mt-4 font-bold">{byItem ? 'المبيعات حسب اليوم (قبل خصم الفاتورة والمرتجعات)' : 'صافي المبيعات حسب اليوم'}</h2>
    <div dir="ltr" className="h-48"><ResponsiveContainer><BarChart data={group(byItem ? lines.map(l => [l.day, d(l.price).times(l.qty).toNumber()]) : [...sales.map((s): [string, number] => [day(s), +s.totalDzd]), ...rets.map((r): [string, number] => [day(r), -r.refundAmountDzd])]).sort().map(([k, v]) => ({ k: k.slice(5), v }))}><XAxis dataKey="k" /><Tooltip /><Bar dataKey="v" name="DA" fill="#c9ad73" /></BarChart></ResponsiveContainer></div>
    {!byItem && block('الربح الإجمالي حسب اليوم', group([...sales.map((s): [string, number] => [day(s), d(s.totalDzd).minus(s.totalCogsDzd).toNumber()]), ...rets.map((r): [string, number] => [day(r), d(r.cogsReversedDzd).minus(r.refundAmountDzd).toNumber()])]).sort())}
    {block('الأكثر مبيعا (قطع)', group([...lines.map((l): [string, number] => [l.name ?? name(l.id), l.qty]), ...rets.map((r): [string, number] => [name(r.productId), -r.qty])]), String)}
    {block('المشتريات حسب المورد', group(data.purchases.filter(x => inR(x) && (!party || x.partyId === party) && (!(prod || cat) || x.items.some((l: any) => match(l.variantId)))).map(p => [data.parties.find(x => x.id === p.partyId)?.name ?? 'بدون مورد', +p.totalDzd])))}
    {block('المصاريف حسب الفئة', group(data.expenses.filter(e => !e.isReversed && inR(e)).map(e => [e.category || 'أخرى', +e.amountDzd])))}
    <h2 className="mt-4 font-bold">سجل حركة المخزون</h2>
    {data.moves.filter(m => inR(m) && match(m.variantId)).reverse().slice(0, 50).map(m => <div key={m.id} className="row text-sm"><span>{day(m)} | {name(m.variantId)} | {m.reason || m.type}</span><b dir="ltr">{m.qty}</b></div>)}
  </>;
}

export function ProductRow({ p, stock }: { p: any; stock: number }) {
  const edit = () => run(() => { const name = ask('الاسم', p.name)?.trim(), sell = ask('سعر البيع', p.sell); if (!name || !sell || !(+sell >= 0)) throw new Error('لم يتم التعديل'); return db.products.update(p.id, { name, sell, sku: ask('SKU', p.sku) ?? '', barcode: ask('الباركود', p.barcode) ?? '', category: ask('الفئة', p.category) ?? '', min: Number(ask('الحد الأدنى', p.min)) || 0 }); });
  return <details className="border-b py-2">
    <summary>{p.image && <img src={p.image} alt="" className="inline h-10 w-10 rounded object-cover me-2" />}{p.name} | {stock} | {da(p.sell)}{stock <= p.min && <small className="text-red-700"> {stock ? 'مخزون منخفض' : 'نفد'}</small>}</summary>
    <p className="text-sm">{p.sku} {p.barcode} {p.category}</p>
    <div className="flex gap-2"><button onClick={edit}>تعديل</button>
      <button onClick={() => { const n = ask('اسم المتغير (لون، مقاس...)'); if (n) run(() => db.products.add({ name: `${p.name.split(' - ')[0]} - ${n}`, parentId: p.parentId ?? p.id, sell: p.sell, min: p.min, category: p.category, image: p.image })); }}>متغير</button>
      <button onClick={() => { const q = ask('التسوية: +5 للإضافة، -2 للخصم'); const why = q && ask('السبب'); if (q && why) run(() => adjust(p.id, Number(q), why)); }}>تسوية المخزون</button>
      <button onClick={() => { if (stock) alert('صفّر المخزون قبل الحذف'); else if (confirm('حذف المنتج؟')) db.products.update(p.id, { deleted: true }); }}>حذف</button></div>
    <label className="text-sm">صورة<input type="file" accept="image/*" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; await db.products.update(p.id, { image: await shrink(f) }); }} /></label>
  </details>;
}

export function Settings() {
  const [s, set] = useState<Record<string, string>>(() => JSON.parse(localStorage.getItem('shop') || '{}'));
  return <>{[['name', 'اسم المتجر'], ['contact', 'معلومات الاتصال'], ['footer', 'نص أسفل الفاتورة']].map(([k, l]) => <label key={k} className="block text-sm">{l}<input value={s[k] ?? ''} onChange={e => { const n = { ...s, [k]: e.target.value }; set(n); localStorage.setItem('shop', JSON.stringify(n)); }} /></label>)}<p className="text-sm text-neutral-500">العملة: دج | الإصدار 0.6.0</p></>;
}
