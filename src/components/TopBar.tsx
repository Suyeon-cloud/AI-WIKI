import { useSyncExternalStore } from 'react';
import { authUser, subscribeAuth } from '../lib/auth';
import { useConnections, useSignOut } from './Sidebar';
import { useNav } from './ProjectDialog';

/** 본문 오른쪽 위: ⚙ 연결 설정(Claude API·비용·Drive·Obsidian)과 로그인 계정 */
export function TopBar() {
  const user = useSyncExternalStore(subscribeAuth, authUser);
  const c = useConnections();
  const signOut = useSignOut();
  const nav = useNav();
  const need = [!c.ai && 'Claude API', !c.drive && 'Google Drive', !c.obsidian && 'Obsidian'].filter(Boolean).join('·');

  return (
    <div className="topbar">
      <button className="topbar-settings" onClick={nav.openSettings} title={need ? `연결 설정 (미연결: ${need})` : '연결 설정'} aria-label="연결 설정">
        <span aria-hidden>⚙</span>
        {!c.ai && <i className="topbar-dot" aria-hidden />}
      </button>
      {user && (
        <div className="account-box topbar-account">
          {user.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" /> : <span className="account-initial">{user.name.slice(0, 1)}</span>}
          <div className="account-text">
            <b>{user.name}</b>
            <span>{user.email}</span>
          </div>
          <button className="link small" onClick={signOut}>로그아웃</button>
        </div>
      )}
    </div>
  );
}
