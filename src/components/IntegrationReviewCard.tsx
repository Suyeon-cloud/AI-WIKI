import { useMemo, useRef, useState } from 'react';
import type { IntegrationReview, Material, Project, ReviewChunkResult, ReviewSummary, ThesisDraft } from '../types';
import { generate, AiError, aiWritingModel } from '../lib/ai';
import { authUser } from '../lib/auth';
import { loadCost, usageCost, usd } from '../lib/ai-cost';
import { isOutputLimit } from '../lib/output-limit';
import {
  CHUNK_OUT, REVIEW_CHUNK_SCHEMA, REVIEW_SUMMARY_SCHEMA, REVIEW_SYSTEM, SUMMARY_OUT,
  applyIssues, chapterStatus, estimateReview, issueRows, pruneReview, reviewChunks, reviewFrame, summaryKey, summaryPrompt, type IssueRow,
} from '../lib/integration-review';
import { Card } from './ui';

const citeKeyOf = (m: Material) => {
  const a = m.bib?.authors?.[0] ?? (m.bib?.author ?? '').split(';')[0]?.trim();
  const y = m.bib?.year ?? '';
  return a && y ? `${a} (${y})` : '';
};

/**
 * 통합 검토 (5단계 통합 집필)
 * - 장별 작성 현황 · 장/절 조각별 AI 검토 → 조각 요약만 모아 전체 검토 (긴 원고를 한 번에 보내지 않음)
 * - 같은 내용의 조각은 이전 결과 재사용 · 예상 비용 · 진행률 · 중단 · 실패 후 이어서
 * - 제안은 위치·근거와 함께 보여 주고, 연구자가 고른 것만 승인 후 반영 (바뀌는 장은 이전 버전 보관)
 */
