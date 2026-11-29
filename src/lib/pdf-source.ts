/**
 * 공개 원문 PDF 확보 기록 (Material.pdfSource) — 다음 단계의 자동 탐색·다운로드·Drive 저장을 위한 저장 구조와 사전 분류.
 * - 공개적으로 접근 가능한 원문만 대상 (로그인·유료 접근 우회 없음)
 * - 이미 원문이 있는 자료, 처리 완료 자료, DOI 없는 자료, 같은 DOI 중복은 미리 걸러 낸다
 * - 기존 원문(fulltext)과 분석 결과는 건드리지 않는다
 */
import type { Material, PdfProvider, PdfSource, PdfStatus } from '../types';
import { PDF_MATCHES, PDF_PROVIDERS, PDF_SEARCH_RESULTS, PDF_STATUSES } from '../types';
import { normalizeDoi } from './citation';

export const PDF_STATUS_LABEL: Record<PdfStatus, string> = {
  pending: '확인 대기',
  found: '공개 원문 찾음 (저장 전)',
  saved: '원문 저장됨',
  mismatch: '원문 불일치 — 확인 필요',
  restricted: '접근 제한 — 직접 등록',
  not_found: 'OpenAlex에서 원문 미확인',
  error: '오류 — 다시 시도 가능',
};

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const iso = (x: unknown) => (typeof x === 'string' && !Number.isNaN(Date.parse(x)) ? new Date(Date.parse(x)).toISOString() : undefined);
const str = (x: unknown, max = 500) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : undefined);
/** http(s) 주소만 (자바스크립트·데이터 주소 등은 버림) */
const httpUrl = (x: unknown) => {
  const s = str(x, 2000);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
};
const DOI_RE = /^10\.\d{4,9}\/\S+$/;
const OA_ID = /^W\d{1,12}$/;
/** 연구자 확인용 후보 (형식이 맞는 것만, 최대 5개) */
function normCandidates(xs: unknown[]): NonNullable<PdfSource['candidates']> {
  return xs
    .filter(isObj)
    .filter((c) => typeof c.openalexId === 'string' && OA_ID.test(c.openalexId) && !!str(c.title))
    .slice(0, 5)
    .map((c) => ({
      openalexId: c.openalexId as string,
      ...(cleanDoi(str(c.doi)) ? { doi: cleanDoi(str(c.doi)) } : {}),
      title: str(c.title)!,
      ...(typeof c.year === 'number' && Number.isInteger(c.year) ? { year: c.year } : {}),
    }));
}

/** 비교용 DOI (소문자, doi.org 주소·접두어 제거). 형식이 아니면 빈 문자열 */
export function cleanDoi(s?: string): string {
  const d = normalizeDoi(s).trim().toLowerCase();
  return DOI_RE.test(d) ? d : '';
}

/** 자료의 DOI: 서지정보 DOI → (없으면) doi.org 주소로 된 자료·서지 URL */
export function materialDoi(m: Material): string {
  const fromBib = cleanDoi(m.bib?.doi);
  if (fromBib) return fromBib;
  for (const u of [m.bib?.url, m.url]) {
    if (u && /(^|\/\/)(dx\.)?doi\.org\//i.test(u)) {
      const d = cleanDoi(u);
      if (d) return d;
    }
  }
  return '';
}

