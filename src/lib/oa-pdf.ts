/**
 * 공개 원문 PDF 탐색·다운로드·원문 일치 검증 (브라우저).
 * - 서버 /api/oa-pdf 에 DOI만 보낸다 (로그인 토큰 필요)
 * - 받은 PDF는 앞부분 텍스트로 DOI·제목이 자료와 맞는지 확인한다
 *   · PDF 앞부분의 DOI가 자료 DOI와 다르면 제목이 비슷해도 '불일치' (자동 등록 안 함)
 *   · DOI가 같으면 '일치' / DOI가 없으면 제목 유사도로 '일치'·'확인 필요'·'불일치'
 * - 같은 DOI 자료는 한 번만 받고, 결과를 관련 자료 모두에 기록한다 (상태 누락 방지)
 * - 원문 저장·Drive 업로드는 다음 단계 (여기서는 확인 결과와 PDF Blob만 돌려준다)
 */
import type { Material, PdfMatch, PdfSource } from '../types';
import { cleanDoi, materialDoi, withPdfSource, type PdfPlan } from './pdf-source';
import { bibAuthors } from './citation';

export interface OaMeta {
  provider: 'openalex';
  doi: string;
  title?: string;
  oaStatus?: string;
  pdfUrl?: string;
  landingUrl?: string;
  license?: string;
  version?: string;
}
export type OaResponse =
  | { kind: 'pdf'; blob: Blob; meta: OaMeta }
  | { kind: 'result'; status: 'not_found' | 'restricted' | 'error' | 'budget'; message: string; meta: Partial<OaMeta>; retryAfter?: number };

/** /api/oa-pdf 호출 (fetch·토큰은 바꿔 끼울 수 있음 — 테스트용) */
export async function requestOaPdf(doi: string, o: { token: string; signal?: AbortSignal; fetch?: typeof fetch }): Promise<OaResponse> {
  return requestOaPdfTarget({ doi }, o);
}

/** DOI 또는 OpenAlex 작업 ID로 요청 (둘 중 하나만 보냄) */
export async function requestOaPdfTarget(target: { doi?: string; openalexId?: string }, o: { token: string; signal?: AbortSignal; fetch?: typeof fetch }): Promise<OaResponse> {
  const doi = target.doi ?? '';
  const payload = target.doi ? { doi: target.doi } : { openalexId: target.openalexId };
  const f = o.fetch ?? fetch;
  let res: Response;
  try {
    res = await f('/api/oa-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${o.token}` }, body: JSON.stringify(payload), signal: o.signal });
  } catch {
    return { kind: 'result', status: 'error', message: o.signal?.aborted ? '중단했습니다.' : '서버에 연결하지 못했습니다.', meta: { doi } };
  }
  const ct = res.headers.get('content-type') ?? '';
  if (res.ok && ct.startsWith('application/pdf')) {
    let meta: OaMeta = { provider: 'openalex', doi };
    try {
      const raw = res.headers.get('x-oa-meta');
      if (raw) meta = { ...meta, ...JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)))) };
    } catch {
      /* 메타 없이 진행 */
    }
    try {
      return { kind: 'pdf', blob: await res.blob(), meta };
    } catch {
      return { kind: 'result', status: 'error', message: '내려받는 중 끊겼습니다 (크기 초과·연결 끊김).', meta };
    }
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const retry = Number(res.headers.get('retry-after'));
    return { kind: 'result', status: 'error', message: String(body.error ?? `서버 오류 (${res.status})`), meta: { doi }, ...(Number.isFinite(retry) && retry > 0 ? { retryAfter: retry } : {}) };
  }
  const status = body.status === 'not_found' || body.status === 'restricted' || body.status === 'budget' ? body.status : 'error';
  return {
    kind: 'result',
    status,
    message: String(body.message ?? ''),
    meta: { doi, title: body.title as string, oaStatus: body.oaStatus as string, pdfUrl: body.pdfUrl as string, landingUrl: body.landingUrl as string },
    ...(typeof body.retryAfter === 'number' ? { retryAfter: body.retryAfter } : {}),
  };
}

/* ───────── 원문 일치 검증 ───────── */

