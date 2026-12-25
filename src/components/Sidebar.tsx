import { NAV, navKeyOf, pageOfHash } from '../lib/nav';
import { stepProgress, type StepKey } from '../lib/progress';
import { useEffect, useReducer } from 'react';
import { signOut } from '../lib/auth';
import type { PageKey } from '../types';
import { useStore, useProject } from '../store';
import { aiState, subscribeAi } from '../lib/ai';
import { driveState, subscribeDrive } from '../lib/drive';
import { subscribeVault, vaultState } from '../lib/obsidian';
import { useNav } from './ProjectDialog';

// 메뉴·주소 규칙은 테스트할 수 있게 lib/nav.ts에 둔다
export { NAV, navKeyOf } from '../lib/nav';
export const pageFromHash = (): PageKey => pageOfHash(window.location.hash);

/** 외부 연결 상태가 바뀌면 다시 그린다 */
export function useConnections() {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const offs = [subscribeAi(rerender), subscribeDrive(rerender), subscribeVault(rerender)];
    return () => offs.forEach((off) => off());
  }, []);
  const v = vaultState();
  return { ai: aiState().configured, drive: driveState().status === 'connected', obsidian: !!v.handle && v.granted, vaultName: v.handle?.name };
}

/** 로그아웃 — 서버 저장이 끝나기 전에는 막는다 */
export function useSignOut() {
  const { pendingSave, toast } = useStore();
  return () => {
    if (pendingSave) { toast('저장이 끝난 뒤 로그아웃해 주세요. 저장 오류가 있다면 먼저 전체 백업을 받아 주세요.', 'error'); return; }
    void signOut().catch((e) => toast(e instanceof Error ? e.message : '로그아웃 오류', 'error'));
  };
}

/** 로고 + (넓은 화면) 접기 / (좁은 화면) 닫기 버튼 */
export function Brand({ collapsed, onToggle, onClose }: { collapsed?: boolean; onToggle?: () => void; onClose?: () => void }) {
  return (
    <div className="brand">
      <div className="brand-mark" aria-hidden>AI</div>
      <div className="brand-text">
        <div className="brand-name">AI WIKI</div>
        <div className="brand-sub">논문 연구 워크스페이스</div>
      </div>
      {onToggle && (
        <button type="button" className="side-toggle" onClick={onToggle} aria-expanded={!collapsed} aria-label={collapsed ? '사이드바 펼치기' : '사이드바 접기'} title={collapsed ? '사이드바 펼치기' : '사이드바 접기'}>
          <span aria-hidden>{collapsed ? '»' : '«'}</span>
        </button>
      )}
      {onClose && (
        <button type="button" className="side-close" onClick={onClose} aria-label="메뉴 닫기">
          <span aria-hidden>×</span>
        </button>
      )}
    </div>
  );
}

/** 시작하기 → 연구 절차 5단계(세로형) → 연구 설정. done은 실제 저장 데이터로 계산한 진행 여부 */
export function SideNav({ page, go, done }: { page: PageKey; go: (p: PageKey) => void; done?: Partial<Record<StepKey, boolean>> }) {
  const current = navKeyOf(page);
  const item = (n: (typeof NAV)[number]) => {
    const active = current === n.key;
    const isDone = !!(n.step && done?.[n.key as StepKey]);
    return (
      <button
        key={n.key}
        type="button"
        className={`nav-item ${n.step ? 'nav-step' : ''} ${active ? 'active' : ''} ${isDone ? 'done' : ''}`}
        onClick={() => go(n.key)}
        aria-current={active ? 'page' : undefined}
        title={n.label}
      >
        <span className="nav-icon" aria-hidden>{n.step ? (isDone && !active ? '✓' : n.step) : n.icon}</span>
        <span className="nav-label">{n.label}</span>
        {isDone && <span className="sr-only"> (진행함)</span>}
      </button>
    );
  };
  const steps = NAV.filter((n) => n.step);
  return (
    <nav className="nav" aria-label="주 메뉴">
      {NAV.filter((n) => n.key === 'home').map(item)}
      <div className="nav-group-label" id="nav-steps-label">연구 절차</div>
      <ol className="nav-steps" aria-labelledby="nav-steps-label">
        {steps.map((n) => <li key={n.key}>{item(n)}</li>)}
      </ol>
      <div className="nav-sep" role="separator" />
      {NAV.filter((n) => !n.step && n.key !== 'home').map(item)}
    </nav>
  );
}

export function Sidebar({ page, onNavigate, collapsed, onToggle, open, onClose }: { page: PageKey; onNavigate: (p: PageKey) => void; collapsed: boolean; onToggle: () => void; open: boolean; onClose: () => void }) {
  const { state, dispatch } = useStore();
  const { project, materials, outputs, thesis } = useProject();
  const nav = useNav();
  const done = stepProgress({ project, materials, outputs, thesis });

  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''} ${open ? 'open' : ''}`} id="app-sidebar" aria-label="사이드바">
      <Brand collapsed={collapsed} onToggle={onToggle} onClose={onClose} />

      <div className="project-box">
        <div className="project-label">현재 프로젝트</div>
        {state.projects.length ? (
          <select
            className="project-select"
            value={project?.id ?? ''}
            title={project?.name}
            onChange={(e) => dispatch({ type: 'selectProject', id: e.target.value })}
            aria-label="프로젝트 선택"
          >
            {state.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <div className="project-title muted">프로젝트 없음</div>
        )}
        {project && (
          <div className="project-meta">
            자료 {materials.length}건 · {project.status}
          </div>
        )}
        <button className="btn btn-sm btn-ghost project-new" onClick={nav.newProject}>
          ＋ 새 프로젝트
        </button>
      </div>
      {collapsed && project && <div className="project-mini" title={`현재 프로젝트: ${project.name}`} aria-hidden>{project.name.slice(0, 1)}</div>}

      <SideNav page={page} go={onNavigate} done={done} />

      <div className="sidebar-foot">
        <p>자료는 로그인한 계정의 Supabase에 저장됩니다. 연구 설정에서 정기적으로 백업하세요.</p>
      </div>
    </aside>
  );
}
