import { useEffect, useMemo, useRef, useState } from 'react';
import { TRIAGE_TIERS, type Material, type Project, type TriageTier } from '../types';
import { useStore } from '../store';
import { generate } from '../lib/ai';
import { modelLabel, usd } from '../lib/ai-cost';
import { VIEW_STATE_LABEL } from '../lib/base-view';
import {
  effectiveTriage,
  filterTriage,
  finalOnStaleView,
  finalSelectedIds,
  needsRejudge,
  normTopics,
  perCallOverLimit,
  planTriage,
  runTriage,
  triageSummary,
  triageViewState,
  withAiTriage,
  withResearcherEdit,
  withoutFinalTriage,
  type TriageFilter,
  type TriagePlan,
  type TriageSort,
} from '../lib/triage';
import { CostConfirm, ModelSelect, useCostSettings } from './CostConfirm';
import { Card, Empty, StatusBadge } from './ui';

const BASIS_LABEL = { analysis: '기존 분석', abstract: '초록', content: '본문', title: '제목만' } as const;
const TIER_CLASS: Record<TriageTier, string> = { 핵심: 'tier-core', 보조: 'tier-sub', '관련성 낮음': 'tier-low', '판단 보류': 'tier-hold' };
/** 라이브러리 등에서 쓰는 분류 표시: 연구자 판단 우선, AI 점수·주제, 최종 선택, 이전 관점 기준 확정 경고 */
export function TriageTag({ m, p }: { m: Material; p?: Project }) {
  const e = effectiveTriage(m);
  if (!e) return <span className="muted small">미분류</span>;
  const ai = m.triage?.ai;
  return (
    <span className="triage-tag small">
      <b className={TIER_CLASS[e.tier]}>{e.tier}</b>
      {e.by === '연구자' && <span className="muted"> · 연구자{ai && ai.tier !== e.tier ? ` (AI ${ai.tier})` : ''}</span>}
      {ai && !ai.pre && <span className="muted"> · {ai.score}점</span>}
      {m.triage?.final?.selected && <span className="ok-tag"> 최종 선택</span>}
      {e.topics.length > 0 && <span className="muted"> · {e.topics.join(', ')}</span>}
      {finalOnStaleView(m, p) && <span className="warn-tag" title="연구자 판단은 그대로입니다. 필요하면 분류·선별 탭에서 다시 확인하세요."> 이전 관점 기준 확정</span>}
    </span>
  );
}

const STOP_COST = '중단해도 이미 보낸 요청(진행 중인 묶음)은 응답을 받지 않아도 비용이 발생할 수 있습니다.';
const SAVE_STOP = '서버 저장에 실패해 분류를 멈췄습니다. 받은 결과는 화면에 남아 있으며, 위쪽 저장 안내에서 다시 시도해 저장되면 이어서 실행할 수 있습니다.';

interface RunState {
  running: boolean;
  batch: number;
  batches: number;
  saved: number;
  failed: number;
  message?: string;
  tone?: 'info' | 'error' | 'success';
}

/**
 * AI 분석 › 연구자료 분류·선별: 분류 주제 설정 → 대상·비용 확인 → 묶음 실행(진행률·중단·재개·묶음별 저장) → 검토·최종 선택.
 * AI 최초 판단(triage.ai)은 그대로 두고 연구자 판단(triage.final)을 따로 저장한다. 관점이 바뀌어도 자동으로 다시 판단하지 않는다.
 */
