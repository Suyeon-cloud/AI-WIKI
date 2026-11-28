/**
 * 연구자료 자동 분류 엔진 (핵심 · 보조 · 관련성 낮음 · 판단 보류).
 * - 기준: 저장된 프로젝트 주제·키워드·개요·기본 관점 + 분류 주제 목록.
 * - 자료 정보: 기존 AI 분석(수정본 반영) → 초록 → 본문 앞부분 → (없으면) 제목만.
 * - 제목만 있는 자료는 AI를 부르지 않고 '판단 보류 · 정보 부족'으로 사전 분류한다.
 * - 같은 자료·기준·모델이면 이전 판단을 다시 쓴다 (재사용 지문 key).
 * - AI 최초 판단(ai)과 연구자 최종 판단(final)을 따로 보관하고, AI가 final을 덮어쓰지 않는다.
 * - AI 호출 함수는 주입받는다 (UI는 lib/ai의 generate, 테스트는 가짜 응답).
 */
import { HOLD_REASONS, TRIAGE_TIERS, type HoldReason, type Material, type MaterialTriage, type Project, type TriageAi, type TriageBasis, type TriageFinal, type TriageTier } from '../types';
import { estimateTokens, textHash } from './fulltext';
import { withEdits } from './analysis-edits';
import { viewBlockReason, viewHash, viewState, type ViewState } from './base-view';
import { estimate, type CallPlan, type CostSettings, type Estimate, type Usage } from './ai-cost';

/** 프롬프트·스키마를 바꾸면 올린다 (이전 판단은 다시 판단 대상이 됨) */
export const TRIAGE_VERSION = 1;
/** 묶음당 최대 자료 수 — 응답 JSON이 길어지면 누락·형식 오류가 늘어 20건으로 제한 */
export const TRIAGE_BATCH = 20;
/** 묶음당 입력 토큰 상한 (기본 관점이 길어도 한 번 호출이 지나치게 커지지 않게) */
export const TRIAGE_BATCH_INPUT_TOKENS = 18_000;
/** 출력 상한: 자료당 (점수·주제·근거 한두 문장) + 여유 */
export const TRIAGE_OUT_PER_ITEM = 220;
export const TRIAGE_OUT_BASE = 400;
const TEXT_CHARS = 900;
/** 이보다 짧은 초록·본문은 판단 근거로 부족하다고 본다 */
const MIN_TEXT_CHARS = 60;
const MAX_TOPICS_PER_ITEM = 3;

const cut = (s: string, n = TEXT_CHARS) => (s.length > n ? `${s.slice(0, n)}…` : s);
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isoOr = (x: unknown) => (typeof x === 'string' && !Number.isNaN(Date.parse(x)) ? new Date(Date.parse(x)).toISOString() : undefined);

/* ───────── 저장 데이터 정리 ───────── */

/** 분류 주제 목록 (공백 정리, 중복 제거, 주제당 40자·최대 30개) */
export function normTopics(x: unknown): string[] | undefined {
  if (!Array.isArray(x)) return undefined;
  const out: string[] = [];
  for (const v of x) {
    const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 30) break;
  }
  return out.length ? out : undefined;
}

const tierOf = (x: unknown): TriageTier | undefined => TRIAGE_TIERS.find((t) => t === x);
const holdOf = (x: unknown): HoldReason | undefined => HOLD_REASONS.find((t) => t === x);
const BASES: TriageBasis[] = ['analysis', 'abstract', 'content', 'title'];

function normAi(x: unknown): TriageAi | undefined {
  if (!isObj(x)) return undefined;
  const tier = tierOf(x.tier);
  const score = Number(x.score);
  const key = typeof x.key === 'string' && x.key ? x.key : undefined;
  const vh = typeof x.viewHash === 'string' && x.viewHash ? x.viewHash : undefined;
  const at = isoOr(x.at);
  if (!tier || !Number.isFinite(score) || !key || !vh || !at) return undefined;
  return {
    tier,
    score: Math.min(100, Math.max(0, Math.round(score))),
    topics: normTopics(x.topics)?.slice(0, MAX_TOPICS_PER_ITEM) ?? [],
    reason: typeof x.reason === 'string' ? x.reason.slice(0, 400) : '',
    ...(tier === '판단 보류' ? { holdReason: holdOf(x.holdReason) ?? '판단 애매' } : {}),
    basis: BASES.find((b) => b === x.basis) ?? 'title',
    ...(x.pre === true ? { pre: true } : {}),
    key,
    viewHash: vh,
    ...(typeof x.model === 'string' && x.model ? { model: x.model } : {}),
    at,
  };
}

