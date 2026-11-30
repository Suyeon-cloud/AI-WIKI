import { useRef, useState } from 'react';
import type { Material, Project } from '../types';
import { useStore } from '../store';
import { authUser } from '../lib/auth';
import { readPdf } from '../lib/pdf';
import { loadPdfChecked, savePdfChecked } from '../lib/fulltext-store';
import { PERSIST_DENIED, ensurePersistentStorage } from '../lib/storage-persist';
import { isManualFulltext } from '../lib/pdf-acquire';
import { manualDriveUploader, sha256 } from '../lib/pdf-drive';
import { matchPdfFiles, reattachAndUpload, reattachTargets, type PickedPdf, type ReattachRow } from '../lib/pdf-reattach';
import { useConnections } from './Sidebar';
import { Card } from './ui';

const STATUS: Record<ReattachRow['status'], [string, string]> = {
  match: ['일치 — 연결 제안', 'ok-tag'],
  mismatch: ['불일치 — 연결 불가', 'warn-tag'],
  ambiguous: ['모호 — 직접 선택', 'warn-tag'],
  choose: ['이름 다름 — 직접 선택', 'chip'],
  none: ['맞는 파일 없음', 'muted'],
};

/**
 * 원본 PDF 다시 연결: 이 기기에 원본이 없는 직접 등록 원문(Drive 미업로드)에 연구자가 고른 PDF를 짝지어
 * 이 기기에 보관하고 Drive에 올린다. 다시 등록·추출하지 않으며 원문 텍스트·서지·분류·분석은 그대로.
 */