export function IntegrationReviewCard({ project, t, title, basis, set, canAi, toast }: {
  project: Project;
  t: ThesisDraft;
  title: string;
  basis: Material[];
  set: (patch: Partial<ThesisDraft>) => void;
  canAi: () => boolean;
  toast: (m: string, kind?: 'success' | 'error' | 'info') => void;
}) {
  const model = aiWritingModel();
  const frame = reviewFrame(project, title);
  const citeKeys = useMemo(() => basis.map(citeKeyOf).filter(Boolean), [basis]);
  const { chunks, skipped } = useMemo(() => reviewChunks(t.chapters, frame, model, citeKeys), [t.chapters, frame, model, citeKeys]);
  const review: IntegrationReview = t.review ?? { chunks: {}, decisions: {} };
  const done = chunks.filter((c) => review.chunks[c.key]);
  const todo = chunks.filter((c) => !review.chunks[c.key]);
  const sKey = summaryKey(model, chunks, skipped, frame);
  const summaryCurrent = review.summary?.key === sKey;
  const status = chapterStatus(t.chapters);
  const rows = useMemo(() => issueRows(chunks, t.review, t.chapters), [chunks, t.review, t.chapters]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const [running, setRunning] = useState(false);
  const cost = loadCost(authUser()?.id);
  const est = estimateReview(todo.map((c) => c.prompt), summaryCurrent ? null : '', model, cost.prices);

  // 진행 중 결과를 바로 저장해 중단·실패해도 다음에 이어서 쓰게 한다
  const latest = useRef(review);
  latest.current = t.review ?? latest.current;
  const save = (r: IntegrationReview) => { latest.current = r; set({ review: r }); };

  async function run() {
    if (!canAi()) return;
    if (!chunks.length) return toast('검토할 원고가 없습니다. 챕터 집필에서 장을 먼저 쓰세요 (미작성 장은 검토하지 않습니다).', 'info');
    if (!todo.length && summaryCurrent) return toast('원고가 바뀌지 않아 이전 검토 결과를 그대로 씁니다.', 'info');
    const msg = `통합 검토를 실행합니다.\n· 조각 ${chunks.length}개 중 새로 검토 ${todo.length}개 (재사용 ${done.length}개)${summaryCurrent ? '' : ' + 전체 요약 1회'}\n· 예상 입력 약 ${est.input.toLocaleString()} 토큰 · 예상 ${usd(est.expected)} (최대 ${usd(est.max)}) · ${model}\n${skipped.length ? `· 미작성 장 ${skipped.length}개는 검토하지 않습니다.\n` : ''}· 원고는 바꾸지 않으며, 제안은 연구자가 골라 승인할 때만 반영합니다.\n계속할까요?`;
    if (est.max > cost.maxCostUsd && !window.confirm(`예상 최대 비용 ${usd(est.max)}이 비용 한도 ${usd(cost.maxCostUsd)}를 넘습니다. 그래도 진행할까요?`)) return;
    if (!window.confirm(msg)) return;
    ctrl.current = new AbortController();
    setRunning(true);
    const total = todo.length + (summaryCurrent ? 0 : 1);
    let n = 0;
    let spent = 0;
    try {
      let r = pruneReview(latest.current, new Set(chunks.map((c) => c.key)));
      for (const c of todo) {
        if (ctrl.current.signal.aborted) break;
        setProgress({ done: n, total, label: `${c.chapterTitle} (${c.label}) 검토 중…` });
        const res = await callWithLimit<ReviewChunkResult>(c.prompt, REVIEW_CHUNK_SCHEMA, CHUNK_OUT);
        spent += res.cost;
        r = { ...r, chunks: { ...r.chunks, [c.key]: { ...res.data, chapterId: c.chapterId, label: c.label, at: new Date().toISOString(), model: res.model } } };
        save(r);
        n++;
      }
      if (!ctrl.current.signal.aborted && !summaryCurrent) {
        setProgress({ done: n, total, label: '전체 요약 검토 중…' });
        const res = await callWithLimit<ReviewSummary>(summaryPrompt(frame, chunks, r.chunks, skipped), REVIEW_SUMMARY_SCHEMA, SUMMARY_OUT);
        spent += res.cost;
        r = { ...r, summary: { ...res.data, key: sKey, at: new Date().toISOString(), model: res.model } };
        save(r);
        n++;
      }
      const stopped = ctrl.current.signal.aborted;
      setProgress({ done: n, total, label: stopped ? `중단함 — ${n}/${total} 완료 (완료분 저장됨, ‘이어서 검토’로 계속)` : `완료 — 추정 ${usd(spent)}` });
    } catch (e) {
      const aborted = ctrl.current?.signal.aborted;
      setProgress({ done: n, total, label: `${aborted ? '중단함' : '오류로 멈춤'} — ${n}/${total} 완료 (완료분 저장됨, ‘이어서 검토’로 계속) · 추정 ${usd(spent)}` });
      if (!aborted) toast(e instanceof AiError ? e.message : String(e), 'error');
    } finally {
      ctrl.current = null;
      setRunning(false);
    }
  }

  /** 한 번 호출. 출력이 끊기면 같은 입력으로 상한만 늘려 다시 (최대 32,000) — 원고를 잘라 보내지 않음 */
  async function callWithLimit<T>(content: string, schema: object, out: number): Promise<{ data: T; model: string; cost: number }> {
    let limit = out;
    let cost = 0;
    for (;;) {
      try {
        const r = await generate<T>({ model, system: REVIEW_SYSTEM, content, schema: schema as Record<string, unknown>, maxTokens: limit, signal: ctrl.current?.signal });
        if (r.usage) cost += usageCost(r.model || model, r.usage, loadCost(authUser()?.id).prices);
        return { data: r.data, model: r.model || model, cost };
      } catch (e) {
        if (!isOutputLimit(e) || limit >= 32_000) throw e;
        limit = Math.min(32_000, limit * 2);
      }
    }
  }

  function decide(ids: string[], d: 'applied' | 'dismissed') {
    save({ ...latest.current, decisions: { ...latest.current.decisions, ...Object.fromEntries(ids.map((id) => [id, d])) } });
  }

  function applySelected() {
    const sel = rows.filter((r) => picked.has(r.id) && r.applicable && !r.decision);
    if (!sel.length) return;
    if (!window.confirm(`고른 제안 ${sel.length}건을 원고에 반영합니다. 바뀌는 장은 반영 전 원고를 ‘이전 버전’으로 보관합니다. 계속할까요?`)) return;
    const res = applyIssues(t, sel);
    set({ ...res.patch, review: { ...latest.current, decisions: { ...latest.current.decisions, ...Object.fromEntries(res.applied.map((id) => [id, 'applied' as const])) } } });
    setPicked(new Set());
    toast(`${res.applied.length}건 반영했습니다.${res.skipped.length ? ` ${res.skipped.length}건은 반영하지 않았습니다 (${[...new Set(res.skipped.map((s) => s.reason))].join(', ')}).` : ''}`, res.skipped.length ? 'info' : 'success');
  }

  const shown = rows.filter((r) => filter === 'all' || !r.decision);
  const totalChars = status.reduce((n, r) => n + r.charsNoSpace, 0);

  return (
    <Card title="통합 검토 — 장 간 연결성·논리·중복·용어·인용·일관성" extra={<span className="muted small">{model}</span>}>
      <table className="table compact">
        <thead><tr><th>장 (목차순)</th><th>상태</th><th>글자 수(공백 제외)</th><th>절</th><th>인용 표기</th></tr></thead>
        <tbody>
          {status.map((r) => (
            <tr key={r.id}>
              <td>{r.title}</td>
              <td><span className={r.state === '작성됨' ? 'ok-tag' : r.state === '작성 중' ? 'chip' : 'warn-tag'}>{r.state}</span></td>
              <td>{r.charsNoSpace.toLocaleString()}</td>
              <td>{r.sections}</td>
              <td>{r.citations}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td>합계</td><td /><td>{totalChars.toLocaleString()}</td><td /><td /></tr></tfoot>
      </table>
      <p className="muted small">
        원고를 장·절 조각 {chunks.length}개로 나눠 검토한 뒤(조각당 최대 18,000자), 조각 요약만 모아 전체를 검토합니다. 같은 내용의 조각은 이전 결과를 재사용합니다.
        미작성 장{skipped.length ? ` ${skipped.length}개(${skipped.join(', ')})` : ''}는 검토하지 않고 내용을 만들지 않습니다.
      </p>
      <div className="actions">
        {running ? (
          <button className="btn btn-sm" onClick={() => ctrl.current?.abort()}>중단</button>
        ) : (
          <button className="btn btn-sm btn-ai" onClick={() => void run()} disabled={!chunks.length}>
            {done.length && (todo.length || !summaryCurrent) ? '이어서 검토' : todo.length || !summaryCurrent ? '통합 검토 실행' : '검토 최신 (변경 없음)'}
          </button>
        )}
        <span className="muted small">
          새로 검토 {todo.length}개 · 재사용 {done.length}개{summaryCurrent ? ' · 전체 요약 최신' : ' · 전체 요약 1회'}
          {est.calls ? ` · 예상 ${usd(est.expected)} (최대 ${usd(est.max)})` : ''}
        </span>
      </div>
      {progress && (
        <div className="small">
          <div className="ocr-progress"><span style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} /></div>
          {progress.label} ({progress.done}/{progress.total})
        </div>
      )}

      {review.summary && (
        <div className="review-summary">
          <h4>전체 검토 {summaryCurrent ? '' : <span className="warn-tag">이전 원고 기준</span>}</h4>
          <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{review.summary.overall}</p>
          <dl className="meta small-meta">
            <dt>연구 목적</dt><dd>{review.summary.consistency.purpose}</dd>
            <dt>연구 문제</dt><dd>{review.summary.consistency.questions}</dd>
            <dt>연구 방법</dt><dd>{review.summary.consistency.method}</dd>
            <dt>결과·결론</dt><dd>{review.summary.consistency.results}</dd>
          </dl>
          {review.summary.crossIssues.length > 0 && (
            <ul className="small">
              {review.summary.crossIssues.map((c, i) => (
                <li key={i}><span className="chip">{c.type}</span> <b>{c.chapters.join(' · ')}</b> — {c.problem} <span className="muted">→ {c.suggestion} (근거: {c.basis})</span></li>
              ))}
            </ul>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <>
          <div className="filters">
            <span className="small">수정 제안 {rows.length}건 · 반영 가능 {rows.filter((r) => r.applicable && !r.decision).length}건</span>
            <div className="btn-group">
              <button className={`chip ${filter === 'open' ? 'chip-strong' : ''}`} onClick={() => setFilter('open')}>미처리</button>
              <button className={`chip ${filter === 'all' ? 'chip-strong' : ''}`} onClick={() => setFilter('all')}>전체</button>
            </div>
          </div>
          <div className="table-scroll">
            <table className="table compact">
              <thead><tr><th /><th>위치</th><th>문제 · 근거</th><th>제안</th><th /></tr></thead>
              <tbody>
                {shown.map((r: IssueRow) => (
                  <tr key={r.id} className={r.decision ? 'muted' : ''}>
                    <td><input type="checkbox" disabled={!r.applicable || !!r.decision || running} checked={picked.has(r.id)} onChange={(e) => setPicked((x) => { const y = new Set(x); if (e.target.checked) y.add(r.id); else y.delete(r.id); return y; })} aria-label="이 제안 반영" /></td>
                    <td className="small"><span className="chip">{r.type}</span><br />{r.chapterTitle}{r.label !== '전체' ? ` (${r.label})` : ''}<br /><q>{r.quote}</q></td>
                    <td className="small">{r.problem}<div className="muted">근거: {r.basis}</div></td>
                    <td className="small">
                      {r.replacement ? <div><b>수정안:</b> {r.replacement}</div> : null}
                      <div className="muted">{r.suggestion}</div>
                      {r.why && <div className="warn-tag">{r.why}</div>}
                    </td>
                    <td className="small nowrap">
                      {r.decision ? (r.decision === 'applied' ? '반영함' : '무시함') : <button className="link small" onClick={() => decide([r.id], 'dismissed')}>무시</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="actions">
            <button className="btn btn-sm btn-primary" disabled={!picked.size || running} onClick={applySelected}>고른 {picked.size}건 승인·반영</button>
            <span className="muted small">원고에 없는 수치·인용을 더하는 제안, 위치가 불분명한 제안은 반영할 수 없고 직접 고쳐야 합니다.</span>
          </div>
        </>
      )}
    </Card>
  );
}