function normFinal(x: unknown): TriageFinal | undefined {
  if (!isObj(x)) return undefined;
  const tier = tierOf(x.tier);
  const at = isoOr(x.at);
  if (!tier || !at) return undefined;
  return {
    tier,
    topics: normTopics(x.topics) ?? [],
    selected: x.selected === true,
    ...(typeof x.note === 'string' && x.note.trim() ? { note: x.note.slice(0, 2000) } : {}),
    at,
  };
}

/** 자료의 분류 기록 (잘못된 값은 버리고, 둘 다 없으면 없음) */
export function normTriage(x: unknown): MaterialTriage | undefined {
  if (!isObj(x)) return undefined;
  const ai = normAi(x.ai);
  const final = normFinal(x.final);
  return ai || final ? { ...(ai ? { ai } : {}), ...(final ? { final } : {}) } : undefined;
}

/* ───────── 판단 근거 · 재사용 지문 ───────── */

export interface TriageSource {
  basis: TriageBasis;
  text: string;
}

/** 자료에서 판단 근거로 보낼 내용 (분석이 있으면 분석 요약, 없으면 초록·본문) */
export function triageSource(m: Material): TriageSource {
  const a = m.analysis?.analyzedAt ? withEdits(m.analysis) : undefined;
  if (a) {
    const t = [a.summary && `요약: ${a.summary}`, a.method && `방법: ${a.method}`, a.findings && `결과: ${a.findings}`, a.limitations && `한계: ${a.limitations}`].filter(Boolean).join('\n');
    if (t.trim().length >= MIN_TEXT_CHARS) return { basis: 'analysis', text: cut(t) };
  }
  if (m.abstract && m.abstract.trim().length >= MIN_TEXT_CHARS) return { basis: 'abstract', text: cut(m.abstract.trim()) };
  if (m.content && m.content.trim().length >= MIN_TEXT_CHARS) return { basis: 'content', text: cut(m.content.trim()) };
  return { basis: 'title', text: '' };
}

/** 같은 지문이면 이전 판단을 다시 쓴다: 자료 내용·분류 기준(주제·키워드·관점·주제 목록)·모델·버전 */
export function triageKey(m: Material, p: Project, model: string): string {
  const s = triageSource(m);
  return textHash(
    JSON.stringify([TRIAGE_VERSION, model, m.title, [...m.keywords].sort(), s.basis, s.text, p.topic, [...p.keywords].sort(), p.overview, viewHash(p.defaultView), p.triageTopics ?? []]),
  );
}

/** 제목만 있는 자료는 AI를 부르지 않는다 */
export function preClassify(m: Material, p: Project, model: string, now = new Date()): TriageAi | null {
  const s = triageSource(m);
  if (s.basis !== 'title') return null;
  return {
    tier: '판단 보류',
    score: 0,
    topics: [],
    reason: '초록·본문·분석이 없어 제목만으로는 관련성을 판단할 수 없습니다. 초록이나 PDF 원문을 보완해 주세요.',
    holdReason: '정보 부족',
    basis: 'title',
    pre: true,
    key: triageKey(m, p, model),
    viewHash: viewHash(p.defaultView),
    model,
    at: now.toISOString(),
  };
}

/* ───────── 프롬프트 · 스키마 ───────── */

export const TRIAGE_SYSTEM = `너는 대학원생의 학위논문 자료를 분류하는 연구 조언자다.
연구자의 논문 주제·키워드·연구 개요·기본 관점을 기준으로 각 자료를 판단한다.
- tier: '핵심'(논문의 핵심 근거) / '보조'(배경·방법·비교에 쓸 만함) / '관련성 낮음'(주제와 거리가 멂) / '판단 보류'
- score: 0~100 관련도 (핵심 70 이상, 보조 40~69, 관련성 낮음 39 이하가 기준)
- topics: 주어진 분류 주제 목록에서 해당하는 것만 최대 ${MAX_TOPICS_PER_ITEM}개 (목록이 없으면 짧은 주제어로)
- reason: 판단 근거를 자료 내용에 기대어 한두 문장으로
- 정보가 부족해 판단할 수 없으면 tier='판단 보류', holdReason='정보 부족'. 정보는 충분하지만 관련성이 애매하면 holdReason='판단 애매'. 그 밖에는 holdReason=''.
- 정보 부족을 관련성 낮음으로 판단하지 않는다. 주어진 내용 밖의 사실을 추측하지 않는다.
- 모든 자료에 대해 id를 그대로 돌려준다.`;

