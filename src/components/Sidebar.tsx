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

/**
 * 좁은 화면 서랍: 열면 서랍 안(닫기 버튼)으로 포커스, Tab은 서랍 안에서만 돌고, Esc·닫기 후 메뉴 버튼으로 포커스를 돌려준다.
 */
export function useDrawerFocus(open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const drawer = document.getElementById('app-sidebar');
    const opener = document.activeElement as HTMLElement | null;
    // 서랍이 보이게 된 뒤 포커스를 옮긴다 (숨김 상태에서는 포커스가 가지 않음)
    const t = window.setTimeout(() => drawer?.querySelector<HTMLElement>('.side-close')?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab' || !drawer) return;
      const items = Array.from(drawer.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')).filter((x) => x.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKey);
      // 닫히면 숨겨지는 서랍 안에 포커스가 남지 않도록 연 버튼(☰)으로 돌려준다
      if (opener?.isConnected && (drawer?.contains(document.activeElement) || document.activeElement === document.body)) opener.focus();
    };
  }, [open]);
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
    // 시작 표시: 해당 단계에 저장된 결과가 있다는 뜻 (단계 완료 판정이 아님)
    const started = !!(n.step && done?.[n.key as StepKey]);
    return (
      <button
        key={n.key}
        type="button"
        className={`nav-item ${n.step ? 'nav-step' : ''} ${active ? 'active' : ''} ${started ? 'started' : ''}`}
        onClick={() => go(n.key)}
        aria-current={active ? 'page' : undefined}
        title={started ? `${n.label} — 시작함 (완료 판정 아님)` : n.label}
      >
        <span className="nav-icon" aria-hidden>{n.step ?? n.icon}</span>
        <span className="nav-label">{n.label}</span>
        {started && <span className="sr-only"> (시작함)</span>}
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
      {done && <p className="nav-legend"><i aria-hidden /> 시작한 단계 (완료 아님)</p>}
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
