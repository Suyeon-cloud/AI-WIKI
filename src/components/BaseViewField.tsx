import { VIEW_GUIDE, VIEW_MIN_CHARS, VIEW_RECOMMENDED, checkView } from '../lib/base-view';

/** 나의 기본 관점 입력 (넓은 다중 행 + 글자 수·진행률·권장 분량·작성 가이드). 저장은 부모가 한다 */
export function BaseViewField({ value, onChange, label = '나의 기본 관점', note }: { value: string; onChange: (v: string) => void; label?: string; note?: string }) {
  const c = checkView(value);
  const [lo, hi] = VIEW_RECOMMENDED;
  const state = c.ok ? (c.chars > hi ? '권장 분량 초과 (제한 없음)' : '기준 충족') : `${c.missing.toLocaleString()}자 더 필요`;
  const insertGuide = () => onChange(VIEW_GUIDE.map((g) => `[${g.title}]\n`).join('\n'));
  return (
    <div className="base-view">
      <div className="base-view-head">
        <span className="field-label">
          {label} <b className="req">*</b>
        </span>
        <span className={`base-view-count ${c.ok ? 'ok' : ''}`}>
          {c.chars.toLocaleString()} / {VIEW_MIN_CHARS.toLocaleString()}자 · {state}
        </span>
      </div>
      <div className="base-view-progress" aria-hidden>
        <span style={{ width: `${c.progress * 100}%` }} className={c.ok ? 'ok' : ''} />
      </div>
      <textarea
        className="base-view-input"
        rows={14}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        placeholder="AI 분석·집필이 기준으로 삼을 연구자의 관점을 아래 가이드에 따라 자세히 적어 주세요."
      />
      <p className="muted small base-view-note">
        권장 {lo.toLocaleString()}~{hi.toLocaleString()}자 · 최소 {VIEW_MIN_CHARS.toLocaleString()}자부터 신규 AI 분석·재분석·AI 집필을 실행할 수 있습니다 (상한 없음).
        글자 수는 공백 포함, 연속 공백·줄바꿈은 1자로 셉니다. 저장은 분량과 관계없이 언제든 할 수 있습니다.{note ? ` ${note}` : ''}
      </p>
      <details className="base-view-guide">
        <summary>작성 가이드 — 연구 배경 · 문제의식 · 목적 · 범위 · 방법 · 차별성</summary>
        <ol>
          {VIEW_GUIDE.map((g) => (
            <li key={g.title}>
              <b>{g.title}</b> <span className="muted">— {g.hint}</span>
            </li>
          ))}
        </ol>
        {!value.trim() && (
          <button type="button" className="btn btn-sm" onClick={insertGuide}>
            가이드 제목 넣기
          </button>
        )}
      </details>
    </div>
  );
}

/** 저장된 기본 관점 보기 (읽기 전용). 입력·수정은 1단계 설계에서만 한다 — 값은 그대로 프로젝트에 저장된 것 */
export function BaseViewSummary({ value, onEdit, note }: { value: string; onEdit?: () => void; note?: string }) {
  const c = checkView(value);
  return (
    <div className="base-view">
      <div className="base-view-head">
        <span className="field-label">나의 기본 관점 (저장된 값)</span>
        <span className={`base-view-count ${c.ok ? 'ok' : ''}`}>
          {c.chars.toLocaleString()} / {VIEW_MIN_CHARS.toLocaleString()}자 · {c.ok ? '기준 충족' : `${c.missing.toLocaleString()}자 더 필요`}
        </span>
      </div>
      <p className="base-view-preview">{value.trim() ? (value.length > 240 ? `${value.slice(0, 240)}…` : value) : '아직 작성하지 않았습니다.'}</p>
      <p className="muted small base-view-note">
        {note ?? '기본 관점은 1단계 설계에서 작성·수정합니다.'} {onEdit && <button type="button" className="link small" onClick={onEdit}>설계에서 수정</button>}
      </p>
    </div>
  );
}