export function normPdfSource(x: unknown): PdfSource | undefined {
  if (!isObj(x)) return undefined;
  const status = PDF_STATUSES.find((s) => s === x.status);
  const checkedAt = iso(x.checkedAt);
  if (!status || !checkedAt) return undefined;
  const provider = PDF_PROVIDERS.find((p) => p === x.provider);
  const sha = typeof x.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(x.sha256) ? x.sha256.toLowerCase() : undefined;
  const bytes = typeof x.bytes === 'number' && Number.isFinite(x.bytes) && x.bytes >= 0 ? Math.round(x.bytes) : undefined;
  const drive = typeof x.driveFileId === 'string' && /^[A-Za-z0-9_-]{10,200}$/.test(x.driveFileId) ? x.driveFileId : undefined;
  const out: PdfSource = {
    status,
    ...(provider ? { provider } : {}),
    ...(cleanDoi(str(x.doi)) ? { doi: cleanDoi(str(x.doi)) } : {}),
    ...(httpUrl(x.pdfUrl) ? { pdfUrl: httpUrl(x.pdfUrl) } : {}),
    ...(httpUrl(x.landingUrl) ? { landingUrl: httpUrl(x.landingUrl) } : {}),
    ...(str(x.license, 80) ? { license: str(x.license, 80) } : {}),
    ...(str(x.oaStatus, 40) ? { oaStatus: str(x.oaStatus, 40) } : {}),
    ...(sha ? { sha256: sha } : {}),
    ...(bytes !== undefined ? { bytes } : {}),
    ...(drive ? { driveFileId: drive } : {}),
    checkedAt,
    ...(iso(x.savedAt) ? { savedAt: iso(x.savedAt) } : {}),
    ...(str(x.message) ? { message: str(x.message) } : {}),
    ...(PDF_MATCHES.find((v) => v === x.match) ? { match: x.match as PdfSource['match'] } : {}),
    ...(typeof x.extractOk === 'boolean' ? { extractOk: x.extractOk } : {}),
    ...(str(x.extractMessage) ? { extractMessage: str(x.extractMessage) } : {}),
    ...(typeof x.driveOk === 'boolean' ? { driveOk: x.driveOk } : {}),
    ...(str(x.driveMessage) ? { driveMessage: str(x.driveMessage) } : {}),
    ...(x.lookup === 'doi' || x.lookup === 'title' ? { lookup: x.lookup } : {}),
    ...(typeof x.openalexId === 'string' && OA_ID.test(x.openalexId) ? { openalexId: x.openalexId } : {}),
    ...(str(x.foundTitle) ? { foundTitle: str(x.foundTitle) } : {}),
    ...(typeof x.foundYear === 'number' && Number.isInteger(x.foundYear) ? { foundYear: x.foundYear } : {}),
    ...(PDF_SEARCH_RESULTS.find((v) => v === x.searchResult) ? { searchResult: x.searchResult as PdfSource['searchResult'] } : {}),
    ...(Array.isArray(x.candidates) ? { candidates: normCandidates(x.candidates) } : {}),
  };
  return out;
}

/** 확인 결과 기록 (이전 기록에 덮어 합치고 확인 시각을 갱신) */
export const withPdfSource = (m: Material, patch: Partial<PdfSource> & { status: PdfStatus }, now = new Date()): PdfSource =>
  normPdfSource({ ...m.pdfSource, ...patch, checkedAt: now.toISOString() })!;

/** 다시 시도하지 않는 상태 (연구자가 '다시 확인'을 고르면 포함) */
const SETTLED: PdfStatus[] = ['not_found', 'restricted', 'mismatch'];

export interface PdfPlan {
  todo: { id: string; doi: string }[];
  /** 이미 원문이 등록된 자료 (덮어쓰지 않음) */
  hasFulltext: string[];
  /** 이전에 원문을 저장한 자료 */
  done: string[];
  /** OpenAlex에서 원문 미확인·접근 제한·불일치로 확인을 마친 자료 */
  checked: string[];
  /** DOI가 없어 자동 탐색 불가 (직접 등록 안내) */
  noDoi: string[];
  /** 같은 DOI를 가진 다른 자료가 먼저 처리됨 */
  duplicate: { id: string; of: string }[];
}

/** 무엇을 탐색할지 미리 나눈다 (외부 호출 없음). 'found'·'error'·'pending'은 이어서 다시 처리 */
export function planPdfFetch(ms: Material[], o: { retryChecked?: boolean } = {}): PdfPlan {
  const plan: PdfPlan = { todo: [], hasFulltext: [], done: [], checked: [], noDoi: [], duplicate: [] };
  const owner = new Map<string, string>(); // DOI → 원문을 이미 가졌거나 이번에 처리할 자료
  // 원문이 이미 있는 자료의 DOI를 먼저 등록 (같은 논문을 다시 받지 않게)
  for (const m of ms) {
    const d = materialDoi(m);
    if (d && (m.fulltext || m.pdfSource?.status === 'saved') && !owner.has(d)) owner.set(d, m.id);
  }
  for (const m of ms) {
    if (m.fulltext) {
      plan.hasFulltext.push(m.id);
      continue;
    }
    if (m.pdfSource?.status === 'saved') {
      plan.done.push(m.id);
      continue;
    }
    if (m.pdfSource && SETTLED.includes(m.pdfSource.status) && !o.retryChecked) {
      plan.checked.push(m.id);
      continue;
    }
    const d = materialDoi(m);
    if (!d) {
      plan.noDoi.push(m.id);
      continue;
    }
    const first = owner.get(d);
    if (first && first !== m.id) {
      plan.duplicate.push({ id: m.id, of: first });
      continue;
    }
    owner.set(d, m.id);
    plan.todo.push({ id: m.id, doi: d });
  }
  return plan;
}

export type { PdfProvider };