export const TRIAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['results'],
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'tier', 'score', 'topics', 'reason', 'holdReason'],
        properties: {
          id: { type: 'string' },
          tier: { type: 'string', enum: [...TRIAGE_TIERS] },
          score: { type: 'integer' },
          topics: { type: 'array', items: { type: 'string' } },
          reason: { type: 'string' },
          holdReason: { type: 'string', enum: [...HOLD_REASONS, ''] },
        },
      },
    },
  },
} as const;

const BASIS_LABEL: Record<TriageBasis, string> = { analysis: '기존 AI 분석', abstract: '초록', content: '본문 앞부분', title: '제목만' };

export interface TriageItem {
  id: string;
  key: string;
  title: string;
  keywords: string[];
  source: TriageSource;
}

export function triageBrief(p: Project): string {
  return [
    `논문 주제: ${p.topic}`,
    p.keywords.length ? `핵심 키워드: ${p.keywords.join(', ')}` : '',
    p.overview ? `연구 개요: ${p.overview}` : '',
    `연구자의 기본 관점:\n${p.defaultView}`,
    p.triageTopics?.length ? `분류 주제 목록: ${p.triageTopics.join(' / ')}` : '분류 주제 목록: (없음 — 짧은 주제어로)',
  ]
    .filter(Boolean)
    .join('\n');
}

export function triageContent(p: Project, batch: TriageItem[]): string {
  const body = batch
    .map((it, i) =>
      [`<자료 id="${i}">`, `제목: ${it.title}`, it.keywords.length ? `키워드: ${it.keywords.join(', ')}` : '', `근거(${BASIS_LABEL[it.source.basis]}):\n${it.source.text}`, '</자료>'].filter(Boolean).join('\n'),
    )
    .join('\n\n');
  return `${triageBrief(p)}\n\n아래 자료 ${batch.length}건을 분류하라.\n\n${body}`;
}

/* ───────── 계획 · 비용 ───────── */

export interface TriagePlan {
  /** 실행할 수 없는 이유 (기본 관점 미달 등) */
  blocked: string | null;
  /** 이전 판단을 그대로 쓰는 자료 */
  reused: string[];
  /** 연구자가 최종 판단한 자료 (기본적으로 다시 판단하지 않음) */
  finalized: string[];
  /** AI 없이 정보 부족으로 분류 */
  pre: Map<string, TriageAi>;
  batches: TriageItem[][];
  calls: CallPlan[];
  estimate: Estimate;
}

/**
 * 무엇을 AI에 보낼지 정한다 (AI 호출 없음).
 * 비용은 묶음별 실제 프롬프트 길이와 출력 상한으로 모델 단가(연구 설정의 단가)에 따라 계산한다.
 */
export function planTriage(ms: Material[], p: Project, model: string, cost: CostSettings, o: { includeFinal?: boolean; now?: Date } = {}): TriagePlan {
  const reused: string[] = [];
  const finalized: string[] = [];
  const pre = new Map<string, TriageAi>();
  const todo: TriageItem[] = [];
  for (const m of ms) {
    if (m.triage?.final && !o.includeFinal) {
      finalized.push(m.id);
      continue;
    }
    const key = triageKey(m, p, model);
    if (m.triage?.ai?.key === key) {
      reused.push(m.id);
      continue;
    }
    const pc = preClassify(m, p, model, o.now);
    if (pc) {
      pre.set(m.id, pc);
      continue;
    }
    todo.push({ id: m.id, key, title: m.title, keywords: m.keywords, source: triageSource(m) });
  }
  const batches: TriageItem[][] = [];
  const fixed = estimateTokens(TRIAGE_SYSTEM + triageBrief(p)) + 300; // 스키마·지시문 여유
  let cur: TriageItem[] = [];
  let tokens = fixed;
  for (const it of todo) {
    const t = estimateTokens(triageContent(p, [it])) - estimateTokens(triageBrief(p));
    if (cur.length && (cur.length >= TRIAGE_BATCH || tokens + t > TRIAGE_BATCH_INPUT_TOKENS)) {
      batches.push(cur);
      cur = [];
      tokens = fixed;
    }
    cur.push(it);
    tokens += t;
  }
  if (cur.length) batches.push(cur);
  const calls: CallPlan[] = batches.map((b, i) => ({
    label: `자료 분류 ${i + 1}/${batches.length} (${b.length}건)`,
    inputTokens: estimateTokens(TRIAGE_SYSTEM + JSON.stringify(TRIAGE_SCHEMA) + triageContent(p, b)),
    maxOutputTokens: TRIAGE_OUT_BASE + TRIAGE_OUT_PER_ITEM * b.length,
  }));
  return { blocked: viewBlockReason(p.defaultView, 'AI 분석'), reused, finalized, pre, batches, calls, estimate: estimate(model, calls, cost) };
}

