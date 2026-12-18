import type { Project, ThesisChapter, ThesisDraft } from '../types';
import { estimatePages, pageStatus, type FigureLike } from '../lib/page-estimate';
import { Card } from './ui';

/** 표 행 수 (마크다운 표의 '|' 줄, 구분선 제외) */
export const figureLike = (t: ThesisDraft): FigureLike[] =>
  (t.figures ?? []).map((f) => ({ kind: f.kind, chapterId: f.chapterId, rows: f.format === 'markdown' ? f.content.split('\n').filter((l) => /^\s*\|/.test(l) && !/^\s*\|[\s:|-]+\|\s*$/.test(l)).length : undefined }));

/**
 * 분량 관리 — 장별·전체 글자 수와 **예상** 쪽수, 기준(석사 60·박사 120)과 연구자 목표.
 * 완료는 연구자가 장마다 직접 표시한다 (글자 수로 판정하지 않음). 실제 쪽수는 한글에서 확인.
 */
export function PageEstimateCard({ project, t, references, set, setChapter }: { project: Project; t: ThesisDraft; references: number; set: (p: Partial<ThesisDraft>) => void; setChapter: (id: string, p: Partial<ThesisChapter>) => void }) {
  if (t.docType === '학술지논문') return null;
  const est = estimatePages(t, { references, figures: figureLike(t) });
  const st = pageStatus(est.total, project.degree, t.pageGoal);
  const goal = t.pageGoal ?? {};
  const num = (v: string) => (/^\d{1,4}$/.test(v) && Number(v) >= 1 ? Number(v) : undefined);
  const setGoal = (k: 'min' | 'max', v: string) => {
    const next = { ...goal, [k]: num(v) };
    set({ pageGoal: next.min || next.max ? next : undefined });
  };
  const done = est.chapters.filter((c) => c.done).length;
  const pct = Math.min(100, Math.round((est.total / Math.max(st.min, goal.min ?? 0, 1)) * 100));
  return (
    <Card title={`분량 관리 — 예상 ${est.total}쪽`} extra={<span className="muted small">완료 표시 {done}/{est.chapters.length}장</span>}>
      <div className="ocr-progress"><span style={{ width: `${pct}%` }} /></div>
      <p className="small">
        예상 <b>{est.total}쪽</b> (표지·심사청구서·인정서·초록·목차 {est.front}쪽 + 본문 {est.body}쪽 + 참고문헌·ABSTRACT {est.back}쪽) · 본문 {est.charsNoSpace.toLocaleString()}자(공백 제외)
        <br />
        {project.degree} 기준 {st.min}쪽 {st.meetsMin ? <span className="ok-tag">충족 (예상)</span> : <span className="warn-tag">{st.short}쪽 부족 (예상)</span>}
        {st.goal && <> · 목표 {goal.min ?? '—'}~{goal.max ?? '—'}쪽 {st.goal.inRange ? <span className="ok-tag">범위 안 (예상)</span> : <span className="warn-tag">범위 밖 (예상)</span>}</>}
      </p>
      <div className="inline-inputs small">
        목표 쪽수 <input value={goal.min ?? ''} onChange={(e) => setGoal('min', e.target.value)} style={{ width: 56 }} placeholder="70" aria-label="목표 최소 쪽수" /> ~
        <input value={goal.max ?? ''} onChange={(e) => setGoal('max', e.target.value)} style={{ width: 56 }} placeholder="80" aria-label="목표 최대 쪽수" /> 쪽
      </div>
      <table className="table compact">
        <thead><tr><th>장</th><th>글자 수(공백 제외)</th><th>예상 쪽</th><th>작성 완료 (연구자 확인)</th></tr></thead>
        <tbody>
          {est.chapters.map((c) => (
            <tr key={c.id}>
              <td>{c.title}</td>
              <td>{c.charsNoSpace ? c.charsNoSpace.toLocaleString() : <span className="muted">미작성</span>}</td>
              <td>{c.pages || '—'}</td>
              <td><label className="small"><input type="checkbox" checked={c.done} onChange={(e) => setChapter(c.id, { done: e.target.checked || undefined })} /> 완료</label></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        예상 쪽수는 외대 지면(19×26 cm, 좌 3·우 2·위 3.5·아래 3 cm)과 본문 11pt·줄 간격 180%로 어림한 값입니다. 글꼴·줄 나눔·표·그림 크기에 따라 달라지므로 <b>실제 쪽수는 HWPX를 한글에서 열어 확인</b>하세요.
        완료는 글자 수와 관계없이 연구자가 직접 표시합니다. 기준(석사 60·박사 120쪽)은 과제 제출 기준으로 둔 값입니다.
      </p>
    </Card>
  );
}
