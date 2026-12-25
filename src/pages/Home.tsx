import type { PageKey } from '../types';
import { useStore, useProject } from '../store';
import { useNav } from '../components/ProjectDialog';
import { useConnections } from '../components/Sidebar';
import { hasMyView } from '../types';
import { stepProgress } from '../lib/progress';

/** 동작 흐름도: 프로젝트 → 자료 수집 → 라이브러리 → AI 분석 → 참고문헌 → AI 집필 → HWPX 출력·저장, 아래는 외부 저장소 */
export function FlowDiagram({ go }: { go: (p: PageKey) => void }) {
  const steps: { no: string; title: string; sub: string; page: PageKey }[] = [
    { no: '①', title: '설계', sub: '주제 · 목적 · 문제 · 관점 · 목차', page: 'design' },
    { no: '②', title: '자료 수집 · 조사', sub: '검색 · 라이브러리 · 서지 · Drive · PDF', page: 'collect' },
    { no: '③', title: '자료 분석', sub: '분류 · 개별/종합 · 비교표', page: 'analysis' },
    { no: '④', title: '챕터 집필', sub: '근거 자료 · 장별 집필 · 표/그림', page: 'writing' },
    { no: '⑤', title: '통합 집필', sub: '초록 · 참고문헌 · 인용 · HWPX', page: 'compose' },
  ];
  return (
    <div className="flow-map" aria-label="AI WIKI 동작 흐름도">
      <ol className="flow-steps">
        {steps.map((s, i) => (
          <li key={s.no}>
            <button className="flow-step" onClick={() => go(s.page)}>
              <span className="flow-no">{s.no}</span>
              <b className="flow-title">{s.title}</b>
              <span className="flow-sub">{s.sub}</span>
            </button>
            {i < steps.length - 1 && (
              <span className="flow-arrow" aria-hidden>
                →
              </span>
            )}
          </li>
        ))}
      </ol>
      <div className="flow-stores">
        <div className="flow-store">
          <b>Obsidian · Google Drive</b>
          <span>프로젝트/자료 폴더 (원본 자료)</span>
          <small>폴더 생성 · 가져오기(체크 선택) · 보내기</small>
        </div>
        <div className="flow-store flow-ai">
          <b>Google Drive · Obsidian</b>
          <span>프로젝트/AI 생성 폴더 (AI 결과물)</span>
          <small>AI 분석·집필 결과 저장</small>
        </div>
      </div>
    </div>
  );
}