/* ───────── 응답 검증 ───────── */

export interface ParsedBatch {
  results: Map<string, TriageAi>;
  /** 응답에 없거나 형식이 잘못돼 이번에 저장하지 않은 자료 (다음 실행 때 다시 판단) */
  failed: string[];
  problems: string[];
}

export function parseTriageBatch(data: unknown, batch: TriageItem[], p: Project, model: string, now = new Date()): ParsedBatch {
  const results = new Map<string, TriageAi>();
  const problems: string[] = [];
  const rows = isObj(data) && Array.isArray(data.results) ? data.results : null;
  if (!rows) return { results, failed: batch.map((b) => b.id), problems: ['응답 형식이 올바르지 않습니다 (results 없음).'] };
  const allowed = p.triageTopics?.length ? new Set(p.triageTopics) : null;
  const vh = viewHash(p.defaultView);
  for (const r of rows) {
    if (!isObj(r)) {
      problems.push('항목 형식 오류');
      continue;
    }
    const idx = typeof r.id === 'string' && /^\d+$/.test(r.id.trim()) ? Number(r.id) : typeof r.id === 'number' ? r.id : NaN;
    const it = Number.isInteger(idx) ? batch[idx] : undefined;
    if (!it) {
      problems.push(`알 수 없는 id: ${String(r.id).slice(0, 20)}`);
      continue;
    }
    if (results.has(it.id)) {
      problems.push(`중복 id: ${idx}`);
      continue;
    }
    const tier = tierOf(r.tier);
    const score = Number(r.score);
    const reason = typeof r.reason === 'string' ? r.reason.trim() : '';
    if (!tier || !Number.isFinite(score) || !reason) {
      problems.push(`${idx}번: 분류·점수·근거 형식 오류`);
      continue;
    }
    const topics = (normTopics(r.topics) ?? []).filter((t) => !allowed || allowed.has(t)).slice(0, MAX_TOPICS_PER_ITEM);
    results.set(it.id, {
      tier,
      score: Math.min(100, Math.max(0, Math.round(score))),
      topics,
      reason: reason.slice(0, 400),
      ...(tier === '판단 보류' ? { holdReason: holdOf(r.holdReason) ?? '판단 애매' } : {}),
      basis: it.source.basis,
      key: it.key,
      viewHash: vh,
      model,
      at: now.toISOString(),
    });
  }
  const failed = batch.filter((b) => !results.has(b.id)).map((b) => b.id);
  return { results, failed, problems };
}

/* ───────── 실행 ───────── */

/** lib/ai의 generate와 같은 모양 (테스트에서는 가짜 응답) */
export type TriageGenerate = (o: {
  system: string;
  content: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  effort?: 'low' | 'medium' | 'high' | 'xhigh';
  model?: string;
  signal?: AbortSignal;
}) => Promise<{ data: unknown; model?: string; usage?: Usage }>;

export interface TriageProgress {
  batch: number;
  batches: number;
  results: Map<string, TriageAi>;
  failed: string[];
  problems: string[];
  usage?: Usage;
}

export interface TriageRunResult {
  /** 끝까지 돌았는지 (중단·오류면 false — 저장된 묶음은 다음 실행 때 재사용) */
  completed: boolean;
  doneBatches: number;
  failed: string[];
  error?: string;
}

/**
 * 묶음 단위로 AI를 부르고, 묶음마다 onBatch로 결과를 넘긴다 (호출 측이 바로 저장 → 중단해도 이어서 실행).
 * 기본 관점이 기준에 못 미치면 AI를 부르지 않는다.
 */
