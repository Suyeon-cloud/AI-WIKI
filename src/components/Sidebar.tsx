import { useEffect, useReducer } from 'react';
import { signOut } from '../lib/auth';
import type { PageKey } from '../types';
import { useStore, useProject } from '../store';
import { aiState, subscribeAi } from '../lib/ai';
import { driveState, subscribeDrive } from '../lib/drive';
import { subscribeVault, vaultState } from '../lib/obsidian';
import { useNav } from './ProjectDialog';

export const NAV: { key: PageKey; label: string; icon: string; step?: number }[] = [
  { key: 'home', label: '시작하기', icon: '⌂' },
  { key: 'collect', label: '자료 수집 · 라이브러리', icon: '＋', step: 1 },
  { key: 'analysis', label: 'AI 분석', icon: '◎', step: 2 },
  { key: 'references', label: '참고문헌', icon: '❝', step: 3 },
  { key: 'writing', label: 'AI 집필', icon: '✎', step: 4 },
  { key: 'settings', label: '연구 설정', icon: '⚙' },
];

/** 주소의 #화면 이름 → 화면 (없거나 모르는 이름이면 시작하기). #library = 자료 수집 페이지의 라이브러리 영역, #dashboard = 연구 설정의 프로젝트 목록 */
export const pageFromHash = (): PageKey => {
  const h = window.location.hash.slice(1) as PageKey;
  return h === 'library' || h === 'dashboard' || NAV.some((n) => n.key === h) ? h : 'home';
};
/** 메뉴에서 켜 둘 항목 (라이브러리는 자료 수집, 예전 대시보드는 연구 설정의 프로젝트 목록) */
export const navKeyOf = (p: PageKey): PageKey => (p === 'library' ? 'collect' : p === 'dashboard' ? 'settings' : p);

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

export function Sidebar({ page, onNavigate }: { page: PageKey; onNavigate: (p: PageKey) => void }) {
  const { state, dispatch } = useStore();
  const { project, materials } = useProject();
  const nav = useNav();

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">AI</div>
        <div>
          <div className="brand-name">AI WIKI</div>
          <div className="brand-sub">논문 연구 워크스페이스</div>
        </div>
      </div>

      <div className="project-box">
        <div className="project-label">현재 프로젝트</div>
        {state.projects.length ? (
          <select
            className="project-select"
            value={project?.id ?? ''}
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
        <button className="btn btn-sm full" style={{ marginTop: 8 }} onClick={nav.newProject}>
          ＋ 새 프로젝트
        </button>
      </div>

      <nav className="nav">
        {NAV.map((n) => (
          <button key={n.key} className={`nav-item ${navKeyOf(page) === n.key ? 'active' : ''}`} onClick={() => onNavigate(n.key)}>
            <span className="nav-icon" aria-hidden>
              {n.step ?? n.icon}
            </span>
            {n.label}
          </button>
        ))}
      </nav>

      <div className="sidebar-foot">
        <p>자료는 로그인한 계정의 Supabase에 저장됩니다. 연구 설정에서 정기적으로 백업하세요.</p>
      </div>
    </aside>
  );
}
