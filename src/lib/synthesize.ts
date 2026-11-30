/**
 * 주제별·최종 종합 분석 엔진.
 * 1) 대상 자료를 연구자 판단 우선 분류의 '첫 주제'로 한 번씩만 묶는다 (미분류는 '미분류' 묶음, 큰 묶음은 나눔) — 누락·중복 집계 없음
 * 2) 주제 묶음마다: 비교 카드·개별 분석 수정본(근거 성격 표시)을 보내고 공통점·차이점·동향·공백을 근거와 함께 받는다
 * 3) 최종: 주제별 주장(id·근거 포함)을 모아 개요·공통점·차이점·동향·연구 공백·차별성·연구 질문으로 종합
 *    - 최종 주장은 이어받은 주제별 주장(from)의 근거를 그대로 유지 + 새 근거는 다시 검증
 * - 근거: 대상 밖 자료 id 제거, 인용은 원문(있으면)·초록과 대조 — 일치하지 않는 인용 문구는 버리고, 쪽 번호는 원문 위치에서만
 * - 주장 성격: 근거로 뒷받침(인용 확인) · 추론 · 근거 부족 / 근거 바탕: 논문 · 연구자 해석(기본 관점·나의 관점·연구 메모)
 * - 연구 공백은 '분석한 문헌 범위 안에서'로 한정 (근거 없는 공백은 근거 부족)
 * - 단계마다 SynthesisDoc을 저장 (save 실패 시 멈춤) → 중단해도 끝난 묶음은 유지, 다시 실행하면 남은 단계만
 * - 기준이 바뀐 문서는 이어서 실행하지 않는다 (새 종합으로 — 이전 결과·연구자 수정본 보존)
 * AI 호출·저장은 주입받는다
 */
import { SYNTH_SECTIONS, type Claim, type EvidenceRef, type Material, type Project, type SynthSection, type SynthesisDoc, type SynthesisResult } from '../types';
import { estimateTokens, verifyEvidence, type FullTextDoc, type Section } from './fulltext';
import { withEdits } from './analysis-edits';
import { viewBlockReason } from './base-view';
import { estimate, type CallPlan, type CostSettings, type Estimate, type Usage } from './ai-cost';
import { effectiveTriage, type TriageGenerate } from './triage';
import { COMPARE_LABEL, effectiveCompare } from './compare';
import { COMPARE_FIELDS } from '../types';
import { emptyResult, synthesisCriteria, synthesisState } from './synthesis';
import { MAX_OUTPUT_TOKENS, isOutputLimit, limitUsage, raisedLimit } from './output-limit';

export const GROUP_MAX = 15;
export const SYN_INPUT_TOKENS = 24_000;
/** 출력 상한 (생각 토큰 포함). 끊기면 잘린 응답은 버리고 상한을 두 배로 늘려(서버 상한까지) 같은 입력으로 다시 요청 */
export const TOPIC_OUT_TOKENS = 8_000;
export const FINAL_OUT_TOKENS = 16_000;
/** 최종 종합 입력 한도 (넘으면 주제별 주장을 줄여 맞추고, 그래도 넘으면 멈춤) */
export const FINAL_INPUT_TOKENS = 40_000;
export const UNCLASSIFIED = '미분류';
const TOPIC_SECTIONS: SynthSection[] = ['commonalities', 'differences', 'trends', 'gaps'];
const NOTE_CHARS = 400;

export const SECTION_LABEL: Record<SynthSection, string> = { overview: '개요', commonalities: '공통점', differences: '차이점', trends: '연구 동향', gaps: '연구 공백', differentiation: '내 연구의 차별성', questions: '연구 질문' };

/* ───────── 1) 주제 묶음 (누락·중복 없음) ───────── */

export interface TopicGroup {
  key: string; // 진행 기록용 (주제#번호)
  topic: string;
  materialIds: string[];
}

