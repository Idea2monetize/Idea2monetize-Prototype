// Structured analysis result. Evidence labels are assigned by CODE, never by the model (PRD section 5.6).
export const DIMENSIONS = ['feasibility', 'originality', 'market_potential', 'customer_demand', 'competition', 'scalability'] as const;
export const GRADES = ['promising', 'needs_work', 'high_risk'] as const;
export const IDEA_TYPES = ['b2b', 'b2c', 'c2c', 'other'] as const;
export const RISK_CATEGORIES = ['business', 'financial', 'technical', 'market', 'legal'] as const;
export const RISK_LEVELS = ['low', 'medium', 'high'] as const;

/**
 * sourced  = the claim cites at least one page that the web search really returned (checked by code).
 * assumed  = the model's own reasoning, no source.
 * verified = reserved for evidence the founder confirmed (e.g. interviews); never set automatically.
 * missing  = reserved.
 */
export type Label = 'verified' | 'sourced' | 'assumed' | 'missing';
export const LABELS: Label[] = ['verified', 'sourced', 'assumed', 'missing'];
export interface Claim { text: string; label: Label; containsFigures: boolean; sourceIds: string[] }
export interface Source { id: string; url: string; title: string }
export interface AnalysisResult {
  schemaVersion: 2;
  classification: { type: (typeof IDEA_TYPES)[number]; sector: string };
  summary: string;
  assessment: { grade: (typeof GRADES)[number]; rationale: string; whatWouldChange: string[] };
  scores: { dimension: (typeof DIMENSIONS)[number]; score: number; explanation: string }[];
  market: { targetAudience: Claim[]; competitors: Claim[]; trends: Claim[] };
  swot: { strengths: Claim[]; weaknesses: Claim[]; opportunities: Claim[]; threats: Claim[] };
  risks: { category: (typeof RISK_CATEGORIES)[number]; level: (typeof RISK_LEVELS)[number]; description: string; mitigation: string }[];
  uncertainties: string[];
  questionsToValidate: string[];
  /** Pages found by the research step. Claims refer to them by id. */
  sources: Source[];
  /** Whether web research ran for this analysis (set by the analysis service). */
  research: { status: 'done' | 'failed' | 'off'; searches: number };
  /** Computed by code from the claims above. */
  evidence: { verified: number; sourced: number; assumed: number; missing: number; figuresUnsourced: number };
  confidence: 'low' | 'medium' | 'high';
}

/**
 * JSON schema sent to the provider as a structured-output constraint, so the answer always has this shape.
 * Length and range limits are not expressible there; validateAnalysis() still checks and clamps everything.
 */
const strArr = { type: 'array', items: { type: 'string' } };
const claimArr = {
  type: 'array',
  items: { type: 'object', additionalProperties: false, required: ['text', 'source_ids'], properties: { text: { type: 'string' }, source_ids: strArr } },
};
const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
export const ANALYSIS_JSON_SCHEMA: Record<string, unknown> = obj({
  classification: obj({ type: { type: 'string', enum: [...IDEA_TYPES] }, sector: { type: 'string' } }),
  summary: { type: 'string' },
  assessment: obj({ grade: { type: 'string', enum: [...GRADES] }, rationale: { type: 'string' }, what_would_change: strArr }),
  scores: { type: 'array', items: obj({ dimension: { type: 'string', enum: [...DIMENSIONS] }, score: { type: 'integer' }, explanation: { type: 'string' } }) },
  market: obj({ target_audience: claimArr, competitors: claimArr, trends: claimArr }),
  swot: obj({ strengths: claimArr, weaknesses: claimArr, opportunities: claimArr, threats: claimArr }),
  risks: { type: 'array', items: obj({ category: { type: 'string', enum: [...RISK_CATEGORIES] }, level: { type: 'string', enum: [...RISK_LEVELS] }, description: { type: 'string' }, mitigation: { type: 'string' } }) },
  uncertainties: strArr,
  questions_to_validate: strArr,
});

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
/**
 * A claim is "sourced" only if it cites an id of a page the search really returned; unknown ids are dropped.
 * The model cannot set a label itself. A plain string (no source_ids) is accepted and treated as assumed.
 */
