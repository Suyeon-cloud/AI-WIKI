/**
 * 원본 PDF 다시 연결: 이 기기에 원본이 없는 직접 등록 원문에, 연구자가 고른 PDF 파일을 짝지어 보관·Drive 업로드한다.
 * - 원문 텍스트·서지·분류·선택·분석은 바꾸지 않는다 (원문 정보에 원본 해시·Drive 기록만 붙음). 다시 등록·추출 없음
 * - 짝짓기: 기록된 해시가 같으면 확정, 아니면 파일 이름 + 쪽수가 모두 같을 때만 자동 제안
 *   불일치(쪽수·해시가 다름)는 연결 불가, 모호(같은 이름 여럿·이름 없음)는 연구자가 직접 골라야 함
 */
import type { FullTextInfo, Material } from '../types';
import { isManualFulltext, manualDriveUpload } from './pdf-acquire';

export interface PickedPdf {
  index: number;
  name: string;
  size: number;
  /** 쪽수 (읽지 못하면 null — 연결 불가) */
  pages: number | null;
  sha256: string;
}
export type ReattachStatus = 'match' | 'mismatch' | 'ambiguous' | 'choose' | 'none';
export interface ReattachRow {
  materialId: string;
  title: string;
  fileName: string;
  pages: number;
  status: ReattachStatus;
  /** 자동 제안 파일 (match일 때만) */
  fileIndex?: number;
  /** 연구자가 고를 수 있는 파일 (쪽수·해시가 맞는 것만) */
  candidates: number[];
  reasons: string[];
}

/** 다시 연결 대상: 직접 등록 원문 중 Drive에 아직 없고, 이 기기에 원본이 없는 자료 */
export const reattachTargets = (ms: Material[], missingLocal: Set<string>): Material[] =>
  ms.filter((m) => isManualFulltext(m) && !m.fulltext!.drive?.fileId && missingLocal.has(m.id));

const norm = (s: string) => s.normalize('NFC').trim().toLowerCase();

/** 이 파일을 이 원문에 연결해도 되는지 (쪽수가 같고, 해시 기록이 있으면 해시도 같아야 함) */
export function canLink(ft: FullTextInfo, f: PickedPdf): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (f.pages === null) reasons.push('PDF 쪽수를 읽지 못함');
  else if (f.pages !== ft.pages) reasons.push(`쪽수 다름 (등록 ${ft.pages}쪽 · 파일 ${f.pages}쪽)`);
  if (ft.pdfSha256 && ft.pdfSha256 !== f.sha256) reasons.push('기록된 원본 해시와 다른 파일');
  return { ok: !reasons.length, reasons };
}

