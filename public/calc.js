// Cost/profit calculator. Pure functions, used by the web page and by the tests.
// Every number is the founder's own assumption; nothing here is a forecast or a fact.

export const CURRENCIES = ['TRY', 'USD', 'EUR', 'GBP'];
export const DEFAULT_INPUTS = { currency: 'TRY', price: 0, unitCost: 0, salesFirstMonth: 0, growthPct: 10, fixedMonthly: 0, startupCost: 0, fixedAssets: 0, growthYearlyPct: 20, taxPct: 0 };
/** [field, min, max] */
export const LIMITS = [
  ['price', 0, 1e9], ['unitCost', 0, 1e9], ['salesFirstMonth', 0, 1e6], ['growthPct', -50, 200], ['fixedMonthly', 0, 1e9], ['startupCost', 0, 1e10],
  ['fixedAssets', 0, 1e10], ['growthYearlyPct', -50, 500], ['taxPct', 0, 60],
];
/** Months over which equipment and other fixed assets are written off (straight line). */
export const DEPRECIATION_MONTHS = 60;
/** The suggested safety buffer on top of the lowest cash point: this many months of fixed costs. */
export const BUFFER_MONTHS = 3;

/** Fills gaps with defaults and clamps every number into its range. */
export function normalize(raw) {
  const out = { ...DEFAULT_INPUTS };
  if (raw && CURRENCIES.includes(raw.currency)) out.currency = raw.currency;
  for (const [k, min, max] of LIMITS) {
    const v = Number(raw?.[k]);
    if (raw && raw[k] !== undefined && raw[k] !== '' && Number.isFinite(v)) out[k] = Math.min(max, Math.max(min, v));
  }
  out.salesFirstMonth = Math.round(out.salesFirstMonth);
  // the part of the startup cost spent on things that last (equipment, fit-out); the rest is a one-off expense
  out.fixedAssets = Math.min(out.fixedAssets, out.startupCost);
  return out;
}

/** Sales in month m: monthly growth in the first year, then the yearly growth spread evenly over the months. */
function salesIn(x, m) {
  const firstYear = x.salesFirstMonth * Math.pow(1 + x.growthPct / 100, Math.min(m, 12) - 1);
  const later = m > 12 ? Math.pow(1 + x.growthYearlyPct / 100, (m - 12) / 12) : 1;
  return Math.max(0, Math.min(1e9, Math.round(firstYear * later)));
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
    const sales = salesIn(x, m);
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

/**
 * Five-year financial plan from the same assumptions: how much money is needed, and simple yearly statements.
 * Simplifications (shown to the founder): everything is paid and received in cash in the same month, the business is
 * funded only by the owner's capital (no loans), fixed assets are written off over 5 years, and tax is paid at each
 * year end on that year's profit after earlier losses.
 */
export function statements(raw, years = 5) {
  const x = normalize(raw);
  const months = years * 12;
  const startupExpense = x.startupCost - x.fixedAssets;
  const dep = x.fixedAssets / DEPRECIATION_MONTHS;
  let cash = -x.startupCost; // before any capital is put in
  let lowest = Math.min(0, cash), lowestMonth = cash < 0 ? 0 : null;
  let carry = 0, breakEvenMonth = null, cumDep = 0, cumNet = 0;
  const monthly = [];
  const yearly = [];
  let y = null;
  for (let m = 1; m <= months; m++) {
    if ((m - 1) % 12 === 0) y = { year: (m + 11) / 12, sales: 0, revenue: 0, cogs: 0, fixed: 0, depreciation: 0, startupExpense: m === 1 ? startupExpense : 0 };
    const sales = salesIn(x, m);
    const revenue = sales * x.price, cogs = sales * x.unitCost;
    const operating = revenue - cogs - x.fixedMonthly;
    if (breakEvenMonth === null && operating > 0) breakEvenMonth = m;
    y.sales += sales; y.revenue += revenue; y.cogs += cogs; y.fixed += x.fixedMonthly;
    y.depreciation += Math.min(dep, x.fixedAssets - cumDep);
    cumDep = Math.min(x.fixedAssets, cumDep + dep);
    cash += operating;
    if (m % 12 === 0) {
      y.grossProfit = y.revenue - y.cogs;
      y.operatingProfit = y.grossProfit - y.fixed - y.depreciation - y.startupExpense;
      const taxable = y.operatingProfit - carry;
      carry = taxable < 0 ? -taxable : 0;
      y.tax = taxable > 0 ? (taxable * x.taxPct) / 100 : 0;
      y.netIncome = y.operatingProfit - y.tax;
      cash -= y.tax;
      cumNet += y.netIncome;
      yearly.push(y);
    }
    if (cash < lowest) { lowest = cash; lowestMonth = m; }
    monthly.push({ month: m, sales, revenue, operating, cash });
  }
  const capitalNeed = -lowest;
  const safetyBuffer = BUFFER_MONTHS * x.fixedMonthly;
  const capital = capitalNeed + safetyBuffer;
  // statements once the founder puts in the suggested capital at the start
  let cashEnd = 0;
  let netAssets = x.fixedAssets, retained = 0;
  for (const r of yearly) {
    const investing = r.year === 1 ? -x.fixedAssets : 0;
    const operatingCash = r.netIncome + r.depreciation; // depreciation is a cost on paper, not a payment
    const financing = r.year === 1 ? capital : 0;
    cashEnd += operatingCash + investing + financing;
    netAssets -= r.depreciation;
    retained += r.netIncome;
    r.cashFlow = { operating: operatingCash, investing, financing, net: operatingCash + investing + financing, endCash: cashEnd };
    r.balance = { cash: cashEnd, fixedAssets: netAssets, totalAssets: cashEnd + netAssets, capital, retained, totalEquity: capital + retained };
  }
  return {
    inputs: x, capitalNeed, safetyBuffer, capital, lowestCashMonth: lowestMonth, breakEvenMonth,
    totalNetIncome: cumNet, years: yearly, months: monthly,
  };
}

/** A business plan's suggested numbers (startup items split into assets and expenses) as calculator inputs. */
export function inputsFromPlan(n) {
  const total = (kind) => n.startupItems.filter((i) => !kind || i.kind === kind).reduce((sum, i) => sum + i.amount, 0);
  return normalize({
    currency: n.currency, price: n.price, unitCost: n.unitCost, salesFirstMonth: n.salesFirstMonth, growthPct: n.growthPct,
    growthYearlyPct: n.growthYearlyPct, fixedMonthly: n.fixedMonthly, startupCost: total(), fixedAssets: total('asset'),
  });
}
