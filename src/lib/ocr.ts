/**
 * OCR 규칙 (순수 함수): 언어 선택 · 쪽 선택 · 캐시 재사용 계획 · 결과 정리 · 승인 시 원문 구성·출처 기록.
 * OCR 자체는 브라우저의 Tesseract.js가 한다 (ocr-engine.ts). 유료 AI API는 쓰지 않는다.
 */
import type { FullTextInfo, Material } from '../types';

export const OCR_LANGS = [
  { code: 'kor', label: '한국어' },
  { code: 'chi_sim', label: '중국어 간체' },
  { code: 'chi_tra', label: '중국어 번체' },
  { code: 'eng', label: '영어' },
] as const;
export type OcrLang = (typeof OCR_LANGS)[number]['code'];
const ORDER: OcrLang[] = OCR_LANGS.map((l) => l.code);
export const isOcrLang = (x: unknown): x is OcrLang => typeof x === 'string' && (ORDER as string[]).includes(x);
export const langLabel = (ls: OcrLang[]) => sortLangs(ls).map((l) => OCR_LANGS.find((x) => x.code === l)!.label).join('·');

/** 정해진 순서로 정렬·중복 제거 (같은 조합은 같은 캐시 키) */
export const sortLangs = (ls: OcrLang[]): OcrLang[] => ORDER.filter((l) => ls.includes(l));
/** Tesseract 언어 문자열 ('kor+eng') */
export const langKey = (ls: OcrLang[]) => sortLangs(ls).join('+');

/** 처음 고를 언어: 제목·초록에 한글이 있으면 한국어, 한자가 있으면 중국어 간체, 영어는 늘 */
export function defaultLangs(m: Pick<Material, 'title' | 'abstract'>): OcrLang[] {
  const t = `${m.title} ${m.abstract ?? ''}`;
  const out: OcrLang[] = [];
  if (/[가-힣]/.test(t)) out.push('kor');
  if (/\p{Script=Han}/u.test(t)) out.push('chi_sim');
  out.push('eng');
  return sortLangs(out);
}

/** '1-3, 5, 9-' 같은 쪽 지정을 쪽 번호 목록으로. 범위를 벗어나거나 형식이 틀리면 error */
export function parsePages(spec: string, total: number): { pages: number[]; error?: string } {
  const set = new Set<number>();
  const parts = spec.split(/[,，\s]+/).filter(Boolean);
  if (!parts.length) return { pages: [], error: '쪽을 입력하세요 (예: 1-3, 5)' };
  for (const p of parts) {
    const m = /^(\d+)(?:\s*[-~–]\s*(\d*))?$/.exec(p);
    if (!m) return { pages: [], error: `형식이 틀린 쪽 지정: ${p}` };
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : m[2] === '' ? total : Number(m[2]);
    if (a < 1 || b > total || a > b) return { pages: [], error: `1~${total}쪽 범위를 벗어남: ${p}` };
    for (let i = a; i <= b; i++) set.add(i);
  }
  return { pages: [...set].sort((x, y) => x - y) };
}

/** 쪽 번호 목록을 '1-3, 5'로 */
export function formatRanges(pages: number[]): string {
  const ps = [...new Set(pages)].sort((a, b) => a - b);
  const out: string[] = [];
  for (let i = 0; i < ps.length; i++) {
    let j = i;
    while (j + 1 < ps.length && ps[j + 1] === ps[j] + 1) j++;
    out.push(i === j ? `${ps[i]}` : `${ps[i]}-${ps[j]}`);
    i = j;
  }
  return out.join(', ');
}

export interface OcrPageResult {
  text: string;
  /** Tesseract 평균 신뢰도 (0~100) */
  confidence: number;
  /** 연구자가 고친 결과 */
  edited?: boolean;
  /** 연구자가 확인 표시 */
  checked?: boolean;
  at: string;
}

/** 실행 계획: 고른 쪽 중 캐시에 있는 쪽은 재사용, 다시 실행으로 고른 쪽만 새로 */
export function planOcrRun(selected: number[], cached: Set<number>, rerun: Set<number> = new Set()): { run: number[]; reuse: number[] } {
  const run = selected.filter((p) => !cached.has(p) || rerun.has(p));
  return { run, reuse: selected.filter((p) => !run.includes(p)) };
}

