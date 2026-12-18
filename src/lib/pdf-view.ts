/**
 * 앱 내부 PDF 뷰어의 순수 규칙 (화면·pdf.js 없이 테스트할 수 있게 분리).
 * - 어디서 원본을 읽을지: 이 기기(IndexedDB) → 연결된 Drive (권한 범위 그대로, 공개 공유 없음)
 * - 화면에 그릴 쪽 범위(지연 렌더링), 확대 단계, 캔버스 해상도 상한(메모리), 쪽별 검색
 * 열람만 하며 원문 재등록·재추출·재분석은 하지 않는다. OCR 쪽 선택에서도 같은 규칙을 쓴다.
 */
import type { Material } from '../types';
import type { DriveStatus } from './drive';
import { pdfDriveState } from './pdf-acquire';

export interface PdfViewPlan {
  /** 이 기기 원본을 먼저 찾아본다 (원문이 등록된 자료) */
  tryLocal: boolean;
  /** Drive에 올린 원본 파일 */
  driveFileId?: string;
  /** Drive 원본이 있지만 지금 읽을 수 없는 이유 */
  driveBlocked?: 'unconfigured' | 'disconnected' | 'expired';
  /** 열 수 있는 곳이 하나도 없으면 안내 문구 (원문 미확보) */
  empty?: string;
}

export const NO_PDF = '이 자료에는 확보된 원본 PDF가 없습니다. 자료 수집·조사의 ‘PDF 원문 확보’나 원문 등록으로 먼저 원문을 확보하세요.';

export function pdfViewPlan(m: Material, driveStatus: DriveStatus): PdfViewPlan {
  const tryLocal = !!m.fulltext;
  // Drive 원본: 앱이 올린 파일(직접 등록·공개 원문) → Drive PDF 매칭으로 연결한 파일
  const driveFileId = pdfDriveState(m)?.fileId || m.drivePdf?.fileId || undefined;
  const driveBlocked = !driveFileId || driveStatus === 'connected' || driveStatus === 'connecting' ? undefined : driveStatus === 'expired' ? 'expired' : driveStatus === 'unconfigured' ? 'unconfigured' : 'disconnected';
  return { tryLocal, ...(driveFileId ? { driveFileId } : {}), ...(driveBlocked ? { driveBlocked } : {}), ...(!tryLocal && !driveFileId ? { empty: NO_PDF } : {}) };
}

export const DRIVE_BLOCKED_TEXT: Record<NonNullable<PdfViewPlan['driveBlocked']>, string> = {
  expired: 'Google Drive 권한이 만료되었습니다. 연구 설정에서 다시 연결하면 Drive 원본을 열 수 있습니다.',
  disconnected: 'Google Drive가 연결되어 있지 않아 Drive 원본을 열 수 없습니다. 연구 설정에서 연결하세요.',
  unconfigured: '이 환경에는 Google Drive 연결 설정이 없어 Drive 원본을 열 수 없습니다.',
};

/** Drive 원본을 새 탭에서 열기 (본인 Google 계정으로 보는 주소 — 공유 설정을 바꾸지 않음) */
export const driveViewUrl = (fileId: string) => `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;

/* ───────── 쪽 이동 · 확대 ───────── */

export const clampPage = (n: number, total: number) => (total < 1 ? 1 : Math.min(total, Math.max(1, Math.round(Number.isFinite(n) ? n : 1))));

export const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;
export function nextZoom(current: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOM_STEPS.find((z) => z > current + 1e-6) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return [...ZOOM_STEPS].reverse().find((z) => z < current - 1e-6) ?? ZOOM_STEPS[0];
}
/** 폭 맞춤 배율 (여백 제외 폭 ÷ 쪽 폭, 0.5~3) */
export const fitWidthScale = (containerWidth: number, pageWidth: number, padding = 32) =>
  pageWidth > 0 ? Math.min(3, Math.max(0.5, (containerWidth - padding) / pageWidth)) : 1;

/* ───────── 지연 렌더링 · 메모리 ───────── */

/** 그려 둘 쪽: 보이는 쪽 앞뒤 radius쪽까지. 나머지는 자리만 두고 캔버스를 비운다 */
export function renderWindow(visible: number[], total: number, radius = 2): Set<number> {
  const out = new Set<number>();
  for (const v of visible) for (let p = v - radius; p <= v + radius; p++) if (p >= 1 && p <= total) out.add(p);
  return out;
}
/** 캔버스 해상도 배율: 화면 배율(최대 2) × 확대, 한 쪽 캔버스가 maxPixels를 넘지 않게 줄인다 */
export function canvasRatio(devicePixelRatio: number, cssWidth: number, cssHeight: number, maxPixels = 8_000_000): number {
  const dpr = Math.min(2, Math.max(1, devicePixelRatio || 1));
  const px = cssWidth * cssHeight * dpr * dpr;
  return px > maxPixels ? Math.max(0.5, Math.sqrt(maxPixels / (cssWidth * cssHeight))) : dpr;
}

/* ───────── 검색 ───────── */

const norm = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').toLowerCase();
/** 쪽별 텍스트에서 검색어가 나오는 쪽과 횟수 (대소문자·공백 차이 무시). 공백을 지운 비교도 함께 해 줄바꿈으로 끊긴 낱말도 찾는다 */
export function findInPages(pages: (string | undefined)[], query: string): { page: number; count: number }[] {
  const q = norm(query).trim();
  if (!q) return [];
  const qTight = q.replace(/ /g, '');
  const count = (hay: string, needle: string) => {
    let n = 0;
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) n++;
    return n;
  };
  const out: { page: number; count: number }[] = [];
  pages.forEach((t, i) => {
    if (!t) return;
    const h = norm(t);
    const n = Math.max(count(h, q), qTight.length > 1 ? count(h.replace(/ /g, ''), qTight) : 0);
    if (n) out.push({ page: i + 1, count: n });
  });
  return out;
}
/** 텍스트 조각(쪽 글자 레이어 span)이 검색어를 담는지 — 화면 강조용 */
export const spanHits = (text: string, query: string) => {
  const q = norm(query).trim();
  return !!q && norm(text).includes(q);
};