/** 자료마다 연구자 판단 우선 분류의 첫 주제 하나로만 배정. 주제 없는 자료는 '미분류'. 큰 묶음은 GROUP_MAX씩 나눔 */
export function groupByTopic(targets: Material[], max = GROUP_MAX): TopicGroup[] {
  const byTopic = new Map<string, string[]>();
  for (const m of targets) {
    const t = effectiveTriage(m)?.topics[0] || UNCLASSIFIED;
    byTopic.set(t, [...(byTopic.get(t) ?? []), m.id]);
  }
  const out: TopicGroup[] = [];
  const order = [...byTopic.keys()].sort((a, b) => (a === UNCLASSIFIED ? 1 : b === UNCLASSIFIED ? -1 : a.localeCompare(b, 'ko')));
  for (const topic of order) {
    const ids = byTopic.get(topic)!;
    const parts = Math.ceil(ids.length / max);
    for (let i = 0; i < parts; i++) out.push({ key: `${topic}#${i + 1}`, topic: parts > 1 ? `${topic} (${i + 1}/${parts})` : topic, materialIds: ids.slice(i * max, (i + 1) * max) });
  }
  return out;
}

/* ───────── 2) 프롬프트 ───────── */

const BASIS_LABEL = { stated: '논문에 명시', summary: '개별 분석 요약', inferred: 'AI 추론', researcher: '연구자 수정', missing: '정보 부족' } as const;

/** 자료 블록: 비교 카드(근거 성격 표시) + 확인된 인용 + 연구자 해석(논문 내용 아님) */
export function materialBlock(m: Material): string {
  const card = effectiveCompare(m.compare);
  const a = m.analysis?.analyzedAt ? withEdits(m.analysis) : undefined;
  const tri = effectiveTriage(m);
  const lines = [`<자료 id="${m.id}">`, `제목: ${m.bib?.title ?? m.title}`, m.bib?.year ? `연도: ${m.bib.year}` : '', tri ? `분류: ${tri.tier} · 주제: ${tri.topics.join(', ') || '없음'}${tri.by === '연구자' ? ' (연구자 판단)' : ''}` : '분류: 미분류'];
  lines.push('[논문 내용]');
  for (const f of COMPARE_FIELDS) lines.push(`${COMPARE_LABEL[f]}(${BASIS_LABEL[card[f].basis]}): ${card[f].text || '-'}`);
  if (a?.summary) lines.push(`요약(개별 분석): ${a.summary.slice(0, 500)}`);
  if (!m.compare && !a && m.abstract) lines.push(`초록: ${m.abstract.slice(0, 900)}`);
  const quotes = [...COMPARE_FIELDS.flatMap((f) => m.compare?.fields[f]?.evidence ?? []), ...(a?.evidence ?? []).filter((e) => e.verified).map((e) => ({ quote: e.quote, section: e.section, match: 'exact' as const }))]
    .filter((e) => e.quote && e.match === 'exact')
    .slice(0, 4);
  for (const q of quotes) lines.push(`원문 확인 인용(${q.section ?? ''}): "${q.quote}"`);
  if (m.myView?.trim() || m.researchMemo?.trim()) {
    lines.push('[연구자 해석 — 논문 내용이 아님]');
    if (m.myView?.trim()) lines.push(`나의 관점: ${m.myView.trim().slice(0, NOTE_CHARS)}`);
    if (m.researchMemo?.trim()) lines.push(`연구 메모: ${m.researchMemo.trim().slice(0, NOTE_CHARS)}`);
  }
  lines.push('</자료>');
  return lines.filter(Boolean).join('\n');
}

const RULES = `규칙
- 주장마다 evidence에 근거 자료 id(아래 <자료 id>의 값 그대로)와 그 자료의 텍스트를 한 글자도 바꾸지 않은 quote를 넣는다. quote가 없으면 빈 문자열. 쪽 번호는 쓰지 않는다.
- kind: 'supported'(근거 자료 내용으로 뒷받침) · 'inference'(여러 자료에서 추론) · 'insufficient'(근거가 부족함을 밝힘)
- basis: 'papers'(논문 내용) · 'researcher'([연구자 해석]이나 연구자의 기본 관점에 기댄 해석). 연구자 해석을 논문의 사실처럼 쓰지 않는다.
- 연구 공백(gaps)은 '이번에 분석한 문헌 범위 안에서' 다루지 않은 점으로만 쓴다. 분야 전체를 단정하는 일반화를 하지 않는다.
- 주어진 자료에 없는 연구·수치·저자·인용을 만들지 않는다.`;

export const SYNTH_SYSTEM = `너는 학위논문 선행연구 검토를 돕는 연구 조언자다. 주어진 자료만 근거로 종합하고, 근거와 추론을 구분한다.\n${RULES}`;