export function matchPdfFiles(targets: Material[], files: PickedPdf[]): { rows: ReattachRow[]; unused: number[] } {
  const nameCount = new Map<string, number>();
  targets.forEach((m) => nameCount.set(norm(m.fulltext!.fileName), (nameCount.get(norm(m.fulltext!.fileName)) ?? 0) + 1));
  const rows = targets.map((m): ReattachRow => {
    const ft = m.fulltext!;
    const base = { materialId: m.id, title: m.title, fileName: ft.fileName, pages: ft.pages };
    const linkable = files.filter((f) => canLink(ft, f).ok).map((f) => f.index);
    // 1) 기록된 해시와 같은 파일이 정확히 하나 → 같은 원본
    if (ft.pdfSha256) {
      const hit = files.filter((f) => f.sha256 === ft.pdfSha256);
      if (hit.length === 1 && canLink(ft, hit[0]).ok) return { ...base, status: 'match', fileIndex: hit[0].index, candidates: [hit[0].index], reasons: ['원본 해시 일치', `쪽수 ${ft.pages}쪽 일치`] };
    }
    // 2) 파일 이름
    const byName = files.filter((f) => ft.fileName && norm(f.name) === norm(ft.fileName));
    const sharedName = (nameCount.get(norm(ft.fileName)) ?? 0) > 1;
    if (byName.length === 1 && !sharedName) {
      const c = canLink(ft, byName[0]);
      return c.ok
        ? { ...base, status: 'match', fileIndex: byName[0].index, candidates: [byName[0].index], reasons: ['파일 이름 일치', `쪽수 ${ft.pages}쪽 일치`, ...(ft.pdfSha256 ? ['원본 해시 일치'] : [])] }
        : { ...base, status: 'mismatch', candidates: [], reasons: [`같은 이름 파일이 있으나 연결할 수 없음: ${c.reasons.join(', ')}`] };
    }
    if (byName.length > 1 || sharedName) {
      const cands = (byName.length ? byName.map((f) => f.index) : linkable).filter((i) => linkable.includes(i));
      return { ...base, status: 'ambiguous', candidates: cands, reasons: [byName.length > 1 ? `같은 이름 파일 ${byName.length}개` : '같은 파일 이름의 원문이 여럿', cands.length ? '쪽수가 맞는 파일 중에서 직접 고르세요' : '쪽수가 맞는 파일이 없음'] };
    }
    // 3) 이름이 같은 파일 없음 → 쪽수(·해시)가 맞는 파일 중 연구자가 직접 선택
    return linkable.length
      ? { ...base, status: 'choose', candidates: linkable, reasons: ['같은 이름 파일 없음', '쪽수가 맞는 파일 중에서 직접 고르세요'] }
      : { ...base, status: 'none', candidates: [], reasons: ['같은 이름·같은 쪽수 파일 없음'] };
  });
  const used = new Set(rows.flatMap((r) => [...(r.fileIndex !== undefined ? [r.fileIndex] : []), ...r.candidates]));
  return { rows, unused: files.map((f) => f.index).filter((i) => !used.has(i)) };
}

export interface ReattachResult {
  linked: string[];
  uploaded: string[];
  /** 연결은 했지만 이 기기에 보관하지 못함 (Drive 업로드는 진행) */
  saveFailed: { id: string; reason: string }[];
  skipped: { id: string; reason: string }[];
}
/**
 * 연구자가 확인한 짝만 연결: 다시 확인(쪽수·해시) → 이 기기에 원본 보관 → Drive 업로드 → 원문 정보에 해시·Drive 기록.
 * 원문 텍스트·서지·분류·선택·분석은 건드리지 않는다.
 */
export async function reattachAndUpload(
  pairs: { material: Material; file: Blob; picked: PickedPdf }[],
  deps: {
    savePdf: (id: string, pdf: Blob) => Promise<{ ok: true } | { ok: false; reason: string }>;
    sha256: (b: Blob) => Promise<string>;
    drive?: (m: Material, pdf: Blob, sha256: string) => Promise<string>;
    update: (id: string, patch: { fulltext: FullTextInfo }) => void;
    now?: () => Date;
  },
): Promise<ReattachResult> {
  const out: ReattachResult = { linked: [], uploaded: [], saveFailed: [], skipped: [] };
  for (const { material: m, file, picked } of pairs) {
    if (!m.fulltext || !isManualFulltext(m) || m.fulltext.drive?.fileId) {
      out.skipped.push({ id: m.id, reason: '대상이 아님 (이미 Drive에 있거나 직접 등록 원문이 아님)' });
      continue;
    }
    const sha = await deps.sha256(file);
    const c = canLink(m.fulltext, { ...picked, sha256: sha });
    if (!c.ok) {
      out.skipped.push({ id: m.id, reason: c.reasons.join(', ') });
      continue;
    }
    const saved = await deps.savePdf(m.id, file);
    if (!saved.ok) out.saveFailed.push({ id: m.id, reason: saved.reason });
    const r = await manualDriveUpload(m, file, { sha256: async () => sha, drive: deps.drive, now: deps.now, confirmed: true });
    deps.update(m.id, { fulltext: r.fulltext });
    out.linked.push(m.id);
    if (r.uploaded) out.uploaded.push(m.id);
    else if (r.skipped && deps.drive) out.skipped.push({ id: m.id, reason: r.skipped });
  }
  return out;
}
