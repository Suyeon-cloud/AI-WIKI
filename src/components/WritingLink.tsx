import { useEffect, useMemo, useRef, useState } from 'react';
import type { Material, PaperType, Project, SynthesisMeta, ThesisChapter, ThesisDraft, ThesisFigure } from '../types';
import { authUser } from '../lib/auth';
import { browserSynthesisStore } from '../lib/synthesis-store';
import { linkInfo, recommendForChapter, synthesisWritingBlock, chapterRole, ROLE_LABEL, type LinkInfo } from '../lib/writing-link';
import { checkFigures, figureLists, figureListsMarkdown, figureNumbers, refToken } from '../lib/figures';
import { downloadFile, safeFileName } from '../lib/utils';
import { Card, Empty } from './ui';

export const NO_LINK = 'none';

/**
 * 집필에 연계할 종합 분석 결과 불러오기.
 * 연구자가 고르지 않았으면 최신 완료 결과를 보되, 이전 기준이면 자동으로 쓰지 않는다.
 */
export function useSynthesisLink(project: Project | null, materials: Material[], thesis: ThesisDraft | null, metas: SynthesisMeta[]) {
  const [loaded, setLoaded] = useState<{ id: string; info: LinkInfo | null; error?: string } | null>(null);
  const chosen = thesis?.synthesisLink?.id;
  const candidates = useMemo(() => metas.filter((m) => m.projectId === project?.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [metas, project?.id]);
  const target = chosen === NO_LINK ? undefined : chosen ? candidates.find((m) => m.id === chosen) : candidates.find((m) => m.status === 'done');
  const userId = authUser()?.id ?? '';
  useEffect(() => {
    let alive = true;
    if (!target || !project || !userId) {
      setLoaded(null);
      return;
    }
    void browserSynthesisStore()
      .then((s) => s.load(userId, target))
      .then((doc) => alive && setLoaded(doc ? { id: target.id, info: linkInfo(doc, target.title, project, materials, thesis?.synthesisLink?.id === target.id ? thesis.synthesisLink.ackKey : undefined) } : { id: target.id, info: null, error: '이 결과의 본문을 이 기기·클라우드에서 찾지 못했습니다.' }))
      .catch((e: unknown) => alive && setLoaded({ id: target.id, info: null, error: e instanceof Error ? e.message : String(e) }));
    return () => {
      alive = false;
    };
    // 자료·관점이 바뀌면 기준 상태를 다시 계산
  }, [target?.id, target?.hash, project?.id, project?.defaultView, materials, thesis?.synthesisLink?.ackKey, userId]);
  return { candidates, target, chosen, auto: !chosen, info: loaded?.id === target?.id ? loaded?.info ?? null : null, error: loaded?.id === target?.id ? loaded?.error : undefined };
}

export function SynthesisLinkCard({ link, set, basis, chapter }: { link: ReturnType<typeof useSynthesisLink>; set: (p: Partial<ThesisDraft>) => void; basis: Material[]; chapter: ThesisChapter | null }) {
  const { candidates, target, chosen, auto, info, error } = link;
  const preview = info && chapter ? synthesisWritingBlock(info, chapter, basis) : null;
  return (
    <Card title="종합 분석 연계" extra={<span className="muted small">연구자 수정본 · 확인된 근거만</span>}>
      {candidates.length === 0 ? (
        <p className="muted small">종합 분석 결과가 없습니다. AI 분석 › 종합 분석을 먼저 실행하세요.</p>
      ) : (
        <>
          <label className="field">
            <span className="field-label">집필에 연계할 결과</span>
            <select aria-label="연계할 종합 분석" value={chosen ?? ''} onChange={(e) => set({ synthesisLink: e.target.value ? { id: e.target.value } : undefined })}>
              <option value="">자동 (최신 완료 결과 · 현재 기준일 때만)</option>
              <option value={NO_LINK}>연계하지 않음</option>
              {candidates.map((m) => (
                <option key={m.id} value={m.id}>{m.title} · {m.createdAt.slice(0, 10)}{m.status === 'done' ? '' : ' (미완료)'}</option>
              ))}
            </select>
          </label>
          {chosen === NO_LINK && <p className="muted small">종합 분석 결과를 집필·추천에 쓰지 않습니다.</p>}
          {target && !info && !error && <p className="muted small">불러오는 중…</p>}
          {error && <p className="warn-note small">{error}</p>}
          {info && (
            <div className="small">
              <p>
                {info.usable ? <span className="ok-tag">{info.state === 'current' ? '현재 기준 · 사용 중' : '이전 기준 · 연구자 확인 후 사용'}</span> : <span className="warn-tag">사용 안 함</span>}{' '}
                {info.title}{auto ? ' (자동 선택)' : ''}
              </p>
              {info.reason && <p className={info.usable ? 'muted' : 'warn-note'}>{info.reason}</p>}
              {!info.usable && info.state === 'stale' && info.doc.status === 'done' && (
                <button className="btn btn-sm" onClick={() => window.confirm(`이 결과는 이전 기준입니다 (${info.changed.join(', ')} 변경).\n현재 자료와 다를 수 있음을 알고 집필·추천에 사용할까요?\n(자료·분류가 또 바뀌면 다시 확인합니다)`) && set({ synthesisLink: { id: info.doc.id, ackKey: info.currentKey } })}>
                  이전 기준임을 확인하고 사용
                </button>
              )}
              {preview && info.usable && (
                <details>
                  <summary>이 장 집필에 넘길 내용 미리보기 (주장 {preview.claims}건{preview.outside ? ` · 근거 자료 밖 ${preview.outside}건은 인용 금지 표시` : ''}{preview.omitted ? ` · 한도로 ${preview.omitted}건 생략` : ''})</summary>
                  <pre className="link-preview">{preview.block || '(이 장에 넘길 주장 없음)'}</pre>
                </details>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

export function ChapterRecsCard({ chapter, materials, basisIds, info, onAdd }: { chapter: ThesisChapter; materials: Material[]; basisIds: Set<string>; info: LinkInfo | null; onAdd: (ids: string[]) => void }) {
  const recs = useMemo(() => recommendForChapter(chapter, materials, basisIds, info ?? undefined), [chapter, materials, basisIds, info]);
  const add = recs.filter((r) => !r.inBasis);
  return (
    <Card title={`장별 참고자료 추천 — ${chapter.title}`} extra={<span className="muted small">장 성격: {ROLE_LABEL[chapterRole(chapter)]} · AI 호출 없음</span>}>
      {recs.length === 0 ? (
        <Empty>장 제목·절, 분류, 종합 분석 근거와 맞는 자료를 찾지 못했습니다. 절 제목을 구체적으로 적어 보세요.</Empty>
      ) : (
        <>
          <ul className="rec-list">
            {recs.map((r) => (
              <li key={r.material.id}>
                <div>
                  <b>{r.material.title}</b> <span className="muted small">점수 {r.score}</span>{' '}
                  {r.inBasis ? <span className="ok-tag">근거 자료에 있음</span> : <button className="btn btn-sm" onClick={() => onAdd([r.material.id])}>근거 자료에 추가</button>}
                </div>
                <ul className="small muted">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>
              </li>
            ))}
          </ul>
          {add.length > 1 && <button className="btn btn-sm" onClick={() => onAdd(add.map((r) => r.material.id))}>추천 {add.length}건 모두 근거 자료에 추가</button>}
          <p className="muted small">추천 이유는 자료에 실제로 있는 값(제목·키워드·분류·종합 분석 근거)만 씁니다. {info?.usable ? '' : '종합 분석 근거는 연계된 결과가 있을 때만 반영합니다.'}</p>
        </>
      )}
    </Card>
  );
}

export function FiguresCard({ thesis, set, chapters, activeId, docType, onInsert, title }: { thesis: ThesisDraft; set: (p: Partial<ThesisDraft>) => void; chapters: ThesisChapter[]; activeId: string | null; docType: PaperType; onInsert: (token: string) => void; title: string }) {
  const figures = thesis.figures ?? [];
  const nums = figureNumbers(chapters, figures, docType);
  const lists = figureLists(chapters, figures, docType);
  const issues = checkFigures(chapters, figures, docType);
  const [open, setOpen] = useState<string | null>(null);
  const update = (id: string, patch: Partial<ThesisFigure>) => set({ figures: figures.map((f) => (f.id === id ? { ...f, ...patch, updatedAt: new Date().toISOString() } : f)) });
  const remove = (f: ThesisFigure) => {
    if (!window.confirm(`${f.kind} ‘${f.caption || f.id}’를 목록에서 지울까요?\n본문의 참조 표시(${refToken(f)})는 그대로 남아 ‘등록되지 않은 항목 참조’로 표시됩니다.`)) return;
    set({ figures: figures.filter((x) => x.id !== f.id) });
  };
  const chTitle = (id?: string) => chapters.find((c) => c.id === id)?.title;
  return (
    <Card title={`표·그림 (${figures.length})`} extra={<span className="muted small">번호 자동 · {docType === '학술지논문' ? '표 1, 그림 1' : '표 Ⅱ-1 (장-순번)'} · 기존 집필 지침 기준</span>}>
      {figures.length === 0 ? (
        <Empty>등록된 표·그림이 없습니다. AI 분석 › 종합 분석 결과의 비교표·그림에서 ‘논문 표/그림으로 등록’을 누르세요.</Empty>
      ) : (
        <ul className="figure-list">
          {figures.map((f) => {
            const n = nums.get(f.id);
            return (
              <li key={f.id}>
                <div className="figure-row">
                  <span className={n ? 'ok-tag' : 'warn-tag'}>{n ? n.label : `${f.kind} (배치 전)`}</span>
                  <input aria-label={`${f.kind} 캡션`} value={f.caption} onChange={(e) => update(f.id, { caption: e.target.value.slice(0, 300) })} placeholder="캡션" />
                  <select aria-label={`${f.kind} 배치 장`} value={f.chapterId ?? ''} onChange={(e) => update(f.id, { chapterId: e.target.value || undefined })}>
                    <option value="">장 배치 전</option>
                    {chapters.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                  <button className="btn btn-sm" disabled={!activeId} title={activeId ? '' : '본문에서 장을 고르세요'} onClick={() => onInsert(refToken(f))}>본문에 참조 넣기</button>
                  <button className="link small" onClick={() => setOpen(open === f.id ? null : f.id)}>{open === f.id ? '접기' : '보기'}</button>
                  <button className="link small" onClick={() => remove(f)}>삭제</button>
                </div>
                <div className="muted small">
                  출처: 종합 분석 「{f.source.synthesisTitle}」 · 분석 당시 {f.source.snapshotAt.slice(0, 10)} 기준{f.source.filterNote ? ` · ${f.source.filterNote}` : ''}{f.chapterId && !chTitle(f.chapterId) ? ' · 배치했던 장이 지워짐' : ''}
                  {f.source.stale?.length ? <span className="warn-tag"> 등록 당시 이전 기준 ({f.source.stale.join(', ')} 변경)</span> : null}
                </div>
                <input className="small" aria-label={`${f.kind} 출처·주석`} value={f.note ?? ''} onChange={(e) => update(f.id, { note: e.target.value.slice(0, 1000) || undefined })} placeholder="출처·주석 (선택, 예: 자료: 연구자 정리)" />
                {open === f.id && (f.format === 'svg' ? <div className="viz-svg" dangerouslySetInnerHTML={{ __html: f.content }} /> : <pre className="link-preview">{f.content}</pre>)}
              </li>
            );
          })}
        </ul>
      )}
      <details className="cite-check" open={lists.표.length + lists.그림.length > 0}>
        <summary>표 목차 {lists.표.length} · 그림 목차 {lists.그림.length}</summary>
        <div className="small">
          <b>표 목차</b>
          <ul>{lists.표.length ? lists.표.map((x) => <li key={x.id}>[{x.label}] {x.caption}</li>) : <li className="muted">없음</li>}</ul>
          <b>그림 목차</b>
          <ul>{lists.그림.length ? lists.그림.map((x) => <li key={x.id}>[{x.label}] {x.caption}</li>) : <li className="muted">없음</li>}</ul>
          {lists.unplaced.length > 0 && <p className="muted">장 배치 전 {lists.unplaced.length}건은 번호·목차에서 빠집니다.</p>}
          <button className="btn btn-sm" onClick={() => downloadFile(`${safeFileName(title)}_표그림목차.md`, figureListsMarkdown(chapters, figures, docType), 'text/markdown')}>그림·표 목차 Markdown</button>
        </div>
      </details>
      <p className="small">
        참조 점검 {issues.length ? <span className="warn-tag">확인할 항목 {issues.length}건</span> : figures.length ? <span className="ok-tag">문제 없음</span> : null}
      </p>
      {issues.length > 0 && (
        <ul className="cite-check small">
          {issues.map((x, i) => <li key={i}><b>{x.kind}</b> — {x.text}</li>)}
        </ul>
      )}
      <p className="muted small">본문의 <code>[[표:…]]</code>·<code>[[그림:…]]</code>는 원고 출력 때 <code>[표 Ⅱ-1]</code> 같은 번호로 바뀝니다. HWPX로 내보내면 장에 배치한 표는 한글 표로, 그림은 PNG로 들어가고 캡션은 개체 위(기존 자리 표시 형식), 출처는 아래에 놓입니다. 그림·표 목차는 쪽 번호 없이 만듭니다 — 캡션 위치·쪽 번호 등 학교 서식은 한글에서 확인하세요.</p>
    </Card>
  );
}

/** textarea 커서 위치에 참조 넣기 */
export function useInsertAtCursor() {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const insert = (text: string, current: string, apply: (next: string) => void) => {
    const el = ref.current;
    const at = el && document.activeElement === el ? el.selectionStart : el?.dataset.caret ? Number(el.dataset.caret) : current.length;
    const pos = Math.max(0, Math.min(current.length, at));
    apply(current.slice(0, pos) + text + current.slice(pos));
  };
  /** 다른 버튼을 누르면 포커스가 빠지므로 마지막 커서 위치를 기억 */
  const remember = () => {
    const el = ref.current;
    if (el) el.dataset.caret = String(el.selectionStart);
  };
  return { ref, insert, remember };
}
