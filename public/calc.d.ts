// Types for calc.js, so the server code that imports it is type-checked.
export interface CalcInputs { currency: string; price: number; unitCost: number; salesFirstMonth: number; growthPct: number; fixedMonthly: number; startupCost: number; fixedAssets: number; growthYearlyPct: number; taxPct: number }
export interface CalcRow { month: number; sales: number; revenue: number; costs: number; profit: number; cash: number }
export interface Projection {
  inputs: CalcInputs; marginPerSale: number; marginPct: number | null; breakEvenSales: number | null; paybackMonth: number | null;
  firstProfitMonth: number | null; totalRevenue: number; totalProfit: number; rows: CalcRow[];
}
export const CURRENCIES: string[];
export const DEFAULT_INPUTS: CalcInputs;
export const LIMITS: [keyof CalcInputs, number, number][];
export function normalize(raw: unknown): CalcInputs;
export function project(raw: unknown, months?: number): Projection;
export interface YearStatement {
  year: number; sales: number; revenue: number; cogs: number; grossProfit: number; fixed: number; depreciation: number; startupExpense: number;
  operatingProfit: number; tax: number; netIncome: number;
  cashFlow: { operating: number; investing: number; financing: number; net: number; endCash: number };
  balance: { cash: number; fixedAssets: number; totalAssets: number; capital: number; retained: number; totalEquity: number };
}
export interface Statements {
  inputs: CalcInputs; capitalNeed: number; safetyBuffer: number; capital: number; lowestCashMonth: number | null; breakEvenMonth: number | null;
  totalNetIncome: number; years: YearStatement[]; months: { month: number; sales: number; revenue: number; operating: number; cash: number }[];
}
export const DEPRECIATION_MONTHS: number;
export const BUFFER_MONTHS: number;
export function statements(raw: unknown, years?: number): Statements;
export function inputsFromPlan(n: { currency: string; price: number; unitCost: number; salesFirstMonth: number; growthPct: number; growthYearlyPct: number; fixedMonthly: number; startupItems: { amount: number; kind: string }[] }): CalcInputs;
