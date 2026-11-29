/**
 * 다수 논문 종합 분석 — 데이터 구조·정리 함수·분석 기준 지문·연구자 수정본·정리(휴지통) 계획.
 * - 본문(SynthesisDoc)은 비공개 Storage·IndexedDB에, 프로젝트 상태에는 목록용 요약(SynthesisMeta)만 둔다
 * - 근거는 '문구 일치(match)'와 '주장 뒷받침(support)'을 따로 기록한다
 * - AI 원본(result)은 바꾸지 않고, 연구자 수정본은 주장 id별 edits에 따로 둔다
 * - 기준(대상·관점·분류·원문/개별 분석·모델/프롬프트)이 바뀌면 이전 결과로 표시만 하고 자동으로 다시 분석하지 않는다
 */
import {
  CLAIM_KINDS,
  COMPARE_FIELDS,
  EVIDENCE_MATCHES,
  EVIDENCE_SUPPORTS,
  SYNTH_SECTIONS,
  SYNTH_STATUSES,
  TRIAGE_TIERS,
  type AppState,
  type Claim,
  type ClaimEdit,
  type CompareBasis,
  type CompareCard,
  type CriteriaParts,
  type EvidenceRef,
  type Material,
  type Project,
  type SynthesisDoc,
  type SynthesisMeta,
  type SynthesisResult,
  type SynthesisTrash,
  type SynthSnapItem,
  type SynthSnapshot,
} from '../types';
import { textHash } from './fulltext';
import { withEdits } from './analysis-edits';
import { viewHash } from './base-view';
import { effectiveTriage } from './triage';
import { compareEditsSig } from './compare';

export const SYNTHESIS_PROMPT_VERSION = 1;
export const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const CLAIM_ID = /^[A-Za-z0-9_-]{1,60}$/;
const MAX_CLAIMS_PER_SECTION = 60;
const MAX_EVIDENCE = 12;

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const iso = (x: unknown) => (typeof x === 'string' && !Number.isNaN(Date.parse(x)) ? new Date(Date.parse(x)).toISOString() : undefined);
const str = (x: unknown, max = 4000) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : undefined);
const oneOf = <T extends string>(list: readonly T[], x: unknown, fallback: T): T => (list as readonly string[]).includes(x as string) ? (x as T) : fallback;
const ids = (x: unknown, max = 2000) => (Array.isArray(x) ? Array.from(new Set(x.filter((v): v is string => typeof v === 'string' && SAFE_ID.test(v)))).slice(0, max) : []);
const nonNeg = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : 0);

/* ───────── 정리 함수 ───────── */

export function normEvidence(x: unknown, allowed?: Set<string>): EvidenceRef | undefined {
  if (!isObj(x) || typeof x.materialId !== 'string' || !SAFE_ID.test(x.materialId)) return undefined;
  if (allowed && !allowed.has(x.materialId)) return undefined; // 대상 밖 자료 id는 버림 (지어낸 출처 방지)
  return {
    materialId: x.materialId,
    ...(str(x.quote, 600) ? { quote: str(x.quote, 600) } : {}),
    ...(str(x.section, 200) ? { section: str(x.section, 200) } : {}),
    ...(str(x.pages, 40) ? { pages: str(x.pages, 40) } : {}),
    match: oneOf(EVIDENCE_MATCHES, x.match, 'unchecked'),
    support: oneOf(EVIDENCE_SUPPORTS, x.support, 'unchecked'),
    ...(x.checkedBy === 'ai' || x.checkedBy === 'researcher' ? { checkedBy: x.checkedBy } : {}),
    ...(['fulltext', 'abstract', 'card', 'analysis'].includes(x.source as string) ? { source: x.source as EvidenceRef['source'] } : {}),
  };
}
const evidenceList = (x: unknown, allowed?: Set<string>) => (Array.isArray(x) ? x.map((e) => normEvidence(e, allowed)).filter((e): e is EvidenceRef => !!e).slice(0, MAX_EVIDENCE) : []);

