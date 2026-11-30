/**
 * 비교 카드 엔진 (목적·방법·대상·결과·한계).
 * 1) 기존 개별 분석(연구자 수정본 반영)에서 가져올 수 있는 항목은 AI 없이 채운다 (근거 성격: 분석 요약)
 * 2) 남은 항목만 초록·원문 일부를 근거로 AI가 보충한다
 *    - 근거 성격: 논문에 명시(인용이 원문·초록과 실제로 일치) · AI 추론 · 정보 부족(비워 둠)
 *    - 결과·한계는 추론으로 만들지 않는다 (인용이 확인되지 않으면 정보 부족)
 *    - 쪽 번호는 AI가 준 값을 쓰지 않고, 원문에서 인용을 찾은 위치로만 정한다 (verifyEvidence)
 *    - 문구 일치(match)와 주장 뒷받침(support)을 따로 기록
 * 3) 연구자 수정본(edits)은 다시 만들어도 그대로 둔다
 * 4) 지문이 같으면 다시 부르지 않고, 카드 생성은 종합 분석 기준을 바꾸지 않는다 (연구자 수정만 반영)
 * 분류 엔진(triage)과 같은 묶음·비용·중단·재개·항목별 저장 방식, AI 호출은 주입받는다
 */
import { COMPARE_FIELDS, type CompareBasis, type CompareCard, type CompareField, type EvidenceRef, type Material, type Project } from '../types';
import { estimateTokens, queryTerms, selectSections, textHash, verifyEvidence, type FullTextDoc, type Section } from './fulltext';
import { withEdits } from './analysis-edits';
import { viewBlockReason, viewHash } from './base-view';
import { estimate, type CallPlan, type CostSettings, type Estimate, type Usage } from './ai-cost';
import type { TriageGenerate } from './triage';
import { MAX_OUTPUT_TOKENS, isOutputLimit, limitUsage, raisedLimit } from './output-limit';

export const COMPARE_VERSION = 1;
export const COMPARE_BATCH = 8;
export const COMPARE_BATCH_INPUT_TOKENS = 20_000;
/**
 * 출력 상한 = 기본 + 자료당. 상한에는 생각(adaptive thinking) 토큰도 들어간다.
 * 자료 1건 = 항목 5개 × (한국어 설명 + 원문 그대로 옮긴 인용 + 절 이름) — 700토큰/건으로는 8건 묶음이 끊겼다.
 */
export const COMPARE_OUT_BASE = 1_500;
export const COMPARE_OUT_PER_ITEM = 1_400;
export const compareMaxTokens = (n: number) => Math.min(MAX_OUTPUT_TOKENS, COMPARE_OUT_BASE + COMPARE_OUT_PER_ITEM * n);
const SOURCE_CHARS = 3500;
/** 추론으로 채우면 안 되는 항목 (없는 결과·한계를 만들지 않음) */
const NO_INFERENCE: CompareField[] = ['results', 'limitations'];

export const COMPARE_LABEL: Record<CompareField, string> = { purpose: '연구 목적', method: '연구 방법', subjects: '연구 대상', results: '주요 결과', limitations: '한계' };
const FIELD_TERMS: Record<CompareField, string[]> = {
  purpose: ['목적', '연구 문제', '목표', 'purpose', 'aim', 'objective'],
  method: ['방법', '설계', '분석', 'method', 'methodology', 'design'],
  subjects: ['대상', '참여자', '표본', '학습자', 'participants', 'sample', 'subjects'],
  results: ['결과', '발견', '효과', 'results', 'findings'],
  limitations: ['한계', '제언', '후속', 'limitations', 'future'],
};

/* ───────── 지문 · 기존 분석에서 가져오기 ───────── */

const analysisOf = (m: Material) => (m.analysis?.analyzedAt ? withEdits(m.analysis) : undefined);

/** 카드 재사용 지문: 자료 내용(초록·원문·개별 분석 수정본·연구자 기록)·관점·모델·버전 */
export function compareKey(m: Material, p: Project, model: string): string {
  const a = analysisOf(m);
  return textHash(
    JSON.stringify([COMPARE_VERSION, model, m.title, m.abstract ? textHash(m.abstract) : '', m.fulltext?.hash ?? '', a ? [a.summary, a.method, a.findings, a.limitations, a.analyzedAt] : '', m.myView ?? '', m.researchMemo ?? '', viewHash(p.defaultView)]),
  );
}