export function Home() {
  const { state } = useStore();
  const { project, materials, outputs, thesis } = useProject();
  const nav = useNav();
  const c = useConnections();
  const steps = stepProgress({ project, materials, outputs, thesis });

  const checks: { done: boolean; title: string; desc: string; action: string; run: () => void }[] = [
    {
      done: c.ai && c.obsidian && c.drive,
      title: '연결 설정 (Claude API · Google Drive · Obsidian)',
      desc: `Claude API ${c.ai ? '✓' : '설정 필요'} · Google Drive ${c.drive ? '✓' : '미연결'} · Obsidian ${c.obsidian ? '✓' : '미연결'}`,
      action: '설정하기',
      run: nav.openSettings,
    },
    { done: !!project, title: '연구 프로젝트 만들기', desc: '논문 주제 = 라이브러리 폴더 = Obsidian/Drive 폴더', action: '만들기', run: nav.newProject },
    { done: steps.design, title: '연구 설계', desc: '연구 주제·목적·문제와 나의 기본 관점, 논문 목차 정하기', action: '설계', run: () => nav.go('design') },
    { done: steps.collect, title: '자료 모으기', desc: 'KCI에서 검색하거나 논문 PDF를 넣으면 초록·서지 자동 정리', action: '자료 수집 · 조사', run: () => nav.go('collect') },
    { done: materials.some(hasMyView), title: '나의 관점 기록', desc: '자료마다 내 해석을 직접 적기 (AI가 대신 쓰지 않음)', action: '라이브러리', run: () => nav.go('library') },
    { done: steps.analysis, title: '자료 분석', desc: '모은 자료를 분류하고 개별·종합 분석으로 쟁점·공백·인사이트 도출', action: '자료 분석', run: () => nav.go('analysis') },
    { done: steps.writing, title: '챕터 집필', desc: '목차에 따라 근거 자료로 장별 원고 작성', action: '챕터 집필', run: () => nav.go('writing') },
    { done: steps.compose, title: '통합 집필 → HWPX', desc: '초록·참고문헌·인용을 점검하고 학위논문 HWPX 출력', action: '통합 집필', run: () => nav.go('compose') },
  ];
  const doneCount = checks.filter((x) => x.done).length;

  const next = checks.find((x) => !x.done);
  const chapters = thesis?.chapters ?? [];
  const status: { key: PageKey; no: number; title: string; done: boolean; value: string }[] = [
    { key: 'design', no: 1, title: '설계', done: steps.design, value: chapters.length ? `목차 ${chapters.length}개 장` : '목차 없음' },
    { key: 'collect', no: 2, title: '자료 수집 · 조사', done: steps.collect, value: `자료 ${materials.length.toLocaleString()}건` },
    { key: 'analysis', no: 3, title: '자료 분석', done: steps.analysis, value: `AI 결과물 ${outputs.length.toLocaleString()}건` },
    { key: 'writing', no: 4, title: '챕터 집필', done: steps.writing, value: chapters.length ? `작성 ${chapters.filter((c) => c.text.trim()).length} / ${chapters.length}장` : '—' },
    { key: 'compose', no: 5, title: '통합 집필', done: steps.compose, value: thesis?.abstractKo.trim() ? '국문초록 있음' : '국문초록 없음' },
  ];

  return (
    <>
      {/* 머리말: 현재 프로젝트와 다음 작업 (큰 배너 대신) */}
      <section className="home-head">
        <div className="home-head-main">
          <div className="home-kicker">시작하기 · 논문 연구 워크스페이스</div>
          <h1>{project ? project.name : '모은 자료에서 논문까지, 한 흐름으로'}</h1>
          <p className="muted">
            {project
              ? `프로젝트 ${state.projects.length}개 · 전체 연구자료 ${state.materials.length.toLocaleString()}건 · AI 결과물 ${state.aiOutputs.length.toLocaleString()}건`
              : 'KCI 검색이나 논문 PDF로 자료를 모으고, Claude AI와 함께 분석해 학위논문·학술지 원고를 HWPX로 만듭니다.'}
          </p>
        </div>
        <div className="home-head-actions">
          {project ? (
            <button className="btn btn-primary" onClick={() => nav.go('collect')}>자료 수집 계속하기 →</button>
          ) : (
            <button className="btn btn-primary" onClick={nav.newProject}>＋ 첫 프로젝트 만들기</button>
          )}
          <button className="btn" onClick={() => nav.go('dashboard')}>프로젝트 관리</button>
        </div>
      </section>

      {next && (
        <div className="next-task" role="status">
          <span className="next-label">다음 작업</span>
          <div className="next-body">
            <b>{next.title}</b>
            <span className="muted small">{next.desc}</span>
          </div>
          <button className="btn btn-sm btn-primary" onClick={next.run}>{next.action}</button>
        </div>
      )}

      {/* 연구 현황: 5단계 진행 (실제 데이터) — 누르면 해당 화면 */}
      <section className="card">
        <div className="card-head">
          <h3>연구 현황</h3>
          <span className="muted small">단계를 누르면 해당 화면으로 이동합니다</span>
        </div>
        <p className="muted small status-note">‘시작함’은 그 단계에 저장된 결과가 있다는 뜻이며, 단계를 마쳤다는 판정은 아닙니다. 장별 완료는 챕터 집필에서 직접 표시합니다.</p>
        <ol className="status-steps">
          {status.map((x) => (
            <li key={x.key}>
              <button className={`status-step ${x.done ? 'started' : ''}`} onClick={() => nav.go(x.key)}>
                <span className="status-no" aria-hidden>{x.no}</span>
                <span className="status-text">
                  <b>{x.title}</b>
                  <span>{x.value}</span>
                </span>
                {x.done && <span className="status-tag">시작함</span>}
                <span className="sr-only">{x.done ? ' (시작함)' : ' (아직 시작 안 함)'}</span>
              </button>
            </li>
          ))}
        </ol>
        <details className="flow-more">
          <summary>동작 흐름과 외부 저장소 보기</summary>
          <FlowDiagram go={nav.go} />
        </details>
      </section>

      <div className="grid-2-1">
        <section className="card">
          <div className="card-head">
            <h3>시작 체크리스트</h3>
            <span className="muted small">
              {doneCount} / {checks.length} 완료
            </span>
          </div>
          <div className="progress">
            <span style={{ width: `${(doneCount / checks.length) * 100}%` }} />
          </div>
          <ol className="checklist">
            {checks.map((x) => (
              <li key={x.title} className={x.done ? 'done' : ''}>
                <span className="check-mark">{x.done ? '✓' : ''}</span>
                <div>
                  <b>{x.title}</b>
                  <span className="muted small">{x.desc}</span>
                </div>
                {!x.done && (
                  <button className="btn btn-sm" onClick={x.run}>
                    {x.action}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </section>

        <details className="card help-card">
          <summary className="card-head">
            <h3>AI 분석과 AI 집필은 어떻게 다른가요?</h3>
          </summary>
          <div className="diff-box">
            <div>
              <h4>◎ AI 분석 — 판단과 인사이트</h4>
              <p>
                내가 <b>주제·키워드</b>를 주면, 모아 둔 <b>자료 전체</b>를 AI가 읽고 주제 지형·쟁점·연구 공백·내 연구의 차별점을 판단합니다. 선택한
                논문 한 편만 깊게 분석할 수도 있습니다.
              </p>
            </div>
            <div>
              <h4>✎ AI 집필 — 논문 원고 작성</h4>
              <p>
                <b>논문 유형·목차</b>를 정하면 장별 원고를 쓰고 참고문헌까지 <b>HWPX</b>로 출력합니다. 학위논문은 한국외대 서식(표지·심사청구서·인정서 포함)으로,
                학술지논문은 투고 원고 형식으로 만듭니다.
              </p>
            </div>
          </div>
          <h4 className="sub-title">자료와 AI 결과물은 섞이지 않습니다</h4>
          <p className="muted small">
            라이브러리에는 내가 모은 원본 자료만 들어갑니다. AI가 만든 분석·원고는 <b>AI 결과물</b>로 따로 보관되고, Google Drive·Obsidian에서도{' '}
            <code>프로젝트/AI 생성</code> 폴더에 따로 저장됩니다.
          </p>
        </details>
      </div>
    </>
  );
}