export async function runTriage(
  p: Project,
  plan: Pick<TriagePlan, 'batches'>,
  o: { model: string; generate: TriageGenerate; onBatch: (x: TriageProgress) => void; signal?: AbortSignal; now?: () => Date },
): Promise<TriageRunResult> {
  const blocked = viewBlockReason(p.defaultView, 'AI 분석');
  if (blocked) return { completed: false, doneBatches: 0, failed: [], error: blocked };
  const failed: string[] = [];
  for (let i = 0; i < plan.batches.length; i++) {
    if (o.signal?.aborted) return { completed: false, doneBatches: i, failed, error: '중단했습니다. 저장된 결과는 유지되며 다음 실행 때 남은 자료만 판단합니다.' };
    const batch = plan.batches[i];
    try {
      const res = await o.generate({
        system: TRIAGE_SYSTEM,
        content: triageContent(p, batch),
        schema: TRIAGE_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: TRIAGE_OUT_BASE + TRIAGE_OUT_PER_ITEM * batch.length,
        effort: 'low',
        model: o.model,
        signal: o.signal,
      });
      const parsed = parseTriageBatch(res.data, batch, p, res.model || o.model, o.now?.());
      failed.push(...parsed.failed);
      o.onBatch({ batch: i + 1, batches: plan.batches.length, results: parsed.results, failed: parsed.failed, problems: parsed.problems, usage: res.usage });
    } catch (e) {
      const aborted = o.signal?.aborted;
      return { completed: false, doneBatches: i, failed, error: aborted ? '중단했습니다. 저장된 결과는 유지되며 다음 실행 때 남은 자료만 판단합니다.' : e instanceof Error ? e.message : String(e) };
    }
  }
  return { completed: true, doneBatches: plan.batches.length, failed };
}

/* ───────── 결과 반영 · 연구자 판단 ───────── */

/** AI(또는 사전 분류) 결과를 반영한 분류 기록 — 연구자 최종 판단은 그대로 둔다 */
export const withAiTriage = (m: Material, ai: TriageAi): MaterialTriage => ({ ...m.triage, ai });

/** 연구자 최종 판단 저장 (AI 최초 판단은 그대로 남는다) */
export const withFinalTriage = (m: Material, f: Omit<TriageFinal, 'at'>, now = new Date()): MaterialTriage => ({
  ...m.triage,
  final: { tier: f.tier, topics: normTopics(f.topics) ?? [], selected: f.selected, ...(f.note?.trim() ? { note: f.note } : {}), at: now.toISOString() },
});

/** 연구자 판단 지우기 (AI 판단으로 돌아감) */
export function withoutFinalTriage(m: Material): MaterialTriage | undefined {
  if (!m.triage) return undefined;
  const { final: _f, ...rest } = m.triage;
  return rest.ai ? rest : undefined;
}

/** 화면에 쓸 값: 연구자 판단이 있으면 그것, 없으면 AI 판단 */
export function effectiveTriage(m: Material): { tier: TriageTier; topics: string[]; selected: boolean; by: '연구자' | 'AI' } | null {
  const t = m.triage;
  if (t?.final) return { tier: t.final.tier, topics: t.final.topics, selected: t.final.selected, by: '연구자' };
  if (t?.ai) return { tier: t.ai.tier, topics: t.ai.topics, selected: t.ai.tier === '핵심', by: 'AI' };
  return null;
}

/** AI 판단이 어느 관점 기준인지 (관점이 바뀌어도 자동으로 다시 판단하지 않는다) */
export const triageViewState = (m: Material, p: Project): ViewState => viewState(m.triage?.ai?.viewHash, p.defaultView);

/* ───────── 검토 화면용 계산 (AI 호출 없음) ───────── */

/** 다시 판단할 필요가 있는지: 이전 관점 기준이거나, 자료 내용·주제 목록이 바뀌어 지문이 달라짐 (자동으로 다시 판단하지는 않음) */
export function needsRejudge(m: Material, p: Project): boolean {
  const ai = m.triage?.ai;
  if (!ai) return false;
  return triageViewState(m, p) !== 'current' || ai.key !== triageKey(m, p, ai.model ?? '');
}

