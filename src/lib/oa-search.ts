/**
 * DOI 없는 자료의 제목·저자·발행연도로 OpenAlex 후보를 찾고, 명확히 하나로 맞을 때만 자동 처리 대상으로 고른다.
 * - 서버 /api/oa-search 는 제목(+발행연도)만 받는다 (무료 일일 검색 예산 안에서)
 * - 일치 판정: 제목이 거의 같고(정규화 후 같거나 유사도 0.9 이상), 발행연도·저자 중 자료에 있는 정보가 모두 맞고 하나 이상 확인될 때
 * - 그런 후보가 여러 개(동명 논문)·정보 부족(제목만)·비슷하지만 다름·후보 없음은 연구자 확인 대상
 * - 찾은 DOI·OpenAlex ID는 pdfSource에 따로 기록하고 서지정보(bib)는 바꾸지 않는다
 */
import type { Material, PdfSearchResult } from '../types';
import { bibAuthors } from './citation';

export interface OaCandidate {
  openalexId: string;
  doi?: string;
  title: string;
  year?: number;
  authors: string[];
  isOa: boolean;
  hasPdf: boolean;
}
export type SearchResponse = { kind: 'ok'; candidates: OaCandidate[]; remaining?: number } | { kind: 'budget' | 'error'; message: string };

export async function requestOaSearch(q: { title: string; year?: number }, o: { token: string; signal?: AbortSignal; fetch?: typeof fetch }): Promise<SearchResponse> {
  const f = o.fetch ?? fetch;
  let res: Response;
  try {
    res = await f('/api/oa-search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.token}` }, body: JSON.stringify(q.year ? { title: q.title, year: q.year } : { title: q.title }), signal: o.signal });
  } catch {
    return { kind: 'error', message: o.signal?.aborted ? '중단했습니다.' : '서버에 연결하지 못했습니다.' };
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) return { kind: 'error', message: String(body.error ?? `서버 오류 (${res.status})`) };
  if (body.status === 'budget') return { kind: 'budget', message: String(body.message ?? 'OpenAlex 무료 한도 초과') };
  if (body.status !== 'ok' || !Array.isArray(body.candidates)) return { kind: 'error', message: String(body.message ?? '검색하지 못했습니다.') };
  return { kind: 'ok', candidates: body.candidates as OaCandidate[], ...(typeof body.remaining === 'number' ? { remaining: body.remaining } : {}) };
}

const norm = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');
const bigrams = (s: string) => {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) out.set(s.slice(i, i + 2), (out.get(s.slice(i, i + 2)) ?? 0) + 1);
  return out;
};
/** 제목 유사도 (정규화 후 같으면 1, 아니면 두 글자 묶음 Dice) */
export function titleSimilarity(a: string, b: string): number {
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bx = bigrams(x), by = bigrams(y);
  let inter = 0;
  bx.forEach((n, k) => (inter += Math.min(n, by.get(k) ?? 0)));
  return (2 * inter) / (Math.max(1, x.length - 1) + Math.max(1, y.length - 1));
}

export const CLOSE_TITLE = 0.9;
export const SIMILAR_TITLE = 0.6;

export interface CandidateMatch {
  result: PdfSearchResult;
  pick?: OaCandidate;
  reason: string;
  /** 연구자 확인용 후보 (제목이 비슷한 것, 최대 5개) */
  shown: OaCandidate[];
}

/** 검색 질의: 서지 제목 우선, 4자리 연도 */
export function searchQuery(m: Material): { title: string; year?: number } {
  const y = Number((m.bib?.year ?? '').match(/\d{4}/)?.[0]);
  return { title: (m.bib?.title || m.title).replace(/\s+/g, ' ').trim(), ...(Number.isInteger(y) && y > 1800 ? { year: y } : {}) };
}

