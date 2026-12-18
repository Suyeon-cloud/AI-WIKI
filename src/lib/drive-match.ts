/**
 * Drive PDF 자동 매칭: 연구자가 고른 Drive 폴더의 PDF 파일 이름과 라이브러리 자료 제목을 짝짓는다.
 * - 파일 내용은 받지 않고 이름만 비교한다 (쪽수·해시 비교는 원문 보기로 연구자가 확인)
 * - 원본 PDF 다시 연결(pdf-reattach)과 같은 원칙: 하나로 정해질 때만 제안, 여럿이면 연구자가 고름, 한 파일은 한 자료에만
 *   원문 파일 이름(fulltext.fileName)이 같은 경우도 다시 연결과 같이 '정확'으로 본다
 * - 승인 전에는 아무것도 바꾸지 않고, 승인하면 열람용 Drive 연결 정보(drivePdf)만 붙인다
 *   (원문 텍스트·추출·분석·서지·분류 상태는 그대로)
 */
import type { DrivePdfLink, Material } from '../types';
import { pdfDriveState } from './pdf-acquire';

export interface DrivePdfFile {
  id: string;
  name: string;
  size?: number;
  modifiedTime?: string;
  /** 고른 폴더 기준 하위 폴더 경로 ('' = 그 폴더) */
  folderPath?: string;
}
export type DriveMatchStatus = 'exact' | 'similar' | 'duplicate' | 'none';
export const DRIVE_MATCH_LABEL: Record<DriveMatchStatus, string> = { exact: '정확', similar: '유사', duplicate: '중복', none: '미매칭' };

export interface DriveMatchCandidate { fileId: string; score: number; exact: boolean }
export interface DriveMatchRow {
  materialId: string;
  title: string;
  status: DriveMatchStatus;
  /** 제안 파일 (정확·유사일 때). 정확만 처음부터 선택해 둔다 */
  proposed?: string;
  /** 고를 수 있는 파일 (점수 높은 순) */
  candidates: DriveMatchCandidate[];
  reasons: string[];
}