export function PdfReattach({ project, materials }: { project: Project; materials: Material[] }) {
  const { dispatch, toast } = useStore();
  const conn = useConnections();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [scan, setScan] = useState<null | { present: string[]; missing: string[]; errors: string[] }>(null);
  const [picked, setPicked] = useState<{ files: File[]; meta: PickedPdf[]; rows: ReattachRow[]; unused: number[] } | null>(null);
  const [choice, setChoice] = useState<Record<string, number | undefined>>({});
  const pending = materials.filter((m) => isManualFulltext(m) && !m.fulltext!.drive?.fileId);
  const userId = authUser()?.id ?? '';

  /** 이 기기의 원본 보유 확인 (읽기만) — 있음 · 없음 · 읽기 오류를 구분 */
  async function check() {
    if (!userId) return toast('로그인이 필요합니다.', 'error');
    setBusy('이 기기의 원본 PDF를 확인하는 중…');
    const present: string[] = [];
    const missing: string[] = [];
    const errors: string[] = [];
    for (const m of pending) {
      try {
        ((await loadPdfChecked(userId, m.id)) ? present : missing).push(m.id);
      } catch {
        errors.push(m.id);
      }
    }
    setScan({ present, missing, errors });
    setPicked(null);
    setBusy(null);
  }

  async function pick(list: FileList | null) {
    const files = Array.from(list ?? []).filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (input.current) input.current.value = '';
    if (!files.length || !scan) return;
    setBusy('고른 PDF의 쪽수·해시를 확인하는 중… (본문은 다시 추출하지 않음)');
    const meta: PickedPdf[] = [];
    for (const [index, f] of files.entries()) {
      let pages: number | null = null;
      try {
        pages = (await readPdf(f, 1)).numPages;
      } catch {
        pages = null;
      }
      meta.push({ index, name: f.name, size: f.size, pages, sha256: await sha256(f) });
    }
    const targets = reattachTargets(materials, new Set(scan.missing));
    const { rows, unused } = matchPdfFiles(targets, meta);
    setPicked({ files, meta, rows, unused });
    // 자동 연결 제안은 '일치'만 (불일치·모호·이름 다름은 연구자가 직접 고름)
    setChoice(Object.fromEntries(rows.map((r) => [r.materialId, r.status === 'match' ? r.fileIndex : undefined])));
    setBusy(null);
  }

  async function apply() {
    if (!picked) return;
    const chosen = picked.rows.filter((r) => choice[r.materialId] !== undefined && (r.status === 'match' ? r.fileIndex === choice[r.materialId] : r.candidates.includes(choice[r.materialId]!)));
    if (!chosen.length) return toast('연결할 파일을 확인해 주세요.', 'info');
    const dup = chosen.map((r) => choice[r.materialId]).filter((v, i, a) => a.indexOf(v) !== i);
    if (dup.length) return toast('같은 PDF 파일을 두 자료에 연결할 수 없습니다. 선택을 확인해 주세요.', 'error');
    if (!window.confirm(`확인한 ${chosen.length}건에 PDF 원본을 연결합니다.\n- 원문 텍스트·서지·분류·선택·분석 기록은 바꾸지 않습니다 (다시 등록·추출 없음)\n- 이 기기에 원본을 보관${conn.drive ? '하고 Google Drive 자료 폴더에 새 파일로 올립니다 (같은 자료·같은 파일은 다시 올리지 않음)' : '합니다 (Drive 미연결 — 연결 후 Drive 업로드만 다시)'}\n계속할까요?`)) return;
    setBusy('원본을 연결하는 중…');
    const persist = await ensurePersistentStorage();
    const byId = new Map(materials.map((m) => [m.id, m]));
    const res = await reattachAndUpload(
      chosen.map((r) => ({ material: byId.get(r.materialId)!, file: picked.files[choice[r.materialId]!], picked: picked.meta[choice[r.materialId]!] })),
      {
        savePdf: (id, pdf) => savePdfChecked(userId, id, pdf),
        sha256,
        drive: conn.drive ? manualDriveUploader(project) : undefined,
        update: (id, patch) => dispatch({ type: 'update', id, patch }),
      },
    );
    setBusy(null);
    setPicked(null);
    setScan(null);
    const parts = [`연결 ${res.linked.length}건`, conn.drive ? `Drive 업로드 ${res.uploaded.length}건` : 'Drive 미연결'];
    if (res.saveFailed.length) parts.push(`이 기기 보관 실패 ${res.saveFailed.length}건 (${res.saveFailed[0].reason})`);
    if (res.skipped.length) parts.push(`건너뜀 ${res.skipped.length}건 (${res.skipped[0].reason})`);
    toast(parts.join(' · '), res.skipped.length || res.saveFailed.length ? 'error' : 'success');
    if (persist === 'denied') toast(PERSIST_DENIED, 'info');
  }

  if (!pending.length) return null;
  return (
    <Card title="원본 PDF 다시 연결" extra={<span className="muted small">직접 등록 원문 중 Drive 미업로드 {pending.length}건</span>}>
      <p className="muted small">이 기기에 원본 PDF가 없어 Drive에 올리지 못한 직접 등록 원문에, PC에 있는 같은 PDF를 골라 연결합니다. 다시 등록·추출하지 않으며 원문 텍스트·서지·분류·선택·분석 기록은 그대로입니다.</p>
      <div className="actions">
        <button className="btn btn-sm" disabled={!!busy} onClick={() => void check()}>이 기기 원본 확인</button>
        {scan && scan.missing.length > 0 && (
          <label className={`btn btn-sm btn-primary ${busy ? 'disabled' : ''}`}>
            PDF 파일 선택 (여러 개)
            <input ref={input} type="file" hidden multiple accept="application/pdf,.pdf" disabled={!!busy} onChange={(e) => void pick(e.target.files)} />
          </label>
        )}
        {busy && <span className="small">{busy}</span>}
      </div>
      {scan && (
        <ul className="small">
          <li>이 기기에 원본 있음 {scan.present.length}건 — PDF 원문 확보 실행의 &apos;Drive 업로드만 다시&apos;로 올릴 수 있습니다.</li>
          <li>원본 없음 {scan.missing.length}건 — 아래에서 PDF를 골라 다시 연결하세요.</li>
          {scan.errors.length > 0 && <li className="warn-tag">원본 읽기 오류 {scan.errors.length}건 — 원본이 없는 것과 다릅니다. 다른 AI-WIKI 탭을 닫고 다시 확인하세요.</li>}
        </ul>
      )}
      {picked && (
        <>
          <div className="table-scroll">
            <table className="table compact">
              <thead><tr><th>자료 (등록된 원문)</th><th>상태</th><th>연결할 PDF</th></tr></thead>
              <tbody>
                {picked.rows.map((r) => (
                  <tr key={r.materialId}>
                    <td className="cell-title">{r.title}<div className="muted small">{r.fileName || '(파일 이름 없음)'} · {r.pages}쪽</div></td>
                    <td className="small"><span className={STATUS[r.status][1]}>{STATUS[r.status][0]}</span><div className="muted">{r.reasons.join(' · ')}</div></td>
                    <td className="small">
                      {r.status === 'match' ? (
                        <label><input type="checkbox" checked={choice[r.materialId] !== undefined} onChange={(e) => setChoice({ ...choice, [r.materialId]: e.target.checked ? r.fileIndex : undefined })} /> {picked.meta[r.fileIndex!].name}</label>
                      ) : r.candidates.length ? (
                        <select aria-label={`${r.title} 연결할 PDF`} value={choice[r.materialId] ?? ''} onChange={(e) => setChoice({ ...choice, [r.materialId]: e.target.value === '' ? undefined : Number(e.target.value) })}>
                          <option value="">연결 안 함 (직접 확인 후 선택)</option>
                          {r.candidates.map((i) => <option key={i} value={i}>{picked.meta[i].name} · {picked.meta[i].pages}쪽</option>)}
                        </select>
                      ) : (
                        <span className="muted">연결할 수 있는 파일 없음</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {picked.unused.length > 0 && <p className="muted small">어느 원문에도 맞지 않는 파일 {picked.unused.length}개: {picked.unused.map((i) => `${picked.meta[i].name}${picked.meta[i].pages === null ? ' (쪽수 읽기 실패)' : ` (${picked.meta[i].pages}쪽)`}`).join(', ')}</p>}
          <div className="actions">
            <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => void apply()}>확인한 파일 연결{conn.drive ? '·Drive 업로드' : ''} ({Object.values(choice).filter((v) => v !== undefined).length}건)</button>
            <span className="muted small">불일치 파일은 연결할 수 없고, 모호·이름 다른 파일은 직접 고른 것만 연결합니다.</span>
          </div>
        </>
      )}
    </Card>
  );
}
