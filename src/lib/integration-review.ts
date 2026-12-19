/**
 * 통합 집필 규칙 (순수 함수 — AI 호출·저장 없음)
 * - 장별 작성 현황 · 변경 전 버전 보관/복원 · 수정안(승인 대기) 관리
 * - 통합 검토: 긴 원고를 한 번에 보내지 않고 장/절 조각별로 검토한 뒤, 조각 요약만 모아 전체 검토
 *   같은 내용이면 이전 검토 결과를 재사용하고, 수정 제안은 연구자가 골라 승인할 때만 본문에 반영
 * - 미작성 장은 검토에서 빼고 새로 쓰지 않으며, 원문에 없는 수치·인용을 더하는 제안은 자동 반영하지 않는다
 */
import type { ChapterVersion, IntegrationReview, PendingDraft, Project, ReviewChunkResult, ReviewIssue, ThesisChapter, ThesisDraft } from '../types';
import { estimateTokens, textHash } from './fulltext';
import { usageCost, type ModelPrice } from './ai-cost';

/* ───────── 작성 현황 ───────── */

/** 완료는 연구자가 직접 표시한 장만 (글자 수로 판정하지 않음) */
export type ChapterState = '미작성' | '작성 중' | '완료';
export interface ChapterStatusRow { id: string; title: string; chars: number; charsNoSpace: number; sections: number; citations: number; state: ChapterState }
const CITE = /\([^()]*?(?:19|20)\d{2}[a-z]?[^()]*\)/g;
export function chapterStatus(chapters: ThesisChapter[]): ChapterStatusRow[] {
  return chapters.map((c) => {
    const text = c.text ?? '';
    const charsNoSpace = text.replace(/\s/g, '').length;
    return {
      id: c.id,
      title: c.title,
      chars: text.length,
      charsNoSpace,
      sections: (text.match(/^##\s+/gm) ?? []).length,
      citations: (text.match(CITE) ?? []).length,
      state: c.done ? '완료' : charsNoSpace < 50 ? '미작성' : '작성 중',
    };
  });
}

/* ───────── 변경 전 버전 · 수정안 ───────── */

export const HISTORY_PER_CHAPTER = 5;
export const HISTORY_MAX = 60;
/** 보관 버전 본문 합계 상한 (글자). 원고 데이터는 저장할 때마다 통째로 올라가므로 오래된 버전부터 덜어 낸다 */
export const HISTORY_CHARS = 200_000;
/** 본문을 바꾸기 직전 상태를 보관 (장마다 최근 5개, 전체 60개). 내용이 같으면 다시 넣지 않음 */
export function pushHistory(history: ChapterVersion[] | undefined, c: ThesisChapter, reason: string, now = new Date(), id = `v${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`): ChapterVersion[] {
  const list = history ?? [];
  if (!c.text.trim()) return list;
  const mine = list.filter((v) => v.chapterId === c.id);
  if (mine[0]?.text === c.text) return list;
  const entry: ChapterVersion = { id, chapterId: c.id, title: c.title, text: c.text, ...(c.citedIds ? { citedIds: c.citedIds } : {}), at: now.toISOString(), reason };
  const keepMine = new Set(mine.slice(0, HISTORY_PER_CHAPTER - 1).map((v) => v.id));
  const kept = [entry, ...list.filter((v) => v.chapterId !== c.id || keepMine.has(v.id))].slice(0, HISTORY_MAX);
  let total = kept.reduce((a, v) => a + v.text.length, 0);
  while (kept.length > 1 && total > HISTORY_CHARS) total -= kept.pop()!.text.length;
  return kept;
}
export const versionsOf = (history: ChapterVersion[] | undefined, chapterId: string) => (history ?? []).filter((v) => v.chapterId === chapterId);

/** 장 본문 해시 (수정안을 만든 뒤 원고가 바뀌었는지 확인) */
export const chapterHash = (text: string) => textHash(text);
export const abstractHash = (t: Pick<ThesisDraft, 'abstractKo' | 'abstractEn' | 'keywordsEn'>) => textHash(`${t.abstractKo}\u0000${t.abstractEn}\u0000${t.keywordsEn}`);

/** 수정안 보관 (같은 장·같은 초록의 이전 수정안은 대체) */
export function putDraft(drafts: PendingDraft[] | undefined, d: PendingDraft): PendingDraft[] {
  return [d, ...(drafts ?? []).filter((x) => !(x.kind === d.kind && x.chapterId === d.chapterId))];
}
export const dropDraft = (drafts: PendingDraft[] | undefined, id: string) => (drafts ?? []).filter((x) => x.id !== id);

/** 수정안을 만든 뒤 원고가 바뀌었는지 (바뀌었으면 승인하지 않음 — 최신 원고를 덮어쓰지 않게) */
export function draftIsStale(t: Pick<ThesisDraft, 'chapters' | 'abstractKo' | 'abstractEn' | 'keywordsEn'>, d: PendingDraft): boolean {
  if (d.kind === 'abstract') return abstractHash(t) !== d.baseHash;
  const c = t.chapters.find((x) => x.id === d.chapterId);
  return !c || chapterHash(c.text) !== d.baseHash;
}
/** 수정안 승인: 지금 본문을 버전으로 보관하고 수정안으로 바꾼다 (장이 없어졌거나 그 뒤 원고가 바뀌었으면 아무것도 바꾸지 않음) */
export function approveChapterDraft(t: ThesisDraft, d: PendingDraft, now = new Date()): Pick<ThesisDraft, 'chapters' | 'history' | 'drafts'> | null {
  const c = t.chapters.find((x) => x.id === d.chapterId);
  if (!c || d.kind !== 'chapter' || d.text === undefined || draftIsStale(t, d)) return null;
  return {
    history: pushHistory(t.history, c, 'AI 재작성 승인 전', now),
    chapters: t.chapters.map((x) => (x.id === c.id ? { ...x, text: d.text!, ...(d.citedIds ? { citedIds: d.citedIds } : {}) } : x)),
    drafts: dropDraft(t.drafts, d.id),
  };
}
/** 이전 버전 복원: 지금 본문도 버전으로 남긴 뒤 되돌린다 */
export function restoreVersion(t: ThesisDraft, v: ChapterVersion, now = new Date()): Pick<ThesisDraft, 'chapters' | 'history'> | null {
  const c = t.chapters.find((x) => x.id === v.chapterId);
  if (!c) return null;
  return {
    history: pushHistory(t.history, c, '버전 복원 전', now),
    chapters: t.chapters.map((x) => (x.id === c.id ? { ...x, text: v.text, ...(v.citedIds ? { citedIds: v.citedIds } : {}) } : x)),
  };
}

/* ───────── 통합 검토: 조각 나누기 ───────── */

export interface ReviewChunk { key: string; chapterId: string; chapterTitle: string; label: string; text: string; prompt: string }
export const CHUNK_MAX = 18_000;

/** 장을 절('## ') 단위로 묶어 maxChars 이하 조각으로 (절 하나가 너무 길면 문단 경계에서 자름) */
export function splitChapter(text: string, maxChars = CHUNK_MAX): { label: string; text: string }[] {
  const parts = text.split(/\n(?=##\s)/);
  const units: string[] = [];
  for (const p of parts) {
    if (p.length <= maxChars) { units.push(p); continue; }
    let cur = '';
    for (const para of p.split(/\n{2,}/)) {
      if (cur && cur.length + para.length + 2 > maxChars) { units.push(cur); cur = ''; }
      cur = cur ? `${cur}\n\n${para}` : para;
      while (cur.length > maxChars) { units.push(cur.slice(0, maxChars)); cur = cur.slice(maxChars); }
    }
    if (cur) units.push(cur);
  }
  const out: string[] = [];
  for (const u of units) {
    if (out.length && out[out.length - 1].length + u.length + 1 <= maxChars) out[out.length - 1] += `\n${u}`;
    else out.push(u);
  }
  return out.map((t, i) => ({ label: out.length > 1 ? `${i + 1}/${out.length}` : '전체', text: t }));
}

/** 연구 틀 (목적·문제·방법 단서) — 일관성 검토 기준 */
export function reviewFrame(p: Pick<Project, 'topic' | 'keywords' | 'overview' | 'questions'>, title: string): string {
  return [
    `논문 제목: ${title}`,
    `연구 주제: ${p.topic}`,
    p.keywords.length ? `키워드: ${p.keywords.join(', ')}` : '',
    p.overview?.trim() ? `연구 목적·개요: ${p.overview.trim()}` : '연구 목적·개요: (설계 단계 미입력)',
    p.questions?.trim() ? `연구 문제: ${p.questions.trim()}` : '연구 문제: (설계 단계 미입력)',
  ].filter(Boolean).join('\n');
}

const edge = (c: ThesisChapter | undefined, side: 'head' | 'tail') =>
  !c ? '' : `${c.title}\n${side === 'head' ? c.text.slice(0, 500) : c.text.slice(-500)}${c.text.length > 500 ? ' …' : ''}`;

export const REVIEW_PROMPT_VERSION = 1;
/**
 * 검토할 조각 목록 (미작성 장 제외). 키 = 연구 틀·조각·앞뒤 장 경계·모델·프롬프트 버전 → 같으면 이전 결과 재사용
 */
export function reviewChunks(chapters: ThesisChapter[], frame: string, model: string, citeKeys: string[]): { chunks: ReviewChunk[]; skipped: string[] } {
  const rows = chapterStatus(chapters);
  // 미작성 판단은 본문 유무로 (완료 표시와 무관하게 빈 장은 검토하지 않음)
  const empty = (i: number) => rows[i].charsNoSpace < 50;
  const written = chapters.filter((_, i) => !empty(i));
  const skipped = chapters.filter((_, i) => empty(i)).map((c) => c.title);
  const outline = chapters.map((c, i) => `${c.title}${empty(i) ? ' (미작성)' : ''}`).join(' / ');
  const chunks: ReviewChunk[] = [];
  written.forEach((c, wi) => {
    const prev = written[wi - 1];
    const next = written[wi + 1];
    for (const part of splitChapter(c.text)) {
      const prompt = [
        `[연구 틀]\n${frame}`,
        `[목차]\n${outline}`,
        citeKeys.length ? `[근거 자료 인용 표기 (이 밖의 인용은 확인 필요)]\n${citeKeys.join('; ')}` : '',
        prev ? `[앞 장 끝부분]\n${edge(prev, 'tail')}` : '',
        next ? `[다음 장 첫부분]\n${edge(next, 'head')}` : '',
        `[검토할 원고] ${c.title} (${part.label})\n${part.text}`,
        '위 원고 조각을 검토하라. 연결성(앞뒤 장과의 이음), 논리, 중복, 용어 통일, 인용 표기, 연구 목적·문제·방법·결과의 일관성을 본다. ' +
          'quote는 원고에서 그대로 옮긴 짧은 구절이어야 한다. replacement는 그 구절만 고친 문장이며, 원고에 없는 연구 결과·수치·인용·사례를 새로 만들지 말라. ' +
          '내용을 보태야 하는 문제는 replacement를 비우고 suggestion에 연구자가 할 일로 적어라. 미작성 장의 내용을 지어내지 말라.',
      ].filter(Boolean).join('\n\n');
      chunks.push({ key: textHash(`${REVIEW_PROMPT_VERSION}|${model}|${prompt}`), chapterId: c.id, chapterTitle: c.title, label: part.label, text: part.text, prompt });
    }
  });
  return { chunks, skipped };
}

/** 전체 요약 검토 입력: 조각별 요약·용어·주장만 (원고 본문은 다시 보내지 않음) */
export function summaryPrompt(frame: string, chunks: ReviewChunk[], results: Record<string, ReviewChunkResult>, skipped: string[]): string {
  const lines = chunks.map((c) => {
    const r = results[c.key];
    return `## ${c.chapterTitle} (${c.label})\n요약: ${r?.summary ?? '(검토 결과 없음)'}\n용어: ${(r?.terms ?? []).join(', ')}\n주요 주장: ${(r?.claims ?? []).join(' / ')}`;
  });
  return [
    `[연구 틀]\n${frame}`,
    `[장별 검토 요약]\n${lines.join('\n\n')}`,
    skipped.length ? `[미작성 장 — 내용을 추정하지 말 것]\n${skipped.join(', ')}` : '',
    '장별 요약을 바탕으로 논문 전체의 장 간 연결성, 논리 흐름, 장 사이 중복, 용어 불일치, 연구 목적·문제·방법·결과의 일관성을 검토하라. ' +
      '문제마다 해당 장과 근거를 밝히고 연구자가 할 일을 제안하라. 수행하지 않은 연구 결과를 만들지 말라.',
  ].filter(Boolean).join('\n\n');
}
export const summaryKey = (model: string, chunks: ReviewChunk[], skipped: string[], frame: string) =>
  textHash(`${REVIEW_PROMPT_VERSION}|${model}|${frame}|${chunks.map((c) => c.key).join(',')}|${skipped.join(',')}`);

/* ───────── 비용 ───────── */

export const CHUNK_OUT = 4000;
export const SUMMARY_OUT = 6000;
/** 남은 호출 기준 예상 비용 (출력은 상한의 40%로 어림, 최대는 상한 전부) */
export function estimateReview(prompts: string[], summary: string | null, model: string, prices: Record<string, ModelPrice>) {
  let input = 0;
  let expected = 0;
  let max = 0;
  const add = (text: string, out: number) => {
    const i = estimateTokens(text) + 1500; // 시스템 지시 몫
    input += i;
    expected += usageCost(model, { inputTokens: i, outputTokens: Math.round(out * 0.4) }, prices);
    max += usageCost(model, { inputTokens: i, outputTokens: out }, prices);
  };
  prompts.forEach((p) => add(p, CHUNK_OUT));
  if (summary !== null) add(summary, SUMMARY_OUT);
  return { calls: prompts.length + (summary !== null ? 1 : 0), input, expected, max };
}

/* ───────── 제안 반영 ───────── */

export interface IssueRow extends ReviewIssue { id: string; chapterId: string; chapterTitle: string; label: string; applicable: boolean; why?: string; decision?: 'applied' | 'dismissed' }

const count = (hay: string, needle: string) => (needle ? hay.split(needle).length - 1 : 0);
const nums = (s: string) => new Set(s.match(/\d+(?:[.,]\d+)?%?/g) ?? []);
const cites = (s: string) => new Set(s.match(CITE) ?? []);
/** 원문 구절에 없던 수치·인용을 더하는지 (미수행 결과·근거 없는 인용 방지) */
export function addsFacts(quote: string, replacement: string): string | null {
  const qn = nums(quote);
  const qc = cites(quote);
  if ([...nums(replacement)].some((n) => !qn.has(n))) return '원문에 없는 수치를 더함 — 직접 확인 후 수정';
  if ([...cites(replacement)].some((c) => !qc.has(c))) return '원문에 없는 인용을 더함 — 직접 확인 후 수정';
  return null;
}

/** 현재 원고 기준 제안 목록: 지금 조각의 결과만, 구절이 그 장에 정확히 한 번 있고 사실을 더하지 않을 때만 반영 가능 */
export function issueRows(chunks: ReviewChunk[], review: IntegrationReview | undefined, chapters: ThesisChapter[]): IssueRow[] {
  const byId = new Map(chapters.map((c) => [c.id, c]));
  const out: IssueRow[] = [];
  for (const ch of chunks) {
    const r = review?.chunks[ch.key];
    if (!r) continue;
    r.issues.forEach((iss, i) => {
      const id = textHash(`${ch.key}|${i}|${iss.quote}`);
      const text = byId.get(ch.chapterId)?.text ?? '';
      const n = count(text, iss.quote);
      const why = !iss.replacement?.trim() ? '제안만 (연구자가 직접 수정)'
        : !iss.quote.trim() || n === 0 ? '원고에서 해당 구절을 찾지 못함 (이미 수정됐을 수 있음)'
        : n > 1 ? '같은 구절이 여러 곳 — 직접 수정'
        : addsFacts(iss.quote, iss.replacement) ?? undefined;
      out.push({ ...iss, id, chapterId: ch.chapterId, chapterTitle: ch.chapterTitle, label: ch.label, applicable: !why, ...(why ? { why } : {}), ...(review?.decisions[id] ? { decision: review.decisions[id] } : {}) });
    });
  }
  return out;
}

/** 고른 제안 반영: 다시 확인 → 바뀌는 장은 버전 보관 → 구절 교체. 반영·제외 결과를 함께 돌려준다 */
export function applyIssues(t: ThesisDraft, rows: IssueRow[], now = new Date()): { patch: Pick<ThesisDraft, 'chapters' | 'history'>; applied: string[]; skipped: { id: string; reason: string }[] } {
  let chapters = t.chapters;
  let history = t.history;
  const applied: string[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const saved = new Set<string>();
  for (const r of rows) {
    const c = chapters.find((x) => x.id === r.chapterId);
    const reason = !c ? '장을 찾을 수 없음' : !r.replacement?.trim() ? '반영할 문장 없음' : count(c.text, r.quote) !== 1 ? '구절이 없거나 여러 곳 (다른 제안 반영으로 바뀌었을 수 있음)' : addsFacts(r.quote, r.replacement);
    if (reason || !c) { skipped.push({ id: r.id, reason: reason ?? '장을 찾을 수 없음' }); continue; }
    if (!saved.has(c.id)) { history = pushHistory(history, c, '통합 검토 제안 반영 전', now); saved.add(c.id); }
    chapters = chapters.map((x) => (x.id === c.id ? { ...x, text: x.text.replace(r.quote, () => r.replacement!) } : x));
    applied.push(r.id);
  }
  return { patch: { chapters, history }, applied, skipped };
}

/** 지금 조각에 쓰이지 않는 오래된 검토 결과 정리 (결정 기록도 함께) */
export function pruneReview(review: IntegrationReview, liveKeys: Set<string>): IntegrationReview {
  const chunks = Object.fromEntries(Object.entries(review.chunks).filter(([k]) => liveKeys.has(k)));
  return { ...review, chunks };
}

/* ───────── AI 지시·응답 형식 ───────── */

export const REVIEW_SYSTEM =
  '너는 한국어 학위논문 원고를 검토하는 지도 조교다. 원고를 새로 쓰지 않고 문제를 찾아 근거와 함께 고칠 방향을 제안한다. ' +
  '원고와 연구 틀에 없는 연구 결과·수치·사례·인용을 만들지 않는다. 미작성 장은 내용을 추정하지 않고 미작성이라고만 한다. ' +
  '수정 문장(replacement)은 원고의 해당 구절만 다듬는 범위에서 쓰고, 내용 보완이 필요하면 비워 둔다.';
const ISSUE_ENUM = ['연결성', '논리', '중복', '용어', '인용', '일관성'];
export const REVIEW_CHUNK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'terms', 'claims', 'issues'],
  properties: {
    summary: { type: 'string', description: '이 조각의 내용 요약 (300자 이내, 원고에 있는 내용만)' },
    terms: { type: 'array', items: { type: 'string' }, description: '핵심 용어 (표기 그대로, 10개 이내)' },
    claims: { type: 'array', items: { type: 'string' }, description: '이 조각의 주요 주장·결과 (원고에 있는 것만, 5개 이내)' },
    issues: {
      type: 'array',
      description: '문제 (중요한 것부터 8개 이내)',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'quote', 'problem', 'suggestion', 'replacement', 'basis'],
        properties: {
          type: { type: 'string', enum: ISSUE_ENUM },
          quote: { type: 'string', description: '원고에서 그대로 옮긴 구절 (수정 위치, 80자 이내)' },
          problem: { type: 'string' },
          suggestion: { type: 'string', description: '고칠 방향 또는 연구자가 할 일' },
          replacement: { type: 'string', description: 'quote를 대신할 문장. 새 사실·수치·인용 금지. 내용 보완이 필요하면 빈 문자열' },
          basis: { type: 'string', description: '판단 근거 (원고·연구 틀의 어느 부분 때문인지)' },
        },
      },
    },
  },
} as const;
export const REVIEW_SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['overall', 'crossIssues', 'consistency'],
  properties: {
    overall: { type: 'string', description: '전체 원고의 흐름과 완성도 평가 (600자 이내)' },
    crossIssues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'chapters', 'problem', 'suggestion', 'basis'],
        properties: {
          type: { type: 'string', enum: ISSUE_ENUM },
          chapters: { type: 'array', items: { type: 'string' } },
          problem: { type: 'string' },
          suggestion: { type: 'string' },
          basis: { type: 'string' },
        },
      },
    },
    consistency: {
      type: 'object',
      additionalProperties: false,
      required: ['purpose', 'questions', 'method', 'results'],
      properties: {
        purpose: { type: 'string', description: '연구 목적이 서론·결론에서 일관되는지' },
        questions: { type: 'string', description: '연구 문제가 본론·결과에서 다뤄지는지' },
        method: { type: 'string', description: '연구 방법 서술과 실제 분석의 일치' },
        results: { type: 'string', description: '결과·결론이 원고에 있는 근거로 뒷받침되는지 (없는 결과는 지적만)' },
      },
    },
  },
} as const;
