import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SYNTH_SECTIONS, type ThesisFigure, type Claim, type EvidenceRef, type Material, type Project, type SynthesisDoc, type SynthesisMeta } from '../types';
import { useStore } from '../store';
import { authUser } from '../lib/auth';
import { generate } from '../lib/ai';
import { estimate, modelLabel, usageCost, usd } from '../lib/ai-cost';
import { overflowReserveUsd } from '../lib/output-limit';
import { loadFullText } from '../lib/fulltext-store';
import type { FullTextDoc } from '../lib/fulltext';
import { uid } from '../lib/utils';
import { finalSelectedIds, effectiveTriage } from '../lib/triage';
import { planCompare, runCompare } from '../lib/compare';
import { SECTION_LABEL, coverageOf, groupByTopic, planSynthesis, runSynthesis } from '../lib/synthesize';
import { effectiveResult, newSynthesisDoc, revertClaimEdit, setClaimEdit, synthesisCriteria, synthesisState } from '../lib/synthesis';
import { browserSynthesisStore, SynthesisConflictError, type SynthesisStore } from '../lib/synthesis-store';
import { CostConfirm, ModelSelect, useCostSettings } from './CostConfirm';
import { Card, Empty, StatusBadge } from './ui';
import { SynthesisVisuals } from './SynthesisVisuals';
import { dedupeEvidence, evidenceWhere } from '../lib/synth-viz';
import { MAX_FIGURES } from '../lib/figures';
import { useNav } from './ProjectDialog';

const KIND = { supported: ['근거로 뒷받침', 'ok-tag'], inference: ['추론', 'chip'], insufficient: ['근거 부족', 'warn-tag'] } as const;
const MATCH = { exact: '문구 일치', similar: '문구 유사', none: '문구 불일치', unchecked: '문구 확인 전' } as const;
const SUPPORT = { supports: '주장 뒷받침', partial: '일부 뒷받침', contradicts: '주장과 반대', unrelated: '주장과 무관', unchecked: '뒷받침 확인 전' } as const;

interface RunState {
  running: boolean;
  stage: string;
  message?: string;
  tone?: 'info' | 'error' | 'success';
  /** 비교 카드 단계에서 멈춤 — 완료된 카드는 저장돼 있어 다시 실행하면 남은 자료만 (이어서 실행 버튼 표시) */
  compareResume?: boolean;
}

/**
 * AI 분석 › 종합 분석: 비교 카드 → 주제별 → 최종 종합. 결과는 비공개 Storage·IndexedDB에, 목록 요약만 프로젝트에.
 * 기존 '전체 분석'과 분석 기록은 그대로 두고, 이 탭은 최종 선택 자료 기반의 근거 연결 종합을 맡는다.
 */
