/**
 * 예전 대시보드의 고유 기능을 나눈 패널 (화면 구성만 바꾸고 동작은 그대로).
 * - ProjectListPanel: 프로젝트 목록·전환·상태·폴더·정보 수정·삭제 → 연구 설정
 * - ActivityPanel: 프로젝트 활동 이력 → 연구 설정
 * - MaterialStatsPanel: 자료 현황·핵심 키워드·자료 분포 → 자료 라이브러리 영역
 */
import { useState } from 'react';
import { PROJECT_STATUSES, hasMyView, type Project } from '../types';
import { useStore, useProject } from '../store';
import { SOURCE_TYPES, formatDate } from '../lib/utils';
import { createProjectFolders, driveReady, obsidianReady } from '../lib/sync';
import { Card, Empty, SourceTag, StatusBadge } from './ui';
import { useNav } from './ProjectDialog';
import { eventLabel } from '../lib/project-history';

/** 활동 이력 종류 → 배지 색 */
const EV_TONE: Record<string, string> = { 생성: 'create', 저장: 'save', 수정: 'edit', 자료: 'data', 분석: 'ai', 집필: 'ai', 내보내기: 'out', 연동: 'out' };

const time = (iso: string) => {
  const d = new Date(iso);
  return `${formatDate(iso)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function FolderState({ p }: { p: Project }) {
  return (
    <span className="folder-state">
      <span className={p.obsidianCreatedAt ? 'on' : ''} title={p.obsidianPath ? `Obsidian: ${p.obsidianPath}` : 'Obsidian 폴더 없음'}>
        O
      </span>
      <span className={p.driveCreatedAt ? 'on' : ''} title={p.driveFolderId ? 'Google Drive 폴더 있음' : 'Drive 폴더 없음'}>
        D
      </span>
    </span>
  );
}

/** 현재 프로젝트의 Obsidian·Drive 폴더 만들기 (예전 대시보드 버튼과 같은 동작) */
export function FolderButton({ p }: { p: Project }) {
  const { dispatch, toast } = useStore();
  const [busy, setBusy] = useState(false);
  async function makeFolders() {
    if (!driveReady() && !obsidianReady()) return toast('먼저 오른쪽 위 ⚙ 설정에서 Obsidian 폴더 또는 Google Drive를 연결하세요.', 'info');
    setBusy(true);
    try {
      const r = await createProjectFolders(p);
      if (Object.keys(r.patch).length) dispatch({ type: 'updateProject', id: p.id, patch: r.patch });
      if (r.done.length) {
        dispatch({ type: 'log', event: { projectId: p.id, kind: '연동', text: `폴더 생성 — ${r.done.join(' / ')}` } });
        toast(`폴더를 만들었습니다: ${r.done.join(', ')}`);
      }
      r.errors.forEach((e) => toast(e, 'error'));
      if (r.skipped.length && !r.done.length) toast(`연결되지 않아 건너뜀: ${r.skipped.join(', ')}`, 'info');
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="folder-button">
      <FolderState p={p} />
      <button className="btn btn-sm" onClick={makeFolders} disabled={busy}>
        {busy ? '폴더 만드는 중…' : p.obsidianCreatedAt && p.driveCreatedAt ? '폴더 다시 확인' : 'Obsidian·Drive 폴더 만들기'}
      </button>
    </span>
  );
}

export function ProjectListPanel() {
  const { state, dispatch, toast } = useStore();
  const { project } = useProject();
  const nav = useNav();

  const projectRows = state.projects.map((p) => {
    const pm = state.materials.filter((m) => m.projectId === p.id);
    const po = state.aiOutputs.filter((o) => o.projectId === p.id);
    const last = [p.updatedAt, ...pm.map((m) => m.updatedAt ?? m.createdAt), ...po.map((o) => o.createdAt)].sort().pop() ?? p.createdAt;
    return { p, materials: pm.length, outputs: po.length, last };
  });

  return (
    <div id="projects-section">
      <Card
        title="프로젝트 목록"
        extra={
          <>
            <span className="muted small">행을 누르면 그 프로젝트로 전환 · O = Obsidian 폴더, D = Drive 폴더</span>
            <button className="btn btn-sm btn-primary" onClick={nav.newProject}>＋ 새 프로젝트</button>
          </>
        }
      >
        {projectRows.length === 0 ? (
          <Empty>프로젝트가 없습니다. ＋ 새 프로젝트로 시작하세요.</Empty>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>프로젝트</th>
                  <th>상태</th>
                  <th>자료</th>
                  <th>AI 결과물</th>
                  <th>폴더</th>
                  <th>생성일</th>
                  <th>최근 활동</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {projectRows.map(({ p, materials, outputs, last }) => (
                  <tr key={p.id} className={`clickable ${p.id === project?.id ? 'selected' : ''}`} onClick={() => dispatch({ type: 'selectProject', id: p.id })}>
                    <td className="cell-title">
                      {p.name}
                      <div className="muted small">{p.topic !== p.name ? p.topic : p.keywords.slice(0, 4).join(', ')}</div>
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <select
                        className="inline-select"
                        value={p.status}
                        onChange={(e) => {
                          dispatch({ type: 'updateProject', id: p.id, patch: { status: e.target.value as Project['status'] } });
                          dispatch({ type: 'log', event: { projectId: p.id, kind: '수정', text: `상태를 '${e.target.value}'(으)로 변경했습니다.` } });
                        }}
                      >
                        {PROJECT_STATUSES.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </select>
                    </td>
                    <td>{materials}</td>
                    <td>{outputs}</td>
                    <td>
                      <FolderState p={p} />
                    </td>
                    <td className="muted nowrap">{formatDate(p.createdAt)}</td>
                    <td className="muted nowrap">{formatDate(last)}</td>
                    <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                      <button className="link small" onClick={() => nav.editProject(p)}>
                        정보 수정
                      </button>
                      <button
                        className="btn btn-sm btn-danger-ghost"
                        style={{ marginLeft: 'var(--space-8)' }}
                        onClick={() => {
                          const ok = window.confirm(
                            `'${p.name}' 프로젝트를 삭제하시겠습니까?\nAI WIKI에 저장된 해당 프로젝트의 자료, AI 결과물 및 프로젝트 기록이 삭제됩니다.\nObsidian 및 Google Drive의 원본 파일과 폴더는 삭제되지 않습니다.`,
                          );
                          if (!ok) return;
                          dispatch({ type: 'removeProject', id: p.id });
                          toast(`'${p.name}' 프로젝트를 삭제했습니다. Obsidian·Google Drive의 파일은 그대로입니다.`);
                        }}
                      >
                        삭제
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

export function ActivityPanel() {
  const { state } = useStore();
  const { project } = useProject();
  if (!project) return null;
  const events = state.events.filter((e) => e.projectId === project.id).slice(0, 12);
  return (
    <Card title="프로젝트 활동 이력" extra={<StatusBadge s="local">자동 기록</StatusBadge>}>
      {events.length === 0 ? (
        <Empty>아직 기록이 없습니다.</Empty>
      ) : (
        <ul className="timeline-list">
          {events.map((e) => (
            <li key={e.id} className="ev-item">
              <div className="ev-head">
                <span className={`ev ev-${EV_TONE[e.kind] ?? 'etc'}`}>{e.kind}</span>
                <time className="ev-time" dateTime={e.at}>{time(e.at)}</time>
              </div>
              <p className="ev-text">{eventLabel(e)}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** 현재 프로젝트 자료 현황 (접어 두는 요약: 처음에는 닫혀 있어 라이브러리 화면을 복잡하게 하지 않는다) */
export function MaterialStatsPanel() {
  const { project, materials: ms, outputs } = useProject();
  if (!project || !ms.length) return null;
  const bySource = SOURCE_TYPES.map((t) => ({ t, n: ms.filter((m) => m.sourceType === t).length })).filter((x) => x.n > 0);
  const maxSource = Math.max(1, ...bySource.map((x) => x.n));
  const byRel = [5, 4, 3, 2, 1].map((r) => ({ r, n: ms.filter((m) => m.relevance === r).length }));
  const maxRel = Math.max(1, ...byRel.map((x) => x.n));
  const viewDone = ms.filter(hasMyView).length;
  const bibDone = ms.filter((m) => m.bibStatus === '서지정보 입력됨').length;
  const freq = new Map<string, number>();
  ms.forEach((m) => m.keywords.forEach((k) => freq.set(k, (freq.get(k) ?? 0) + 1)));
  const topKw = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);

  return (
    <details className="stats-panel">
      <summary>
        <b>자료 현황 · 핵심 키워드 · 자료 분포</b>
        <span className="muted small">
          {project.name} · 자료 {ms.length}건 · 관점 작성 {viewDone}/{ms.length} · 서지 완성 {bibDone}/{ms.length}
        </span>
      </summary>
      <div className="stats">
        <div className="stat">
          <span>연구자료</span>
          <b>{ms.length}</b>
          <small>논문 PDF {ms.filter((m) => m.importedFrom === 'PDF' || m.importedFrom === 'KCI PDF').length}건 · KCI 검색 {ms.filter((m) => m.importedFrom === 'KCI Open API').length}건</small>
        </div>
        <div className="stat">
          <span>관련도 4~5등급</span>
          <b>{ms.filter((m) => m.relevance >= 4).length}</b>
          <small>논문 핵심 자료 후보</small>
        </div>
        <div className="stat">
          <span>나의 관점 작성</span>
          <b>
            {viewDone} / {ms.length}
          </b>
          <small className={ms.length - viewDone ? 'view-missing' : ''}>작성 필요 {ms.length - viewDone}</small>
        </div>
        <div className="stat">
          <span>서지사항 완성</span>
          <b>
            {bibDone} / {ms.length}
          </b>
          <small>참고문헌 선택 {ms.filter((m) => m.citationIncluded).length}건</small>
        </div>
        <div className="stat">
          <span>AI 결과물</span>
          <b>{outputs.length}</b>
          <small>
            분석 {outputs.filter((o) => o.kind.includes('분석')).length} · 집필 {outputs.filter((o) => !o.kind.includes('분석')).length}
          </small>
        </div>
      </div>
      <div className="grid-2-1">
        <Card title="핵심 키워드" extra={<span className="muted small">자료 키워드 빈도</span>}>
          {topKw.length ? (
            <div className="kw-cloud">
              {topKw.map(([k, n]) => (
                <span key={k} className="chip" style={{ fontSize: `${12 + Math.min(n, 4) * 1.5}px` }}>
                  {k} <small>{n}</small>
                </span>
              ))}
            </div>
          ) : (
            <Empty>자료에 키워드가 없습니다.</Empty>
          )}
        </Card>
        <Card title="자료 분포">
          <div className="hbars">
            {bySource.map(({ t, n }) => (
              <div key={t} className="hbar">
                <span className="hbar-label">
                  <SourceTag type={t} />
                </span>
                <span className="hbar-track">
                  <span className="hbar-fill" style={{ width: `${(n / maxSource) * 100}%` }} />
                </span>
                <span className="hbar-num">{n}</span>
              </div>
            ))}
          </div>
          <div className="vbars" style={{ marginTop: 'var(--space-16)' }}>
            {byRel.map(({ r, n }) => (
              <div key={r} className="vbar">
                <span className="vbar-num">{n}</span>
                <span className="vbar-col">
                  <span className={`vbar-fill rel-${r}`} style={{ height: `${(n / maxRel) * 100}%` }} />
                </span>
                <span className="vbar-label">관련도 {r}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </details>
  );
}