/** 비교용 제목: 확장자·괄호 기호·공백·문장부호를 지우고 소문자로 (한글·한자·영문·숫자만 남김) */
export function normTitle(s: string | undefined): string {
  return (s ?? '')
    .normalize('NFKC')
    .replace(/\.pdf$/i, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** 부제를 뺀 주제목 ('제목: 부제', '제목 - 부제', '제목 — 부제') */
const mainTitle = (s: string) => s.split(/\s*[:：]\s*|\s+[-–—]\s+/)[0];

/** 제목 유사도 (0~1): 전체 제목과 주제목 중 높은 값. 파일 이름이 저자·연도를 덧붙인 경우도 포함 관계로 본다 */
export function titleSimilarity(a: string, b: string): number {
  const main = mainTitle(a);
  return Math.max(similarity(a, b), main !== a ? similarity(main, b) : 0);
}

/** 글자 두 개씩 묶어 겹치는 정도와 포함 관계 (0~1) */
function similarity(a: string, b: string): number {
  const x = normTitle(a);
  const y = normTitle(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const grams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const gx = grams(x);
  const gy = grams(y);
  let both = 0;
  for (const [g, n] of gx) both += Math.min(n, gy.get(g) ?? 0);
  const dice = (2 * both) / Math.max(1, x.length - 1 + y.length - 1);
  // 파일 이름이 제목을 통째로 담은 경우 (예: '저자_제목_2024.pdf', '제목.pdf' ↔ '제목: 부제')
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  const contain = short.length >= 8 && long.includes(short) ? 0.86 + 0.1 * (short.length / long.length) : 0;
  return Math.max(dice, contain);
}
export const SIMILAR_MIN = 0.82;

/** 이미 열람용 Drive 원본이 있는 자료 (직접 등록 업로드·공개 원문 저장·이전 매칭) */
export const hasDrivePdf = (m: Material): boolean => !!(pdfDriveState(m)?.fileId || m.drivePdf?.fileId);
/** 매칭 대상: 아직 Drive 원본이 연결되지 않은 자료 */
export const driveMatchTargets = (ms: Material[]): Material[] => ms.filter((m) => !hasDrivePdf(m));
/** 이미 어떤 자료에든 연결된 Drive 파일 (다른 자료에 다시 연결하지 않음) */
export const linkedDriveFileIds = (ms: Material[]): Set<string> =>
  new Set(ms.flatMap((m) => [pdfDriveState(m)?.fileId, m.drivePdf?.fileId].filter((x): x is string => !!x)));

function scoreOf(m: Material, f: DrivePdfFile): DriveMatchCandidate {
  const nf = normTitle(f.name);
  const exact = !!nf && (nf === normTitle(m.title) || (!!m.fulltext?.fileName && nf === normTitle(m.fulltext.fileName)));
  const score = exact ? 1 : Math.max(titleSimilarity(m.title, f.name), m.fulltext?.fileName ? titleSimilarity(m.fulltext.fileName, f.name) : 0);
  return { fileId: f.id, score, exact };
}

/**
 * 짝 제안. 다른 자료에 이미 연결된 파일(linked)은 후보에서 뺀다.
 * - 정확: 정규화한 이름이 같은 파일이 하나이고, 그 파일이 다른 자료와도 정확히 같지 않음
 * - 유사: 정확한 파일이 없고, 유사(≥0.82) 파일이 하나이며 그 파일이 이 자료와 가장 닮음
 * - 중복: 정확·유사 파일이 여럿이거나, 한 파일이 여러 자료와 겹침 → 연구자가 직접 고름
 * - 미매칭: 닮은 파일 없음 (원하면 남은 파일에서 직접 고름)
 */
export function matchDrivePdfs(targets: Material[], files: DrivePdfFile[], linked: Set<string> = new Set()): { rows: DriveMatchRow[]; unusedFiles: string[]; alreadyLinked: string[] } {
  const free = files.filter((f) => !linked.has(f.id));
  const scores = new Map(targets.map((m) => [m.id, free.map((f) => scoreOf(m, f))]));
  const exactUsers = new Map<string, number>();
  const similarUsers = new Map<string, number>();
  for (const list of scores.values())
    for (const c of list) {
      if (c.exact) exactUsers.set(c.fileId, (exactUsers.get(c.fileId) ?? 0) + 1);
      else if (c.score >= SIMILAR_MIN) similarUsers.set(c.fileId, (similarUsers.get(c.fileId) ?? 0) + 1);
    }
  const rows = targets.map((m): DriveMatchRow => {
    const list = scores.get(m.id)!;
    const exact = list.filter((c) => c.exact);
    const similar = list.filter((c) => !c.exact && c.score >= SIMILAR_MIN).sort((a, b) => b.score - a.score);
    const base = { materialId: m.id, title: m.title };
    if (exact.length === 1 && exactUsers.get(exact[0].fileId) === 1)
      return { ...base, status: 'exact', proposed: exact[0].fileId, candidates: [exact[0], ...similar], reasons: ['제목(또는 원문 파일 이름)과 파일 이름 일치'] };
    if (exact.length) {
      const shared = exact.length === 1;
      return { ...base, status: 'duplicate', candidates: [...exact, ...similar], reasons: [shared ? '같은 이름 파일이 다른 자료와도 일치 — 직접 확인해 고르세요' : `같은 이름 파일 ${exact.length}개 — 직접 확인해 고르세요`] };
    }
    if (similar.length === 1 && similarUsers.get(similar[0].fileId) === 1 && !exactUsers.get(similar[0].fileId))
      return { ...base, status: 'similar', proposed: similar[0].fileId, candidates: similar, reasons: [`파일 이름이 제목과 비슷함 (유사도 ${Math.round(similar[0].score * 100)}%) — 원문을 확인한 뒤 선택하세요`] };
    if (similar.length)
      return { ...base, status: 'duplicate', candidates: similar, reasons: [similar.length > 1 ? `비슷한 파일 ${similar.length}개 — 직접 확인해 고르세요` : '비슷한 파일이 다른 자료와도 겹침 — 직접 확인해 고르세요'] };
    return { ...base, status: 'none', candidates: [], reasons: ['이름이 닮은 파일 없음'] };
  });
  const touched = new Set(rows.flatMap((r) => r.candidates.map((c) => c.fileId)));
  return { rows, unusedFiles: free.filter((f) => !touched.has(f.id)).map((f) => f.id), alreadyLinked: files.filter((f) => linked.has(f.id)).map((f) => f.id) };
}

export interface DriveLinkChoice { materialId: string; fileId: string; match: DrivePdfLink['match'] }

/**
 * 승인 직전 다시 확인: 지금 자료 상태 기준으로 이미 연결된 자료·다른 자료에 쓰인 파일·같은 파일 두 번·목록에 없는 파일을 막는다.
 * 통과한 것만 열람용 연결 정보(drivePdf)를 만든다. 다른 필드는 만들지 않는다.
 */
export function planDriveLinks(choices: DriveLinkChoice[], materials: Material[], files: DrivePdfFile[], now = new Date()): { patches: { id: string; drivePdf: DrivePdfLink }[]; rejected: { materialId: string; reason: string }[] } {
  const byId = new Map(materials.map((m) => [m.id, m]));
  const fileById = new Map(files.map((f) => [f.id, f]));
  const linked = linkedDriveFileIds(materials);
  const seen = new Map<string, number>();
  choices.forEach((c) => seen.set(c.fileId, (seen.get(c.fileId) ?? 0) + 1));
  const patches: { id: string; drivePdf: DrivePdfLink }[] = [];
  const rejected: { materialId: string; reason: string }[] = [];
  for (const c of choices) {
    const m = byId.get(c.materialId);
    const f = fileById.get(c.fileId);
    const reason = !m ? '자료를 찾을 수 없음'
      : hasDrivePdf(m) ? '이미 Drive 원본이 연결된 자료'
      : !f ? '고른 폴더 목록에 없는 파일'
      : linked.has(c.fileId) ? '다른 자료에 이미 연결된 파일'
      : (seen.get(c.fileId) ?? 0) > 1 ? '같은 파일을 여러 자료에 고름'
      : '';
    if (reason) rejected.push({ materialId: c.materialId, reason });
    else patches.push({ id: m!.id, drivePdf: { fileId: f!.id, name: f!.name, match: c.match, linkedAt: now.toISOString() } });
  }
  return { patches, rejected };
}