export function normCompare(x: unknown): CompareCard | undefined {
  if (!isObj(x) || !isObj(x.fields) || typeof x.key !== 'string' || !x.key || typeof x.viewHash !== 'string' || !iso(x.at)) return undefined;
  const fields: CompareCard['fields'] = {};
  for (const k of COMPARE_FIELDS) {
    const f = (x.fields as Record<string, unknown>)[k];
    if (!isObj(f) || !str(f.text)) continue;
    const from = f.from === 'ai' || f.from === 'researcher' ? f.from : 'analysis';
    const evidence = evidenceList(f.evidence);
    let basis: CompareBasis = f.basis === 'stated' || f.basis === 'summary' || f.basis === 'inferred' ? f.basis : from === 'analysis' ? 'summary' : 'inferred';
    // '논문에 명시'는 원문·초록에서 확인된 인용이 있을 때만
    if (basis === 'stated' && !evidence.some((e) => e.match === 'exact')) basis = 'inferred';
    fields[k] = { text: str(f.text, 2000)!, from, basis, evidence };
  }
  const missing = Array.isArray(x.missing) ? COMPARE_FIELDS.filter((k) => (x.missing as unknown[]).includes(k) && !fields[k]) : [];
  const edits: NonNullable<CompareCard['edits']> = {};
  if (isObj(x.edits)) for (const k of COMPARE_FIELDS) { const e = (x.edits as Record<string, unknown>)[k]; if (isObj(e) && str(e.text) && iso(e.at)) edits[k] = { text: str(e.text, 2000)!, at: iso(e.at)! }; }
  return { fields, ...(missing.length ? { missing } : {}), ...(Object.keys(edits).length ? { edits } : {}), key: x.key, viewHash: x.viewHash, ...(str(x.model, 80) ? { model: str(x.model, 80) } : {}), at: iso(x.at)! };
}

export function normClaim(x: unknown, allowed?: Set<string>): Claim | undefined {
  if (!isObj(x) || typeof x.id !== 'string' || !CLAIM_ID.test(x.id) || !str(x.text)) return undefined;
  const evidence = evidenceList(x.evidence, allowed);
  let kind = oneOf(CLAIM_KINDS, x.kind, 'inference');
  // 근거가 하나도 없으면 '근거로 뒷받침'일 수 없다
  if (kind === 'supported' && !evidence.length) kind = 'insufficient';
  const from = Array.isArray(x.from) ? x.from.filter((v): v is string => typeof v === 'string' && CLAIM_ID.test(v)).slice(0, 20) : [];
  return { id: x.id, text: str(x.text, 3000)!, kind, evidence, ...(x.basis === 'researcher' || x.basis === 'papers' ? { basis: x.basis } : {}), ...(from.length ? { from } : {}) };
}

export const emptyResult = (): SynthesisResult => Object.fromEntries(SYNTH_SECTIONS.map((s) => [s, []])) as unknown as SynthesisResult;

export function normResult(x: unknown, allowed?: Set<string>): SynthesisResult {
  const out = emptyResult();
  if (!isObj(x)) return out;
  const seen = new Set<string>();
  for (const s of SYNTH_SECTIONS) {
    const arr = Array.isArray(x[s]) ? x[s] : [];
    for (const c of arr) {
      const cl = normClaim(c, allowed);
      if (cl && !seen.has(cl.id) && out[s].length < MAX_CLAIMS_PER_SECTION) {
        seen.add(cl.id);
        out[s].push(cl);
      }
    }
  }
  return out;
}

function normParts(x: unknown): CriteriaParts | undefined {
  if (!isObj(x)) return undefined;
  const k = ['targets', 'view', 'topics', 'sources', 'engine'] as const;
  if (!k.every((p) => typeof x[p] === 'string')) return undefined;
  return Object.fromEntries(k.map((p) => [p, x[p] as string])) as unknown as CriteriaParts;
}