/* 저자 비교: 이름 일부·짧은 성이 다른 사람과 맞지 않게 (성은 낱말 단위로 같아야 하고, 이름이 있으면 이름 또는 머리글자도 맞아야 함) */
type PersonKey = { cjk: string } | { surname: string; given: string[] };
const CJK = /^[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u;
const tokens = (s: string) => s.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function personKey(a: string): PersonKey | null {
  const compact = norm(a);
  if (!compact) return null;
  if (CJK.test(compact)) return compact.length >= 2 ? { cjk: compact } : null;
  if (a.includes(',')) {
    const [last, ...rest] = a.split(',');
    const surname = tokens(last).join('');
    return surname ? { surname, given: tokens(rest.join(' ')) } : null;
  }
  const ts = tokens(a);
  return ts.length ? { surname: ts[ts.length - 1], given: ts.slice(0, -1) } : null;
}
function samePerson(p: PersonKey, candidate: string): boolean {
  if ('cjk' in p) return norm(candidate) === p.cjk;
  const ts = tokens(candidate);
  const i = ts.indexOf(p.surname);
  if (i < 0) return false;
  if (!p.given.length) return true;
  const rest = ts.filter((_, k) => k !== i);
  if (!rest.length) return true; // 후보에 성만 있으면 성으로 판단
  const given = p.given.join('');
  if (rest.join('') === given || rest.some((t) => t === given)) return true;
  // 머리글자: 'J. Smith' ↔ 'Smith, John' / 'Smith, J.' ↔ 'John Smith'
  const initials = (xs: string[]) => xs.map((t) => t[0]).join('');
  return rest.every((t) => t.length === 1) ? initials(p.given) === rest.join('') : p.given.every((t) => t.length === 1) && initials(rest) === p.given.join('');
}

export function matchCandidates(m: Material, cands: OaCandidate[]): CandidateMatch {
  const q = searchQuery(m);
  const scored = cands.map((c) => ({ c, sim: titleSimilarity(q.title, c.title) })).sort((a, b) => b.sim - a.sim);
  const shown = scored.filter((s) => s.sim >= SIMILAR_TITLE).slice(0, 5).map((s) => s.c);
  const close = scored.filter((s) => s.sim >= CLOSE_TITLE).map((s) => s.c);
  if (!close.length)
    return shown.length
      ? { result: 'mismatch', reason: '제목이 비슷한 후보는 있지만 같은 논문으로 보기 어렵습니다.', shown }
      : { result: 'none', reason: 'OpenAlex에서 제목이 맞는 후보를 찾지 못했습니다.', shown };
  const people = bibAuthors(m.bib).map(personKey).filter((p): p is PersonKey => !!p);
  if (!q.year && !people.length) return { result: 'insufficient', reason: '자료에 저자·발행연도가 없어 제목만으로는 같은 논문인지 확정할 수 없습니다.', shown: close.slice(0, 5) };
  const check = (c: OaCandidate) => {
    const yearOk = q.year && c.year ? c.year === q.year : null;
    const authorOk = people.length && c.authors.length ? people.some((p) => c.authors.some((a) => samePerson(p, a))) : null;
    return { yearOk, authorOk };
  };
  const confirmed = close.filter((c) => {
    const { yearOk, authorOk } = check(c);
    return yearOk !== false && authorOk !== false && (yearOk === true || authorOk === true);
  });
  if (confirmed.length === 1) {
    const { yearOk, authorOk } = check(confirmed[0]);
    return { result: 'clear', pick: confirmed[0], reason: `제목·${[yearOk && '발행연도', authorOk && '저자'].filter(Boolean).join('·')}가 맞는 후보 1건`, shown: [confirmed[0]] };
  }
  if (confirmed.length > 1) return { result: 'multiple', reason: `제목·저자·발행연도가 모두 맞는 후보가 ${confirmed.length}건이라(동명 논문 가능) 직접 확인이 필요합니다.`, shown: confirmed.slice(0, 5) };
  return { result: 'mismatch', reason: '제목은 같지만 저자·발행연도가 자료와 다릅니다 (다른 논문일 수 있음).', shown: close.slice(0, 5) };
}
