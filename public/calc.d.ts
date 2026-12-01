// Types for calc.js, so the server code that imports it is type-checked.
export interface CalcInputs { currency: string; price: number; unitCost: number; salesFirstMonth: number; growthPct: number; fixedMonthly: number; startupCost: number }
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
