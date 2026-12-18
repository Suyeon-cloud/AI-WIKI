import { useCallback, useMemo, useState } from 'react';
import type { Material, Project } from '../types';
import { useStore } from '../store';
import { DriveError, browseFolder, downloadBlob, listFolderPdfs, type DriveEntry } from '../lib/drive';
import { DRIVE_MATCH_LABEL, driveMatchTargets, linkedDriveFileIds, matchDrivePdfs, planDriveLinks, titleSimilarity, type DriveLinkChoice, type DriveMatchRow, type DriveMatchStatus, type DrivePdfFile } from '../lib/drive-match';
import { driveViewUrl } from '../lib/pdf-view';
import { formatSize } from '../lib/utils';
import { useConnections } from './Sidebar';
import { useNav } from './ProjectDialog';
import { PdfViewer, type PdfLoader } from './PdfViewer';
import { Card, Empty } from './ui';

type Pick = { fileId: string; on: boolean };
const TAG: Record<DriveMatchStatus, string> = { exact: 'ok-tag', similar: 'chip', duplicate: 'warn-tag', none: 'muted small' };

/**
 * Drive PDF 자동 매칭 — 연구자가 고른 Drive 폴더의 PDF 이름을 라이브러리 제목과 짝지어 일괄 제시한다.
 * 파일 목록(이름·크기)만 읽고, 원문 보기를 누른 파일만 받아 뷰어로 보여 준다 (저장·재업로드 없음).
 * 승인한 짝만 열람용 Drive 연결 정보(drivePdf)를 저장한다. 원문 추출·분석 상태는 바꾸지 않는다.
 */
