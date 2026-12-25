import { useEffect, useRef, useSyncExternalStore } from 'react';
import { authUser, subscribeAuth } from '../lib/auth';
import { crumbOf } from '../lib/nav';
import type { PageKey } from '../types';
import { useStore } from '../store';
import { useConnections, useSignOut } from './Sidebar';
import { useNav } from './ProjectDialog';

/** 헤더 왼쪽: (좁은 화면) 메뉴 버튼 + 현재 위치 */
export function Crumb({ page, onMenu, menuOpen }: { page: PageKey; onMenu: () => void; menuOpen: boolean }) {
  const c = crumbOf(page);
  return (
    <div className="topbar-left">
      <button type="button" className="menu-btn" onClick={onMenu} aria-label="메뉴 열기" aria-controls="app-sidebar" aria-expanded={menuOpen}>
        <span aria-hidden>☰</span>
      </button>
      <nav className="crumb" aria-label="현재 위치">
        {c.group && <span className="crumb-group">{c.group}</span>}
        {c.group && <span className="crumb-sep" aria-hidden>›</span>}
        <span className={c.sub ? 'crumb-mid' : 'crumb-current'} aria-current={c.sub ? undefined : 'page'}>
          {c.step && <span className="crumb-step">{c.step}</span>}
          {c.label}
        </span>
        {c.sub && <><span className="crumb-sep" aria-hidden>›</span><span className="crumb-current" aria-current="page">{c.sub}</span></>}
      </nav>
    </div>
  );
}

/** 저장 상태 (실제 서버 저장과 연동). 실패하면 아래 저장 실패 안내의 백업·다시 시도로 이어진다 */
function SaveStatus() {
  const { pendingSave, storageError, savedAt, saveMode, resumeSave } = useStore();
  if (storageError)
    return (
      <span className="save-status save-error" role="alert">
        <i aria-hidden /> 저장 실패
        <button type="button" className="link small" onClick={resumeSave}>다시 시도</button>
      </span>
    );
  return (
    <span
      className={`save-status ${pendingSave ? 'save-pending' : 'save-done'}`}
      role="status"
      title={pendingSave ? '저장 중입니다. 완료 표시 전에 새로고침하거나 창을 닫으면 이번 변경은 서버에 저장되지 않습니다.' : `내 계정의 Supabase에 저장됨${saveMode === 'split' ? ' (변경분 저장)' : ''}`}
    >
      <i aria-hidden /> <span className="save-text">{pendingSave ? '저장 중…' : `저장됨${savedAt ? ` · ${savedAt}` : ''}`}</span>
    </span>
  );
}

/** 본문 위 헤더: 현재 위치 · 저장 상태 · ⚙ 연결 설정 · 계정 */
export function TopBar({ page, onMenu, menuOpen }: { page: PageKey; onMenu: () => void; menuOpen: boolean }) {
  const user = useSyncExternalStore(subscribeAuth, authUser);
  const c = useConnections();
  const signOut = useSignOut();
  const nav = useNav();
  // 헤더 높이를 CSS 변수로 알려 집필 도구 막대가 헤더 아래에 붙게 한다 (줄바꿈·글자 크기 변화 대응)
  const ref = useRef<HTMLElement | null>(null);
  useTopbarHeight(ref);
  const need = [!c.ai && 'Claude API', !c.drive && 'Google Drive', !c.obsidian && 'Obsidian'].filter(Boolean).join('·');

  return (
    <header className="topbar" ref={ref}>
      <Crumb page={page} onMenu={onMenu} menuOpen={menuOpen} />
      <div className="topbar-right">
        <SaveStatus />
        <button className="topbar-settings" onClick={nav.openSettings} title={need ? `연결 설정 (미연결: ${need})` : '연결 설정'} aria-label={need ? `연결 설정, 미연결: ${need}` : '연결 설정'}>
          <span aria-hidden>⚙</span>
          {!c.ai && <i className="topbar-dot" aria-hidden />}
        </button>
        {user && (
          <div className="account-box topbar-account">
            {user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : <span className="account-initial" aria-hidden>{user.name.slice(0, 1)}</span>}
            <div className="account-text">
              <b title={user.name}>{user.name}</b>
              <span title={user.email}>{user.email}</span>
            </div>
            <button className="link small" onClick={signOut}>로그아웃</button>
          </div>
        )}
      </div>
    </header>
  );
}

/** 헤더 실제 높이 → --topbar-h (화면 상태만) */
export function useTopbarHeight(ref: { current: HTMLElement | null }) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => document.documentElement.style.setProperty('--topbar-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    apply();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
}
