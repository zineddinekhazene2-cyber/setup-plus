import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { useLiveQuery } from 'dexie-react-hooks';
import { motion, MotionConfig } from 'motion/react';
import { db, cancelDoc, buy, sell, exportData, importData } from './db';
import { computeAccountingSummary, d } from './lib/money';
import { calculateProductPricing, type PricingMode } from './lib/pricing';
import './index.css';
import { Home, Boxes, ShoppingCart, ShoppingBag, Users, FileText, BarChart3, Calculator, Wallet, Settings as Cog, DatabaseBackup, Menu, TrendingUp } from 'lucide-react';
import { BarChart, Bar, XAxis, ResponsiveContainer, Tooltip } from 'recharts';
const NAV = [['home', 'الرئيسية', Home], ['products', 'المخزون', Boxes], ['sell', 'نقطة البيع', ShoppingCart], ['buy', 'المشتريات', ShoppingBag], ['parties', 'العملاء والموردون', Users], ['inv', 'الفواتير', FileText], ['rep', 'التقارير', BarChart3], ['calc', 'حاسبة الأسعار', Calculator], ['exp', 'المصاريف', Wallet], ['set', 'الإعدادات', Cog], ['backup', 'النسخ الاحتياطي', DatabaseBackup]] as const;
const Logo = () => <span className="flex items-center gap-2 text-xl font-extrabold" dir="ltr"><TrendingUp className="text-blue-500" />SETUP+</span>;
import { da, run, Parties, Invoices, Reports, ProductRow, Settings, shrink } from './extra';

const Row = ({ k, v }: { k: ReactNode; v: ReactNode }) => <div className="row"><span>{k}</span><b>{v}</b></div>;
type F = Record<string, string>;
function useForm(init: F = {}) {
  const [v, set] = useState<F>(init);
  const field = (k: string, label: string, type = 'number') => <label key={k} className="block text-sm text-neutral-500">{label}<input type={type} min="0" inputMode={type === 'number' ? 'decimal' : undefined} value={v[k] ?? ''} onChange={e => set({ ...v, [k]: e.target.value })} /></label>;
  return { v, set, field };
}