/** Tesseract 결과 정리: 한자 사이·한글 낱자 사이에 끼는 공백 제거, 줄 끝 공백·빈 줄 정리 (내용은 바꾸지 않음) */
export function cleanOcrText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, '$1')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** OCR용 렌더 배율: 약 300dpi(배율 ~3)를 목표로, 한 쪽 캔버스는 maxPixels 이하 (메모리 보호) */
export function ocrScale(w: number, h: number, maxPixels = 10_000_000): number {
  const target = 3;
  const cap = Math.sqrt(maxPixels / Math.max(1, w * h));
  return Math.max(1, Math.min(target, cap));
}

/**
 * 승인 시 원문 쪽 구성: OCR한 쪽은 (연구자가 고친) OCR 결과, 나머지는 PDF 글자 추출 결과를 쓸지 연구자가 고른다.
 * 빈 쪽이 남으면 부분 원문.
 */
export function composeOcrPages(total: number, ocr: Map<number, string>, pdfPages?: string[]): { pages: string[]; ocrPages: number[]; pdfTextPages: number[]; emptyPages: number[] } {
  const pages: string[] = [];
  const ocrPages: number[] = [];
  const pdfTextPages: number[] = [];
  const emptyPages: number[] = [];
  for (let p = 1; p <= total; p++) {
    const o = ocr.get(p);
    if (o !== undefined && o.trim()) { pages.push(o); ocrPages.push(p); continue; }
    const t = pdfPages?.[p - 1] ?? '';
    if (pdfPages && t.replace(/\s/g, '').length > 0) { pages.push(t); pdfTextPages.push(p); continue; }
    pages.push('');
    emptyPages.push(p);
  }
  return { pages, ocrPages, pdfTextPages, emptyPages };
}

export type OcrInfo = NonNullable<FullTextInfo['ocr']>;
export function ocrInfo(langs: OcrLang[], c: ReturnType<typeof composeOcrPages>, editedPages: number, now = new Date()): OcrInfo {
  return {
    engine: 'tesseract.js',
    langs: sortLangs(langs),
    pages: formatRanges(c.ocrPages),
    pageCount: c.ocrPages.length,
    pdfTextPages: c.pdfTextPages.length,
    emptyPages: c.emptyPages.length,
    partial: c.emptyPages.length > 0,
    edited: editedPages,
    at: now.toISOString(),
  };
}

/** OCR 출처 안내 문구 (원문 패널·분석 확인에서) */
export function ocrNotice(o: OcrInfo, totalPages: number): string {
  const parts = [`OCR 원문 (Tesseract.js · ${langLabel(o.langs)}): ${totalPages}쪽 중 ${o.pageCount}쪽 OCR (${o.pages})`];
  if (o.pdfTextPages) parts.push(`${o.pdfTextPages}쪽은 PDF 글자 추출`);
  if (o.edited) parts.push(`${o.edited}쪽 연구자 수정`);
  if (o.partial) parts.push(`부분 원문 — ${o.emptyPages}쪽은 텍스트 없음`);
  return `${parts.join(' · ')}. OCR 오인식이 있을 수 있으니 인용 전 원본 쪽을 확인하세요.`;
}

/**
 * 승인 시 원문 정보: 새 원문 요약(meta)에 OCR 출처를 붙이고, 같은 원본 PDF의 출처·해시·Drive 기록은 그대로 잇는다.
 * 원문이 없던 자료를 Drive 매칭 PDF로 만들면, 그 Drive 파일을 원본 기록으로 남긴다 (다시 올리지 않게).
 */
export function ocrFullTextInfo(meta: FullTextInfo, prev: FullTextInfo | undefined, pdfSha: string, ocr: OcrInfo, driveLinkId?: string): FullTextInfo {
  const keep = prev && (!prev.pdfSha256 || prev.pdfSha256 === pdfSha)
    ? { ...(prev.origin ? { origin: prev.origin } : {}), ...(prev.drive ? { drive: prev.drive } : {}) }
    : driveLinkId ? { origin: 'manual' as const, drive: { fileId: driveLinkId } } : { origin: 'manual' as const };
  return { ...meta, ...keep, pdfSha256: pdfSha, ocr };
}

/** 원문이 없거나 추출 품질이 낮아 OCR이 도움이 될 자료 */
export const ocrSuggested = (m: Material): boolean => !m.fulltext || m.fulltext.quality?.level === 'low';