/** 연구자 검토가 필요한 자료: 연구자 판단이 없고, (미분류 · 판단 보류 · 다시 판단 필요) */
export const reviewNeeded = (m: Material, p: Project) => !m.triage?.final && (!m.triage?.ai || m.triage.ai.tier === '판단 보류' || needsRejudge(m, p));

export interface TriageSummary {
  total: number;
  classified: number;
  selected: number;
  review: number;
  unclassified: number;
  byTier: Record<TriageTier, number>;
}

export function triageSummary(ms: Material[], p: Project): TriageSummary {
  const byTier = Object.fromEntries(TRIAGE_TIERS.map((t) => [t, 0])) as Record<TriageTier, number>;
  let classified = 0;
  let selected = 0;
  let review = 0;
  for (const m of ms) {
    const e = effectiveTriage(m);
    if (e) {
      classified++;
      byTier[e.tier]++;
      if (m.triage?.final?.selected) selected++;
    }
    if (reviewNeeded(m, p)) review++;
  }
  return { total: ms.length, classified, selected, review, unclassified: ms.length - classified, byTier };
}

export type TriageFilter = TriageTier | '전체' | '미분류' | '검토 필요' | '재판단 필요' | '최종 선택';
export type TriageSort = 'score-desc' | 'score-asc' | 'title';

/**
 * 자료 한 건이 분류 필터에 맞는지 (분류 탭·라이브러리 공통). 분류는 연구자 판단 우선.
 * p: 자료가 속한 프로젝트 (없으면 다시 판단 필요 여부는 알 수 없어 false)
 */
export function matchTriage(m: Material, p: Project | undefined, tier: TriageFilter, topic = ''): boolean {
  const e = effectiveTriage(m);
  const tierOk =
    tier === '전체'
      ? true
      : tier === '미분류'
        ? !e
        : tier === '검토 필요'
          ? (p ? reviewNeeded(m, p) : !m.triage?.final && (!m.triage?.ai || m.triage.ai.tier === '판단 보류'))
          : tier === '재판단 필요'
            ? !!p && needsRejudge(m, p)
            : tier === '최종 선택'
              ? !!m.triage?.final?.selected
              : e?.tier === tier;
  return tierOk && (!topic || (e?.topics ?? []).includes(topic));
}

/** 연구자가 확정했지만 AI 판단이 이전 관점 기준인 자료 (경고만, 연구자 판단은 바꾸지 않음) */
export const finalOnStaleView = (m: Material, p: Project | undefined) => !!p && !!m.triage?.final && triageViewState(m, p) === 'stale';

/** 전체 분석 대상으로 넘길 자료: 연구자가 최종 선택한 자료 */
export const finalSelectedIds = (ms: Material[]) => ms.filter((m) => m.triage?.final?.selected).map((m) => m.id);

/** 분류·주제 필터와 관련도 정렬 (점수는 AI 판단 점수, 없으면 -1로 맨 뒤) */
export function filterTriage(ms: Material[], p: Project, o: { tier: TriageFilter; topic: string; sort: TriageSort }): Material[] {
  const score = (m: Material) => m.triage?.ai?.score ?? -1;
  const list = ms.filter((m) => matchTriage(m, p, o.tier, o.topic));
  return list.sort((a, b) => (o.sort === 'title' ? a.title.localeCompare(b.title, 'ko') : o.sort === 'score-asc' ? score(a) - score(b) : score(b) - score(a)));
}

/** 연구자가 분류·주제를 고침 (최종 선택 여부는 유지, AI 판단은 그대로) */
export function withResearcherEdit(m: Material, patch: { tier?: TriageTier; topics?: string[]; selected?: boolean; note?: string }, now = new Date()): MaterialTriage {
  const base = effectiveTriage(m);
  const cur = m.triage?.final;
  return withFinalTriage(
    m,
    {
      tier: patch.tier ?? cur?.tier ?? base?.tier ?? '판단 보류',
      topics: patch.topics ?? cur?.topics ?? base?.topics ?? [],
      selected: patch.selected ?? cur?.selected ?? false,
      note: patch.note ?? cur?.note,
    },
    now,
  );
}

/** 계획의 입력 한도 확인은 호출 1번 기준 (전체 합계가 아님) */
export const perCallOverLimit = (plan: Pick<TriagePlan, 'calls'>, maxInputTokens: number) => plan.calls.some((c) => c.inputTokens > maxInputTokens);
