import type { ChapterVersion, PendingDraft, ThesisDraft } from '../types';
import { draftIsStale } from '../lib/integration-review';
import { formatDate } from '../lib/utils';
import { Modal } from './ui';

const len = (s: string | undefined) => (s ?? '').replace(/\s/g, '').length;

/**
 * AI 수정안 비교 — 왼쪽 지금 원고, 오른쪽 수정안. 승인해야 반영되고(지금 원고는 버전으로 보관), 취소하면 원고는 그대로.
 * '나중에'로 닫으면 수정안은 승인 대기로 남는다.
 */
export function DraftCompareModal({ t, draft, onApprove, onDiscard, onClose }: { t: ThesisDraft; draft: PendingDraft; onApprove: () => void; onDiscard: () => void; onClose: () => void }) {
  const chapter = draft.kind === 'chapter' ? t.chapters.find((c) => c.id === draft.chapterId) : undefined;
  const missing = draft.kind === 'chapter' && !chapter;
  const stale = !missing && draftIsStale(t, draft);
  const cols: { label: string; before: string; after: string }[] =
    draft.kind === 'chapter'
      ? [{ label: chapter?.title ?? '(삭제된 장)', before: chapter?.text ?? '', after: draft.text ?? '' }]
      : [
          { label: '국문초록', before: t.abstractKo, after: draft.abstractKo ?? '' },
          { label: 'ABSTRACT', before: t.abstractEn, after: draft.abstractEn ?? '' },
          { label: 'Keywords', before: t.keywordsEn, after: draft.keywordsEn ?? '' },
        ];
  return (
    <Modal title={`AI 수정안 비교 — ${draft.kind === 'chapter' ? chapter?.title ?? '장' : '국문초록 · ABSTRACT'}`} onClose={onClose} className="modal-wide">
      <p className="muted small">
        {formatDate(draft.at)} · {draft.model} 수정안입니다. 승인해야 원고에 반영되며, 지금 원고는 ‘이전 버전’으로 보관돼 되돌릴 수 있습니다. 취소하면 지금 원고를 그대로 둡니다.
      </p>
      {stale && <p className="notice small">수정안을 만든 뒤 원고가 바뀌어 승인할 수 없습니다 (최신 원고를 덮어쓰지 않도록). 필요한 부분은 수정안에서 복사해 직접 반영하거나, 수정안을 버리고 다시 만드세요.</p>}
      {missing && <p className="notice small">이 장이 목차에서 지워져 반영할 수 없습니다. 수정안을 버리세요.</p>}
      {cols.map((c) => (
        <div key={c.label} className="compare-grid">
          <div>
            <div className="small"><b>{c.label} — 지금 원고</b> <span className="muted">({len(c.before).toLocaleString()}자)</span></div>
            <pre className="compare-pane">{c.before || '(비어 있음)'}</pre>
          </div>
          <div>
            <div className="small"><b>수정안</b> <span className="muted">({len(c.after).toLocaleString()}자)</span></div>
            <pre className="compare-pane">{c.after || '(비어 있음)'}</pre>
          </div>
        </div>
      ))}
      {!!draft.todo?.length && (
        <div className="small"><b>연구자 확인 사항</b><ul>{draft.todo.map((x) => <li key={x}>{x}</li>)}</ul></div>
      )}
      <div className="actions">
        <button className="btn btn-primary" onClick={onApprove} disabled={missing || stale}>승인 — 수정안 반영</button>
        <button className="btn" onClick={onDiscard}>취소 — 수정안 버리기</button>
        <button className="btn" onClick={onClose}>나중에 (승인 대기로 두기)</button>
      </div>
    </Modal>
  );
}

/** 장의 이전 버전 — 미리 보고 복원 (지금 원고도 버전으로 남김) */
export function VersionsModal({ title, current, versions, onRestore, onClose }: { title: string; current: string; versions: ChapterVersion[]; onRestore: (v: ChapterVersion) => void; onClose: () => void }) {
  return (
    <Modal title={`이전 버전 — ${title}`} onClose={onClose} className="modal-wide">
      <p className="muted small">AI 재작성 승인·통합 검토 제안 반영·버전 복원 직전 원고를 장마다 최근 5개까지 보관합니다. 복원해도 지금 원고는 버전으로 남습니다.</p>
      {versions.length === 0 ? (
        <p className="muted small">보관된 이전 버전이 없습니다.</p>
      ) : (
        versions.map((v) => (
          <details key={v.id} className="version-item">
            <summary className="small">
              {formatDate(v.at)} · {v.reason} · {len(v.text).toLocaleString()}자 {v.text === current && <span className="muted">(지금 원고와 같음)</span>}
            </summary>
            <pre className="compare-pane">{v.text}</pre>
            <button className="btn btn-sm" disabled={v.text === current} onClick={() => onRestore(v)}>이 버전으로 복원</button>
          </details>
        ))
      )}
    </Modal>
  );
}
