import { useEffect, useMemo, useRef, useState } from 'react';
import type { Material, Project } from '../types';
import { useStore } from '../store';
import { authUser } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { readPdf } from '../lib/pdf';
import { buildFullText, fullTextMeta } from '../lib/fulltext';
import { loadPdfChecked, saveFullText, savePdf } from '../lib/fulltext-store';
import { PROJECT_SUBFOLDERS, folderName } from '../lib/projects';
import { safeFileName } from '../lib/utils';
import { manualDriveUploader, oaDriveUploader, sha256 } from '../lib/pdf-drive';
import { checkOaPdfs, manualLinks, requestOaPdf, requestOaPdfTarget } from '../lib/oa-pdf';
import { requestOaSearch } from '../lib/oa-search';
import { PDF_STATUS_LABEL, materialDoi } from '../lib/pdf-source';
import { acquireState, acquireSummary, filterAcquire, pdfDriveState, planAcquire, runAcquire, type AcquireFilter } from '../lib/pdf-acquire';
import { finalSelectedIds } from '../lib/triage';
import { useConnections } from './Sidebar';
import { useNav } from './ProjectDialog';
import { PdfReattach } from './PdfReattach';
import { Card, Empty, Modal, StatusBadge } from './ui';

const MAX_PAGES = 1000;
const SAVE_STOP = '서버 저장에 실패해 원문 확보를 멈췄습니다. 받은 결과는 화면에 남아 있으며, 위쪽 저장 안내에서 다시 시도해 저장되면 이어서 실행할 수 있습니다.';
const STOP_COST = '중단하면 진행 중인 자료 한 건까지만 처리하고 멈춥니다. 저장된 결과는 유지되고 다음 실행 때 남은 자료만 처리합니다.';

interface RunState {
  running: boolean;
  done: number;
  total: number;
  message?: string;
  tone?: 'info' | 'error' | 'success';
}

/**
 * AI 분석 › PDF 원문 확보: 공개(OA) 원문을 DOI로 찾아 검증한 뒤, 기존 원문 등록 흐름(readPdf·buildFullText·saveFullText·savePdf)으로 등록하고
 * Google Drive 프로젝트 '자료' 폴더에 새 파일로 올린다. 기존 원문·Drive 파일은 덮어쓰지 않는다.
 */