/** 연구자 수정본 지문 (종합 분석 기준에는 카드 생성 자체가 아니라 연구자 수정만 반영) */
export const compareEditsSig = (m: Material) => (m.compare?.edits ? textHash(JSON.stringify(m.compare.edits)) : '');

/** 기존 개별 분석에서 바로 채울 수 있는 항목 (AI 호출 없음) */
export function fieldsFromAnalysis(m: Material): CompareCard['fields'] {
  const a = analysisOf(m);
  if (!a) return {};
  const ev = (a.evidence ?? []).filter((e) => e.verified).slice(0, 2).map((e): EvidenceRef => ({ materialId: m.id, quote: e.quote, section: e.section, ...(e.pages ? { pages: e.pages } : {}), match: 'exact', support: 'unchecked' }));
  const out: CompareCard['fields'] = {};
  if (a.method?.trim()) out.method = { text: a.method.trim(), from: 'analysis', basis: 'summary', evidence: ev };
  if (a.findings?.trim()) out.results = { text: a.findings.trim(), from: 'analysis', basis: 'summary', evidence: ev };
  if (a.limitations?.trim()) out.limitations = { text: a.limitations.trim(), from: 'analysis', basis: 'summary', evidence: ev };
  return out;
}

/** AI에 보낼 근거 텍스트: 원문이 있으면 항목 검색어로 고른 장·절, 없으면 초록 */
export function compareSources(m: Material, doc: FullTextDoc | undefined, need: CompareField[]): { sections: Section[]; kind: 'fulltext' | 'abstract' | 'none' } {
  if (doc?.sections.length) {
    const sel = selectSections(doc.sections, queryTerms(need.flatMap((f) => FIELD_TERMS[f])), SOURCE_CHARS);
    if (sel.sections.length) return { sections: sel.sections, kind: 'fulltext' };
  }
  if (m.abstract && m.abstract.trim().length >= 60) return { sections: [{ id: 'abstract', title: '초록', kind: 'abstract', pageFrom: 0, pageTo: 0, text: m.abstract.trim() }], kind: 'abstract' };
  return { sections: [], kind: 'none' };
}

/* ───────── 계획 · 비용 ───────── */

export interface CompareItem {
  id: string;
  key: string;
  title: string;
  need: CompareField[];
  sources: Section[];
  sourceKind: 'fulltext' | 'abstract';
  /** 기존 분석에서 가져온 항목 (AI 결과와 합침) */
  base: CompareCard['fields'];
}
export interface ComparePlan {
  blocked: string | null;
  reused: string[];
  /** AI 없이 완성 (기존 분석·연구자 수정으로 모든 항목이 채워졌거나, 근거 텍스트가 없어 정보 부족으로 확정) */
  local: Map<string, CompareCard>;
  batches: CompareItem[][];
  calls: CallPlan[];
  estimate: Estimate;
}

export const COMPARE_SYSTEM = `너는 학위논문 선행연구 비교표를 만드는 연구 조언자다. 주어진 자료 텍스트만 근거로 요청한 항목을 채운다.
- basis: 'stated'(텍스트에 명시됨 — quote에 텍스트를 그대로 옮김) · 'inferred'(명시는 없지만 텍스트에서 합리적으로 추론) · 'missing'(텍스트에서 알 수 없음, text는 빈 문자열)
- 주요 결과(results)와 한계(limitations)는 텍스트에 명시된 것만 쓴다. 명시가 없으면 반드시 'missing'. 없는 결과·한계를 만들지 않는다.
- quote는 텍스트의 문장을 한 글자도 바꾸지 않고 그대로 옮긴다 (요약·번역 금지). 쪽 번호는 쓰지 않는다.
- supports: quote가 text를 실제로 뒷받침하면 'supports', 일부만이면 'partial'.
- 모든 자료에 대해 id를 그대로 돌려준다.`;