export function normSynthesisDoc(x: unknown): SynthesisDoc | undefined {
  if (!isObj(x) || x.version !== 1 || typeof x.id !== 'string' || !SAFE_ID.test(x.id) || typeof x.projectId !== 'string' || !SAFE_ID.test(x.projectId)) return undefined;
  const parts = normParts(x.criteriaParts);
  if (!parts || typeof x.criteriaKey !== 'string' || !iso(x.createdAt)) return undefined;
  const materialIds = ids(x.materialIds);
  const allowed = new Set(materialIds);
  const p = isObj(x.progress) ? x.progress : {};
  const prog = (y: unknown) => (isObj(y) ? { done: Array.isArray(y.done) ? y.done.filter((v): v is string => typeof v === 'string').slice(0, 2000) : [], total: nonNeg(y.total) } : { done: [], total: 0 });
  const edits: Record<string, ClaimEdit> = {};
  if (isObj(x.edits))
    for (const [id, e] of Object.entries(x.edits)) {
      if (!CLAIM_ID.test(id) || !isObj(e) || !iso(e.at)) continue;
      edits[id] = {
        ...(str(e.text, 3000) ? { text: str(e.text, 3000) } : {}),
        ...(CLAIM_KINDS.includes(e.kind as never) ? { kind: e.kind as Claim['kind'] } : {}),
        ...(Array.isArray(e.evidence) ? { evidence: evidenceList(e.evidence, allowed) } : {}),
        ...(str(e.note, 2000) ? { note: str(e.note, 2000) } : {}),
        ...(e.hidden === true ? { hidden: true } : {}),
        at: iso(e.at)!,
      };
    }
  const usage = isObj(x.usage) && typeof x.usage.inputTokens === 'number' && typeof x.usage.outputTokens === 'number' && typeof x.usage.costUsd === 'number' ? { inputTokens: x.usage.inputTokens, outputTokens: x.usage.outputTokens, costUsd: x.usage.costUsd } : undefined;
  return {
    version: 1,
    id: x.id,
    projectId: x.projectId,
    createdAt: iso(x.createdAt)!,
    updatedAt: iso(x.updatedAt) ?? iso(x.createdAt)!,
    revision: Number.isSafeInteger(x.revision) && (x.revision as number) >= 0 ? (x.revision as number) : 0,
    criteriaKey: x.criteriaKey,
    criteriaParts: parts,
    materialIds,
    model: str(x.model, 80) ?? '',
    promptVersion: Number.isSafeInteger(x.promptVersion) ? (x.promptVersion as number) : SYNTHESIS_PROMPT_VERSION,
    status: oneOf(SYNTH_STATUSES, x.status, 'partial'),
    progress: { cards: prog(p.cards), topics: prog(p.topics), final: p.final === true },
    topicResults: Array.isArray(x.topicResults)
      ? x.topicResults.filter(isObj).slice(0, 50).map((t) => ({ topic: str(t.topic, 80) ?? '', materialIds: ids(t.materialIds).filter((id) => allowed.has(id)), result: normResult(t.result, allowed) }))
      : [],
    result: normResult(x.result, allowed),
    edits,
    ...(usage ? { usage } : {}),
    ...(normSnapshot(x.snapshot, allowed) ? { snapshot: normSnapshot(x.snapshot, allowed)! } : {}),
  };
}

/* ───────── 분석 당시 기준 (시각화·비교표용) ───────── */

/** 분석 당시 자료 기준을 고정: 서지 연도·분류(연구자 판단 우선)·비교 카드(연구자 수정본 우선)·근거 */
export function snapshotOf(p: Project, targets: Material[], now = new Date()): SynthSnapshot {
  return {
    at: now.toISOString(),
    topics: (p.triageTopics ?? []).slice(0, 50),
    items: targets.map((m) => {
      const tri = effectiveTriage(m);
      const card = m.compare;
      const fields: SynthSnapItem['fields'] = {};
      for (const f of COMPARE_FIELDS) {
        const e = card?.edits?.[f];
        const v = card?.fields[f];
        if (e?.text.trim()) fields[f] = { text: e.text.trim(), basis: 'researcher', evidence: v?.evidence ?? [] };
        else if (v?.text.trim()) fields[f] = { text: v.text.trim(), basis: v.basis, evidence: v.evidence };
      }
      const year = /^\d{4}/.exec(m.bib?.year ?? '')?.[0];
      const authors = m.bib?.authors?.length ? m.bib.authors.join('; ') : m.bib?.author?.trim() || undefined;
      return {
        id: m.id,
        title: m.bib?.title?.trim() || m.title,
        ...(year ? { year } : {}),
        ...(authors ? { authors } : {}),
        ...(tri ? { tier: tri.tier, by: tri.by } : {}),
        topics: [...new Set(tri?.topics ?? [])],
        fields,
        source: m.fulltext ? 'fulltext' : m.abstract && m.abstract.trim().length >= 60 ? 'abstract' : 'none',
      };
    }),
  };
}