function App() {
  const [tab, setTab] = useState('home');
  const [period, setPeriod] = useState('all');
  const [cart, setCart] = useState<{ id: number; qty: number; price: string }[]>([]);
  const [pick, setPick] = useState(0);
  const [lines, setLines] = useState<{ id: number; qty: number; price: string }[]>([]);
  const [q, setQ] = useState('');
  const [menu, setMenu] = useState(false);
  const [mode, setMode] = useState<PricingMode>('DIRECT');
  const form = useForm(), calc = useForm();
  const data = useLiveQuery(async () => Object.fromEntries(await Promise.all(db.tables.map(async t => [t.name, await t.toArray()]))));
  if (!data) return <p className="p-6">…</p>;
  const all = data as Record<string, any[]>;
  const { batches, sales, purchases, payments, expenses } = all;
  const products = all.products.filter(p => !p.deleted);
  const stock = (id: number) => batches.filter(b => b.variantId === id).reduce((s, b) => s + b.remainingQty, 0);
  const name = (id: number) => products.find(p => p.id === id)?.name;
  const since = new Date(); since.setHours(0, 0, 0, 0); if (period === 'week') since.setDate(since.getDate() - (since.getDay() + 1) % 7); if (period === 'month') since.setDate(1); if (period === 'year') since.setMonth(0, 1);
  const inP = (x: any) => period === 'all' || new Date(x.date) >= since;
  const active = (x: any) => x.status !== 'CANCELLED';
  const live = { ...all, sales: sales.filter(active), purchases: purchases.filter(active) };
  const totals = computeAccountingSummary({ sales: live.sales, saleReturns: [], purchases: live.purchases, payments: [], expenses: [], batches });
  const sum = computeAccountingSummary({ sales: live.sales.filter(inP), saleReturns: all.returns.filter(inP), purchases: live.purchases.filter(inP), payments: payments.filter(inP), expenses: expenses.filter(inP), batches });
  const select = (on: (id: number) => void, value = pick) => <select value={value} onChange={e => on(+e.target.value)}><option value={0}>اختر منتجا</option>{products.map(p => <option key={p.id} value={p.id}>{p.name} ({stock(p.id)})</option>)}</select>;
  const v = form.v;
  const done = () => { form.set({}); setPick(0); };

  const screens: Record<string, ReactNode> = {
    home: <>
      <select value={period} onChange={e => setPeriod(e.target.value)}><option value="all">كل الفترات</option><option value="day">اليوم</option><option value="week">هذا الأسبوع</option><option value="month">هذا الشهر</option><option value="year">هذه السنة</option></select>
      <div className="grid grid-cols-2 gap-3">{([['صافي المبيعات', da(sum.netSales), ShoppingCart], ['المشتريات', da(sum.purchaseCosts), ShoppingBag], ['صافي الربح', da(sum.netProfit), TrendingUp], ['عدد العملاء', all.parties.filter(p => p.type === 'customer').length, Users]] as const).map(([k, n, Icon]) => <div key={k} className="rounded-2xl bg-white p-3 shadow-sm"><Icon className="text-blue-600" size={20} /><p className="text-xs text-slate-500">{k}</p><b className="tabular-nums">{n}</b></div>)}</div>
      <section><h2 className="font-bold">المبيعات خلال آخر 12 شهرا</h2><div dir="ltr" className="h-40"><ResponsiveContainer><BarChart data={Array.from({ length: 12 }, (_, i) => { const m = new Date(); m.setDate(1); m.setMonth(m.getMonth() - 11 + i); const same = (x: any) => new Date(x.date).toDateString() && new Date(x.date).getMonth() === m.getMonth() && new Date(x.date).getFullYear() === m.getFullYear(); return { k: m.getMonth() + 1, v: live.sales.filter(same).reduce((t, x) => t.plus(x.totalDzd), d(0)).minus(all.returns.filter(same).reduce((t, x) => t.plus(x.refundAmountDzd), d(0))).toNumber() }; })}><XAxis dataKey="k" /><Tooltip /><Bar dataKey="v" name="DA" fill="#2563eb" radius={4} /></BarChart></ResponsiveContainer></div></section>
      {([['الربح الإجمالي', sum.grossProfit], ['تكلفة البضاعة المباعة', sum.totalCogs], ['المصاريف', sum.totalExpenses], ['التدفق النقدي', sum.cashFlow], ['ديون الزبائن', totals.customerDebts], ['ديون الموردين', totals.supplierDebts], ['قيمة المخزون', sum.inventoryValuation]] as const).map(([k, n]) => <Row key={k} k={k} v={da(n)} />)}
    </>,
    products: <>
      {form.field('name', 'اسم المنتج', 'text')}{form.field('sell', 'سعر البيع')}{form.field('min', 'الحد الأدنى للمخزون')}
      <button onClick={() => run(async () => { if (!v.name?.trim() || !(Number(v.sell) >= 0)) throw new Error('أدخل الاسم وسعر البيع'); await db.products.add({ name: v.name.trim(), sell: v.sell || '0', min: Number(v.min || 0) }); done(); })}>إضافة المنتج</button>
      <input placeholder="بحث بالاسم أو SKU أو الباركود أو الفئة" value={q} onChange={e => setQ(e.target.value)} />
      {products.filter(p => `${p.name} ${p.sku} ${p.barcode} ${p.category}`.toLowerCase().includes(q.toLowerCase())).map(p => <ProductRow key={p.id} p={p} stock={stock(p.id)} />)}
    </>,
    buy: <>
      {select(setPick)}<select value={v.party ?? 0} onChange={e => form.set({ ...v, party: e.target.value })}><option value={0}>بدون مورد</option>{all.parties.filter(p => p.type === 'supplier').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>{form.field('qty', 'الكمية')}{form.field('price', 'سعر شراء الوحدة')}<button onClick={() => { if (!pick || !(Number(v.qty) > 0) || !v.price) return alert('اختر المنتج والكمية والسعر'); setLines([...lines, { id: pick, qty: Number(v.qty), price: v.price }]); setPick(0); form.set({ ...v, qty: '', price: '' }); }}>إضافة إلى الشراء</button>
      {lines.map((l, i) => <Row key={i} k={`${name(l.id)} | ${l.qty} × ${da(l.price)}`} v={<button onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</button>} />)}
      {form.field('ship', 'الشحن والمصاريف الإضافية')}{form.field('paid', 'المبلغ المدفوع')}
      <button onClick={() => run(async () => { await buy(lines, v.ship, v.paid, Number(v.party || 0)); setLines([]); done(); })}>تأكيد الشراء</button>
    </>,
    sell: <>
      <input placeholder="بحث عن منتج" value={q} onChange={e => setQ(e.target.value)} />
      <div className="grid grid-cols-3 gap-2">{products.filter(p => `${p.name} ${p.sku} ${p.barcode}`.toLowerCase().includes(q.toLowerCase())).map(p => <button key={p.id} disabled={!stock(p.id) || cart.some(l => l.id === p.id)} className="!bg-white !text-ink !p-2 text-xs" onClick={() => setCart([...cart, { id: p.id, qty: 1, price: p.sell }])}>{p.image ? <img src={p.image} alt="" className="h-16 w-full object-contain" /> : <Boxes className="mx-auto h-16 text-muted" />}<span className="block truncate">{p.name}</span><b className="text-blue-600">{da(p.sell)}</b><span className="block text-slate-400">{stock(p.id)}</span></button>)}</div>
      <h2 className="font-bold">سلة المشتريات</h2>
      {cart.map((l, i) => <Row key={l.id} k={name(l.id)} v={<span className="flex items-center gap-2"><input className="!w-20" type="number" min={1} max={stock(l.id)} value={l.qty} onChange={e => setCart(cart.map((x, j) => j === i ? { ...x, qty: Number(e.target.value) } : x))} />{da(d(l.price).times(l.qty).toString())}<button aria-label="حذف" onClick={() => setCart(cart.filter(x => x !== l))}>×</button></span>} />)}
      <Row k="المجموع الفرعي" v={da(cart.reduce((s, l) => s.plus(d(l.price).times(l.qty)), d(0)).toString())} />
      <select value={v.party ?? 0} onChange={e => form.set({ ...v, party: e.target.value })}><option value={0}>زبون عابر</option>{all.parties.filter(p => p.type === 'customer').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      {form.field('disc', 'الخصم')}{form.field('paid', 'المدفوع (اتركه فارغا إذا دفع كاملا)')}
      <button disabled={!cart.length} onClick={() => run(async () => { await sell(cart, v.disc, v.paid ?? '', Number(v.party || 0)); setCart([]); done(); })}>تأكيد البيع</button>
      {[...sales].reverse().slice(0, 10).map(s => <Row key={s.id} k={`#${s.id} ${s.date.slice(0, 10)}`} v={da(s.totalDzd)} />)}
    </>,
    exp: <>
      {form.field('title', 'عنوان المصروف', 'text')}{form.field('amount', 'المبلغ')}{form.field('category', 'الفئة (توصيل، إعلان، تغليف...)', 'text')}{form.field('date', 'التاريخ (اختياري)', 'date')}{form.field('desc', 'الوصف', 'text')}
      <select value={v.method ?? 'نقدا'} onChange={e => form.set({ ...v, method: e.target.value })}>{['نقدا', 'CCP', 'BaridiMob', 'تحويل بنكي'].map(m => <option key={m}>{m}</option>)}</select>
      <label className="block text-sm">مرفق (صورة)<input type="file" accept="image/*" onChange={async e => { const f = e.target.files?.[0]; if (f) form.set({ ...v, attachment: await shrink(f) }); }} /></label>
      {v.attachment && <img src={v.attachment} alt="" className="h-20" />}
      <button onClick={() => run(async () => { if (!v.title || !(Number(v.amount) > 0)) throw new Error('أدخل العنوان ومبلغا موجبا'); const date = (v.date ? new Date(v.date + 'T12:00') : new Date()).toISOString(); await db.expenses.add({ description: v.desc, method: v.method ?? 'نقدا', attachment: v.attachment, category: v.category, title: v.title, amountDzd: v.amount, isReversed: false, date }); done(); })}>تسجيل المصروف</button>
      {expenses.filter(e => !e.isReversed).map(e => <Row key={e.id} k={<>{e.title} <small>{e.date.slice(0, 10)} {e.method}</small>{e.attachment && <img src={e.attachment} alt="" className="h-12" />}</>} v={<>{da(e.amountDzd)} <button onClick={() => confirm('إلغاء المصروف؟') && db.expenses.update(e.id, { isReversed: true })}>×</button></>} />)}
    </>,
    calc: null,
    parties: <Parties data={live} />,
    inv: <Invoices data={all} />,
    rep: <Reports data={live} />,
    set: <Settings />,
    backup: <>
      <button onClick={async () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([new Uint8Array(await exportData())], { type: 'application/zip' })); a.download = `setupplus-${new Date().toISOString().slice(0, 10)}.zip`; a.click(); }}>تنزيل نسخة احتياطية</button>
      <label className="block">استعادة نسخة<input type="file" accept=".zip,.json" onChange={async e => { const f = e.target.files?.[0]; if (f && confirm('سيتم استبدال كل البيانات الحالية. متابعة؟')) await run(async () => importData(new Uint8Array(await f.arrayBuffer()))); e.target.value = ''; }} /></label>
    </>,
  };

  function Calc() {
    const c = calc.v;
    const saved = all.calcs;
    const r = calculateProductPricing({ mode, purchasePriceDzd: c.buy || 0, shippingAndImportPerUnitDzd: c.ship || 0, packagingCostDzd: c.pack || 0, sellingPriceDzd: c.sell || 0, otherCostsDzd: c.other || 0, targetProfitMarginPct: c.target || 30, advertisingBudgetDzd: c.ad, ordersReceived: Number(c.orders || 0), confirmationRatePct: c.conf || 70, deliverySuccessRatePct: c.deliv || 70, confirmationCostDzd: c.cc, deliverySubsidyDzd: c.sub, returnCostDzd: c.ret });
    const color = { PROFITABLE: 'text-green-700', LOW_MARGIN: 'text-amber-700', BREAK_EVEN: 'text-amber-700', LOSS_MAKING: 'text-red-700' }[r.evaluationStatus];
    const fields: [string, string][] = [['buy', 'تكلفة الشراء'], ['ship', 'الشحن والاستيراد للوحدة'], ['pack', 'التغليف'], ['other', 'تكاليف أخرى'], ['sell', 'سعر البيع'], ['target', 'هامش الربح المستهدف % (30)'], ...(mode === 'ADS_COD' ? [['ad', 'ميزانية الإعلان'], ['orders', 'الطلبات المستلمة'], ['conf', 'نسبة التأكيد % (70)'], ['deliv', 'نسبة التوصيل % (70)'], ['cc', 'تكلفة التأكيد'], ['sub', 'دعم التوصيل'], ['ret', 'تكلفة الإرجاع']] as [string, string][] : [])];
    return <>
      <select value={mode} onChange={e => setMode(e.target.value as PricingMode)}><option value="DIRECT">بيع مباشر</option><option value="ADS_COD">إعلانات مع الدفع عند الاستلام</option></select>
      {select(id => { const p = products.find(x => x.id === id), b = batches.filter(x => x.variantId === id).at(-1); calc.set(p ? { ...c, pid: String(id), sell: p.sell, buy: b?.landedUnitCostDzd ?? '', ship: '0' } : {}); }, Number(c.pid || 0))}
      {/* Called as a function, not a component, so inputs keep focus */}
      <div className="grid grid-cols-2 gap-2">{fields.map(([k, l]) => calc.field(k, l))}</div>
      <button onClick={() => run(async () => { const n = prompt('اسم الحساب'); if (!n) throw new Error('لم يحفظ'); await db.calcs.add({ name: n, mode, inputs: c, profit: r.netProfitPerDeliveredOrderDzd }); })}>حفظ الحساب</button>
      {saved.map(x => <Row key={x.id} k={<span onClick={() => { setMode(x.mode); calc.set(x.inputs); }}>{x.name} | سعر {da(x.inputs.sell || 0)}</span>} v={da(x.profit)} />)}
      <h2 className={`text-2xl font-bold ${color}`}>{r.evaluationStatus}</h2>
      {([['صافي الربح', da(r.netProfitPerDeliveredOrderDzd)], ['هامش الربح', `${r.profitMarginPct}%`], ['التكلفة الإجمالية', da(r.totalCostPerDeliveredDzd)], ['سعر التعادل', da(r.breakEvenPriceDzd)], ['السعر المقترح', da(r.suggestedSellingPriceDzd ?? 0)], ['أقصى تكلفة إعلان', da(r.maxAffordableAdCostDzd)], ['ROAS', r.roas ?? '—'], ['ROAS التعادل', r.breakEvenRoas ?? '—']] as const).map(([k, n]) => <Row key={k} k={k} v={n} />)}
    </>;
  }
  if (tab === 'calc') screens.calc = Calc();

  return <MotionConfig reducedMotion="user">
    <header className="sticky top-0 z-10 flex items-center justify-between bg-navy px-4 py-3 text-white print:hidden"><Logo /><button aria-label="القائمة" className="!bg-transparent !p-1" onClick={() => setMenu(true)}><Menu /></button></header>
    {menu && <div className="fixed inset-0 z-30 bg-black/40" onClick={() => setMenu(false)}><motion.aside initial={{ x: 250 }} animate={{ x: 0 }} className="h-full w-64 overflow-y-auto bg-navy p-3 text-white"><Logo />{NAV.map(([k, l, Icon]) => <button key={k} className={`mt-1 flex w-full gap-3 ${tab === k ? '' : '!bg-transparent'}`} onClick={() => { setTab(k); setQ(''); done(); }}><Icon size={20} />{l}</button>)}</motion.aside></div>}
    <main className="mx-auto max-w-md p-4">
      <h1 className="mx-auto mb-4 w-fit rounded-full bg-navy px-6 py-2 font-bold text-white print:hidden">{NAV.find(n => n[0] === tab)?.[1]}</h1>
      <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">{screens[tab]}</motion.div>
    </main>
    <nav className="fixed inset-x-0 bottom-0 z-20 flex bg-navy pb-[env(safe-area-inset-bottom)] print:hidden">{NAV.slice(0, 4).map(([k, l, Icon]) => <button key={k} className={`flex flex-1 flex-col items-center !rounded-none !px-1 !py-2 text-xs ${tab === k ? '' : '!bg-transparent !text-slate-400'}`} onClick={() => { setTab(k); setQ(''); done(); }}><Icon size={20} />{l}</button>)}</nav>
  </MotionConfig>;
}
createRoot(document.getElementById('root')!).render(<App />);
