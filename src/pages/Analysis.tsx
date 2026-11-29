import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { USAGE_SECTIONS, hasMyView, type Analysis as AnalysisT, type AnalysisBasis, type Material, type UsageSection } from '../types';
import { useStore, useProject } from '../store';
import { AiError, generate } from '../lib/ai';
import { authUser } from '../lib/auth';
import { estimate, modelLabel, usageCost, usd, type Estimate } from '../lib/ai-cost';
import { estimateTokens, evidenceMarkdown, evidenceMatch, sectionsBlock, textHash, type FullTextDoc } from '../lib/fulltext';
import { loadFullText } from '../lib/fulltext-store';
import {
  COLLECTION_MAX_TOKENS,
  PAPER_FULLTEXT_CHARS,
  cacheHit,
  collectionRequest,
  finishPaper,
  paperCacheKey,
  paperRequest,
  type PaperRequest,
} from '../lib/paper-analysis';
import { CostConfirm, ModelSelect, useCostSettings } from '../components/CostConfirm';
import { FullTextPanel, fullTextWarnings } from '../components/FullTextPanel';
import { SectionPicker } from '../components/SectionPicker';
import { BaseViewField } from '../components/BaseViewField';
import { TriagePanel } from '../components/TriagePanel';
import { PdfAcquirePanel } from '../components/PdfAcquirePanel';
import { SynthesisPanel } from '../components/SynthesisPanel';
import { addedSincePicks, picksPatch, restorePicks } from '../lib/analysis-picks';
import { VIEW_STATE_LABEL, checkView, viewBlockReason, viewHash, viewState } from '../lib/base-view';
import { EDITABLE_FIELDS, editedKeys, isEmptyValue, isListKey, latestEdited, originalOf, revertEdit, setEdit, withEdits, type EditKey } from '../lib/analysis-edits';
import { uid } from '../lib/utils';
import { bibAuthors } from '../lib/citation';
import {
  ANALYSIS_SYSTEM,
  COLLECTION_SCHEMA,
  collectionToMarkdown,
  paperToMarkdown,
  type AnalysisBrief,
  type CollectionResult,
} from '../lib/prompts';
import { Card, Empty, NeedProject, PageHeader, Relevance, SourceTag, StatusBadge } from '../components/ui';
import { OutputList } from '../components/Outputs';
import { useNav } from '../components/ProjectDialog';
import { useConnections } from '../components/Sidebar';

type Tab = 'all' | 'one' | 'triage' | 'pdf' | 'synth' | 'history';

interface NotesForm {
  myView: string;
  researchLink: string;
  researchMemo: string;
  usage: UsageSection[];
}
const notesOf = (m: Material): NotesForm => ({ myView: m.myView ?? '', researchLink: m.researchLink ?? '', researchMemo: m.researchMemo ?? '', usage: m.usage ?? [] });

/** 연구자가 직접 쓰는 기록: 나의 관점 · 내 연구와의 연결 · 연구 메모 · 논문 활용 위치 (AI가 채우지 않음) */
function ResearcherNotes({ m }: { m: Material }) {
  const { dispatch, toast } = useStore();
  const [f, setF] = useState<NotesForm>(() => notesOf(m));
  useEffect(() => setF(notesOf(m)), [m.id, m.myView, m.researchLink, m.researchMemo, m.usage]);
  const dirty = JSON.stringify(f) !== JSON.stringify(notesOf(m));
  const set = (k: keyof NotesForm, v: string) => setF((p) => ({ ...p, [k]: v }));
  const toggle = (u: UsageSection) => setF((p) => ({ ...p, usage: USAGE_SECTIONS.filter((x) => (x === u ? !p.usage.includes(u) : p.usage.includes(x))) }));

  return (
    <Card title="나의 관점 · 연구 기록" extra={hasMyView(m) ? <span className="ok-tag">관점 작성 완료</span> : <span className="warn-tag">관점 작성 필요</span>}>
      <p className="muted small">AI 분석 문장은 여기에 자동으로 들어가지 않습니다. 연구자가 직접 쓴 관점은 다음 AI 분석·집필의 기준이 됩니다.</p>
      <label className="field">
        <span className="field-label">나의 관점</span>
        <textarea rows={4} value={f.myView} onChange={(e) => set('myView', e.target.value)} placeholder="이 자료에 대한 나의 해석, 동의/비판하는 지점" />
      </label>
      <label className="field">
        <span className="field-label">내 연구와의 연결</span>
        <textarea rows={2} value={f.researchLink} onChange={(e) => set('researchLink', e.target.value)} placeholder="내 연구 문제와 어떻게 연결되는지, 차이점은 무엇인지" />
      </label>
      <label className="field">
        <span className="field-label">연구 메모</span>
        <textarea rows={2} value={f.researchMemo} onChange={(e) => set('researchMemo', e.target.value)} placeholder="연구 방법, 주요 결과, 한계, 추가로 확인할 점" />
      </label>
      <div className="field">
        <span className="field-label">논문 활용 위치</span>
        <div className="chips">
          {USAGE_SECTIONS.map((u) => (
            <label key={u} className="radio usage-option">
              <input type="checkbox" checked={f.usage.includes(u)} onChange={() => toggle(u)} />
              {u}
            </label>
          ))}
        </div>
      </div>
      <div className="actions">
        <button
          className="btn btn-primary"
          disabled={!dirty}
          onClick={() => {
            dispatch({
              type: 'update',
              id: m.id,
              patch: { myView: f.myView, researchLink: f.researchLink.trim() || undefined, researchMemo: f.researchMemo.trim() || undefined, usage: f.usage.length ? f.usage : undefined },
            });
            toast('연구 기록을 저장했습니다.');
          }}
        >
          저장
        </button>
        <button className="btn" disabled={!dirty} onClick={() => setF(notesOf(m))}>되돌리기</button>
        {dirty && <span className="small muted">저장되지 않은 변경사항이 있습니다.</span>}
      </div>
    </Card>
  );
}