export const COMPARE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['results'],
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'fields'],
        properties: {
          id: { type: 'string' },
          fields: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['field', 'text', 'basis', 'quote', 'section', 'supports'],
              properties: {
                field: { type: 'string', enum: [...COMPARE_FIELDS] },
                text: { type: 'string' },
                basis: { type: 'string', enum: ['stated', 'inferred', 'missing'] },
                quote: { type: 'string' },
                section: { type: 'string' },
                supports: { type: 'string', enum: ['supports', 'partial', ''] },
              },
            },
          },
        },
      },
    },
  },
} as const;

export function compareContent(p: Project, batch: CompareItem[]): string {
  const body = batch
    .map((it, i) =>
      [
        `<자료 id="${i}">`,
        `제목: ${it.title}`,
        `채울 항목: ${it.need.map((f) => `${f}(${COMPARE_LABEL[f]})`).join(', ')}`,
        ...it.sources.map((s) => `<텍스트 절="${s.title}">\n${s.text}\n</텍스트>`),
        '</자료>',
      ].join('\n'),
    )
    .join('\n\n');
  return `논문 주제: ${p.topic}\n핵심 키워드: ${p.keywords.join(', ')}\n\n아래 자료 ${batch.length}건의 요청 항목을 채워라.\n\n${body}`;
}

const cardFrom = (m: Material, p: Project, model: string, fields: CompareCard['fields'], missing: CompareField[], now: Date): CompareCard => ({
  fields,
  ...(missing.length ? { missing } : {}),
  ...(m.compare?.edits ? { edits: m.compare.edits } : {}), // 연구자 수정본 보존
  key: compareKey(m, p, model),
  viewHash: viewHash(p.defaultView),
  model,
  at: now.toISOString(),
});

export function planCompare(ms: Material[], p: Project, model: string, cost: CostSettings, docs: Map<string, FullTextDoc>, o: { now?: Date } = {}): ComparePlan {
  const now = o.now ?? new Date();
  const reused: string[] = [];
  const local = new Map<string, CompareCard>();
  const todo: CompareItem[] = [];
  for (const m of ms) {
    const key = compareKey(m, p, model);
    if (m.compare?.key === key) {
      reused.push(m.id);
      continue;
    }
    const base = fieldsFromAnalysis(m);
    // 연구자가 직접 쓴 항목은 AI로 채우지 않는다
    const need = COMPARE_FIELDS.filter((f) => !base[f] && !m.compare?.edits?.[f]);
    if (!need.length) {
      local.set(m.id, cardFrom(m, p, model, base, [], now));
      continue;
    }
    const src = compareSources(m, docs.get(m.id), need);
    if (src.kind === 'none') {
      local.set(m.id, cardFrom(m, p, model, base, need, now)); // 근거 텍스트가 없으면 정보 부족 (AI 호출 없음)
      continue;
    }
    todo.push({ id: m.id, key, title: m.title, need, sources: src.sections, sourceKind: src.kind, base });
  }
  const batches: CompareItem[][] = [];
  let cur: CompareItem[] = [];
  let tokens = estimateTokens(COMPARE_SYSTEM) + 600;
  for (const it of todo) {
    const t = estimateTokens(compareContent(p, [it]));
    if (cur.length && (cur.length >= COMPARE_BATCH || tokens + t > COMPARE_BATCH_INPUT_TOKENS)) {
      batches.push(cur);
      cur = [];
      tokens = estimateTokens(COMPARE_SYSTEM) + 600;
    }
    cur.push(it);
    tokens += t;
  }
  if (cur.length) batches.push(cur);
  const calls: CallPlan[] = batches.map((b, i) => ({
    label: `비교 카드 ${i + 1}/${batches.length} (${b.length}건)`,
    inputTokens: estimateTokens(COMPARE_SYSTEM + JSON.stringify(COMPARE_SCHEMA) + compareContent(p, b)),
    maxOutputTokens: compareMaxTokens(b.length),
  }));
  return { blocked: viewBlockReason(p.defaultView, 'AI 분석'), reused, local, batches, calls, estimate: estimate(model, calls, cost) };
}

/* ───────── 응답 검증 ───────── */

