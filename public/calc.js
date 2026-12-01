// Cost/profit calculator. Pure functions, used by the web page and by the tests.
// Every number is the founder's own assumption; nothing here is a forecast or a fact.

export const CURRENCIES = ['TRY', 'USD', 'EUR', 'GBP'];
export const DEFAULT_INPUTS = { currency: 'TRY', price: 0, unitCost: 0, salesFirstMonth: 0, growthPct: 10, fixedMonthly: 0, startupCost: 0 };
/** [field, min, max] */
export const LIMITS = [
  ['price', 0, 1e9], ['unitCost', 0, 1e9], ['salesFirstMonth', 0, 1e6], ['growthPct', -50, 200], ['fixedMonthly', 0, 1e9], ['startupCost', 0, 1e10],
];

/** Fills gaps with defaults and clamps every number into its range. */
export function normalize(raw) {
  const out = { ...DEFAULT_INPUTS };
  if (raw && CURRENCIES.includes(raw.currency)) out.currency = raw.currency;
  for (const [k, min, max] of LIMITS) {
    const v = Number(raw?.[k]);
    if (raw && raw[k] !== undefined && raw[k] !== '' && Number.isFinite(v)) out[k] = Math.min(max, Math.max(min, v));
  }
  out.salesFirstMonth = Math.round(out.salesFirstMonth);
  return out;
}

/**
 * Month-by-month projection. Sales grow by growthPct each month (rounded to whole sales).
 * Profit = sales × (price − cost per sale) − fixed costs. Cash starts at minus the startup cost.
 */
export function project(raw, months = 12) {
  const x = normalize(raw);
  const margin = x.price - x.unitCost;
  const rows = [];
  let cash = -x.startupCost;
  let payback = null;
  for (let m = 1; m <= months; m++) {
    const sales = Math.max(0, Math.round(x.salesFirstMonth * Math.pow(1 + x.growthPct / 100, m - 1)));
    const revenue = sales * x.price;
    const costs = sales * x.unitCost + x.fixedMonthly;
    const profit = revenue - costs;
    cash += profit;
    if (payback === null && cash >= 0 && (x.startupCost > 0 || profit > 0)) payback = m;
    rows.push({ month: m, sales, revenue, costs, profit, cash });
  }
  return {
    inputs: x,
    marginPerSale: margin,
    marginPct: x.price > 0 ? (margin / x.price) * 100 : null,
    /** Sales per month needed to cover the fixed costs; null when each sale loses money (or nothing to cover). */
    breakEvenSales: margin > 0 ? Math.ceil(x.fixedMonthly / margin) : null,
    /** First month in which the money earned so far covers the startup cost; null if not within the period. */
    paybackMonth: payback,
    firstProfitMonth: rows.find((r) => r.profit > 0)?.month ?? null,
    totalRevenue: rows.reduce((s, r) => s + r.revenue, 0),
    totalProfit: rows.reduce((s, r) => s + r.profit, 0),
    rows,
  };
}