const DOI_IN_TEXT = /10\.\d{4,9}\/[^\s"'<>()[\]{}]+/gi;
/** PDF 앞부분에서 이 논문의 DOI로 볼 만한 것: 1쪽의 모든 DOI + 1~3쪽에서 'DOI' 표시가 붙은 것 (참고문헌의 남의 DOI는 피함) */
export function pdfDois(pages: string[]): string[] {
  const clean = (s: string) => cleanDoi(s.replace(/[.,;:]+$/, ''));
  const out = new Set<string>();
  for (const d of (pages[0] ?? '').match(DOI_IN_TEXT) ?? []) if (clean(d)) out.add(clean(d));
  for (const p of pages.slice(0, 3)) for (const m of p.matchAll(/(?:doi|DOI)\s*[:：]?\s*(?:https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/[^\s"'<>()[\]{}]+)/g)) if (clean(m[1])) out.add(clean(m[1]));
  for (const p of pages.slice(0, 3)) for (const m of p.matchAll(/doi\.org\/(10\.\d{4,9}\/[^\s"'<>()[\]{}]+)/gi)) if (clean(m[1])) out.add(clean(m[1]));
  return [...out];
}

const norm = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');
const bigrams = (s: string) => {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
};
/** 제목이 PDF 1~2쪽에 얼마나 들어 있는지 (0~1, 제목의 두 글자 묶음 기준) */
export function titleCoverage(title: string, pages: string[]): number {
  const t = norm(title);
  if (t.length < 6) return 0;
  const text = norm(pages.slice(0, 2).join(' '));
  if (text.includes(t)) return 1;
  const tb = bigrams(t);
  const xb = bigrams(text);
  let hit = 0;
  tb.forEach((b) => xb.has(b) && hit++);
  return tb.size ? hit / tb.size : 0;
}

/** 저자(성·이름 일부)·발행연도가 PDF 1~2쪽에 있는지. 자료에 정보가 없으면 확인하지 않음 */
export function authorYearCheck(m: Material, pages: string[]): { ok: boolean; checked: string; missing: string } {
  const text = norm(pages.slice(0, 2).join(' '));
  // 성(한글·한자 이름은 전체 이름)으로 확인 — 이름(given name)만 같은 다른 사람과 맞지 않게
  const names = bibAuthors(m.bib)
    .map((a) => (a.includes(',') ? a.split(',')[0] : /^[\p{Script=Hangul}\p{Script=Han}\s]+$/u.test(a) ? a : a.trim().split(/\s+/).pop() ?? ''))
    .map((s) => norm(s))
    .filter((s) => s.length >= 2);
  const year = (m.bib?.year ?? '').match(/\d{4}/)?.[0];
  const authorOk = !names.length || names.some((s) => text.includes(s));
  const yearOk = !year || text.includes(year);
  const checked = [names.length && '저자', year && '발행연도'].filter(Boolean).join('·');
  const missing = [!authorOk && '저자', !yearOk && '발행연도'].filter(Boolean).join('·');
  return { ok: authorOk && yearOk, checked, missing };
}

export interface MatchResult {
  match: PdfMatch;
  reason: string;
  dois: string[];
  coverage: number;
}
export const TITLE_MATCH = 0.85;
export const TITLE_REVIEW = 0.5;

export function verifyPdfIdentity(m: Material, doi: string, pages: string[]): MatchResult {
  const dois = pdfDois(pages);
  const coverage = Math.max(titleCoverage(m.title, pages), m.bib?.title ? titleCoverage(m.bib.title, pages) : 0);
  const want = cleanDoi(doi);
  if (dois.includes(want)) return { match: 'doi', reason: `PDF의 DOI(${want})가 자료와 같습니다.`, dois, coverage };
  if (dois.length) return { match: 'mismatch', reason: `PDF의 DOI(${dois.slice(0, 2).join(', ')})가 자료 DOI(${want})와 다릅니다. 다른 논문일 수 있어 자동 등록하지 않습니다.`, dois, coverage };
  if (coverage >= TITLE_MATCH) {
    // 저자·발행연도가 자료에 있으면 PDF 앞부분에도 있는지 확인 (없으면 직접 확인으로 낮춤)
    const extra = authorYearCheck(m, pages);
    if (!extra.ok) return { match: 'review', reason: `제목은 맞지만(일치도 ${Math.round(coverage * 100)}%) ${extra.missing}을(를) PDF에서 찾지 못해 직접 확인이 필요합니다.`, dois, coverage };
    return { match: 'title', reason: `PDF에 DOI 표시가 없어 제목${extra.checked ? `·${extra.checked}` : ''}로 확인했습니다 (일치도 ${Math.round(coverage * 100)}%).`, dois, coverage };
  }
  if (coverage >= TITLE_REVIEW) return { match: 'review', reason: `PDF에 DOI가 없고 제목 일치도가 ${Math.round(coverage * 100)}%라 직접 확인이 필요합니다.`, dois, coverage };
  return { match: 'mismatch', reason: `PDF에 DOI가 없고 제목이 맞지 않습니다 (일치도 ${Math.round(coverage * 100)}%).`, dois, coverage };
}

/* ───────── 묶음 확인 (같은 DOI는 한 번) ───────── */

export interface OaCheckDeps {
  request: (doi: string, signal?: AbortSignal) => Promise<OaResponse>;
  /** PDF 앞 몇 쪽의 텍스트 (lib/pdf readPdf 사용) */
  readPages: (blob: Blob) => Promise<string[]>;
  sha256: (blob: Blob) => Promise<string>;
  signal?: AbortSignal;
  now?: () => Date;
  /** 자료별 결과가 나올 때마다 (호출 측이 바로 저장) */
  onResult?: (id: string, src: PdfSource) => void;
}

export interface OaCheckResult {
  /** OpenAlex 오늘 무료 한도를 넘음 (기록하지 않고 멈춤) */
  budget?: string;
  sources: Map<string, PdfSource>;
  /** 일치 확인된 PDF (다음 단계에서 원문 저장·Drive 업로드) */
  pdfs: Map<string, Blob>;
  stopped: boolean;
}

/** 수동 등록용 링크: 소개 페이지 → DOI 주소 → 자료 원래 주소(KCI 등) */
export function manualLinks(m: Material, src?: PdfSource): string[] {
  const d = src?.doi || materialDoi(m);
  return Array.from(new Set([src?.landingUrl, d ? `https://doi.org/${d}` : undefined, m.url].filter((x): x is string => !!x && /^https?:\/\//.test(x))));
}

export async function checkOaPdfs(ms: Material[], plan: Pick<PdfPlan, 'todo' | 'duplicate'>, deps: OaCheckDeps): Promise<OaCheckResult> {
  const byId = new Map(ms.map((m) => [m.id, m]));
  const sources = new Map<string, PdfSource>();
  const pdfs = new Map<string, Blob>();
  const now = deps.now ?? (() => new Date());
  // 같은 DOI를 가진 뒤 자료들 (먼저 처리하는 자료 기준으로 묶음)
  const followers = new Map<string, string[]>();
  plan.duplicate.forEach((d) => followers.set(d.of, [...(followers.get(d.of) ?? []), d.id]));
  const record = (id: string, src: PdfSource) => {
    sources.set(id, src);
    deps.onResult?.(id, src);
  };

  for (const t of plan.todo) {
    if (deps.signal?.aborted) return { sources, pdfs, stopped: true };
    const group = [t.id, ...(followers.get(t.id) ?? [])].map((id) => byId.get(id)).filter((m): m is Material => !!m);
    let res: OaResponse;
    try {
      res = await deps.request(t.doi, deps.signal);
    } catch (e) {
      res = { kind: 'result', status: 'error', message: e instanceof Error ? e.message : String(e), meta: { doi: t.doi } };
    }
    if (deps.signal?.aborted && res.kind === 'result' && res.status === 'error') return { sources, pdfs, stopped: true };
    if (res.kind === 'result' && res.status === 'budget') return { sources, pdfs, stopped: true, budget: res.message };
    if (res.kind === 'result') {
      for (const m of group)
        record(m.id, withPdfSource(m, { status: res.status as Exclude<typeof res.status, 'budget'>, provider: 'openalex', doi: t.doi, pdfUrl: res.meta.pdfUrl, landingUrl: res.meta.landingUrl, oaStatus: res.meta.oaStatus, message: res.message || undefined, match: undefined }, now()));
      continue;
    }
    let pages: string[] = [];
    let sha = '';
    try {
      pages = await deps.readPages(res.blob);
      sha = await deps.sha256(res.blob);
    } catch {
      for (const m of group) record(m.id, withPdfSource(m, { status: 'error', provider: 'openalex', doi: t.doi, pdfUrl: res.meta.pdfUrl, landingUrl: res.meta.landingUrl, message: 'PDF를 읽지 못했습니다 (손상·암호화 가능).' }, now()));
      continue;
    }
    const base = { provider: 'openalex' as const, doi: t.doi, pdfUrl: res.meta.pdfUrl, landingUrl: res.meta.landingUrl, license: res.meta.license, oaStatus: res.meta.oaStatus, sha256: sha, bytes: res.blob.size };
    for (const m of group) {
      const v = verifyPdfIdentity(m, t.doi, pages);
      const ok = v.match === 'doi' || v.match === 'title';
      record(m.id, withPdfSource(m, { ...base, status: ok ? 'found' : 'mismatch', match: v.match, message: m.id === t.id ? v.reason : `${v.reason} (같은 DOI 자료와 함께 확인)` }, now()));
      if (ok) pdfs.set(m.id, res.blob);
    }
  }
  return { sources, pdfs, stopped: false };
}