export function parseCompareBatch(data: unknown, batch: CompareItem[], ms: Map<string, Material>, p: Project, model: string, now = new Date()): { cards: Map<string, CompareCard>; failed: string[]; problems: string[] } {
  const cards = new Map<string, CompareCard>();
  const problems: string[] = [];
  const rows = data && typeof data === 'object' && Array.isArray((data as { results?: unknown }).results) ? ((data as { results: unknown[] }).results) : null;
  if (!rows) return { cards, failed: batch.map((b) => b.id), problems: ['응답 형식이 올바르지 않습니다 (results 없음).'] };
  const seen = new Set<string>();
  for (const r of rows) {
    const row = r as { id?: unknown; fields?: unknown };
    const idx = typeof row.id === 'string' && /^\d+$/.test(row.id) ? Number(row.id) : NaN;
    const it = batch[idx];
    if (!it || seen.has(it.id) || !Array.isArray(row.fields)) {
      problems.push(`알 수 없거나 중복된 id: ${String(row.id).slice(0, 20)}`);
      continue;
    }
    seen.add(it.id);
    const m = ms.get(it.id)!;
    const fields: CompareCard['fields'] = { ...it.base };
    const missing = new Set<CompareField>(it.need);
    for (const f of row.fields as Record<string, unknown>[]) {
      const field = COMPARE_FIELDS.find((x) => x === f?.field);
      if (!field || !it.need.includes(field) || fields[field]) continue; // 요청하지 않았거나 이미 채운 항목은 무시
      const text = typeof f.text === 'string' ? f.text.trim().slice(0, 1500) : '';
      const quote = typeof f.quote === 'string' ? f.quote.trim() : '';
      if (f.basis === 'missing' || !text) continue;
      // 인용은 실제 근거 텍스트에서 찾는다 (쪽은 원문 위치에서만, 초록이면 쪽 없음)
      const [v] = quote ? verifyEvidence([{ section: String(f.section ?? ''), quote }], it.sources) : [];
      const match = v ? v.match ?? (v.verified ? 'exact' : 'none') : 'none';
      const evidence: EvidenceRef[] = v
        ? [{ materialId: it.id, quote: v.quote, ...(v.section ? { section: v.section } : {}), ...(v.pages && it.sourceKind === 'fulltext' ? { pages: v.pages } : {}), match, support: f.supports === 'supports' || f.supports === 'partial' ? (f.supports as 'supports' | 'partial') : 'unchecked', checkedBy: 'ai' }]
        : [];
      const stated = f.basis === 'stated' && match === 'exact';
      if (NO_INFERENCE.includes(field) && !(stated || match === 'similar')) {
        problems.push(`${idx}번 ${COMPARE_LABEL[field]}: 근거가 확인되지 않아 비워 둠`);
        continue; // 결과·한계는 확인된 근거 없이 채우지 않음
      }
      fields[field] = { text, from: 'ai', basis: stated ? 'stated' : 'inferred', evidence };
      missing.delete(field);
    }
    cards.set(it.id, cardFrom(m, p, model, fields, [...missing], now));
  }
  return { cards, failed: batch.filter((b) => !cards.has(b.id)).map((b) => b.id), problems };
}

/* ───────── 실행 ───────── */

export interface CompareRun {
  completed: boolean;
  reason?: 'stopped' | 'save_failed' | 'blocked' | 'error';
  message?: string;
  doneBatches: number;
  failed: string[];
  /** 출력 초과로 나눠·늘려 다시 보낸 호출 수 (계획 외 추가 호출) */
  retries: number;
  /** 끊긴 요청의 사용량 (비용 발생분, 서버가 알려 준 만큼) */
  wasted: Usage[];
}

/**
 * 묶음마다 onBatch로 카드를 넘긴다 (호출 측이 바로 저장 → 중단·실패해도 다음 실행 때 남은 자료만 — 완료 카드는 지문으로 재사용).
 * 출력이 상한에 걸려 끊기면 잘린 응답은 버리고 그 묶음만 반으로 나눠 다시 요청한다 (끝난 묶음은 다시 부르지 않음).
 * 1건까지 나눠도 끊기면 그 1건의 출력 상한을 늘려(서버 상한까지) 다시 요청하고, 그래도 끊기면 멈춘다.
 */