export function DriveMatchPanel({ project, materials }: { project: Project; materials: Material[] }) {
  const { state, dispatch, toast } = useStore();
  const conn = useConnections();
  const nav = useNav();
  const [path, setPath] = useState<{ id: string; name: string }[]>([]);
  const [folders, setFolders] = useState<DriveEntry[] | null>(null);
  const [deep, setDeep] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [files, setFiles] = useState<DrivePdfFile[] | null>(null);
  const [scanned, setScanned] = useState<string>('');
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [filter, setFilter] = useState<DriveMatchStatus | 'all'>('all');
  const [preview, setPreview] = useState<{ fileId: string; name: string } | null>(null);

  async function guard(label: string, fn: () => Promise<void>) {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof DriveError ? e.message : `Google Drive 오류: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  }
  const openFolder = (stack: { id: string; name: string }[]) =>
    guard('폴더 목록 불러오는 중…', async () => {
      setFolders((await browseFolder(stack[stack.length - 1].id)).filter((f) => f.isFolder));
      setPath(stack);
    });

  // 매칭은 자료 상태가 바뀌면(승인·연결 해제) 다시 계산 — 승인 전에는 자료를 바꾸지 않는다
  const targets = useMemo(() => driveMatchTargets(materials), [materials]);
  const linked = useMemo(() => linkedDriveFileIds(state.materials), [state.materials]);
  const result = useMemo(() => (files ? matchDrivePdfs(targets, files, linked) : null), [files, targets, linked]);
  const fileById = useMemo(() => new Map((files ?? []).map((f) => [f.id, f])), [files]);

  function scan() {
    const folder = path[path.length - 1];
    if (!folder) return;
    void guard('PDF 목록 읽는 중… (파일 내용은 받지 않음)', async () => {
      const list = await listFolderPdfs(folder.id, { depth: deep ? 3 : 0, max: 1000 });
      const fs: DrivePdfFile[] = list.map((f) => ({ id: f.id, name: f.name, size: f.size ? Number(f.size) : undefined, modifiedTime: f.modifiedTime, folderPath: f.folderPath }));
      setFiles(fs);
      setScanned(path.map((p) => p.name).join(' / '));
      // 처음 선택: 정확 일치만 체크, 유사는 제안만 (원문 확인 후 연구자가 체크)
      const r = matchDrivePdfs(driveMatchTargets(materials), fs, linkedDriveFileIds(state.materials));
      setPicks(Object.fromEntries(r.rows.filter((x) => x.proposed).map((x) => [x.materialId, { fileId: x.proposed!, on: x.status === 'exact' }])));
      setFilter('all');
      toast(`PDF ${fs.length}개를 찾았습니다${fs.length >= 1000 ? ' (최대 1,000개까지만)' : ''}. 짝을 확인하고 승인하세요.`, 'info');
    });
  }

  const loadPreview = useCallback<PdfLoader>(async () => {
    if (!preview) throw new Error('파일이 없습니다.');
    try {
      return { blob: await downloadBlob(preview.fileId), source: 'Google Drive (확인용 — 저장하지 않음)' };
    } catch (e) {
      throw new Error(e instanceof DriveError && e.kind === 'auth' ? 'Google Drive 권한이 만료되었습니다. 연구 설정에서 다시 연결하세요.' : e instanceof Error ? e.message : String(e));
    }
  }, [preview]);

  const chosen = Object.entries(picks).filter(([, p]) => p.on && p.fileId);
  const chosenCount = new Map<string, number>();
  chosen.forEach(([, p]) => chosenCount.set(p.fileId, (chosenCount.get(p.fileId) ?? 0) + 1));

  function approve() {
    if (!result) return;
    const rowById = new Map(result.rows.map((r) => [r.materialId, r]));
    const choices: DriveLinkChoice[] = chosen.map(([materialId, p]) => {
      const r = rowById.get(materialId);
      const match = r?.proposed === p.fileId && (r.status === 'exact' || r.status === 'similar') ? r.status : 'manual';
      return { materialId, fileId: p.fileId, match };
    });
    if (!choices.length) return;
    if (!window.confirm(`선택한 ${choices.length}건에 Drive PDF를 연결합니다.\n열람용 연결 정보만 저장하며, 원문 텍스트·추출·분석·서지는 바꾸지 않습니다. 연결은 원문 패널에서 해제할 수 있습니다. 계속할까요?`)) return;
    const plan = planDriveLinks(choices, state.materials, files ?? []);
    for (const p of plan.patches) dispatch({ type: 'update', id: p.id, patch: { drivePdf: p.drivePdf } });
    if (plan.patches.length) dispatch({ type: 'log', event: { projectId: project.id, kind: '연동', text: `Drive PDF ${plan.patches.length}건을 자료에 연결했습니다 (제목 매칭, 연구자 승인).` } });
    setPicks((x) => Object.fromEntries(Object.entries(x).filter(([id]) => !plan.patches.some((p) => p.id === id))));
    toast(`${plan.patches.length}건 연결했습니다.${plan.rejected.length ? ` ${plan.rejected.length}건은 연결하지 않았습니다: ${plan.rejected.map((r) => r.reason).join(', ')}` : ''}`, plan.rejected.length ? 'info' : 'success');
  }

  if (!conn.drive)
    return (
      <Card title="Drive PDF 자동 매칭">
        <p className="muted small">Google Drive에 있는 PDF를 이름으로 라이브러리 자료와 짝지어, 승인한 것만 원문 열람에 연결합니다. 먼저 Google Drive를 연결하세요.</p>
        <button className="btn btn-sm" onClick={nav.openSettings}>⚙ 설정에서 Google 계정 연결</button>
      </Card>
    );

  const counts = result ? (Object.keys(DRIVE_MATCH_LABEL) as DriveMatchStatus[]).map((k) => [k, result.rows.filter((r) => r.status === k).length] as const) : [];
  const rows = result ? result.rows.filter((r) => filter === 'all' || r.status === filter) : [];
  const usedByOther = (row: DriveMatchRow, fileId: string) => chosen.some(([id, p]) => id !== row.materialId && p.fileId === fileId);

  return (
    <Card title="Drive PDF 자동 매칭" extra={<span className="muted small">대상 {targets.length}건 · Drive 원본이 이미 연결된 자료 제외</span>}>
      <p className="muted small">
        고른 Drive 폴더의 PDF <b>이름</b>을 자료 제목과 비교합니다 (공백·문장부호·확장자 무시). 파일 내용은 받지 않으며, ‘원문 보기’를 누른 파일만 확인용으로 엽니다.
        승인한 짝만 열람용 Drive 연결 정보를 저장하고, 원문 추출·분석 상태는 그대로 둡니다. 공유 설정은 바꾸지 않습니다.
      </p>

      <div className="drive-match-folder">
        <div className="small">
          <b>폴더</b>{' '}
          {path.length ? path.map((p, i) => (
            <span key={p.id}>{i > 0 && ' / '}<button className="link small" onClick={() => void openFolder(path.slice(0, i + 1))} disabled={!!busy}>{p.name}</button></span>
          )) : <span className="muted">선택 전</span>}
        </div>
        <div className="btn-group">
          <button className="btn btn-sm" onClick={() => void openFolder([{ id: 'root', name: '내 드라이브' }])} disabled={!!busy}>내 드라이브</button>
          {project.driveFolderId && <button className="btn btn-sm" onClick={() => void openFolder([{ id: 'root', name: '내 드라이브' }, { id: project.driveFolderId!, name: `AI WIKI/${project.name}` }])} disabled={!!busy}>프로젝트 폴더</button>}
          <label className="small"><input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} /> 하위 폴더 포함 (3단계까지)</label>
          <button className="btn btn-sm btn-primary" onClick={scan} disabled={!!busy || !path.length}>이 폴더에서 PDF 찾기</button>
          {busy && <span className="muted small">{busy}</span>}
        </div>
        {folders && (
          folders.length ? (
            <div className="drive-match-subfolders">
              {folders.map((f) => <button key={f.id} className="chip" onClick={() => void openFolder([...path, { id: f.id, name: f.name }])} disabled={!!busy}>📁 {f.name}</button>)}
            </div>
          ) : <p className="muted small">하위 폴더 없음</p>
        )}
      </div>

      {result && (
        <>
          <div className="filters">
            <span className="small">‘{scanned}’ PDF {files!.length}개 · 매칭 안 된 파일 {result.unusedFiles.length}개{result.alreadyLinked.length ? ` · 이미 다른 자료에 연결된 파일 ${result.alreadyLinked.length}개(제외)` : ''}</span>
            <div className="btn-group">
              <button className={`chip ${filter === 'all' ? 'chip-strong' : ''}`} onClick={() => setFilter('all')}>전체 {result.rows.length}</button>
              {counts.map(([k, n]) => <button key={k} className={`chip ${filter === k ? 'chip-strong' : ''}`} onClick={() => setFilter(k)}>{DRIVE_MATCH_LABEL[k]} {n}</button>)}
            </div>
          </div>
          {rows.length === 0 ? (
            <Empty>해당하는 자료가 없습니다.</Empty>
          ) : (
            <div className="table-scroll">
              <table className="table compact">
                <thead>
                  <tr><th>승인</th><th>자료 제목</th><th>매칭</th><th>Drive PDF</th><th></th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const p = picks[r.materialId];
                    const options = r.candidates.length ? r.candidates.map((c) => c.fileId) : result.unusedFiles.slice().sort((a, b) => titleSimilarity(r.title, fileById.get(b)!.name) - titleSimilarity(r.title, fileById.get(a)!.name));
                    const f = p?.fileId ? fileById.get(p.fileId) : undefined;
                    const clash = !!p?.on && !!p.fileId && (chosenCount.get(p.fileId) ?? 0) > 1;
                    return (
                      <tr key={r.materialId}>
                        <td><input type="checkbox" checked={!!p?.on} disabled={!p?.fileId} onChange={(e) => setPicks({ ...picks, [r.materialId]: { fileId: p!.fileId, on: e.target.checked } })} aria-label="이 짝 승인" /></td>
                        <td>{r.title}</td>
                        <td>
                          <span className={TAG[r.status]}>{DRIVE_MATCH_LABEL[r.status]}</span>
                          <div className="muted small">{r.reasons.join(' · ')}</div>
                        </td>
                        <td>
                          <select value={p?.fileId ?? ''} onChange={(e) => setPicks({ ...picks, [r.materialId]: { fileId: e.target.value, on: false } })} style={{ maxWidth: 340 }}>
                            <option value="">— 연결 안 함 —</option>
                            {options.map((id) => {
                              const x = fileById.get(id)!;
                              return <option key={id} value={id} disabled={usedByOther(r, id)}>{x.folderPath ? `${x.folderPath}/` : ''}{x.name}{x.size ? ` (${formatSize(x.size)})` : ''}{usedByOther(r, id) ? ' — 다른 자료에 선택됨' : ''}</option>;
                            })}
                          </select>
                          {clash && <div className="warn-tag">같은 파일을 여러 자료에 골랐습니다</div>}
                          {r.status === 'none' && !r.candidates.length && <div className="muted small">남은 파일에서 직접 고를 수 있습니다</div>}
                        </td>
                        <td className="nowrap">
                          {f && <button className="link small" onClick={() => setPreview({ fileId: f.id, name: f.name })}>원문 보기</button>}{' '}
                          {f && <a className="link small" href={driveViewUrl(f.id)} target="_blank" rel="noopener noreferrer">Drive ↗</a>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="actions">
            <button className="btn btn-primary btn-sm" onClick={approve} disabled={!chosen.length || [...chosenCount.values()].some((n) => n > 1)}>선택한 {chosen.length}건 승인·연결</button>
            <span className="muted small">정확 일치만 미리 체크했습니다. 유사·중복·직접 선택은 원문을 확인한 뒤 체크하세요.</span>
          </div>
        </>
      )}
      {preview && <PdfViewer title={`${preview.name} (연결 전 확인)`} load={loadPreview} onClose={() => setPreview(null)} />}
    </Card>
  );
}