function claims(v: unknown, path: string, known: Set<string>): Claim[] {
  if (!Array.isArray(v)) return fail(path, 'must be an array');
  return v.slice(0, 6).map((x, i) => {
    const p = `${path}[${i}]`;
    const text = str(isObj(x) ? x.text : x, isObj(x) ? `${p}.text` : p, 400);
    const raw = isObj(x) ? x.source_ids : undefined;
    if (raw !== undefined && !Array.isArray(raw)) fail(`${p}.source_ids`, 'must be an array');
    const sourceIds = [...new Set(((raw as unknown[] | undefined) ?? []).filter((id): id is string => typeof id === 'string' && known.has(id)))].slice(0, 5);
    return { text, label: sourceIds.length ? 'sourced' as const : 'assumed' as const, containsFigures: hasFigures(text), sourceIds };
  });
}

/**
 * Heuristic: does the text state a statistic or amount (percentages, currency, magnitudes, multi-digit numbers)?
 * Calendar years and lone digits ("step 1") are ignored. Unsourced figures get an explicit warning in the UI.
 */
export function hasFigures(text: string): boolean {
  const t = text.replace(/\b(19|20)\d{2}\b/g, ' ');
  return /\d[\d.,]*\s?(%|percent|yüzde)|[$€£₺]\s?\d|\d\s?(million|billion|trillion|k\b|milyon|milyar|bin\b)|\b\d{2,}(?:[.,]\d+)*\b|\b\d+[.,]\d+\b/i.test(t);
}

/** `sources` are the pages from the research step (empty when no research ran). */
export function validateAnalysis(raw: unknown, sources: Source[] = []): AnalysisResult {
  const known = new Set(sources.map((x) => x.id));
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
    schemaVersion: 2,
    classification: { type: oneOf(cls.type, IDEA_TYPES, 'classification.type'), sector: str(cls.sector, 'classification.sector', 120) },
    summary: str(raw.summary, 'summary', 1200),
    assessment: { grade: oneOf(asm.grade, GRADES, 'assessment.grade'), rationale: str(asm.rationale, 'assessment.rationale', 1200), whatWouldChange: strList(asm.what_would_change, 'assessment.what_would_change', 5, 300) },
    scores: DIMENSIONS.map((d) => scores.find((s) => s.dimension === d)!),
    market: { targetAudience: claims(market.target_audience, 'market.target_audience', known), competitors: claims(market.competitors, 'market.competitors', known), trends: claims(market.trends, 'market.trends', known) },
    swot: { strengths: claims(swot.strengths, 'swot.strengths', known), weaknesses: claims(swot.weaknesses, 'swot.weaknesses', known), opportunities: claims(swot.opportunities, 'swot.opportunities', known), threats: claims(swot.threats, 'swot.threats', known) },
    risks,
    uncertainties: strList(raw.uncertainties, 'uncertainties', 8, 300),
    questionsToValidate: strList(raw.questions_to_validate, 'questions_to_validate', 8, 300),
    sources,
    research: { status: 'off', searches: 0 },
    evidence: { verified: 0, sourced: 0, assumed: 0, missing: 0, figuresUnsourced: 0 },
    confidence: 'low',
  };
  const all = [...Object.values(result.market), ...Object.values(result.swot)].flat();
  result.evidence = {
    verified: all.filter((c) => c.label === 'verified').length,
    sourced: all.filter((c) => c.label === 'sourced').length,
    assumed: all.filter((c) => c.label === 'assumed').length,
    missing: all.filter((c) => c.label === 'missing').length,
    figuresUnsourced: all.filter((c) => c.containsFigures && c.label === 'assumed').length,
  };
  // Confidence is derived from evidence, not self-reported by the model. A web source supports a claim but is not
  // proof, so sourced claims can lift confidence to "medium" at most; "high" needs founder-verified evidence.
  const n = all.length || 1;
  const verifiedShare = result.evidence.verified / n;
  const backedShare = (result.evidence.verified + result.evidence.sourced) / n;
  result.confidence = verifiedShare >= 0.7 ? 'high' : backedShare >= 0.5 ? 'medium' : 'low';
  return result;
}