const SNAP_BASIS = ['stated', 'summary', 'inferred', 'researcher'] as const;
export function normSnapshot(x: unknown, allowed: Set<string>): SynthSnapshot | undefined {
  if (!isObj(x) || !iso(x.at) || !Array.isArray(x.items)) return undefined;
  const seen = new Set<string>();
  const items: SynthSnapItem[] = [];
  for (const it of x.items) {
    if (!isObj(it) || typeof it.id !== 'string' || !allowed.has(it.id) || seen.has(it.id)) continue; // 대상 밖·중복 제거
    seen.add(it.id);
    const fields: SynthSnapItem['fields'] = {};
    const fx = isObj(it.fields) ? it.fields : {};
    for (const f of COMPARE_FIELDS) {
      const v = fx[f];
      if (!isObj(v) || !str(v.text, 2000)) continue;
      fields[f] = { text: str(v.text, 2000)!, basis: oneOf(SNAP_BASIS, v.basis, 'inferred'), evidence: Array.isArray(v.evidence) ? evidenceList(v.evidence, allowed) : [] };
    }
    const year = typeof it.year === 'string' && /^\d{4}$/.test(it.year) ? it.year : undefined;
    items.push({
      id: it.id,
      title: str(it.title, 500) ?? it.id,
      ...(year ? { year } : {}),
      ...(str(it.authors, 500) ? { authors: str(it.authors, 500) } : {}),
      ...(TRIAGE_TIERS.includes(it.tier as never) ? { tier: it.tier as SynthSnapItem['tier'] } : {}),
      ...(it.by === '연구자' || it.by === 'AI' ? { by: it.by } : {}),
      topics: Array.isArray(it.topics) ? [...new Set(it.topics.map((t) => str(t, 80)).filter((t): t is string => !!t))].slice(0, 30) : [],
      fields,
      source: oneOf(['fulltext', 'abstract', 'none'] as const, it.source, 'none'),
    });
  }
  return { at: iso(x.at)!, topics: Array.isArray(x.topics) ? [...new Set(x.topics.map((t) => str(t, 80)).filter((t): t is string => !!t))].slice(0, 50) : [], items };
}

export function normSynthesisMeta(x: unknown): SynthesisMeta | undefined {
  if (!isObj(x) || typeof x.id !== 'string' || !SAFE_ID.test(x.id) || typeof x.projectId !== 'string' || !SAFE_ID.test(x.projectId)) return undefined;
  const parts = normParts(x.criteriaParts);
  if (!parts || typeof x.criteriaKey !== 'string' || typeof x.hash !== 'string' || !iso(x.createdAt) || typeof x.storagePath !== 'string') return undefined;
  return {
    id: x.id,
    projectId: x.projectId,
    title: str(x.title, 200) ?? '종합 분석',
    createdAt: iso(x.createdAt)!,
    updatedAt: iso(x.updatedAt) ?? iso(x.createdAt)!,
    revision: Number.isSafeInteger(x.revision) && (x.revision as number) >= 0 ? (x.revision as number) : 0,
    criteriaKey: x.criteriaKey,
    criteriaParts: parts,
    materialCount: nonNeg(x.materialCount),
    model: str(x.model, 80) ?? '',
    status: oneOf(SYNTH_STATUSES, x.status, 'partial'),
    hash: x.hash,
    cloud: x.cloud === true,
    storagePath: x.storagePath,
  };
}

export function normTrash(x: unknown): SynthesisTrash | undefined {
  if (!isObj(x) || typeof x.id !== 'string' || !SAFE_ID.test(x.id) || typeof x.projectId !== 'string' || typeof x.storagePath !== 'string' || !iso(x.at)) return undefined;
  return { id: x.id, projectId: x.projectId, storagePath: x.storagePath, at: iso(x.at)! };
}

/* ───────── 분석 기준 지문 ───────── */

/** 개별 분석의 내용 지문 (연구자 수정본 반영) */
const analysisSig = (m: Material) => {
  const a = m.analysis?.analyzedAt ? withEdits(m.analysis) : undefined;
  return a ? textHash(JSON.stringify([a.summary, a.topic, a.method, a.findings, a.limitations, a.connection, a.insights, a.keywords, a.analyzedAt])) : '';
};

/** 기준 부분별 지문: 대상 자료 · 관점 · 분류 · 원문/개별 분석/비교 카드 · 모델/프롬프트 */
export function synthesisCriteria(p: Project, targets: Material[], model: string, promptVersion = SYNTHESIS_PROMPT_VERSION): { key: string; parts: CriteriaParts } {
  const ms = [...targets].sort((a, b) => a.id.localeCompare(b.id));
  const parts: CriteriaParts = {
    targets: textHash(ms.map((m) => m.id).join(',')),
    view: viewHash(p.defaultView),
    topics: textHash(JSON.stringify([p.triageTopics ?? [], ms.map((m) => { const e = effectiveTriage(m); return e ? [m.id, e.tier, e.topics] : [m.id]; })])),
    sources: textHash(JSON.stringify(ms.map((m) => [m.id, m.title, m.abstract ? textHash(m.abstract) : '', m.fulltext?.hash ?? '', analysisSig(m), compareEditsSig(m)]))),
    engine: textHash(JSON.stringify([model, promptVersion])),
  };
  return { key: textHash(JSON.stringify(parts)), parts };
}