const claimSchema = (extra: Record<string, unknown> = {}) => ({
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['text', 'kind', 'basis', 'evidence', ...Object.keys(extra)],
    properties: {
      text: { type: 'string' },
      kind: { type: 'string', enum: ['supported', 'inference', 'insufficient'] },
      basis: { type: 'string', enum: ['papers', 'researcher'] },
      evidence: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['materialId', 'quote', 'supports'],
          properties: { materialId: { type: 'string' }, quote: { type: 'string' }, supports: { type: 'string', enum: ['supports', 'partial', ''] } },
        },
      },
      ...extra,
    },
  },
});
const sectionsSchema = (sections: SynthSection[], extra?: Record<string, unknown>) => ({
  type: 'object',
  additionalProperties: false,
  required: sections,
  properties: Object.fromEntries(sections.map((s) => [s, claimSchema(extra)])),
});
export const TOPIC_SCHEMA = sectionsSchema(TOPIC_SECTIONS);
/**
 * 최종 종합 스키마: 영역별 키 7개에 같은 주장 구조를 반복하면 구조화 출력 문법이 커져
 * Claude가 400(스키마가 너무 복잡함)으로 거부할 수 있다. 영역은 section 값으로 받고 주장 배열은 하나만 둔다.
 * (주제별 스키마(영역 4개)보다 작다. 선택 항목·union 없음)
 */
export const FINAL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['claims'],
  properties: { claims: claimSchema({ section: { type: 'string', enum: [...SYNTH_SECTIONS] }, from: { type: 'array', items: { type: 'string' } } }) },
};
/** 최종 응답 → 영역별 주장 (새 형식: claims[].section, 이전 형식: 영역별 키 — 둘 다 읽음) */
export function finalSections(data: unknown): Partial<Record<SynthSection, unknown[]>> {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  if (!Array.isArray(d.claims)) return d as Partial<Record<SynthSection, unknown[]>>;
  const out: Partial<Record<SynthSection, unknown[]>> = {};
  for (const c of d.claims) {
    const s = c && typeof c === 'object' ? (c as { section?: unknown }).section : undefined;
    if (typeof s === 'string' && (SYNTH_SECTIONS as readonly string[]).includes(s)) (out[s as SynthSection] ??= []).push(c);
  }
  return out;
}

const brief = (p: Project) => `논문 주제: ${p.topic}\n핵심 키워드: ${p.keywords.join(', ')}\n[연구자의 기본 관점 — 연구자 해석, 논문 내용 아님]\n${p.defaultView}`;

export function topicContent(p: Project, g: TopicGroup, ms: Map<string, Material>): string {
  return `${brief(p)}\n\n주제 묶음 '${g.topic}'의 자료 ${g.materialIds.length}건을 비교해 공통점·차이점·동향·이 묶음 안의 연구 공백을 정리하라.\n\n${g.materialIds.map((id) => materialBlock(ms.get(id)!)).join('\n\n')}`;
}

export function finalContent(p: Project, doc: SynthesisDoc, perSection = Infinity): string {
  const topics = doc.topicResults
    .map((t) => {
      const claims = TOPIC_SECTIONS.flatMap((s) => (t.result[s] ?? []).slice(0, perSection).map((c) => `- [${c.id}] (${SECTION_LABEL[s]}·${c.kind}·${c.basis ?? 'papers'}) ${c.text} {근거 자료: ${[...new Set(c.evidence.map((e) => e.materialId))].join(', ') || '없음'}}`));
      return `## 주제 '${t.topic}' (자료 ${t.materialIds.length}건: ${t.materialIds.join(', ')})\n${claims.join('\n')}`;
    })
    .join('\n\n');
  return `${brief(p)}\n\n아래는 주제별 분석 결과다 (각 주장 앞 [id]). 이를 종합해 개요·공통점·차이점·연구 동향·연구 공백·내 연구의 차별성·연구 질문을 작성하라.\n- 주제별 주장을 이어받으면 from에 그 [id]를 넣는다 (근거가 그대로 이어진다).\n- 내 연구의 차별성·연구 질문은 연구자의 기본 관점과 분석 문헌을 비교한 해석이므로 basis를 밝힌다.\n- 주장은 claims 배열에 넣고 section에 영역을 쓴다: ${SYNTH_SECTIONS.map((s) => `${s}=${SECTION_LABEL[s]}`).join(', ')}\n\n${topics}`;
}