function useRunner() {
  const [busy, setBusy] = useState<string | null>(null);
  const [chars, setChars] = useState(0);
  const ctrl = useRef<AbortController | null>(null);
  const start = (label: string) => {
    ctrl.current = new AbortController();
    setChars(0);
    setBusy(label);
    return ctrl.current.signal;
  };
  return { busy, chars, setChars, start, stop: () => setBusy(null), cancel: () => ctrl.current?.abort() };
}

function CollectionView({ r, ms }: { r: CollectionResult; ms: Material[] }) {
  const name = (id: string) => {
    const i = ms.findIndex((m) => m.id === id);
    return i >= 0 ? <span className="ref-chip" title={ms[i].title} key={id}>[{i + 1}]</span> : null;
  };
  return (
    <div className="insight">
      <section className="insight-lead">
        <h4>전체 개관</h4>
        <p>{r.overview}</p>
      </section>
      <div className="insight-grid">
        <section>
          <h4>주제 흐름</h4>
          <ul>{r.themes.map((t) => <li key={t.name}><b>{t.name}</b> {t.description} {t.materialIds.map(name)}</li>)}</ul>
        </section>
        <section className="hl-gap">
          <h4>연구 공백</h4>
          <ul>{r.gaps.map((g) => <li key={g.gap}><b>{g.gap}</b> <span className="muted">— {g.evidence}</span></li>)}</ul>
        </section>
        <section>
          <h4>공통 발견</h4>
          <ul>{r.agreements.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>
        <section>
          <h4>쟁점</h4>
          <ul>{r.debates.map((d) => <li key={d.issue}><b>{d.issue}</b> {d.positions} {d.materialIds.map(name)}</li>)}</ul>
        </section>
        <section className="hl-diff">
          <h4>내 연구의 차별점</h4>
          <ul>{r.differentiation.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>
        <section className="hl-diff">
          <h4>제안 연구 문제</h4>
          <ol>{r.researchQuestions.map((x) => <li key={x}>{x}</li>)}</ol>
        </section>
      </div>
      <section>
        <h4>자료별 역할 판단</h4>
        <table className="table compact">
          <thead><tr><th>#</th><th>자료</th><th>역할</th><th>AI 관련도</th><th>판단 이유</th></tr></thead>
          <tbody>
            {r.materialNotes.map((n) => {
              const i = ms.findIndex((m) => m.id === n.id);
              return (
                <tr key={n.id}>
                  <td>{i + 1}</td>
                  <td className="cell-title">{ms[i]?.title ?? n.id}</td>
                  <td><span className="chip">{n.role}</span></td>
                  <td><Relevance value={Math.min(5, Math.max(1, n.relevance))} /></td>
                  <td className="small">{n.reason}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      <div className="insight-grid">
        <section>
          <h4>더 찾아볼 검색어 (KCI)</h4>
          <div className="chips">{r.nextKeywords.map((k) => <a key={k} className="chip" href={`https://www.kci.go.kr/kciportal/po/search/poTotalSearList.kci?searchText=${encodeURIComponent(k)}`} target="_blank" rel="noreferrer">{k} ↗</a>)}</div>
        </section>
        <section>
          <h4>자료 구성의 한계</h4>
          <ul>{r.cautions.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>
      </div>
    </div>
  );
}

/** 분석 근거·범위·사용량 (AI 분석 결과와 근거를 구분해 보여 준다) */
function AnalysisMeta({ a }: { a: AnalysisT }) {
  const { project } = useProject();
  const vs = viewState(a.viewHash, project?.defaultView);
  return (
    <div className="analysis-meta small">
      <span className={vs === 'current' ? 'ok-tag' : vs === 'stale' ? 'warn-tag' : 'chip chip-muted'} title={vs === 'stale' ? '분석 후 기본 관점이 바뀌었습니다. 필요하면 직접 다시 분석하세요 (자동 재분석 안 함).' : undefined}>{VIEW_STATE_LABEL[vs]}</span>
      <span className="chip">{a.basis === 'fulltext' ? '원문 기반' : a.basis === 'abstract' ? '초록 기반' : '근거 범위 기록 없음'}</span>
      {a.scope && <span className="muted">범위: {a.scope}</span>}
      {a.usage && (
        <span className="muted">
          · {modelLabel(a.model)} · 입력 {a.usage.inputTokens.toLocaleString()} / 출력 {a.usage.outputTokens.toLocaleString()} 토큰 · 추정 {usd(a.usage.costUsd)}
        </span>
      )}
    </div>
  );
}

/** 분석에 실제로 보낸 원문 절을 원문 보관소에서 불러와 보여 준다 (원문이 다시 추출됐으면 알림) */
function UsedSource({ a, m }: { a: AnalysisT; m: Material }) {
  const [state, setState] = useState<{ note: string; sections: { title: string; pages: string; text: string }[] } | null>(null);
  if (a.basis !== 'fulltext' || !a.sources) return null;
  async function load() {
    const userId = authUser()?.id;
    const doc = userId && m.fulltext ? await loadFullText(userId, m.id) : undefined;
    if (!doc) return setState({ note: '원문을 불러오지 못했습니다 (이 기기와 클라우드에 없음).', sections: [] });
    const ids = new Set(a.sources!.sectionIds);
    const changed = doc.hash !== a.sources!.hash;
    setState({
      note: changed ? '분석 이후 원문이 다시 추출되어, 아래 내용은 분석 당시 보낸 원문과 다를 수 있습니다.' : `분석에 보낸 원문 ${ids.size}개 절 (PDF 전체가 아닌 선별 부분)`,
      sections: changed ? [] : doc.sections.filter((s) => ids.has(s.id)).map((s) => ({ title: s.title, pages: `${s.pageFrom}${s.pageTo !== s.pageFrom ? `-${s.pageTo}` : ''}`, text: s.text })),
    });
  }
  return (
    <details className="used-source small" onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && !state && void load()}>
      <summary>분석에 사용한 원문 보기</summary>
      {state && <p className="muted">{state.note}</p>}
      {state?.sections.map((s) => (
        <div key={s.title + s.pages}>
          <b>{s.title}</b> <span className="muted">p.{s.pages} · {s.text.length.toLocaleString()}자</span>
          <pre>{s.text}</pre>
        </div>
      ))}
    </details>
  );
}

const MATCH_LABEL = { exact: '원문 확인', similar: '의미 유사 · 문구 불일치', none: '원문 미확인' } as const;

function EvidenceList({ a }: { a: AnalysisT }) {
  if (!a.evidence?.length) return null;
  return (
    <div className="result-item span-2">
      <h4>원문 근거</h4>
      <ul className="evidence-list">
        {a.evidence.map((e, i) => {
          const mt = evidenceMatch(e);
          return (
            <li key={i}>
              <span className={mt === 'exact' ? 'ok-tag' : 'warn-tag'}>{MATCH_LABEL[mt]}</span>{' '}
              <span className="muted small">{e.section}{e.pages ? ` · p.${e.pages}` : ''}</span>
              {mt === 'exact' ? (
                <blockquote>{e.quote}</blockquote>
              ) : (
                <p className="paraphrase">
                  <span className="muted small">{mt === 'similar' ? 'AI가 원문을 바꿔 쓴 문장 (원문 문구 아님)' : 'AI가 제시한 문장 (원문에서 확인 안 됨)'}: </span>
                  {e.quote}
                </p>
              )}
              {e.point && <span className="small">→ {e.point}</span>}
            </li>
          );
        })}
      </ul>
      {a.evidence.some((e) => !e.verified) && <p className="warn-note small">‘원문 확인’이 아닌 문장은 직접 인용이 아니므로 학술 인용에 사용할 수 없습니다. 인용하려면 원문에서 해당 문장을 직접 찾아 확인하세요.</p>}
    </div>
  );
}

/** AI 분석 항목 하나: 보기 · 직접 수정 · 원본 보기 · 원본으로 되돌리기 (AI 원본은 그대로 보존) */
function EditableField({ a, m, k, className, children }: { a: AnalysisT; m: Material; k: EditKey; className?: string; children: (v: AnalysisT) => ReactNode }) {
  const { dispatch, toast } = useStore();
  const label = EDITABLE_FIELDS.find((f) => f.key === k)!.label;
  const list = isListKey(k);
  const edited = a.edits?.[k] !== undefined;
  const cur = withEdits(a);
  const text = (v: string | string[]) => (Array.isArray(v) ? v.join('\n') : v);
  // 수정 중인 내용은 이 논문·이 항목에만 묶는다 (다른 논문으로 바꾸면 버림)
  const [d, setD] = useState<{ id: string; text: string } | null>(null);
  const draft = d && d.id === m.id ? d.text : null;
  const setDraft = (text: string | null) => setD(text === null ? null : { id: m.id, text });
  const save = (next: AnalysisT, msg: string) => {
    dispatch({ type: 'update', id: m.id, patch: { analysis: next } });
    toast(msg);
  };
  return (
    <div className={`result-item ${className ?? ''}`}>
      <h4>
        {label} {edited && <span className="ok-tag small">수정됨</span>}
        {draft === null && <button type="button" className="btn-link small" onClick={() => setDraft(text(originalOf(cur, k)))}>수정</button>}
      </h4>
      {draft !== null ? (
        <div className="field-edit">
          <textarea rows={list ? 5 : 4} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label={`${label} 수정`} />
          {list && <span className="muted small">한 줄에 하나씩 입력합니다.</span>}
          <div className="actions">
            <button type="button" className="btn btn-sm btn-primary" onClick={() => { save(setEdit(a, k, list ? draft.split('\n') : draft), `‘${label}’ 수정본을 저장했습니다 (AI 원본은 보존).`); setDraft(null); }}>저장</button>
            <button type="button" className="btn btn-sm" onClick={() => setDraft(null)}>취소</button>
          </div>
        </div>
      ) : k !== 'rationale' && isEmptyValue(originalOf(cur, k)) ? (
        <p className="muted small">AI 분석 결과 없음 — ‘수정’으로 직접 입력할 수 있습니다.</p>
      ) : (
        children(cur)
      )}
      {edited && draft === null && (
        <details className="small edit-original">
          <summary>AI 원본 보기</summary>
          <pre>{text(originalOf(a, k)) || '(비어 있음)'}</pre>
          <button type="button" className="btn-link small" onClick={() => save(revertEdit(a, k), `‘${label}’을(를) AI 원본으로 되돌렸습니다.`)}>원본으로 되돌리기</button>
        </details>
      )}
    </div>
  );
}

function PaperView({ a, m }: { a: AnalysisT; m: Material }) {
  const F = (k: EditKey, render: (v: AnalysisT) => ReactNode, cls?: string) => <EditableField key={k} a={a} m={m} k={k} className={cls}>{render}</EditableField>;
  const n = editedKeys(a).length;
  return (
    <div className="result-grid">
      <div className="result-item span-2">
        <AnalysisMeta a={a} />
        {n > 0 && <p className="small muted">직접 수정한 항목 {n}개 — 화면·전체 분석에는 수정본을 쓰고, AI 원본은 각 항목의 ‘AI 원본 보기’에 보존됩니다.</p>}
        <UsedSource a={a} m={m} />
      </div>
      {F('summary', (v) => <p>{v.summary}</p>, 'span-2')}
      {F('topic', (v) => <p>{v.topic}</p>)}
      {F('rationale', (v) => <p><Relevance value={v.relevance} /> {v.rationale}</p>)}
      {F('method', (v) => <p>{v.method}</p>)}
      {F('findings', (v) => <p>{v.findings}</p>)}
      {F('connection', (v) => <p>{v.connection}</p>, 'span-2')}
      {F('insights', (v) => <ul>{v.insights.map((i) => <li key={i}>{i}</li>)}</ul>, 'span-2')}
      {F('limitations', (v) => <p>{v.limitations}</p>)}
      {F('usageIdea', (v) => <p>{v.usageIdea}</p>)}
      {F('citationCandidate', (v) => <p>{v.citationCandidate}</p>, 'span-2')}
      {F('keywords', (v) => <div className="chips">{v.keywords.map((k) => <span key={k} className="chip">{k}</span>)}</div>, 'span-2')}
      <EvidenceList a={a} />
    </div>
  );
}

const hasBody = (m: Material) => (m.abstract ? '초록' : m.content ? '본문' : m.myView ? '메모만' : '제목만');
/** 전체 분석에서 이 자료를 무엇으로 읽는지 */
const collectionSource = (m: Material, basis: AnalysisBasis) =>
  m.analysis?.analyzedAt ? '저장된 분석' : basis === 'fulltext' && m.fulltext ? '원문 일부' : hasBody(m);

interface Pending {
  title: string;
  estimate: Estimate;
  notes: string[];
  warnings?: string[];
  /** 실행할 수 없는 이유 */
  blocked?: string;
  /** 원문 조각 확인·선택 화면 */
  picker?: ReactNode;
  run: () => Promise<void>;
}

export function Analysis() {
  const { state, dispatch, toast } = useStore();
  // 분석이 끝난 시점의 최신 자료 (분석 중 저장한 수정본까지 보관하기 위해)
  const latest = useRef(state.materials);
  latest.current = state.materials;
  const { project, materials } = useProject();
  const nav = useNav();
  const conn = useConnections();
  const [tab, setTab] = useState<Tab>('all');
  const [brief, setBrief] = useState<AnalysisBrief>({ topic: '', keywords: [], view: '' });
  const [kwText, setKwText] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<{ r: CollectionResult; ms: Material[] } | null>(null);
  const run = useRunner();
  const [cost] = useCostSettings();
  const [basis, setBasis] = useState<AnalysisBasis>('abstract');
  const [model, setModel] = useState(cost.model);
  const [pending, setPending] = useState<Pending | null>(null);
  useEffect(() => setModel(cost.model), [cost.model]);

  useEffect(() => {
    if (!project) return;
    setBrief({ topic: project.topic, keywords: project.keywords, view: project.defaultView });
    setKwText(project.keywords.join(', '));
    // 프로젝트마다 저장된 분석 대상을 복원 (정한 적이 없으면 전체)
    setPicked(restorePicks(project, materials).picked);
    setResult(null);
  }, [project?.id]);
  // 프로젝트 정보 수정 등 다른 곳에서 기본 관점을 저장하면 여기에도 같은 값을 보여 준다
  useEffect(() => {
    if (project) setBrief((b) => ({ ...b, view: project.defaultView }));
  }, [project?.defaultView]);

  const selected = materials.find((m) => m.id === state.selectedId) ?? null;
  const targets = useMemo(() => materials.filter((m) => picked.has(m.id)), [materials, picked]);
  const keywords = kwText.split(',').map((k) => k.trim()).filter(Boolean);

  if (!project)
    return (
      <>
        <PageHeader title="AI 분석" desc="모은 자료 전체를 AI가 어떻게 판단하는지 확인합니다." />
        <NeedProject onCreate={nav.newProject} />
      </>
    );

  const ready = () => {
    if (!conn.ai) {
      toast('Claude API 키가 필요합니다. 연구 설정 → AI 설정에서 입력하세요.', 'error');
      return false;
    }
    if (!brief.topic.trim() || !keywords.length) {
      toast('분석 주제와 키워드를 1개 이상 입력하세요. AI는 이 기준으로 자료를 판단합니다.', 'error');
      return false;
    }
    // AI 분석·집필·분류는 저장된 프로젝트 기본 관점만 쓴다
    if (brief.view !== project!.defaultView) {
      toast('기본 관점 수정 내용이 아직 저장되지 않았습니다. ‘프로젝트 기본값으로 저장’을 누른 뒤 실행하세요. (AI 분석·집필·분류는 저장된 관점만 사용)', 'error');
      return false;
    }
    const blocked = viewBlockReason(project!.defaultView, 'AI 분석');
    if (blocked) {
      toast(blocked, 'error');
      return false;
    }
    return true;
  };
  const fullBrief = (): AnalysisBrief => ({ ...brief, topic: brief.topic.trim(), keywords, view: project!.defaultView });

  /** 원문 기반일 때 저장된 원문을 읽는다 (이 기기 → 클라우드). 못 읽은 자료는 결과에서 빠진다 */
  async function loadDocs(ms: Material[]): Promise<Map<string, FullTextDoc>> {
    const userId = authUser()?.id;
    const docs = new Map<string, FullTextDoc>();
    if (!userId) return docs;
    for (const m of ms) {
      if (!m.fulltext) continue;
      const d = await loadFullText(userId, m.id, m.fulltext.hash);
      if (d) docs.set(m.id, d);
    }
    return docs;
  }

  async function runAll() {
    if (!ready()) return;
    if (targets.length < 2) return toast('전체 분석은 자료 2건 이상을 선택하세요. 한 편은 "선택 논문 분석"을 사용하세요.', 'info');
    const b = fullBrief();
    const needDocs = basis === 'fulltext' ? targets.filter((m) => !m.analysis?.analyzedAt && m.fulltext) : [];
    const docs = await loadDocs(needDocs);
    const req = collectionRequest(b, project!, targets, basis, docs);
    const schemaTokens = estimateTokens(JSON.stringify(COLLECTION_SCHEMA));
    const est = estimate(model, [{ label: '전체 분석', inputTokens: req.inputTokens + schemaTokens, maxOutputTokens: COLLECTION_MAX_TOKENS }], cost);
    const missing = needDocs.length - docs.size;
    setPending({
      title: '전체 분석 실행 확인',
      estimate: est,
      notes: [
        `근거 구성: ${req.scope}`,
        basis === 'fulltext' && !needDocs.length ? '분석이 없는 자료 중 원문이 등록된 자료가 없어, 원문 보충 없이 진행합니다.' : '',
        missing > 0 ? `원문을 불러오지 못한 자료 ${missing}건은 초록·서지로만 분석합니다 (원문 다시 등록 필요).` : '',
      ].filter(Boolean),
      warnings: basis === 'fulltext' ? needDocs.filter((m) => docs.has(m.id)).flatMap((m) => fullTextWarnings(m).map((w) => `${m.title}: ${w}`)).slice(0, 6) : [],
      run: () => execAll(b, req.content, req.scope),
    });
  }

  async function execAll(b: AnalysisBrief, content: string, scope: string) {
    // API 호출 직전에 다시 확인 (확인창이 열린 뒤 관점을 지운 경우 등)
    const blocked = viewBlockReason(b.view, 'AI 분석');
    if (blocked) return toast(blocked, 'error');
    const signal = run.start('all');
    try {
      const { data, model: used, usage } = await generate<CollectionResult>({
        system: ANALYSIS_SYSTEM,
        content,
        schema: COLLECTION_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: COLLECTION_MAX_TOKENS,
        model,
        onProgress: run.setChars,
        signal,
      });
      const cost$ = usage ? usageCost(model, usage, cost.prices) : undefined;
      setResult({ r: data, ms: targets });
      dispatch({
        type: 'addOutput',
        output: {
          id: uid(),
          projectId: project!.id,
          kind: '전체 분석',
          viewHash: viewHash(b.view),
          title: `전체 분석 — ${b.keywords.slice(0, 3).join(', ')} (${targets.length}건)`,
          createdAt: new Date().toISOString(),
          model: used,
          content: `${collectionToMarkdown(data, b, targets)}\n\n## 분석 정보\n- 근거: ${basis === 'fulltext' ? '원문 기반' : '초록 기반'} — ${scope}\n- 모델: ${modelLabel(used)}${usage ? `\n- 사용 토큰: 입력 ${usage.inputTokens.toLocaleString()} · 출력 ${usage.outputTokens.toLocaleString()} · 추정 비용 ${usd(cost$ ?? 0)}` : ''}`,
          materialIds: targets.map((m) => m.id),
        },
      });
      dispatch({ type: 'log', event: { projectId: project!.id, kind: '분석', text: `자료 ${targets.length}건 전체 분석을 실행했습니다.` } });
      toast(`전체 분석을 마쳤습니다${cost$ !== undefined ? ` (추정 비용 ${usd(cost$)})` : ''}. 결과는 AI 결과물 보관함에도 저장됩니다.`);
    } catch (e) {
      toast(e instanceof AiError ? e.message : String(e), 'error');
    } finally {
      run.stop();
    }
  }

  async function runOne(m: Material) {
    if (!ready()) return;
    const b = fullBrief();
    let doc: FullTextDoc | undefined;
    if (basis === 'fulltext') {
      if (!m.fulltext) return toast('이 논문에는 등록된 원문이 없습니다. 아래에서 PDF 원문을 등록하거나 초록 기반으로 분석하세요.', 'error');
      doc = (await loadDocs([m])).get(m.id);
      if (!doc) return toast('원문을 불러오지 못했습니다 (이 기기와 클라우드 모두 없음 또는 손상). PDF를 다시 등록하거나 초록 기반으로 분석하세요.', 'error');
    }
    const key = paperCacheKey(m, basis, model, b);
    if (cacheHit(m, key) && !window.confirm('같은 근거·분석 기준·모델로 분석한 결과가 이미 있어 다시 호출하지 않아도 됩니다.\n그래도 새로 분석할까요? (비용 발생)')) return;
    // 원문 예산: 입력 한도의 80% 안에서 (한국어는 글자 ≈ 토큰)
    const budget = Math.max(4000, Math.min(PAPER_FULLTEXT_CHARS, Math.floor(cost.maxInputTokens * 0.8) - 4000));
    const autoReq = paperRequest(b, project!, m, basis, doc, budget);
    const autoIds = autoReq.selection?.sections.map((s) => s.id) ?? [];
    // 확인창을 (다시) 그린다: pick이 없으면 자동 선택, 있으면 직접 고른 조각으로 요청을 새로 만든다 → 표시·비용·전송 내용이 같은 요청에서 나온다
    const show = (pick?: string[]) => {
      const manual = !!doc && !!pick && !(pick.length === autoIds.length && pick.every((id, i) => id === autoIds[i]));
      const req = manual ? paperRequest(b, project!, m, basis, doc, budget, pick) : autoReq;
      const runKey = manual && key ? `${key}|pick:${textHash(pick!.join(','))}` : key;
      const ids = req.selection?.sections.map((s) => s.id) ?? [];
      const chars = req.selection?.chars ?? 0;
      setPending({
        title: '논문 분석 실행 확인',
        estimate: estimate(model, [req.plan], cost),
        notes: [
          `근거: ${basis === 'fulltext' ? '원문 기반' : '초록 기반'} — ${req.scope}`,
          m.analysis?.analyzedAt ? '이 논문의 기존 AI 분석은 새 결과로 바뀝니다. 나의 관점·연구 기록은 그대로입니다.' : '',
          '직접 수정한 항목이 있으면(분석 중 저장한 수정 포함) 새 분석으로 바뀌기 전에 수정본 그대로 분석 기록에 따로 보관합니다.',
        ].filter(Boolean),
        // 장·절 인식 경고는 직접 선택할 때도 참고로 보여 준다
        warnings: basis === 'fulltext' ? [...fullTextWarnings(m), ...(autoReq.selection?.warnings ?? [])] : [],
        blocked: doc ? (!ids.length ? '보낼 원문 조각을 하나 이상 선택하세요.' : chars > budget ? `선택한 원문이 ${chars.toLocaleString()}자로 한도 ${budget.toLocaleString()}자를 넘습니다. 일부 조각을 해제하세요.` : undefined) : undefined,
        picker: doc ? <SectionPicker doc={doc} ids={ids} autoIds={autoIds} budget={budget} sent={sectionsBlock(req.selection?.sections ?? [])} onChange={(next) => show(next)} /> : undefined,
        run: () => execOne(m, req, doc, runKey, b.view),
      });
    };
    show();
  }

  async function execOne(m: Material, req: PaperRequest, doc: FullTextDoc | undefined, key: string | null, view: string) {
    const blocked = viewBlockReason(view, 'AI 분석');
    if (blocked) return toast(blocked, 'error');
    const signal = run.start('one');
    try {
      const { data, model: used, usage } = await generate<Parameters<typeof finishPaper>[0]['data']>({
        system: req.system,
        content: req.content,
        schema: req.schema,
        maxTokens: req.maxTokens,
        model,
        onProgress: run.setChars,
        signal,
      });
      const a = finishPaper({ viewHash: viewHash(view), data, basis: doc ? 'fulltext' : 'abstract', doc, scope: req.scope, model: used || model, usage, prices: cost.prices, cacheKey: key, sectionIds: req.selection?.sections.map((s) => s.id) });
      const prev = latestEdited(latest.current, m.id);
      if (prev) dispatch({ type: 'addOutput', output: { id: uid(), projectId: project!.id, kind: '개별 분석', title: `논문 분석 (수정본 보관) — ${m.title}`, createdAt: new Date().toISOString(), model: prev.model ?? model, content: paperToMarkdown(withEdits(prev), m), materialIds: [m.id] } });
      dispatch({ type: 'update', id: m.id, patch: { analysis: a } });
      const evidence = a.evidence?.length
        ? `\n\n## 원문 근거\n${evidenceMarkdown(a.evidence)}`
        : '';
      const info = `\n\n## 분석 정보\n- 근거: ${a.basis === 'fulltext' ? '원문 기반' : '초록 기반'} — ${a.scope}\n- 모델: ${modelLabel(a.model)}${a.usage ? `\n- 사용 토큰: 입력 ${a.usage.inputTokens.toLocaleString()} · 출력 ${a.usage.outputTokens.toLocaleString()} · 추정 비용 ${usd(a.usage.costUsd)}` : ''}`;
      dispatch({
        type: 'addOutput',
        output: { id: uid(), projectId: project!.id, kind: '개별 분석', title: `논문 분석 — ${m.title}`, createdAt: new Date().toISOString(), model: a.model ?? model, content: paperToMarkdown(a, m) + evidence + info, materialIds: [m.id] },
      });
      dispatch({ type: 'log', event: { projectId: project!.id, kind: '분석', text: `'${m.title}' 논문을 분석했습니다 (${a.basis === 'fulltext' ? '원문' : '초록'} 기반).` } });
      toast(`논문 분석을 마쳤습니다${a.usage ? ` (추정 비용 ${usd(a.usage.costUsd)})` : ''}.`);
    } catch (e) {
      toast(e instanceof AiError ? e.message : String(e), 'error');
    } finally {
      run.stop();
    }
  }

  /** 분석 대상 변경 → 화면과 프로젝트에 함께 저장 (프로젝트 전환·새로고침 후 복원) */
  const setPicks = (next: Set<string>) => {
    setPicked(next);
    if (project) dispatch({ type: 'updateProject', id: project.id, patch: picksPatch(next, materials) });
  };
  const togglePick = (id: string) => {
    const n = new Set(picked);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setPicks(n);
  };
  const addedLater = project ? addedSincePicks(project, materials) : [];

  return (
    <>
      <PageHeader
        title="AI 분석"
        desc="모아 둔 자료를 AI가 내 주제·키워드 기준으로 판단하고 인사이트를 줍니다. (원고 작성은 AI 집필에서)"
        badges={<StatusBadge s="ai">{modelLabel(model)}</StatusBadge>}
      />

      <Card title="① 분석 기준 — AI에게 주제와 키워드를 알려 주세요" className="brief-card">
        <div className="form-grid">
          <label className="span-2">
            분석 주제 <b className="req">*</b>
            <input value={brief.topic} onChange={(e) => setBrief({ ...brief, topic: e.target.value })} placeholder="예: AI 모션그래픽을 활용한 중국 드라마 문화교육 콘텐츠" />
          </label>
          <label className="span-2">
            키워드 (쉼표 구분) <b className="req">*</b>
            <input value={kwText} onChange={(e) => setKwText(e.target.value)} placeholder="예: 모션그래픽, 문화교육, 중국 드라마, 생성형 AI" />
          </label>
          <div className="span-2">
            <BaseViewField
              value={brief.view}
              onChange={(v) => setBrief({ ...brief, view: v })}
              note="AI 분석·집필·분류는 저장된 관점만 사용합니다. 고친 뒤 아래 ‘프로젝트 기본값으로 저장’을 눌러 주세요."
            />
            {brief.view !== project.defaultView && <p className="warn-note small">기본 관점 수정 내용이 아직 저장되지 않았습니다. AI 분석·집필·분류는 저장된 관점만 사용하므로, ‘프로젝트 기본값으로 저장’ 후 실행하세요.</p>}
          </div>
          <label className="span-2">
            이번에 특히 알고 싶은 것 (선택)
            <input value={brief.question ?? ''} onChange={(e) => setBrief({ ...brief, question: e.target.value })} placeholder="예: 선행연구에서 다루지 않은 부분은? 내 연구 방법의 근거가 되는 자료는?" />
          </label>
        </div>
        <div className="actions">
          <button
            className="btn btn-sm"
            onClick={() => {
              dispatch({ type: 'updateProject', id: project.id, patch: { topic: brief.topic.trim() || project.topic, keywords, defaultView: brief.view } });
              toast('프로젝트의 주제·키워드로 저장했습니다.');
            }}
          >
            프로젝트 기본값으로 저장
          </button>
          {!checkView(brief.view).ok && <span className="warn-tag">기본 관점 {checkView(brief.view).missing.toLocaleString()}자 부족 — 신규 분석·재분석 불가</span>}
          {!conn.ai && <span className="warn-tag">Claude API 키 필요 — <button className="link small" onClick={nav.openSettings}>설정</button></span>}
        </div>
      </Card>

      <div className="tabs analysis-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'active' : ''} onClick={() => setTab('all')}>
          <b>전체 분석</b>
          <small>모은 자료 전체를 종합 분석</small>
        </button>
        <button role="tab" aria-selected={tab === 'one'} className={tab === 'one' ? 'active' : ''} onClick={() => setTab('one')}>
          <b>선택 논문 분석</b>
          <small>한 편을 깊게 분석</small>
        </button>
        <button role="tab" aria-selected={tab === 'triage'} className={tab === 'triage' ? 'active' : ''} onClick={() => setTab('triage')}>
          <b>자료 분류 · 선별</b>
          <small>핵심·보조 자료 가려내기</small>
        </button>
        <button role="tab" aria-selected={tab === 'pdf'} className={tab === 'pdf' ? 'active' : ''} onClick={() => setTab('pdf')}>
          <b>PDF 원문 확보</b>
          <small>공개 원문 찾기·등록</small>
        </button>
        <button role="tab" aria-selected={tab === 'synth'} className={tab === 'synth' ? 'active' : ''} onClick={() => setTab('synth')}>
          <b>종합 분석</b>
          <small>비교 카드·주제별·최종 종합</small>
        </button>
        <button role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
          <b>분석 기록</b>
          <small>저장된 AI 결과물</small>
        </button>
      </div>

      {tab !== 'history' && (
        <div className="analysis-mode">
          <b className="small">분석 근거</b>
          <label className="radio"><input type="radio" name="basis" checked={basis === 'abstract'} onChange={() => setBasis('abstract')} disabled={!!run.busy} />초록 기반</label>
          <label className="radio"><input type="radio" name="basis" checked={basis === 'fulltext'} onChange={() => setBasis('fulltext')} disabled={!!run.busy} />원문 기반 <small className="muted">(PDF 전체가 아니라 초록·서론·결론과 주제 관련 장·절을 골라 최대 {PAPER_FULLTEXT_CHARS.toLocaleString()}자만 전송, 참고문헌 제외)</small></label>
          <ModelSelect value={model} onChange={setModel} disabled={!!run.busy} />
          <span className="muted small">분석 1회 한도: 입력 {cost.maxInputTokens.toLocaleString()} 토큰 · {usd(cost.maxCostUsd)}</span>
        </div>
      )}

      {tab === 'all' && (
        <>
          <Card
            title={`② 분석 대상 리스트 (${targets.length} / ${materials.length}건 선택)`}
            extra={
              <div className="btn-group">
                <button className="link small" onClick={() => setPicks(new Set(materials.map((m) => m.id)))}>모두 선택</button>
                <button className="link small" onClick={() => setPicks(new Set())}>선택 해제</button>
              </div>
            }
          >
            {addedLater.length > 0 && (
              <p className="notice small">
                분석 대상을 정한 뒤 새로 추가된 자료 {addedLater.length}건은 대상에 넣지 않았습니다.{' '}
                <button className="link small" onClick={() => setPicks(new Set([...picked, ...addedLater.map((m) => m.id)]))}>모두 대상에 추가</button>
              </p>
            )}
            {materials.length === 0 ? (
              <Empty>이 프로젝트에 자료가 없습니다. <button className="link" onClick={() => nav.go('collect')}>자료 수집</button>에서 추가하세요.</Empty>
            ) : (
              <table className="table compact">
                <thead>
                  <tr><th className="cb" /><th>#</th><th>자료</th><th>저자 · 연도</th><th>AI가 읽을 내용</th><th>내 관점</th><th>관련도</th></tr>
                </thead>
                <tbody>
                  {materials.map((m, i) => (
                    <tr key={m.id} className="clickable" onClick={() => togglePick(m.id)}>
                      <td className="cb"><input type="checkbox" checked={picked.has(m.id)} readOnly /></td>
                      <td className="muted">{i + 1}</td>
                      <td className="cell-title">{m.title}</td>
                      <td className="small">{[bibAuthors(m.bib).slice(0, 2).join(', '), m.bib?.year].filter(Boolean).join(' · ') || '-'}</td>
                      <td><span className={collectionSource(m, basis) === '제목만' ? 'warn-tag' : 'chip'}>{collectionSource(m, basis)}</span>{m.fulltext && <span className="chip chip-muted">원문</span>}</td>
                      <td>{hasMyView(m) ? <span className="ok-tag">있음</span> : <span className="muted small">-</span>}</td>
                      <td><Relevance value={m.relevance} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="actions">
              <button className="btn btn-primary btn-lg" onClick={runAll} disabled={!!run.busy || targets.length < 2}>
                {run.busy === 'all' ? `AI가 자료 ${targets.length}건을 읽는 중… ${run.chars ? `(${run.chars.toLocaleString()}자 작성)` : ''}` : `③ 전체 분석 실행 (${targets.length}건)`}
              </button>
              {run.busy === 'all' && <button className="btn btn-sm" onClick={run.cancel}>취소</button>}
              <span className="muted small">저장된 논문별 분석이 있으면 그 결과를 재사용하고, 없는 자료만 초록{basis === 'fulltext' ? '·원문 일부(자료당 최대 1,500자)' : ''}를 보냅니다. 실행 전에 예상 비용을 확인합니다.</span>
            </div>
          </Card>
          {result && (
            <Card title="AI 전체 분석 결과" extra={<StatusBadge s="ai">AI 판단 · 연구자 검토 필요</StatusBadge>} className="result ai-outline">
              <CollectionView r={result.r} ms={result.ms} />
            </Card>
          )}
        </>
      )}

      {tab === 'one' && (
        <div className="analysis-layout">
          <Card title="분석할 논문 선택" className="pick-list">
            {materials.length === 0 ? (
              <Empty>자료가 없습니다.</Empty>
            ) : (
              <ul>
                {materials.map((x) => (
                  <li key={x.id}>
                    <button className={x.id === state.selectedId ? 'active' : ''} onClick={() => dispatch({ type: 'select', id: x.id })}>
                      <SourceTag type={x.sourceType} />
                      <span>{x.title}</span>
                      {x.analysis?.analyzedAt && <i className="dot" title="AI 분석 완료" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <div className="analysis-main">
            {!selected ? (
              <Card><Empty>왼쪽에서 분석할 논문을 선택하세요.</Empty></Card>
            ) : (
              <>
                <Card className="analysis-head">
                  <div className="analysis-title">
                    <div>
                      <SourceTag type={selected.sourceType} />
                      <h2>{selected.title}</h2>
                      <span className="muted small">AI가 읽을 내용: {basis === 'fulltext' ? (selected.fulltext ? `원문 ${selected.fulltext.chars.toLocaleString()}자 중 선별한 장·절 최대 ${Math.min(selected.fulltext.chars, PAPER_FULLTEXT_CHARS).toLocaleString()}자 (PDF 전체 아님)` : '원문 없음 — PDF 원문 등록 필요') : hasBody(selected)}</span>
                    </div>
                    <button className="btn btn-primary" disabled={!!run.busy} onClick={() => runOne(selected)}>
                      {run.busy === 'one' ? `분석 중… ${run.chars ? `(${run.chars.toLocaleString()}자)` : ''}` : selected.analysis?.analyzedAt ? '다시 분석' : '이 논문 AI 분석'}
                    </button>
                  </div>
                </Card>
                {selected.analysis?.analyzedAt ? (
                  <Card title="AI 논문 분석" extra={<StatusBadge s="ai">{modelLabel(selected.analysis.model)}</StatusBadge>} className="result ai-outline">
                    <PaperView key={selected.id} a={selected.analysis} m={selected} />
                  </Card>
                ) : selected.analysis ? (
                  <Card><Empty>이전 버전의 Demo 분석만 있습니다. "이 논문 AI 분석"으로 실제 분석을 실행하세요.</Empty></Card>
                ) : null}
                <FullTextPanel m={selected} />
                <ResearcherNotes m={selected} />
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'triage' && (
        <TriagePanel
          key={project.id}
          project={project}
          materials={materials}
          picked={picked}
          unsavedView={brief.view !== project.defaultView}
          onUseSelected={(ids) => {
            setPicks(new Set(ids));
            setTab('all');
            toast(`최종 선택 자료 ${ids.length}건을 전체 분석 대상으로 가져왔습니다. 대상을 확인하고 필요하면 해제한 뒤 직접 실행하세요 (자동 실행 안 함).`, 'info');
          }}
        />
      )}

      {tab === 'pdf' && <PdfAcquirePanel key={project.id} project={project} materials={materials} picked={picked} />}

      {tab === 'synth' && <SynthesisPanel key={project.id} project={project} materials={materials} picked={picked} unsavedView={brief.view !== project.defaultView} />}

      {tab === 'history' && <OutputList kinds={['전체 분석', '개별 분석', '종합 분석']} title="분석 기록 (AI 결과물)" />}
      {pending && (
        <CostConfirm
          title={pending.title}
          estimate={pending.estimate}
          settings={cost}
          notes={pending.notes}
          warnings={pending.warnings}
          blocked={pending.blocked}
          onClose={() => setPending(null)}
          onConfirm={() => {
            const go = pending.run;
            setPending(null);
            void go();
          }}
        >
          {pending.picker}
        </CostConfirm>
      )}
    </>
  );
}