export function PdfAcquirePanel({ project, materials, picked }: { project: Project; materials: Material[]; picked: Set<string> }) {
  const { state, dispatch, toast, saveBlocked } = useStore();
  const conn = useConnections();
  const nav = useNav();
  const finals = useMemo(() => new Set(finalSelectedIds(materials)), [materials]);
  const [scope, setScope] = useState<'final' | 'all' | 'picked'>(finals.size ? 'final' : 'all');
  const [filter, setFilter] = useState<AcquireFilter>('전체');
  const [confirm, setConfirm] = useState(false);
  const [run, setRun] = useState<RunState>({ running: false, done: 0, total: 0 });
  const ctrl = useRef<AbortController | null>(null);
  const latest = useRef(state.materials);
  latest.current = state.materials;
  const blockedRef = useRef(saveBlocked);
  blockedRef.current = saveBlocked;
  useEffect(() => () => ctrl.current?.abort(), []);

  const targets = useMemo(() => (scope === 'final' ? materials.filter((m) => finals.has(m.id)) : scope === 'picked' ? materials.filter((m) => picked.has(m.id)) : materials), [scope, materials, finals, picked]);
  const plan = useMemo(() => planAcquire(targets, { driveOn: conn.drive }), [targets, conn.drive]);
  const sum = useMemo(() => acquireSummary(targets), [targets]);
  const list = useMemo(() => filterAcquire(targets, filter), [targets, filter]);
  const work = plan.todo.length + plan.duplicate.length + plan.driveRetry.length + plan.titleTodo.length;
  const searches = plan.titleTodo.filter((t) => !t.reuse).length;

  async function start() {
    setConfirm(false);
    const userId = authUser()?.id;
    const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : undefined;
    if (!userId || !token) return toast('로그인이 필요합니다. 다시 로그인한 뒤 실행하세요.', 'error');
    const c = new AbortController();
    ctrl.current = c;
    const total = plan.todo.length + plan.driveRetry.length;
    setRun({ running: true, done: 0, total });
    const res = await runAcquire(plan, {
      signal: c.signal,
      blocked: () => blockedRef.current,
      get: (id) => latest.current.find((m) => m.id === id),
      update: (id, patch) => dispatch({ type: 'update', id, patch }),
      check: (p) =>
        checkOaPdfs(latest.current, p, {
          request: (doi, signal) => requestOaPdf(doi, { token, signal }),
          readPages: async (b) => (await readPdf(b, 3)).pages,
          sha256,
          signal: c.signal,
        }),
      extract: async (m, pdf) => {
        const text = await readPdf(pdf, MAX_PAGES);
        if (text.pages.join('').replace(/\s/g, '').length < 500) throw new Error('추출된 글자가 거의 없습니다 (스캔 이미지 PDF일 수 있음)');
        const expectHangul = /[가-힣]/.test(`${m.title} ${m.abstract ?? ''}`);
        const doc = buildFullText(m.id, `${safeFileName(m.title).slice(0, 80) || m.id}.pdf`, text.pages, text.numPages, new Date(), { expectHangul });
        const r = await saveFullText(userId, doc);
        return fullTextMeta(doc, r.cloud);
      },
      // DOI 없는 자료: 제목(+연도) 검색 → 명확히 1건이면 그 작업으로 받기
      search: (q) => requestOaSearch(q, { token, signal: c.signal }),
      checkTarget: (m, target) =>
        checkOaPdfs([m], { todo: [{ id: m.id, doi: target.doi ?? '' }], duplicate: [] }, {
          request: (_doi, signal) => requestOaPdfTarget(target.doi ? { doi: target.doi } : { openalexId: target.openalexId }, { token, signal }),
          readPages: async (b) => (await readPdf(b, 3)).pages,
          sha256,
          signal: c.signal,
        }),
      // 다른 기기에서 Drive 업로드를 재개할 때: 같은 공개 원문을 다시 받아 해시가 같을 때만 올림
      refetch: async (m) => {
        const s = m.pdfSource;
        if (!s?.doi && !s?.openalexId) return undefined;
        const r = await requestOaPdfTarget(s.doi ? { doi: s.doi } : { openalexId: s.openalexId! }, { token, signal: c.signal });
        return r.kind === 'pdf' ? r.blob : undefined;
      },
      sha256,
      saveLocal: (id, pdf) => savePdf(userId, id, pdf).then(() => undefined),
      loadLocal: (id) => loadPdfChecked(userId, id), // 원본 없음(undefined)과 읽기 오류(throw)를 구분
      drive: conn.drive ? oaDriveUploader(project) : undefined,
      // 직접 등록한 원문 PDF (같은 자료 ID·같은 해시일 때만 기존 파일 재사용)
      manualDrive: conn.drive ? manualDriveUploader(project) : undefined,
      onProgress: (done, t) => setRun({ running: true, done, total: t }),
    });
    ctrl.current = null;
    const head = `원문 등록 ${res.saved}건 · Drive 업로드 ${res.uploaded}건${res.searched ? ` · 제목 검색 ${res.searched}건` : ''}${res.failed ? ` · 실패 ${res.failed}건 (실패한 단계만 다시 시도 가능)` : ''}`;
    setRun((r) => ({
      running: false,
      done: r.done,
      total: r.total,
      message: res.completed
        ? `원문 확보를 마쳤습니다: ${head}.`
        : res.reason === 'save_failed'
          ? SAVE_STOP
          : res.reason === 'budget'
            ? `${res.message} 지금까지 결과는 저장했습니다 (${head}). 한도가 풀린 뒤 다시 실행하면 남은 자료만 처리합니다.`
            : `중단했습니다: ${head}. 다시 실행하면 남은 자료만 처리합니다.`,
      tone: res.completed ? (res.failed ? 'info' : 'success') : res.reason === 'save_failed' || res.reason === 'budget' ? 'error' : 'info',
    }));
    dispatch({ type: 'log', event: { projectId: project.id, kind: '자료', text: `PDF 원문 확보: ${head}${res.completed ? '' : ' (중간에 멈춤)'}` } });
  }

  const openInLibrary = (m: Material) => {
    dispatch({ type: 'select', id: m.id });
    nav.go('library');
  };

  return (
    <>
      <Card title="PDF 원문 확보" extra={<StatusBadge s="real">OpenAlex 공개 원문 · 로그인·유료 접근 우회 없음</StatusBadge>}>
        <p className="muted small">
          DOI로 OpenAlex에서 공개(OA) 원문을 찾아 받은 뒤, PDF의 DOI·제목(필요하면 저자·연도)이 자료와 맞을 때만 원문으로 등록합니다. 이미 원문이 있는 자료와 Drive의 기존 파일은 바꾸지 않으며, 같은 DOI는 한 번만 받습니다.
        </p>
        <div className="triage-scope">
          <label className="radio"><input type="radio" checked={scope === 'final'} onChange={() => setScope('final')} disabled={run.running} /> 최종 선택 자료 ({finals.size}건)</label>
          <label className="radio"><input type="radio" checked={scope === 'picked'} onChange={() => setScope('picked')} disabled={run.running} /> 전체 분석 대상 ({materials.filter((m) => picked.has(m.id)).length}건)</label>
          <label className="radio"><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} disabled={run.running} /> 프로젝트 전체 ({materials.length}건)</label>
        </div>
        <div className="triage-summary">
          {([
            ['전체', sum.total],
            ['확보 완료', sum.secured],
            ['자동 탐색 가능', sum.auto],
            ['직접 등록 필요', sum.manual],
            ['오류', sum.errors],
            ['Drive 미업로드', sum.driveMissing],
          ] as [AcquireFilter, number][]).map(([k, n]) => (
            <button key={k} className={`stat-chip ${filter === k ? 'active' : ''}`} onClick={() => setFilter(k)}>
              {k} <b>{n}</b>
            </button>
          ))}
          <span className="stat-chip">확보율 <b>{Math.round(sum.rate * 100)}%</b></span>
        </div>
        {!conn.drive && (
          <p className="notice small">
            Google Drive가 연결되지 않아 원문은 앱에만 저장되고 Drive 업로드는 건너뜁니다. 연결한 뒤 다시 실행하면 업로드만 이어서 합니다.{' '}
            <button className="link small" onClick={nav.openSettings}>⚙ Drive 연결</button>
          </p>
        )}
        <div className="actions">
          {run.running ? (
            <>
              <button className="btn" onClick={() => ctrl.current?.abort()}>중단</button>
              <span className="small">처리 중… {run.done}/{run.total}건</span>
              <span className="muted small">{STOP_COST}</span>
            </>
          ) : (
            <button className="btn btn-primary" disabled={!work} onClick={() => setConfirm(true)}>
              {sum.secured || sum.errors ? `원문 확보 실행 · 이어서 (${work}건)` : `원문 확보 실행 (${work}건)`}
            </button>
          )}
        </div>
        {(run.running || run.total > 0) && (
          <div className="progress">
            <span style={{ width: `${run.total ? (run.done / run.total) * 100 : 100}%` }} />
          </div>
        )}
        {run.message && <p className={run.tone === 'error' ? 'warn-note small' : 'notice'}>{run.message}</p>}
      </Card>

      <Card title="자료별 원문 상태" extra={<span className="muted small">{list.length}건 표시</span>}>
        {list.length === 0 ? (
          <Empty>조건에 맞는 자료가 없습니다.</Empty>
        ) : (
          <div className="table-scroll">
            <table className="table compact triage-table">
              <thead>
                <tr><th>자료</th><th>상태</th><th>출처 · 라이선스</th><th>원문 · 직접 등록</th></tr>
              </thead>
              <tbody>
                {list.map((m) => {
                  const s = m.pdfSource;
                  const st = acquireState(m, plan);
                  const doi = materialDoi(m);
                  return (
                    <tr key={m.id}>
                      <td className="cell-title">
                        {m.title}
                        <div className="muted small">{doi ? `DOI ${doi}` : s?.lookup === 'title' && (s.doi || s.openalexId) ? `DOI 없음 — 제목 검색으로 찾음: ${s.doi ? `DOI ${s.doi}` : `OpenAlex ${s.openalexId}`} (서지정보는 그대로)` : 'DOI 없음 — 제목·저자·연도로 검색'}</div>
                      </td>
                      <td className="small">
                        <span className={st === '확보 완료' ? 'ok-tag' : st === '자동 탐색 가능' ? 'chip' : 'warn-tag'}>{st}</span>
                        {s && <div>{PDF_STATUS_LABEL[s.status]}{s.match === 'review' ? ' · 확인 필요' : ''}</div>}
                        {s?.extractOk === false && <div className="warn-tag">추출 실패</div>}
                        {(() => {
                          // 지금 원문의 Drive 상태: 직접 등록은 원문 기록, 공개 원문은 확보 기록 (서로 섞지 않음)
                          const d = pdfDriveState(m);
                          return (
                            <>
                              {d && (d.fileId ? <div className="ok-tag">Drive 저장됨</div> : <div className="warn-tag">Drive 미업로드</div>)}
                              {d?.manual && <div className="muted">직접 등록한 원문{d.message ? ` · ${d.message}` : ''}</div>}
                              {(s?.message || s?.extractMessage || (!d?.manual && s?.driveMessage)) && <div className="muted">{[s?.message, s?.extractMessage, d?.manual ? '' : s?.driveMessage].filter(Boolean).join(' · ')}</div>}
                            </>
                          );
                        })()}
                        {s?.lookup === 'title' && s.searchResult !== 'clear' && !!s.candidates?.length && (
                          <details>
                            <summary>확인할 후보 {s.candidates.length}건</summary>
                            <ul className="cand-list">
                              {s.candidates.map((c) => (
                                <li key={c.openalexId}>
                                  {c.title}
                                  {c.year ? ` (${c.year})` : ''} {c.doi ? <a href={`https://doi.org/${c.doi}`} target="_blank" rel="noopener noreferrer">DOI</a> : <a href={`https://openalex.org/${c.openalexId}`} target="_blank" rel="noopener noreferrer">OpenAlex</a>}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </td>
                      <td className="small">
                        {s?.provider === 'openalex' ? 'OpenAlex' : '-'}
                        {s?.license && <div>라이선스 {s.license}</div>}
                        {s?.oaStatus && <div className="muted">공개 유형 {s.oaStatus}</div>}
                      </td>
                      <td className="small">
                        {s?.pdfUrl && <div><a href={s.pdfUrl} target="_blank" rel="noopener noreferrer">원문 PDF</a></div>}
                        {!m.fulltext &&
                          manualLinks(m, s).map((u) => (
                            <div key={u}><a href={u} target="_blank" rel="noopener noreferrer">{u.includes('doi.org') ? 'DOI 페이지' : s?.landingUrl === u ? '논문 소개 페이지' : '자료 주소'}</a></div>
                          ))}
                        {!m.fulltext && <button className="link small" onClick={() => openInLibrary(m)}>라이브러리에서 직접 등록</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {confirm && (
        <Modal
          title="PDF 원문 확보 실행 확인"
          onClose={() => setConfirm(false)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirm(false)}>취소</button>
              <button className="btn btn-primary" onClick={() => void start()}>실행</button>
            </>
          }
        >
          <ul className="small cost-notes">
            <li>공개 원문 탐색 {plan.todo.length}건 (같은 DOI 자료 {plan.duplicate.length}건은 함께 처리) · Drive 업로드만 다시 {plan.driveRetry.length}건</li>
            <li>건너뜀: 원문 보유 {plan.hasFulltext.length - plan.driveRetry.length}건 · DOI 없음 {plan.noDoi.length}건 · 확인 완료(미확인·접근 제한·불일치) {plan.checked.length}건</li>
            <li>{conn.drive ? `Google Drive '${folderName(project)}/${PROJECT_SUBFOLDERS.materials}' 폴더에 새 파일로 올립니다 (같은 자료·같은 파일은 다시 올리지 않음).` : 'Google Drive 미연결 — 원문만 앱에 저장합니다.'}</li>
            {conn.drive && (() => {
              const manual = plan.driveRetry.filter((id) => { const m = targets.find((x) => x.id === id); return m && pdfDriveState(m)?.manual; }).length;
              return manual ? <li>그중 직접 등록한 원문 {manual}건: 다시 등록·추출하지 않고 이 기기(브라우저)에 보관된 원본 PDF로만 올립니다. 이 기기에 원본이 없는 자료는 안내만 남기고 건너뜁니다.</li> : null;
            })()}
            <li>DOI 없는 자료 제목 검색 {plan.titleTodo.length}건 (새 검색 {searches}건 · 이전 결과 재사용 {plan.titleTodo.length - searches}건). 저자·발행연도까지 맞는 후보가 하나일 때만 받고, 여러 건·정보 부족·불일치는 연구자 확인으로 남깁니다. 찾은 DOI는 서지정보에 넣지 않고 따로 기록합니다.</li>
            <li>AI를 부르지 않습니다. OpenAlex 단건 조회는 무료, 제목 검색은 키 없는 무료 일일 예산(하루 약 100건, UTC 자정 초기화) 안에서만 하고 한도를 넘으면 멈춥니다. 공개 위치에서만 받습니다.</li>
            <li className="muted">{STOP_COST}</li>
          </ul>
        </Modal>
      )}
      {/* 이 기기에 원본이 없는 직접 등록 원문: PC의 같은 PDF를 골라 다시 연결 (다시 등록·추출 없음) */}
      <PdfReattach project={project} materials={materials} />
    </>
  );
}