/** 최종 종합 입력을 한도 안으로: 주제별 영역당 주장 수를 줄여 본다. 1개씩으로도 넘으면 null */
export function fitFinalContent(p: Project, doc: SynthesisDoc, limit = FINAL_INPUT_TOKENS): { content: string; perSection: number; tokens: number } | null {
  for (const per of [Infinity, 12, 8, 5, 3, 2, 1]) {
    const content = finalContent(p, doc, per);
    const tokens = estimateTokens(SYNTH_SYSTEM + JSON.stringify(FINAL_SCHEMA) + content);
    if (tokens <= limit) return { content, perSection: per, tokens };
  }
  return null;
}

/* ───────── 근거 검증 ───────── */

/** 자료별 대조 텍스트: 원문(있으면) · 초록 · 비교 카드/개별 분석의 확인된 인용 */
function sourcesOf(m: Material, docs: Map<string, FullTextDoc>): { full?: Section[]; abstract?: Section[] } {
  const d = docs.get(m.id);
  return {
    ...(d?.sections.length ? { full: d.sections } : {}),
    ...(m.abstract && m.abstract.trim().length >= 30 ? { abstract: [{ id: 'abstract', title: '초록', kind: 'abstract' as const, pageFrom: 0, pageTo: 0, text: m.abstract }] } : {}),
  };
}

/** 인용 하나 검증: 원문 → 초록 순서. 일치하지 않으면 인용 문구를 버림(허위 인용 방지), 쪽 번호는 원문 일치 시에만 */
export function checkQuote(m: Material, quote: string, docs: Map<string, FullTextDoc>): Pick<EvidenceRef, 'quote' | 'section' | 'pages' | 'match' | 'source'> {
  const q = quote.trim();
  if (!q) return { match: 'unchecked' };
  const src = sourcesOf(m, docs);
  if (src.full) {
    const [v] = verifyEvidence([{ section: '', quote: q }], src.full);
    if (v.match === 'exact') return { quote: v.quote, section: v.section, ...(v.pages ? { pages: v.pages } : {}), match: 'exact', source: 'fulltext' };
    if (v.match === 'similar') return { quote: v.quote, match: 'similar', source: 'fulltext' };
  }
  if (src.abstract) {
    const [v] = verifyEvidence([{ section: '초록', quote: q }], src.abstract);
    if (v.match === 'exact') return { quote: v.quote, section: '초록', match: 'exact', source: 'abstract' };
    if (v.match === 'similar') return { quote: v.quote, match: 'similar', source: 'abstract' };
  }
  // 카드·개별 분석에서 이미 확인된 인용과 같으면 그 기록을 쓴다
  const known = [...COMPARE_FIELDS.flatMap((f) => m.compare?.fields[f]?.evidence ?? []), ...(m.analysis?.evidence ?? []).filter((e) => e.verified).map((e) => ({ quote: e.quote, section: e.section, pages: e.pages, match: 'exact' as const }))].find((e) => e.match === 'exact' && e.quote && e.quote.trim() === q);
  if (known) return { quote: known.quote, section: known.section, ...(known.pages ? { pages: known.pages } : {}), match: 'exact', source: m.compare ? 'card' : 'analysis' };
  return { match: src.full || src.abstract ? 'none' : 'unchecked' };
}

const evKey = (e: EvidenceRef) => `${e.materialId}|${e.quote ?? ''}`;

