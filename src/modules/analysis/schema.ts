// Structured analysis result. Evidence labels are assigned by CODE, never by the model (PRD section 5.6).
export const DIMENSIONS = ['feasibility', 'originality', 'market_potential', 'customer_demand', 'competition', 'scalability'] as const;
export const GRADES = ['promising', 'needs_work', 'high_risk'] as const;
export const IDEA_TYPES = ['b2b', 'b2c', 'c2c', 'other'] as const;
export const RISK_CATEGORIES = ['business', 'financial', 'technical', 'market', 'legal'] as const;
export const RISK_LEVELS = ['low', 'medium', 'high'] as const;

export type Label = 'verified' | 'assumed' | 'missing';
export interface Claim { text: string; label: Label; containsFigures: boolean }
export interface AnalysisResult {
  schemaVersion: 1;
  classification: { type: (typeof IDEA_TYPES)[number]; sector: string };
  summary: string;
  assessment: { grade: (typeof GRADES)[number]; rationale: string; whatWouldChange: string[] };
  scores: { dimension: (typeof DIMENSIONS)[number]; score: number; explanation: string }[];
  market: { targetAudience: Claim[]; competitors: Claim[]; trends: Claim[] };
  swot: { strengths: Claim[]; weaknesses: Claim[]; opportunities: Claim[]; threats: Claim[] };
  risks: { category: (typeof RISK_CATEGORIES)[number]; level: (typeof RISK_LEVELS)[number]; description: string; mitigation: string }[];
  uncertainties: string[];
  questionsToValidate: string[];
  /** Computed by code from the claims above. */
  evidence: { verified: number; assumed: number; missing: number; figuresUnsourced: number };
  confidence: 'low' | 'medium' | 'high';
}

export class SchemaError extends Error {}

const fail = (path: string, why: string): never => {
  throw new SchemaError(`${path}: ${why}`);
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function str(v: unknown, path: string, max: number): string {
  if (typeof v !== 'string' || v.trim() === '') return fail(path, 'must be a non-empty string');
  return v.trim().slice(0, max);
}
function strList(v: unknown, path: string, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return fail(path, 'must be an array');
  return v.slice(0, maxItems).map((x, i) => str(x, `${path}[${i}]`, maxLen));
}
function oneOf<T extends readonly string[]>(v: unknown, allowed: T, path: string): T[number] {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) return fail(path, `must be one of ${allowed.join('|')}`);
  return v as T[number];
}
// No external sources are consulted in the prototype, so EVERY claim is "assumed" regardless of what the model says.
function claims(v: unknown, path: string): Claim[] {
  return strList(v, path, 6, 400).map((text) => ({ text, label: 'assumed' as const, containsFigures: hasFigures(text) }));
}

/**
 * Heuristic: does the text state a statistic or amount (percentages, currency, magnitudes, multi-digit numbers)?
 * Calendar years and lone digits ("step 1") are ignored. Unsourced figures get an explicit warning in the UI.
 */
export function hasFigures(text: string): boolean {
  const t = text.replace(/\b(19|20)\d{2}\b/g, ' ');
  return /\d[\d.,]*\s?(%|percent|yüzde)|[$€£₺]\s?\d|\d\s?(million|billion|trillion|k\b|milyon|milyar|bin\b)|\b\d{2,}(?:[.,]\d+)*\b|\b\d+[.,]\d+\b/i.test(t);
}

export function validateAnalysis(raw: unknown): AnalysisResult {
  if (!isObj(raw)) return fail('root', 'must be an object');
  const cls = raw.classification;
  if (!isObj(cls)) return fail('classification', 'must be an object');
  const asm = raw.assessment;
  if (!isObj(asm)) return fail('assessment', 'must be an object');
  if (!Array.isArray(raw.scores)) return fail('scores', 'must be an array');
  const scores = raw.scores.map((s, i) => {
    if (!isObj(s)) return fail(`scores[${i}]`, 'must be an object');
    const score = Number(s.score);
    if (!Number.isFinite(score)) return fail(`scores[${i}].score`, 'must be a number');
    return { dimension: oneOf(s.dimension, DIMENSIONS, `scores[${i}].dimension`), score: Math.min(10, Math.max(1, Math.round(score))), explanation: str(s.explanation, `scores[${i}].explanation`, 600) };
  });
  for (const d of DIMENSIONS) if (scores.filter((s) => s.dimension === d).length !== 1) fail('scores', `must contain "${d}" exactly once`);
  const market = raw.market, swot = raw.swot;
  if (!isObj(market)) return fail('market', 'must be an object');
  if (!isObj(swot)) return fail('swot', 'must be an object');
  if (!Array.isArray(raw.risks)) return fail('risks', 'must be an array');
  const risks = raw.risks.slice(0, 8).map((r, i) => {
    if (!isObj(r)) return fail(`risks[${i}]`, 'must be an object');
    return {
      category: oneOf(r.category, RISK_CATEGORIES, `risks[${i}].category`), level: oneOf(r.level, RISK_LEVELS, `risks[${i}].level`),
      description: str(r.description, `risks[${i}].description`, 500), mitigation: str(r.mitigation, `risks[${i}].mitigation`, 500),
    };
  });
  const result: AnalysisResult = {
    schemaVersion: 1,
    classification: { type: oneOf(cls.type, IDEA_TYPES, 'classification.type'), sector: str(cls.sector, 'classification.sector', 120) },
    summary: str(raw.summary, 'summary', 1200),
    assessment: { grade: oneOf(asm.grade, GRADES, 'assessment.grade'), rationale: str(asm.rationale, 'assessment.rationale', 1200), whatWouldChange: strList(asm.what_would_change, 'assessment.what_would_change', 5, 300) },
    scores: DIMENSIONS.map((d) => scores.find((s) => s.dimension === d)!),
    market: { targetAudience: claims(market.target_audience, 'market.target_audience'), competitors: claims(market.competitors, 'market.competitors'), trends: claims(market.trends, 'market.trends') },
    swot: { strengths: claims(swot.strengths, 'swot.strengths'), weaknesses: claims(swot.weaknesses, 'swot.weaknesses'), opportunities: claims(swot.opportunities, 'swot.opportunities'), threats: claims(swot.threats, 'swot.threats') },
    risks,
    uncertainties: strList(raw.uncertainties, 'uncertainties', 8, 300),
    questionsToValidate: strList(raw.questions_to_validate, 'questions_to_validate', 8, 300),
    evidence: { verified: 0, assumed: 0, missing: 0, figuresUnsourced: 0 },
    confidence: 'low',
  };
  const all = [...Object.values(result.market), ...Object.values(result.swot)].flat();
  result.evidence = {
    verified: all.filter((c) => c.label === 'verified').length,
    assumed: all.filter((c) => c.label === 'assumed').length,
    missing: all.filter((c) => c.label === 'missing').length,
    figuresUnsourced: all.filter((c) => c.containsFigures && c.label !== 'verified').length,
  };
  // Confidence is derived from evidence, not self-reported by the model.
  const share = all.length ? result.evidence.verified / all.length : 0;
  result.confidence = share >= 0.7 ? 'high' : share >= 0.35 ? 'medium' : 'low';
  return result;
}