export function TriagePanel({ project, materials, picked, unsavedView, onUseSelected }: { project: Project; materials: Material[]; picked: Set<string>; unsavedView: boolean; onUseSelected: (ids: string[]) => void }) {
  const { dispatch, toast, saveBlocked } = useStore();
  const [cost] = useCostSettings();
  const [model, setModel] = useState(cost.model);
  const [scope, setScope] = useState<'all' | 'picked'>('all');
  const [topicsText, setTopicsText] = useState((project.triageTopics ?? []).join(', '));
  const [confirm, setConfirm] = useState<TriagePlan | null>(null);
  const [run, setRun] = useState<RunState>({ running: false, batch: 0, batches: 0, saved: 0, failed: 0 });
  const [tier, setTier] = useState<TriageFilter>('전체');
  const [topic, setTopic] = useState('');
  const [sort, setSort] = useState<TriageSort>('score-desc');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const ctrl = useRef<AbortController | null>(null);
  const latest = useRef(materials);
  latest.current = materials;
  const blockedRef = useRef(saveBlocked);
  blockedRef.current = saveBlocked;
  const saveStopped = useRef(false);

  useEffect(() => setTopicsText((project.triageTopics ?? []).join(', ')), [project.id, (project.triageTopics ?? []).join('|')]);
  useEffect(() => setModel(cost.model), [cost.model]);
  useEffect(() => () => ctrl.current?.abort(), []);

  const targets = useMemo(() => (scope === 'all' ? materials : materials.filter((m) => picked.has(m.id))), [scope, materials, picked]);
  const plan = useMemo(() => planTriage(targets, project, model, cost), [targets, project, model, cost]);
  const summary = useMemo(() => triageSummary(materials, project), [materials, project]);
  const list = useMemo(() => filterTriage(materials, project, { tier, topic, sort }), [materials, project, tier, topic, sort]);
  const topics = project.triageTopics ?? [];
  const finalIds = useMemo(() => finalSelectedIds(materials), [materials]);
  const staleFinal = useMemo(() => materials.filter((m) => finalOnStaleView(m, project)).length, [materials, project]);
  const price = cost.prices[model];
  const aiCount = plan.batches.reduce((n, b) => n + b.length, 0);
  const blocked = unsavedView
    ? '기본 관점 수정 내용이 아직 저장되지 않았습니다. 위 ‘프로젝트 기본값으로 저장’을 누른 뒤 실행하세요. (분류는 저장된 관점만 사용)'
    : plan.blocked;

  const topicsDirty = (normTopics(topicsText.split(',')) ?? []).join('|') !== topics.join('|');
  function saveTopics() {
    dispatch({ type: 'updateProject', id: project.id, patch: { triageTopics: normTopics(topicsText.split(',')) } });
    toast('분류 주제를 저장했습니다. 주제가 바뀌면 기존 분류는 ‘다시 판단 필요’로 표시됩니다 (자동으로 다시 판단하지 않음).');
  }

  const patch = (id: string, triage: Material['triage']) => dispatch({ type: 'update', id, patch: { triage } });

  async function start(p: TriagePlan) {
    setConfirm(null);
    const c = new AbortController();
    ctrl.current = c;
    saveStopped.current = false;
    // AI 없이 정보 부족으로 분류한 자료는 바로 저장
    p.pre.forEach((ai, id) => {
      const m = latest.current.find((x) => x.id === id);
      if (m) patch(id, withAiTriage(m, ai));
    });
    let saved = p.pre.size;
    let failed = 0;
    setRun({ running: true, batch: 0, batches: p.batches.length, saved, failed });
    const res = await runTriage(project, p, {
      model,
      signal: c.signal,
      // 앞 묶음 저장이 실패했으면 다음 묶음을 부르지 않는다
      generate: async (o) => {
        if (blockedRef.current) {
          saveStopped.current = true;
          c.abort();
          throw new Error(SAVE_STOP);
        }
        return generate(o);
      },
      onBatch: (x) => {
        x.results.forEach((ai, id) => {
          const m = latest.current.find((y) => y.id === id);
          if (m) patch(id, withAiTriage(m, ai));
        });
        saved += x.results.size;
        failed += x.failed.length;
        setRun({ running: true, batch: x.batch, batches: x.batches, saved, failed });
      },
    });
    ctrl.current = null;
    const message = res.completed
      ? `분류를 마쳤습니다: 저장 ${saved}건${failed ? ` · 응답 오류로 저장하지 않은 ${failed}건은 다음 실행 때 다시 판단` : ''}.`
      : saveStopped.current
        ? SAVE_STOP
        : res.error?.startsWith('중단')
          ? `${res.error} (지금까지 저장 ${saved}건)`
          : `분류가 멈췄습니다: ${res.error ?? '알 수 없는 오류'} (지금까지 저장 ${saved}건 — 다시 실행하면 남은 자료만 판단합니다)`;
    setRun({ running: false, batch: res.doneBatches, batches: p.batches.length, saved, failed, message, tone: res.completed ? 'success' : saveStopped.current || !res.error?.startsWith('중단') ? 'error' : 'info' });
    if (project) dispatch({ type: 'log', event: { projectId: project.id, kind: '분석', text: `자료 분류: ${saved}건 저장${res.completed ? '' : ' (중간에 멈춤)'}` } });
  }

  const toggle = (id: string) =>
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const bulk = (fn: (m: Material) => Material['triage']) => {
    const ms = materials.filter((m) => checked.has(m.id));
    ms.forEach((m) => patch(m.id, fn(m)));
    toast(`${ms.length}건에 적용했습니다 (AI 최초 판단은 그대로).`);
  };

  return (
    <>
      <Card title="연구자료 분류 · 선별" extra={<StatusBadge s="ai">AI 판단 · 연구자 확정</StatusBadge>}>
        <p className="muted small">
          저장된 프로젝트 주제·키워드·기본 관점과 아래 분류 주제로 자료를 ‘핵심 · 보조 · 관련성 낮음 · 판단 보류’로 나눕니다. 초록·분석이 없는 자료는 AI를 부르지 않고 ‘판단 보류 · 정보 부족’으로 두며,
          이미 같은 기준으로 판단한 자료는 다시 부르지 않습니다. 자료는 삭제되지 않습니다.
        </p>
        <div className="form-grid">
          <label className="span-2">
            분류 주제 (쉼표 구분, 자료당 최대 3개 배정)
            <input value={topicsText} onChange={(e) => setTopicsText(e.target.value)} placeholder="예: 이미지 큐레이션, 오디오, 영상, 교수설계, 평가" />
          </label>
        </div>
        <div className="actions">
          <button className="btn btn-sm" onClick={saveTopics} disabled={!topicsDirty || run.running}>분류 주제 저장</button>
          {topicsDirty && <span className="muted small">저장 전 주제는 분류에 쓰이지 않습니다.</span>}
        </div>

        <div className="triage-run">
          <div className="triage-scope">
            <label className="radio"><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} disabled={run.running} /> 현재 프로젝트 전체 ({materials.length}건)</label>
            <label className="radio"><input type="radio" checked={scope === 'picked'} onChange={() => setScope('picked')} disabled={run.running} /> 전체 분석 탭에서 고른 자료 ({materials.filter((m) => picked.has(m.id)).length}건)</label>
            <ModelSelect value={model} onChange={setModel} disabled={run.running} />
          </div>
          <p className="small triage-plan">
            대상 {targets.length}건 · AI 판단 {aiCount}건 ({plan.batches.length}회 호출) · 재사용 {plan.reused.length}건 · 정보 부족 사전 분류 {plan.pre.size}건 · 연구자 확정 제외 {plan.finalized.length}건
            <br />
            <span className="muted">
              {modelLabel(model)} · 단가 입력 ${price?.input ?? '?'} / 출력 ${price?.output ?? '?'} (100만 토큰당, 연구 설정 기준) · 예상 입력 약 {plan.estimate.inputTokens.toLocaleString()} 토큰 · 출력 상한{' '}
              {plan.estimate.maxOutputTokens.toLocaleString()} 토큰 · 추정 비용 약 {usd(plan.estimate.expectedUsd)} (최대 {usd(plan.estimate.maxUsd)}). 토큰은 글자 수로 어림한 값(한글 1자≈1토큰)입니다.
            </span>
          </p>
          {blocked && <p className="warn-note small">{blocked}</p>}
          <div className="actions">
            {run.running ? (
              <>
                <button className="btn" onClick={() => ctrl.current?.abort()}>중단</button>
                <span className="small">
                  분류 중… {run.batch}/{run.batches} 묶음 · 저장 {run.saved}건
                </span>
                <span className="muted small">{STOP_COST}</span>
              </>
            ) : (
              <button
                className="btn btn-primary"
                disabled={!!blocked || targets.length === 0 || (aiCount === 0 && plan.pre.size === 0)}
                onClick={() => (aiCount === 0 ? void start(plan) : setConfirm(plan))}
              >
                {summary.classified > 0 && aiCount > 0 ? `분류 실행 · 이어서 (${aiCount + plan.pre.size}건)` : `분류 실행 (${aiCount + plan.pre.size}건)`}
              </button>
            )}
          </div>
          {(run.running || run.batches > 0) && (
            <div className="progress">
              <span style={{ width: `${run.batches ? (run.batch / run.batches) * 100 : 100}%` }} />
            </div>
          )}
          {run.message && <p className={run.tone === 'error' ? 'warn-note small' : 'notice'}>{run.message}</p>}
        </div>
      </Card>

      <Card title="분류 결과 검토" extra={<span className="muted small">AI 판단은 보존되고, 고친 내용은 ‘연구자 판단’으로 따로 저장됩니다</span>}>
        <div className="triage-summary">
          {([
            ['전체', summary.total],
            ['분류 완료', summary.classified],
            ['최종 선택', summary.selected],
            ['검토 필요', summary.review],
            ['미분류', summary.unclassified],
          ] as [TriageFilter, number][]).map(([k, n]) => (
            <button key={k} className={`stat-chip ${tier === k ? 'active' : ''}`} onClick={() => setTier(k)}>
              {k} <b>{n}</b>
            </button>
          ))}
          {TRIAGE_TIERS.map((t) => (
            <button key={t} className={`stat-chip ${TIER_CLASS[t]} ${tier === t ? 'active' : ''}`} onClick={() => setTier(t)}>
              {t} <b>{summary.byTier[t]}</b>
            </button>
          ))}
        </div>
        <div className="triage-tools small">
          <label>
            주제{' '}
            <select value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">전체 주제</option>
              {topics.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label>
            정렬{' '}
            <select value={sort} onChange={(e) => setSort(e.target.value as TriageSort)}>
              <option value="score-desc">관련도 높은 순</option>
              <option value="score-asc">관련도 낮은 순</option>
              <option value="title">제목 순</option>
            </select>
          </label>
          <span className="muted">{list.length}건 표시 · 체크 {checked.size}건</span>
          <button className="btn btn-sm" disabled={!checked.size} onClick={() => bulk((m) => withResearcherEdit(m, { selected: true }))}>최종 선택</button>
          <button className="btn btn-sm" disabled={!checked.size} onClick={() => bulk((m) => withResearcherEdit(m, { selected: false }))}>선택 해제</button>
          <select value="" disabled={!checked.size} onChange={(e) => e.target.value && bulk((m) => withResearcherEdit(m, { tier: e.target.value as TriageTier }))} aria-label="분류 일괄 변경">
            <option value="">분류 일괄 변경…</option>
            {TRIAGE_TIERS.map((t) => <option key={t}>{t}</option>)}
          </select>
          <button className="btn btn-sm" onClick={() => setChecked(new Set(list.map((m) => m.id)))} disabled={!list.length}>표시된 항목 모두 체크</button>
          <button className="btn btn-sm btn-primary" disabled={!finalIds.length} onClick={() => onUseSelected(finalIds)} title="AI를 부르지 않고 전체 분석 탭의 대상만 바꿉니다">
            최종 선택 {finalIds.length}건 → 전체 분석 대상으로
          </button>
          {staleFinal > 0 && <span className="warn-tag">이전 관점 기준 확정 {staleFinal}건 (연구자 판단은 그대로)</span>}
          <button className="btn btn-sm" onClick={() => setChecked(new Set())} disabled={!checked.size}>체크 해제</button>
        </div>
        {list.length === 0 ? (
          <Empty>조건에 맞는 자료가 없습니다.</Empty>
        ) : (
          <div className="table-scroll">
            <table className="table compact triage-table">
              <thead>
                <tr>
                  <th />
                  <th>자료</th>
                  <th>분류</th>
                  <th>관련도</th>
                  <th>주제</th>
                  <th>판단 근거</th>
                  <th>최종 선택</th>
                </tr>
              </thead>
              <tbody>
                {list.map((m) => {
                  const ai = m.triage?.ai;
                  const fin = m.triage?.final;
                  const e = effectiveTriage(m);
                  const vs = ai ? triageViewState(m, project) : null;
                  const stale = needsRejudge(m, project);
                  return (
                    <tr key={m.id} className={checked.has(m.id) ? 'chosen' : ''}>
                      <td><input type="checkbox" checked={checked.has(m.id)} onChange={() => toggle(m.id)} aria-label={`${m.title} 체크`} /></td>
                      <td className="cell-title">
                        {m.title}
                        {ai && <div className="muted small">근거: {BASIS_LABEL[ai.basis]}{ai.pre ? ' · AI 호출 없음' : ''}</div>}
                      </td>
                      <td>
                        <select className={`inline-select ${e ? TIER_CLASS[e.tier] : ''}`} value={e?.tier ?? ''} onChange={(x) => patch(m.id, withResearcherEdit(m, { tier: x.target.value as TriageTier }))}>
                          {!e && <option value="">미분류</option>}
                          {TRIAGE_TIERS.map((t) => <option key={t}>{t}</option>)}
                        </select>
                        <div className="small muted">
                          {fin ? <>연구자 판단{ai && ai.tier !== fin.tier ? ` (AI: ${ai.tier})` : ''} · <button className="link small" onClick={() => patch(m.id, withoutFinalTriage(m))}>AI 판단으로</button></> : ai ? 'AI 판단' : ''}
                        </div>
                      </td>
                      <td className="nowrap">{ai ? ai.score : '-'}</td>
                      <td>
                        <div className="chips">
                          {(topics.length ? topics : e?.topics ?? []).map((t) => {
                            const on = (e?.topics ?? []).includes(t);
                            return (
                              <button key={t} className={`chip chip-toggle ${on ? 'chip-strong' : ''}`} onClick={() => patch(m.id, withResearcherEdit(m, { topics: on ? (e?.topics ?? []).filter((x) => x !== t) : [...(e?.topics ?? []), t] }))}>
                                {t}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                      <td className="small">
                        {ai ? ai.reason : <span className="muted">아직 분류하지 않음</span>}
                        {ai?.holdReason && <div><span className="warn-tag">판단 보류 · {ai.holdReason}</span></div>}
                        {vs && <div><span className={vs === 'current' ? 'ok-tag' : 'warn-tag'}>{VIEW_STATE_LABEL[vs]}</span>{stale && <span className="warn-tag"> 다시 판단 필요</span>}{finalOnStaleView(m, project) && <span className="warn-tag"> 이전 관점 기준 확정</span>}</div>}
                      </td>
                      <td>
                        <input type="checkbox" checked={!!fin?.selected} onChange={(x) => patch(m.id, withResearcherEdit(m, { selected: x.target.checked }))} aria-label={`${m.title} 최종 선택`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">‘다시 판단 필요’는 기본 관점·분류 주제·자료 내용이 바뀐 경우입니다. 자동으로 다시 판단하지 않으며, 위에서 분류를 실행하면 해당 자료만 다시 판단합니다 (연구자 확정 자료 제외).</p>
      </Card>

      {confirm && (
        <CostConfirm
          title="자료 분류 실행 확인"
          estimate={{ ...confirm.estimate, overTokens: perCallOverLimit(confirm, cost.maxInputTokens) }}
          settings={cost}
          notes={[
            `대상 ${targets.length}건 중 AI 판단 ${aiCount}건 (${confirm.batches.length}회, 묶음당 최대 20건) · 재사용 ${confirm.reused.length}건 · 정보 부족 사전 분류 ${confirm.pre.size}건 (AI 호출 없음)`,
            `단가: ${modelLabel(model)} 입력 $${price?.input ?? '?'} / 출력 $${price?.output ?? '?'} (100만 토큰당). 비용은 추정치입니다.`,
            '묶음마다 바로 저장하므로 중간에 멈춰도 다음 실행 때 남은 자료만 판단합니다.',
            STOP_COST,
          ]}
          blocked={blocked ?? undefined}
          onClose={() => setConfirm(null)}
          onConfirm={() => void start(confirm)}
        />
      )}
    </>
  );
}