/** AI 주장 목록 → 검증된 주장 (대상 밖 id 제거, 인용 대조, 성격 보정) */
export function verifyClaims(raw: unknown, prefix: string, allowed: Set<string>, ms: Map<string, Material>, docs: Map<string, FullTextDoc>, inherited?: Map<string, Claim>): Claim[] {
  if (!Array.isArray(raw)) return [];
  const out: Claim[] = [];
  raw.slice(0, 40).forEach((r, i) => {
    const x = r as { text?: unknown; kind?: unknown; basis?: unknown; evidence?: unknown; from?: unknown };
    const text = typeof x.text === 'string' ? x.text.trim().slice(0, 3000) : '';
    if (!text) return;
    const from = Array.isArray(x.from) ? x.from.filter((v): v is string => typeof v === 'string' && !!inherited?.has(v)) : [];
    const ev: EvidenceRef[] = [];
    const seen = new Set<string>();
    const add = (e: EvidenceRef) => { if (allowed.has(e.materialId) && !seen.has(evKey(e)) && ev.length < 12) { seen.add(evKey(e)); ev.push(e); } };
    // 이어받은 주제별 주장의 근거를 그대로 유지
    for (const id of from) inherited!.get(id)!.evidence.forEach(add);
    for (const e of Array.isArray(x.evidence) ? x.evidence : []) {
      const ee = e as { materialId?: unknown; quote?: unknown; supports?: unknown };
      if (typeof ee.materialId !== 'string' || !allowed.has(ee.materialId)) continue; // 대상 밖·지어낸 id 제거
      const checked = checkQuote(ms.get(ee.materialId)!, typeof ee.quote === 'string' ? ee.quote : '', docs);
      add({ materialId: ee.materialId, ...checked, support: ee.supports === 'supports' || ee.supports === 'partial' ? ee.supports : 'unchecked', checkedBy: 'ai' });
    }
    const confirmed = ev.some((e) => e.match === 'exact' || e.match === 'similar');
    let kind: Claim['kind'] = x.kind === 'supported' || x.kind === 'inference' || x.kind === 'insufficient' ? x.kind : 'inference';
    if (kind === 'supported' && !confirmed) kind = ev.length ? 'inference' : 'insufficient'; // 확인된 근거 없이 '근거로 뒷받침'일 수 없음
    out.push({ id: `${prefix}-${i + 1}`, text, kind, evidence: ev, basis: x.basis === 'researcher' ? 'researcher' : 'papers', ...(from.length ? { from } : {}) });
  });
  return out;
}

/* ───────── 3) 계획 · 비용 ───────── */

export interface SynthesisPlan {
  blocked: string | null;
  groups: TopicGroup[];
  /** 아직 하지 않은 주제 묶음 (진행 기록 기준) */
  pendingGroups: TopicGroup[];
  final: boolean;
  calls: CallPlan[];
  estimate: Estimate;
}

/** 입력 한도를 넘는 묶음은 반으로 나눔 (한 건이 될 때까지) */
function fitGroups(p: Project, groups: TopicGroup[], ms: Map<string, Material>): TopicGroup[] {
  const out: TopicGroup[] = [];
  const fit = (g: TopicGroup) => {
    if (g.materialIds.length > 1 && estimateTokens(SYNTH_SYSTEM + topicContent(p, g, ms)) > SYN_INPUT_TOKENS) {
      const half = Math.ceil(g.materialIds.length / 2);
      fit({ key: `${g.key}a`, topic: g.topic, materialIds: g.materialIds.slice(0, half) });
      fit({ key: `${g.key}b`, topic: g.topic, materialIds: g.materialIds.slice(half) });
    } else out.push(g);
  };
  groups.forEach(fit);
  return out;
}

export function planSynthesis(p: Project, targets: Material[], doc: SynthesisDoc, cost: CostSettings): SynthesisPlan {
  const ms = new Map(targets.map((m) => [m.id, m]));
  const groups = fitGroups(p, groupByTopic(targets), ms);
  const pendingGroups = groups.filter((g) => !doc.progress.topics.done.includes(g.key));
  const calls: CallPlan[] = pendingGroups.map((g, i) => ({ label: `주제별 분석 ${i + 1}/${pendingGroups.length} (${g.topic}, ${g.materialIds.length}건)`, inputTokens: estimateTokens(SYNTH_SYSTEM + JSON.stringify(TOPIC_SCHEMA) + topicContent(p, g, ms)), maxOutputTokens: TOPIC_OUT_TOKENS }));
  if (!doc.progress.final) {
    // 주제별이 모두 끝났으면(최종만 남은 이어서 실행) 실제로 보낼 최종 입력으로, 아니면 주제별 출력으로 어림
    const fitted = !pendingGroups.length ? fitFinalContent(p, doc, Math.min(FINAL_INPUT_TOKENS, cost.maxInputTokens)) : null;
    calls.push({ label: '최종 종합', inputTokens: fitted ? fitted.tokens : estimateTokens(SYNTH_SYSTEM + JSON.stringify(FINAL_SCHEMA) + brief(p)) + groups.length * Math.round(TOPIC_OUT_TOKENS * 0.6), maxOutputTokens: FINAL_OUT_TOKENS });
  }
  return { blocked: viewBlockReason(p.defaultView, 'AI 분석'), groups, pendingGroups, final: !doc.progress.final, calls, estimate: estimate(doc.model, calls, cost) };
}