export const CRITERIA_LABEL: Record<keyof CriteriaParts, string> = { targets: '대상 자료', view: '기본 관점', topics: '분류·주제', sources: '원문·개별 분석', engine: '모델·프롬프트' };

/** 저장된 결과가 지금 기준과 같은지, 다르면 무엇이 바뀌었는지 (자동으로 다시 분석하지 않음) */
export function synthesisState(meta: Pick<SynthesisMeta, 'criteriaKey' | 'criteriaParts'>, current: { key: string; parts: CriteriaParts }): { state: 'current' | 'stale'; changed: string[] } {
  if (meta.criteriaKey === current.key) return { state: 'current', changed: [] };
  const changed = (Object.keys(CRITERIA_LABEL) as (keyof CriteriaParts)[]).filter((k) => meta.criteriaParts[k] !== current.parts[k]).map((k) => CRITERIA_LABEL[k]);
  return { state: 'stale', changed };
}

/* ───────── 새 결과 · 목록 요약 ───────── */

export const synthesisPath = (userId: string, projectId: string, id: string) => {
  if (!SAFE_ID.test(userId) || !SAFE_ID.test(projectId) || !SAFE_ID.test(id)) throw new Error('저장 경로에 쓸 수 없는 ID입니다.');
  return `${userId}/synthesis/${projectId}/${id}.json`;
};

/** 새 종합 분석 (실행할 때마다 새 id — 기존 결과를 덮어쓰지 않음) */
export function newSynthesisDoc(p: Project, targets: Material[], model: string, id: string, now = new Date()): SynthesisDoc {
  const c = synthesisCriteria(p, targets, model);
  return {
    version: 1,
    id,
    projectId: p.id,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    revision: 0,
    criteriaKey: c.key,
    criteriaParts: c.parts,
    materialIds: targets.map((m) => m.id),
    model,
    promptVersion: SYNTHESIS_PROMPT_VERSION,
    status: 'running',
    progress: { cards: { done: [], total: targets.length }, topics: { done: [], total: 0 }, final: false },
    topicResults: [],
    result: emptyResult(),
    edits: {},
    snapshot: snapshotOf(p, targets, now),
  };
}

/** 본문 지문: 정규화한 모양으로 계산 (저장·불러오기·백업에서 같은 본문이면 같은 지문) */
export const docHashOf = (d: SynthesisDoc) => textHash(JSON.stringify(normSynthesisDoc(d) ?? d));

export function metaOf(d: SynthesisDoc, userId: string, o: { cloud: boolean; title?: string }): SynthesisMeta {
  return {
    id: d.id,
    projectId: d.projectId,
    title: o.title ?? `종합 분석 (${d.materialIds.length}편)`,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    revision: d.revision,
    criteriaKey: d.criteriaKey,
    criteriaParts: d.criteriaParts,
    materialCount: d.materialIds.length,
    model: d.model,
    status: d.status,
    hash: docHashOf(d),
    cloud: o.cloud,
    storagePath: synthesisPath(userId, d.projectId, d.id),
  };
}

/* ───────── 연구자 수정본 ───────── */

export function setClaimEdit(d: SynthesisDoc, claimId: string, patch: Omit<ClaimEdit, 'at'>, now = new Date()): SynthesisDoc {
  if (!CLAIM_ID.test(claimId)) return d;
  const allowed = new Set(d.materialIds);
  const evidence = patch.evidence ? patch.evidence.map((e) => normEvidence({ ...e, checkedBy: e.checkedBy ?? 'researcher' }, allowed)).filter((e): e is EvidenceRef => !!e) : undefined;
  return { ...d, edits: { ...d.edits, [claimId]: { ...d.edits[claimId], ...patch, ...(evidence ? { evidence } : {}), at: now.toISOString() } } };
}

export function revertClaimEdit(d: SynthesisDoc, claimId: string): SynthesisDoc {
  if (!d.edits[claimId]) return d;
  const { [claimId]: _drop, ...rest } = d.edits;
  return { ...d, edits: rest };
}