export async function runCompare(
  p: Project,
  plan: Pick<ComparePlan, 'batches'>,
  ms: Material[],
  o: {
    model: string;
    generate: TriageGenerate;
    onBatch: (cards: Map<string, CompareCard>, info: { batch: number; batches: number; failed: string[]; problems: string[]; retries: number }) => void;
    signal?: AbortSignal;
    blocked?: () => boolean;
    now?: () => Date;
  },
): Promise<CompareRun> {
  const reason = viewBlockReason(p.defaultView, 'AI 분석');
  if (reason) return { completed: false, reason: 'blocked', message: reason, doneBatches: 0, failed: [], retries: 0, wasted: [] };
  const byId = new Map(ms.map((m) => [m.id, m]));
  const failed: string[] = [];
  const wasted: Usage[] = [];
  let retries = 0;
  for (let i = 0; i < plan.batches.length; i++) {
    const stop = (r: Omit<CompareRun, 'doneBatches' | 'failed' | 'retries' | 'wasted'>): CompareRun => ({ ...r, doneBatches: i, failed, retries, wasted });
    // 이 묶음의 남은 조각 (처음엔 묶음 전체, 끊기면 반씩)
    const parts: { items: CompareItem[]; maxTokens: number }[] = [{ items: plan.batches[i], maxTokens: compareMaxTokens(plan.batches[i].length) }];
    while (parts.length) {
      if (o.signal?.aborted) return stop({ completed: false, reason: 'stopped' });
      if (o.blocked?.()) return stop({ completed: false, reason: 'save_failed' });
      const part = parts.shift()!;
      try {
        const res = await o.generate({ system: COMPARE_SYSTEM, content: compareContent(p, part.items), schema: COMPARE_SCHEMA as unknown as Record<string, unknown>, maxTokens: part.maxTokens, effort: 'low', model: o.model, signal: o.signal });
        const parsed = parseCompareBatch(res.data, part.items, byId, p, res.model || o.model, o.now?.());
        failed.push(...parsed.failed);
        o.onBatch(parsed.cards, { batch: i + 1, batches: plan.batches.length, failed: parsed.failed, problems: parsed.problems, retries });
      } catch (e) {
        if (o.signal?.aborted) return stop({ completed: false, reason: 'stopped' });
        if (!isOutputLimit(e)) return stop({ completed: false, reason: 'error', message: e instanceof Error ? e.message : String(e) });
        const u = limitUsage(e);
        if (u) wasted.push(u);
        if (part.items.length > 1) {
          const half = Math.ceil(part.items.length / 2);
          const a = part.items.slice(0, half);
          const b = part.items.slice(half);
          parts.unshift({ items: a, maxTokens: compareMaxTokens(a.length) }, { items: b, maxTokens: compareMaxTokens(b.length) });
          retries += 2;
          continue;
        }
        const raised = raisedLimit(part.maxTokens);
        if (raised === null) return stop({ completed: false, reason: 'error', message: `‘${part.items[0].title.slice(0, 40)}’ 1건의 비교 카드 응답이 출력 상한(${MAX_OUTPUT_TOKENS.toLocaleString()}토큰)을 넘어 멈췄습니다. 끝난 비교 카드는 저장되어 있어 다시 실행하면 남은 자료만 만듭니다.` });
        parts.unshift({ items: part.items, maxTokens: raised });
        retries += 1;
      }
    }
  }
  return { completed: true, doneBatches: plan.batches.length, failed, retries, wasted };
}

/* ───────── 연구자 수정 · 화면 값 ───────── */

export function setCompareEdit(card: CompareCard, field: CompareField, text: string, now = new Date()): CompareCard {
  const t = text.trim();
  const edits = { ...card.edits };
  if (!t) delete edits[field];
  else edits[field] = { text: t.slice(0, 2000), at: now.toISOString() };
  const { edits: _e, ...rest } = card;
  return Object.keys(edits).length ? { ...rest, edits } : rest;
}

/** 화면에 쓸 값: 연구자 수정 > AI·분석 원본 > 정보 부족 */
export type CompareView = Record<CompareField, { text: string; basis: CompareBasis | 'researcher' | 'missing' }>;
export function effectiveCompare(card: CompareCard | undefined): CompareView {
  const out = {} as CompareView;
  for (const f of COMPARE_FIELDS) {
    const e = card?.edits?.[f];
    const v = card?.fields[f];
    out[f] = e ? { text: e.text, basis: 'researcher' } : v ? { text: v.text, basis: v.basis } : { text: '', basis: 'missing' };
  }
  return out;
}