/* ───────── 4) 실행 (단계별 저장 · 중단 · 재개) ───────── */

export interface SynthesisRun {
  completed: boolean;
  reason?: 'stopped' | 'save_failed' | 'blocked' | 'stale' | 'error';
  message?: string;
  doc: SynthesisDoc;
  /** 출력 초과로 상한을 늘려 다시 보낸 호출 수 (계획 외 추가 호출) */
  retries?: number;
}

const addUsage = (doc: SynthesisDoc, u: Usage | undefined, costOf: (u: Usage) => number): SynthesisDoc =>
  u ? { ...doc, usage: { inputTokens: (doc.usage?.inputTokens ?? 0) + u.inputTokens, outputTokens: (doc.usage?.outputTokens ?? 0) + u.outputTokens, costUsd: (doc.usage?.costUsd ?? 0) + costOf(u) } } : doc;

export async function runSynthesis(
  p: Project,
  targets: Material[],
  docIn: SynthesisDoc,
  o: {
    generate: TriageGenerate;
    /** 단계 결과 저장 (실패하면 throw → 멈춤). 저장된 문서(판 번호 반영)를 돌려준다 */
    save: (doc: SynthesisDoc) => Promise<SynthesisDoc>;
    docs?: Map<string, FullTextDoc>;
    signal?: AbortSignal;
    costOf?: (u: Usage) => number;
    cost: CostSettings;
  },
): Promise<SynthesisRun> {
  let doc = docIn;
  const blocked = viewBlockReason(p.defaultView, 'AI 분석');
  if (blocked) return { completed: false, reason: 'blocked', message: blocked, doc };
  // 기준이 바뀐 문서는 이어서 쓰지 않는다 (이전 결과·수정본 보존, 새 종합으로)
  const st = synthesisState(doc, synthesisCriteria(p, targets, doc.model, doc.promptVersion));
  if (st.state === 'stale') return { completed: false, reason: 'stale', message: `분석 기준이 바뀌었습니다 (${st.changed.join(', ')}). 이 결과는 그대로 두고 새 종합 분석을 만드세요.`, doc };
  const docs = o.docs ?? new Map();
  const ms = new Map(targets.map((m) => [m.id, m]));
  const allowed = new Set(doc.materialIds);
  const costOf = o.costOf ?? (() => 0);
  const plan = planSynthesis(p, targets, doc, o.cost);
  const persist = async (next: SynthesisDoc): Promise<SynthesisRun | null> => {
    try {
      doc = await o.save(next);
      return null;
    } catch (e) {
      return { completed: false, reason: 'save_failed', message: `저장하지 못해 멈췄습니다: ${e instanceof Error ? e.message : String(e)}. 끝난 단계까지는 이 기기·클라우드에 남아 있는 만큼 유지됩니다.`, doc };
    }
  };

  let retries = 0;
  /** 끊긴 요청의 사용량 — 다음 저장 때 사용량에 합산 (끊긴 요청도 비용 발생) */
  let wasted: Usage[] = [];
  const withWasted = (d: SynthesisDoc) => {
    const out = wasted.reduce((acc, u) => addUsage(acc, u, costOf), d);
    wasted = [];
    return out;
  };
  /**
   * 한 단계 호출: 출력이 상한에 걸려 끊기면 잘린 응답은 버리고 같은 입력으로 상한을 두 배로 늘려 다시 요청 (서버 상한까지).
   * 주제 묶음을 나누지 않는다 — 묶음 안 비교(공통점·차이점)의 범위·품질을 그대로 두기 위해.
   */
  const call = async (label: string, req: Parameters<TriageGenerate>[0]): Promise<{ res: Awaited<ReturnType<TriageGenerate>> } | SynthesisRun> => {
    let maxTokens = req.maxTokens;
    for (;;) {
      try {
        return { res: await o.generate({ ...req, maxTokens }) };
      } catch (e) {
        if (o.signal?.aborted || !isOutputLimit(e)) return { completed: false, reason: o.signal?.aborted ? 'stopped' : 'error', message: e instanceof Error ? e.message : String(e), doc, retries };
        const u = limitUsage(e);
        if (u) wasted.push(u);
        const raised = raisedLimit(maxTokens);
        if (raised === null) {
          // 끊긴 요청 사용량은 기록해 두고 멈춤 (끝난 단계는 저장돼 있어 이어서 실행 가능)
          const msg = `${label} 응답이 출력 상한(${MAX_OUTPUT_TOKENS.toLocaleString()}토큰)을 넘어 멈췄습니다. 끝난 단계는 저장되어 있어 ‘이어서 실행’으로 이 단계부터 다시 할 수 있습니다.`;
          const stop = await persist(withWasted({ ...doc, status: 'partial' }));
          return stop ?? { completed: false, reason: 'error', message: msg, doc, retries };
        }
        maxTokens = raised;
        retries += 1;
      }
    }
  };

  doc = { ...doc, status: 'running', progress: { ...doc.progress, topics: { ...doc.progress.topics, total: plan.groups.length } } };
  for (const g of plan.pendingGroups) {
    if (o.signal?.aborted) return { completed: false, reason: 'stopped', doc, retries };
    const r = await call(`주제 '${g.topic}' 분석`, { system: SYNTH_SYSTEM, content: topicContent(p, g, ms), schema: TOPIC_SCHEMA as unknown as Record<string, unknown>, maxTokens: TOPIC_OUT_TOKENS, effort: 'medium', model: doc.model, signal: o.signal });
    if (!('res' in r)) return r;
    const res = r.res;
    const groupAllowed = new Set(g.materialIds.filter((id) => allowed.has(id)));
    const data = (res.data ?? {}) as Record<string, unknown>;
    const result: Partial<SynthesisResult> = {};
    TOPIC_SECTIONS.forEach((s) => (result[s] = verifyClaims(data[s], `t${plan.groups.indexOf(g) + 1}-${s}`, groupAllowed, ms, docs)));
    const next: SynthesisDoc = addUsage(
      withWasted({ ...doc, topicResults: [...doc.topicResults.filter((t) => t.topic !== g.topic || t.materialIds.join() !== g.materialIds.join()), { topic: g.topic, materialIds: g.materialIds, result }], progress: { ...doc.progress, topics: { done: [...doc.progress.topics.done, g.key], total: plan.groups.length } }, status: 'partial' }),
      res.usage,
      costOf,
    );
    const stop = await persist(next);
    if (stop) return { ...stop, retries };
  }
  if (!doc.progress.final) {
    if (o.signal?.aborted) return { completed: false, reason: 'stopped', doc, retries };
    const fitted = fitFinalContent(p, doc, Math.min(FINAL_INPUT_TOKENS, o.cost.maxInputTokens));
    if (!fitted) return { completed: false, reason: 'error', message: '최종 종합 입력이 한도를 넘습니다. 분석 대상을 줄이거나 연구 설정의 입력 한도를 확인하세요.', doc, retries };
    const r = await call('최종 종합', { system: SYNTH_SYSTEM, content: fitted.content, schema: FINAL_SCHEMA as unknown as Record<string, unknown>, maxTokens: FINAL_OUT_TOKENS, effort: 'medium', model: doc.model, signal: o.signal });
    if (!('res' in r)) return r;
    const res = r.res;
    const inherited = new Map(doc.topicResults.flatMap((t) => TOPIC_SECTIONS.flatMap((s) => (t.result[s] ?? []).map((c) => [c.id, c] as const))));
    const data = finalSections(res.data);
    const result = emptyResult();
    for (const s of SYNTH_SECTIONS) {
      result[s] = verifyClaims(data[s], `f-${s}`, allowed, ms, docs, inherited);
      // 근거 없는 연구 공백은 단정하지 않음
      if (s === 'gaps') result[s] = result[s].map((c) => (c.evidence.length || c.from?.length ? c : { ...c, kind: 'insufficient' }));
    }
    const stop = await persist(addUsage(withWasted({ ...doc, result, progress: { ...doc.progress, final: true }, status: 'done' }), res.usage, costOf));
    if (stop) return { ...stop, retries };
  }
  return { completed: true, doc, retries };
}

/** 모든 대상 자료가 정확히 한 묶음에 들어갔는지 (누락·중복 점검) */
export function coverageOf(groups: TopicGroup[], targets: Material[]): { missing: string[]; duplicated: string[] } {
  const count = new Map<string, number>();
  groups.forEach((g) => g.materialIds.forEach((id) => count.set(id, (count.get(id) ?? 0) + 1)));
  return { missing: targets.map((m) => m.id).filter((id) => !count.has(id)), duplicated: [...count].filter(([, n]) => n > 1).map(([id]) => id) };
}

export type { SynthesisResult };