/** 화면에 쓸 결과: 연구자 수정본 반영, 숨긴 주장 제외. AI 원본(result)은 그대로 */
export function effectiveResult(d: SynthesisDoc): SynthesisResult {
  const out = emptyResult();
  for (const s of SYNTH_SECTIONS)
    for (const c of d.result[s]) {
      const e = d.edits[c.id];
      if (e?.hidden) continue;
      const evidence = e?.evidence ?? c.evidence;
      let kind = e?.kind ?? c.kind;
      if (kind === 'supported' && !evidence.length) kind = 'insufficient';
      out[s].push({ id: c.id, text: e?.text ?? c.text, kind, evidence, ...(c.basis ? { basis: c.basis } : {}), ...(c.from ? { from: c.from } : {}) });
    }
  return out;
}

/** 근거 요약: 주장 뒷받침이 확인된 근거가 있는지 · 문구가 원문과 맞는지 (둘을 따로 본다) */
export function claimSupport(c: Claim): { supported: number; quoteVerified: number; unchecked: number } {
  return {
    supported: c.evidence.filter((e) => e.support === 'supports' || e.support === 'partial').length,
    quoteVerified: c.evidence.filter((e) => e.match === 'exact').length,
    unchecked: c.evidence.filter((e) => e.support === 'unchecked').length,
  };
}

/* ───────── 프로젝트 삭제·초기화·백업 ───────── */

/** 프로젝트를 지울 때 그 프로젝트의 종합 분석을 목록에서 빼고 휴지통(파일 정리 대상)으로 옮긴다 */
export function trashProjectSyntheses(state: Pick<AppState, 'syntheses' | 'synthesisTrash'>, projectId: string, now = new Date()): Pick<AppState, 'syntheses' | 'synthesisTrash'> {
  const list = state.syntheses ?? [];
  const gone = list.filter((s) => s.projectId === projectId);
  return {
    syntheses: list.filter((s) => s.projectId !== projectId),
    synthesisTrash: [...(state.synthesisTrash ?? []), ...gone.map((s) => ({ id: s.id, projectId: s.projectId, storagePath: s.storagePath, at: now.toISOString() }))],
  };
}

/** 저장소에서 찾은 파일 중 어느 목록에도 없는 것 (고아 파일) — 지우기 전 확인용 */
export function orphanPaths(listed: string[], metas: SynthesisMeta[], trash: SynthesisTrash[] = []): string[] {
  const known = new Set([...metas.map((m) => m.storagePath), ...trash.map((t) => t.storagePath)]);
  return listed.filter((p) => /\/synthesis\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.json$/.test(p) && !known.has(p));
}

/** 다른 계정·기기 백업을 복원할 때: 현재 사용자 경로로 바꾸고 클라우드는 다시 올릴 대상으로 */
export const rehomeSyntheses = (metas: SynthesisMeta[], userId: string): SynthesisMeta[] =>
  metas.map((m) => ({ ...m, storagePath: synthesisPath(userId, m.projectId, m.id), cloud: false }));

/** 백업 파일에 넣을 종합 분석 (목록 요약 + 이 기기에 있는 본문) */
export function backupSyntheses(metas: SynthesisMeta[], docs: SynthesisDoc[]): { syntheses: SynthesisMeta[]; synthesisDocs: SynthesisDoc[] } {
  const byId = new Map(docs.map((d) => [d.id, d]));
  return { syntheses: metas, synthesisDocs: metas.map((m) => byId.get(m.id)).filter((d): d is SynthesisDoc => !!d && docHashOf(d) === metas.find((m) => m.id === d.id)!.hash) };
}

/** 백업에서 읽기: 프로젝트가 있는 것만, 본문은 목록과 id·프로젝트·지문이 맞는 것만 */
export function restoreSyntheses(x: unknown, projectIds: Set<string>): { syntheses: SynthesisMeta[]; docs: SynthesisDoc[]; trash: SynthesisTrash[] } {
  const obj = isObj(x) ? x : {};
  const syntheses = (Array.isArray(obj.syntheses) ? obj.syntheses.map(normSynthesisMeta).filter((m): m is SynthesisMeta => !!m) : []).filter((m) => projectIds.has(m.projectId));
  const metaById = new Map(syntheses.map((m) => [m.id, m]));
  const docs = (Array.isArray(obj.synthesisDocs) ? obj.synthesisDocs.map(normSynthesisDoc).filter((d): d is SynthesisDoc => !!d) : []).filter((d) => {
    const m = metaById.get(d.id);
    return !!m && m.projectId === d.projectId && docHashOf(d) === m.hash;
  });
  const trash = Array.isArray(obj.synthesisTrash) ? obj.synthesisTrash.map(normTrash).filter((t): t is SynthesisTrash => !!t) : [];
  return { syntheses, docs, trash };
}