export function SynthesisPanel({ project, materials, picked, unsavedView }: { project: Project; materials: Material[]; picked: Set<string>; unsavedView: boolean }) {
  const { state, dispatch, toast, saveBlocked } = useStore();
  const nav = useNav();
  const [cost] = useCostSettings();
  const [model, setModel] = useState(cost.writingModel);
  const finals = useMemo(() => new Set(finalSelectedIds(materials)), [materials]);
  const [scope, setScope] = useState<'final' | 'picked'>(finals.size ? 'final' : 'picked');
  const [run, setRun] = useState<RunState>({ running: false, stage: '' });
  /** 실행 확인 (resume이 있으면 이어서 실행: 남은 단계만) */
  const [confirm, setConfirm] = useState<null | { docs: Map<string, FullTextDoc>; resume?: SynthesisDoc }>(null);
  const [view, setView] = useState<SynthesisDoc | null>(null);
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const storeP = useRef<Promise<SynthesisStore> | null>(null);
  const latest = useRef(state.materials);
  latest.current = state.materials;
  const blockedRef = useRef(saveBlocked);
  blockedRef.current = saveBlocked;
  const userId = authUser()?.id ?? '';
  const store = () => (storeP.current ??= browserSynthesisStore());
  useEffect(() => () => ctrl.current?.abort(), []);

  // 삭제된 프로젝트·초기화로 남은 종합 분석 파일 정리 (실패분은 다음에 다시)
  useEffect(() => {
    const trash = state.synthesisTrash ?? [];
    if (!userId || !trash.length) return;
    void store()
      .then((s) => s.purgeTrash(userId, trash))
      .then((left) => left.length !== trash.length && dispatch({ type: 'setSynthesisTrash', trash: left }))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, (state.synthesisTrash ?? []).length]);

  const targets = useMemo(() => materials.filter((m) => (scope === 'final' ? finals.has(m.id) : picked.has(m.id))), [materials, scope, finals, picked]);
  const metas = useMemo(() => (state.syntheses ?? []).filter((s) => s.projectId === project.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [state.syntheses, project.id]);
  const current = useMemo(() => synthesisCriteria(project, targets, model), [project, targets, model]);
  const groups = useMemo(() => groupByTopic(targets), [targets]);
  const cov = coverageOf(groups, targets);
  const stats = {
    fulltext: targets.filter((m) => m.fulltext).length,
    cards: targets.filter((m) => m.compare).length,
    classified: targets.filter((m) => effectiveTriage(m)).length,
    unclassified: targets.filter((m) => !effectiveTriage(m)?.topics.length).length,
  };
  const blocked = unsavedView ? '기본 관점 수정 내용이 아직 저장되지 않았습니다. 위 ‘프로젝트 기본값으로 저장’을 누른 뒤 실행하세요.' : planSynthesis(project, targets, newSynthesisDoc(project, targets, model, 'preview'), cost).blocked;

  const saveMeta = (meta: SynthesisMeta) => dispatch({ type: 'upsertSynthesis', meta });

  async function loadDocs(ms: Material[]) {
    const docs = new Map<string, FullTextDoc>();
    for (const m of ms) if (m.fulltext && userId) { const d = await loadFullText(userId, m.id, m.fulltext.hash).catch(() => undefined); if (d) docs.set(m.id, d); }
    return docs;
  }

  async function prepare() {
    if (!userId) return toast('로그인이 필요합니다.', 'error');
    if (!targets.length) return toast('분석할 자료가 없습니다. 최종 선택하거나 분석 대상을 고르세요.', 'error');
    setConfirm({ docs: await loadDocs(targets) });
  }

  /** 단계 결과 저장 (서버 상태 저장이 막혔으면 멈춤 · 클라우드 실패는 이 기기에 남김) */
  const saver = (s: SynthesisStore) => async (d: SynthesisDoc) => {
    if (blockedRef.current) throw new Error(SAVE_STOP);
    const r = await s.save(userId, d, d.revision);
    saveMeta(r.meta);
    return r.doc;
  };

  const SAVE_STOP = '서버 저장이 실패한 상태라 멈췄습니다. 화면 위 저장 실패 안내에서 다시 저장한 뒤 ‘이어서 실행’하세요';
  /** 서버 상태 저장이 막혀 있으면 AI를 더 부르지 않는다 (앞 단계 결과가 서버에 반영되지 않은 채 비용만 쓰지 않도록) */
  const guarded: typeof generate = (o) => (blockedRef.current ? Promise.reject(new Error(SAVE_STOP)) : generate(o));

  async function execute(docs: Map<string, FullTextDoc>, resume?: SynthesisDoc) {
    setConfirm(null);
    if (blockedRef.current) return finish(`${SAVE_STOP}.`, 'error');
    const c = new AbortController();
    ctrl.current = c;
    const s = await store();
    let compareRetries = 0;
    try {
      let doc = resume;
      const ids = resume ? resume.materialIds : targets.map((m) => m.id);
      if (!doc) {
        // 1) 비교 카드 (지문이 같으면 다시 부르지 않음)
        setRun({ running: true, stage: '비교 카드' });
        const cp = planCompare(targets, project, model, cost, docs);
        cp.local.forEach((card, id) => dispatch({ type: 'update', id, patch: { compare: card } }));
        const cr = await runCompare(project, cp, targets, {
          model,
          generate: guarded,
          signal: c.signal,
          blocked: () => blockedRef.current,
          onBatch: (cards, info) => {
            cards.forEach((card, id) => dispatch({ type: 'update', id, patch: { compare: card } }));
            setRun({ running: true, stage: `비교 카드 ${info.batch}/${info.batches}${info.retries ? ` · 출력 초과로 나눠 다시 요청 ${info.retries}회` : ''}` });
          },
        });
        compareRetries = cr.retries;
        if (!cr.completed) {
          const extra = cr.retries || cr.wasted.length ? ` 출력 초과로 나눠 다시 요청 ${cr.retries}회${cr.wasted.length ? ` · 끊긴 요청 사용 약 ${usd(cr.wasted.reduce((n, u) => n + usageCost(model, u, cost.prices), 0))}` : ''}.` : '';
          const tail = ' 완료된 비교 카드는 저장되어 있어 ‘이어서 실행’하면 남은 자료만 다시 만듭니다.';
          return finish(cr.reason === 'stopped' ? `중단했습니다.${extra}${tail}` : `${cr.message ?? '비교 카드를 만들지 못했습니다.'}${extra}${tail}`, cr.reason === 'stopped' ? 'info' : 'error', true);
        }
        // 2) 새 종합 (실행할 때마다 새 결과 — 이전 결과를 덮어쓰지 않음)
        await new Promise((r) => setTimeout(r, 0));
        const now = latest.current.filter((m) => ids.includes(m.id));
        const first = await s.save(userId, newSynthesisDoc(project, now, model, uid()), 0, { title: `종합 분석 (${now.length}편)` });
        saveMeta(first.meta);
        doc = first.doc;
      }
      setRun({ running: true, stage: '주제별·최종 종합' });
      const tg = latest.current.filter((m) => doc!.materialIds.includes(m.id));
      const res = await runSynthesis(project, tg, doc, { generate: guarded, save: saver(s), docs, signal: c.signal, cost, costOf: (u) => usageCost(doc!.model, u, cost.prices) });
      setView(res.doc);
      const retries = compareRetries + (res.retries ?? 0);
      const extra = retries ? ` (출력 초과로 나누거나 상한을 늘려 다시 요청 ${retries}회 — 끊긴 요청 사용량도 사용 비용에 포함)` : '';
      if (res.completed) return finish(`종합 분석을 마쳤습니다.${extra}`, 'success');
      finish(res.reason === 'stopped' ? `중단했습니다. 끝난 단계는 저장되어 있어 ‘이어서 실행’으로 계속할 수 있습니다.${extra}` : `${res.message ?? '멈췄습니다.'}${extra}`, res.reason === 'stopped' ? 'info' : 'error');
    } catch (e) {
      finish(e instanceof SynthesisConflictError ? e.message : `저장하지 못해 멈췄습니다: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      ctrl.current = null;
    }
  }
  const finish = (message: string, tone: RunState['tone'], compareResume = false) => setRun({ running: false, stage: '', message, tone, ...(compareResume ? { compareResume } : {}) });

  async function open(meta: SynthesisMeta) {
    const d = await store().then((s) => s.load(userId, meta)).catch(() => undefined);
    if (!d) return toast('이 결과의 본문을 이 기기와 클라우드에서 찾지 못했습니다.', 'error');
    setView(d);
  }
  async function resume(meta: SynthesisMeta) {
    const d = await store().then((s) => s.load(userId, meta)).catch(() => undefined);
    if (!d) return toast('이 결과의 본문을 찾지 못했습니다.', 'error');
    setConfirm({ docs: await loadDocs(latest.current.filter((m) => d.materialIds.includes(m.id))), resume: d });
  }
  async function retryCloud(meta: SynthesisMeta) {
    const m = await store().then((s) => s.retryCloud(userId, meta));
    saveMeta(m);
    toast(m.cloud ? '클라우드에 올렸습니다.' : '아직 클라우드에 올리지 못했습니다. 잠시 후 다시 시도하세요.', m.cloud ? 'success' : 'error');
  }
  /** 연구자 수정 저장 (다른 창·기기 변경과 충돌하면 다시 불러옴) */
  async function edit(next: SynthesisDoc) {
    try {
      const r = await store().then((s) => s.save(userId, next, view!.revision));
      saveMeta(r.meta);
      setView(r.doc);
    } catch (e) {
      if (e instanceof SynthesisConflictError) {
        toast(e.message, 'error');
        const meta = (state.syntheses ?? []).find((m) => m.id === next.id);
        if (meta) void open(meta);
      } else toast(`저장하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  }

  const title = (id: string) => view?.snapshot?.items.find((x) => x.id === id)?.title ?? latest.current.find((m) => m.id === id)?.title ?? `(삭제된 자료 ${id})`;
  const viewMeta = view ? metas.find((m) => m.id === view.id) : undefined;
  const viewState = view ? synthesisState(view, synthesisCriteria(project, latest.current.filter((m) => view.materialIds.includes(m.id)), view.model, view.promptVersion)) : null;

  const plan = confirm && !confirm.resume ? planCompare(targets, project, model, cost, confirm.docs) : null;
  const sPlan = confirm && !confirm.resume ? planSynthesis(project, targets, newSynthesisDoc(project, targets, model, 'preview'), cost) : null;
  const rDoc = confirm?.resume;
  const rPlan = rDoc ? planSynthesis(project, latest.current.filter((m) => rDoc.materialIds.includes(m.id)), rDoc, cost) : null;
  const allCalls = plan && sPlan ? [...plan.calls, ...sPlan.calls] : [];

  return (
    <>
      <Card title="종합 분석" extra={<StatusBadge s="ai">근거 연결 · 연구자 검토 필요</StatusBadge>}>
        <p className="muted small">비교 카드(목적·방법·대상·결과·한계) → 분류 주제별 비교 → 최종 종합 순서로 분석합니다. 주장마다 근거 자료와 원문 확인 여부를 붙이고, 논문 내용과 연구자 해석을 구분합니다.</p>
        <div className="triage-scope">
          <label className="radio"><input type="radio" checked={scope === 'final'} onChange={() => setScope('final')} disabled={run.running} /> 최종 선택 자료 ({finals.size}건)</label>
          <label className="radio"><input type="radio" checked={scope === 'picked'} onChange={() => setScope('picked')} disabled={run.running} /> 전체 분석 대상 ({materials.filter((m) => picked.has(m.id)).length}건)</label>
          <ModelSelect value={model} onChange={setModel} disabled={run.running} />
        </div>
        <div className="triage-summary">
          <span className="stat-chip">대상 <b>{targets.length}</b></span>
          <span className="stat-chip">원문 확보 <b>{stats.fulltext}</b></span>
          <span className="stat-chip">비교 카드 <b>{stats.cards}</b></span>
          <span className="stat-chip">분류됨 <b>{stats.classified}</b></span>
          <span className="stat-chip">미분류(주제 없음) <b>{stats.unclassified}</b></span>
          <span className="stat-chip">주제 묶음 <b>{groups.length}</b></span>
        </div>
        {(cov.missing.length > 0 || cov.duplicated.length > 0) && <p className="warn-note small">묶음 점검: 누락 {cov.missing.length} · 중복 {cov.duplicated.length}</p>}
        {blocked && <p className="warn-note small">{blocked}</p>}
        <div className="actions">
          {run.running ? (
            <>
              <button className="btn" onClick={() => ctrl.current?.abort()}>중단</button>
              <span className="small">진행 중: {run.stage}</span>
              <span className="muted small">중단하면 진행 중인 단계 하나까지만 하고 멈춥니다. 이미 보낸 요청은 비용이 발생할 수 있습니다.</span>
            </>
          ) : (
            <>
              {run.compareResume && (
                <button className="btn btn-primary" disabled={!!blocked || !targets.length} onClick={() => void prepare()}>
                  이어서 실행 (완료된 비교 카드 재사용)
                </button>
              )}
              <button className={`btn ${run.compareResume ? '' : 'btn-primary'}`} disabled={!!blocked || !targets.length} onClick={() => void prepare()}>
                종합 분석 실행 ({targets.length}편)
              </button>
            </>
          )}
        </div>
        {run.message && <p className={run.tone === 'error' ? 'warn-note small' : 'notice'}>{run.message}</p>}
      </Card>

      <Card title="종합 분석 결과 목록" extra={<span className="muted small">결과마다 따로 저장 · 이전 결과는 덮어쓰지 않음</span>}>
        {metas.length === 0 ? (
          <Empty>아직 종합 분석 결과가 없습니다.</Empty>
        ) : (
          <ul className="synth-list">
            {metas.map((m) => {
              const st = synthesisState(m, synthesisCriteria(project, targets, m.model));
              const badge = m.criteriaParts.targets !== current.parts.targets ? <span className="chip">다른 대상 자료</span> : st.state === 'current' ? <span className="ok-tag">현재 기준</span> : <span className="warn-tag">이전 기준 ({st.changed.join(', ')} 변경)</span>;
              return <SynthRow key={m.id} meta={m} badge={badge} onOpen={() => void open(m)} onResume={() => void resume(m)} onRetry={() => void retryCloud(m)} onRemove={() => dispatch({ type: 'removeSynthesis', id: m.id })} disabled={run.running} active={view?.id === m.id} />;
            })}
          </ul>
        )}
      </Card>

      {view && (
        <Card
          title={`종합 결과 — ${viewMeta?.title ?? view.id}`}
          extra={
            <span className="small">
              {viewState?.state === 'stale' ? <span className="warn-tag">이전 기준 ({viewState.changed.join(', ')} 변경)</span> : <span className="ok-tag">현재 기준</span>}{' '}
              <span className={viewMeta?.cloud ? 'ok-tag' : 'warn-tag'}>{viewMeta?.cloud ? '클라우드 저장' : '이 기기에만 저장'}</span>{' '}
              <span className="muted">{modelLabel(view.model)} · 판 {view.revision}{view.usage ? ` · 사용 ${usd(view.usage.costUsd)}` : ''}</span>
            </span>
          }
        >
          {view.status !== 'done' && <p className="warn-note small">완료되지 않은 결과입니다 (주제 {view.progress.topics.done.length}/{view.progress.topics.total}{view.progress.final ? ' · 최종 완료' : ' · 최종 전'}).</p>}
          {SYNTH_SECTIONS.map((sec) => {
            const eff = effectiveResult(view)[sec];
            const hidden = view.result[sec].filter((c) => view.edits[c.id]?.hidden);
            return (
              <section key={sec} className="synth-section">
                <h4>{SECTION_LABEL[sec]} <span className="muted small">{eff.length}건</span></h4>
                {eff.length === 0 && <p className="muted small">없음</p>}
                {eff.map((c) => (
                  <ClaimView
                    key={c.id}
                    c={c}
                    original={view.result[sec].find((x) => x.id === c.id)!}
                    edited={!!view.edits[c.id]}
                    title={title}
                    draft={draft?.id === c.id ? draft.text : null}
                    onDraft={(t) => setDraft(t === null ? null : { id: c.id, text: t })}
                    onSave={(text) => { setDraft(null); void edit(setClaimEdit(view, c.id, { text })); }}
                    onHide={() => void edit(setClaimEdit(view, c.id, { hidden: true }))}
                    onRevert={() => void edit(revertClaimEdit(view, c.id))}
                  />
                ))}
                {hidden.length > 0 && (
                  <details className="small">
                    <summary>숨긴 주장 {hidden.length}건</summary>
                    {hidden.map((c) => (
                      <div key={c.id} className="muted">
                        {c.text} <button className="link small" onClick={() => void edit(revertClaimEdit(view, c.id))}>되돌리기</button>
                      </div>
                    ))}
                  </details>
                )}
              </section>
            );
          })}
          <SynthesisVisuals
            key={view.id}
            info={{ title: viewMeta?.title ?? view.id, doc: view, staleParts: viewState?.state === 'stale' ? viewState.changed : undefined }}
            exists={(id) => latest.current.some((m) => m.id === id)}
            onOpen={(id) => { dispatch({ type: 'select', id }); nav.go('library'); }}
            onSaveOutput={(md) => {
              dispatch({ type: 'addOutput', output: { id: uid(), projectId: project.id, kind: '종합 분석', title: viewMeta?.title ?? '종합 분석', createdAt: new Date().toISOString(), model: view.model, content: md, materialIds: view.materialIds, viewHash: view.criteriaParts.view } });
              dispatch({ type: 'log', event: { projectId: project.id, kind: '분석', text: `종합 분석 결과를 AI 결과물 기록에 저장 (${view.materialIds.length}편)` } });
              toast('AI 결과물 기록에 저장했습니다. 분석 기록 탭에서 Drive·Obsidian으로 보낼 수 있습니다.', 'success');
            }}
            onRegister={(f) => {
              const th = state.theses.find((x) => x.projectId === project.id);
              const list = th?.figures ?? [];
              if (list.length >= MAX_FIGURES) return toast(`논문 표·그림은 ${MAX_FIGURES}개까지 등록할 수 있습니다.`, 'error');
              const at = new Date().toISOString();
              const fig: ThesisFigure = {
                id: uid(), kind: f.kind, caption: f.caption, format: f.format, content: f.content, createdAt: at, updatedAt: at,
                source: { synthesisId: view.id, synthesisTitle: viewMeta?.title ?? view.id, view: f.view, snapshotAt: view.snapshot?.at ?? view.createdAt, ...(viewState?.state === 'stale' ? { stale: viewState.changed } : {}), ...(f.filterNote ? { filterNote: f.filterNote } : {}) },
              };
              dispatch({ type: 'thesis', projectId: project.id, patch: { figures: [...list, fig] } });
              toast(`논문 ${f.kind === '표' ? '표로' : '그림으로'} 등록했습니다. AI 집필 › 표·그림에서 장을 고르고 캡션을 다듬으세요.`, 'success');
            }}
            toast={(m, tone) => toast(m, tone ?? 'success')}
          />
        </Card>
      )}

      {confirm && plan && sPlan && (
        <CostConfirm
          title="종합 분석 실행 확인"
          estimate={{ ...estimate(model, allCalls, cost), overTokens: allCalls.some((c) => c.inputTokens > cost.maxInputTokens) }}
          settings={cost}
          notes={[
            `비교 카드: AI ${plan.batches.flat().length}건 (${plan.batches.length}회) · 재사용 ${plan.reused.length}건 · AI 없이 ${plan.local.size}건 (기존 분석·연구자 수정·정보 부족)`,
            `주제별 분석 ${sPlan.pendingGroups.length}회 (${groups.map((g) => `${g.topic} ${g.materialIds.length}`).join(' · ')}) + 최종 종합 1회`,
            '주제별 비용은 지금의 비교 카드로 어림한 값입니다. 최종 종합 입력이 한도를 넘으면 주제별 주장 수를 줄여 보내고, 그래도 넘으면 멈춥니다.',
            `출력이 상한에 걸려 끊기면 잘린 응답은 쓰지 않고 비교 카드는 그 묶음만 반으로 나눠, 주제별·최종은 출력 상한을 늘려 다시 요청합니다. 끊긴 요청도 비용이 들며, 모든 호출이 한 번씩 끊기는 최악의 경우 추가 비용은 최대 약 ${usd(overflowReserveUsd(model, allCalls, cost))}입니다.`,
            '단계마다 저장하므로 중단해도 끝난 단계는 남고 ‘이어서 실행’으로 계속할 수 있습니다. 이미 보낸 요청은 비용이 발생할 수 있습니다.',
          ]}
          blocked={blocked ?? undefined}
          onClose={() => setConfirm(null)}
          onConfirm={() => void execute(confirm.docs)}
        />
      )}

      {confirm && rDoc && rPlan && (
        <CostConfirm
          title="이어서 실행 확인 — 남은 단계만"
          estimate={{ ...rPlan.estimate, overTokens: rPlan.calls.some((c) => c.inputTokens > cost.maxInputTokens) }}
          settings={cost}
          notes={[
            `남은 호출 ${rPlan.calls.length}회: ${rPlan.calls.map((c) => c.label).join(' · ') || '없음'}`,
            `끝난 단계는 다시 부르지 않습니다: 주제별 ${rDoc.progress.topics.done.length}/${rPlan.groups.length}${rDoc.progress.final ? ' · 최종 완료' : ''} (비교 카드는 이어서 실행에서 만들지 않음)`,
            `모델 ${modelLabel(rDoc.model)} (처음 실행한 모델 그대로) · 지금까지 사용 ${usd(rDoc.usage?.costUsd ?? 0)}`,
            `출력이 끊기면 상한을 늘려 다시 요청합니다 (끊긴 요청도 비용 발생, 최악의 경우 추가 최대 약 ${usd(overflowReserveUsd(rDoc.model, rPlan.calls, cost))}).`,
            '이미 보낸 요청은 비용이 발생할 수 있습니다.',
          ]}
          blocked={rPlan.blocked ?? (rPlan.calls.length ? undefined : '남은 단계가 없습니다.')}
          onClose={() => setConfirm(null)}
          onConfirm={() => void execute(confirm.docs, rDoc)}
        />
      )}
    </>
  );
}

function SynthRow({ meta, badge, onOpen, onResume, onRetry, onRemove, disabled, active }: { meta: SynthesisMeta; badge: ReactNode; onOpen: () => void; onResume: () => void; onRetry: () => void; onRemove: () => void; disabled: boolean; active: boolean }) {
  return (
    <li className={active ? 'chosen' : ''}>
      <b>{meta.title}</b> <span className="muted small">{new Date(meta.createdAt).toLocaleString()} · {meta.materialCount}편 · {modelLabel(meta.model)}</span>{' '}
      <span className={meta.status === 'done' ? 'ok-tag' : 'warn-tag'}>{meta.status === 'done' ? '완료' : meta.status === 'failed' ? '실패' : '진행 중·중단'}</span> {badge}{' '}
      <span className={meta.cloud ? 'ok-tag' : 'warn-tag'}>{meta.cloud ? '클라우드' : '이 기기만'}</span>{' '}
      <button className="btn btn-sm" onClick={onOpen} disabled={disabled}>불러오기</button>{' '}
      {meta.status !== 'done' && <button className="btn btn-sm" onClick={onResume} disabled={disabled}>이어서 실행</button>}{' '}
      {!meta.cloud && <button className="btn btn-sm" onClick={onRetry} disabled={disabled}>클라우드에 다시 올리기</button>}{' '}
      <button className="link small" onClick={onRemove} disabled={disabled}>목록에서 삭제</button>
    </li>
  );
}

function ClaimView({ c, original, edited, title, draft, onDraft, onSave, onHide, onRevert }: { c: Claim; original: Claim; edited: boolean; title: (id: string) => string; draft: string | null; onDraft: (t: string | null) => void; onSave: (t: string) => void; onHide: () => void; onRevert: () => void }) {
  return (
    <div className="claim">
      <div>
        <span className={KIND[c.kind][1]}>{KIND[c.kind][0]}</span> <span className={c.basis === 'researcher' ? 'warn-tag' : 'chip'}>{c.basis === 'researcher' ? '연구자 해석' : '논문 내용'}</span>{edited && <span className="ok-tag"> 수정됨</span>}{' '}
        {draft === null ? c.text : null}
      </div>
      {draft !== null ? (
        <div className="field-edit">
          <textarea rows={3} value={draft} onChange={(e) => onDraft(e.target.value)} aria-label="주장 수정" />
          <div className="actions">
            <button className="btn btn-sm btn-primary" onClick={() => onSave(draft)}>저장</button>
            <button className="btn btn-sm" onClick={() => onDraft(null)}>취소</button>
          </div>
        </div>
      ) : (
        <div className="small claim-tools">
          <button className="link small" onClick={() => onDraft(c.text)}>수정</button> · <button className="link small" onClick={onHide}>숨기기</button>
          {edited && <> · <button className="link small" onClick={onRevert}>되돌리기</button></>}
        </div>
      )}
      {c.evidence.length > 0 && (
        <ul className="claim-evidence small">
          {dedupeEvidence(c.evidence)
            .map((e: EvidenceRef, i) => (
            <li key={i}>
              <b>{title(e.materialId)}</b> <span className="muted">[{evidenceWhere(e) || '자료 지정 · 인용 없음'}]</span>{' '}
              <span className={e.match === 'exact' ? 'ok-tag' : 'warn-tag'}>{MATCH[e.match]}</span> <span className={e.support === 'supports' ? 'ok-tag' : 'chip'}>{SUPPORT[e.support]}</span>
              {e.quote && (e.match === 'exact' ? <blockquote>{e.quote}</blockquote> : <p className="paraphrase">(직접 인용 아님) {e.quote}</p>)}
            </li>
          ))}
        </ul>
      )}
      {edited && (
        <details className="small edit-original">
          <summary>AI 원본 보기</summary>
          <p>{original.text}</p>
          <span className="muted">{KIND[original.kind][0]} · 근거 {original.evidence.length}건</span>
        </details>
      )}
    </div>
  );
}
