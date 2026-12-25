import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { authState, initializeAuth, subscribeAuth } from './lib/auth';
import { StoreProvider } from './store';
import { refreshAi } from './lib/ai';
import { GuestApp } from './components/GuestApp';
import type { PageKey, Project } from './types';
import { pageFromHash as fromHash, Sidebar } from './components/Sidebar';
import { Toasts } from './components/ui';
import { Footer } from './components/Footer';
import { TopBar } from './components/TopBar';
import { NavContext, ProjectDialog } from './components/ProjectDialog';
import { Home } from './pages/Home';
import { Collect } from './pages/Collect';
import { Analysis } from './pages/Analysis';
import { Writing } from './pages/Writing';
import { Design } from './pages/Design';
import { Compose } from './pages/Compose';
import { Privacy } from './pages/Privacy';
import { Settings, SettingsModal } from './pages/Settings';

/** 합쳐진 화면의 해당 영역으로 스크롤 (화면이 그려진 뒤): #library → 라이브러리, #dashboard → 프로젝트 목록 */
const SECTION: Partial<Record<PageKey, string>> = { library: 'library-section', dashboard: 'projects-section' };
const scrollToSection = (p: PageKey) => {
  const id = SECTION[p];
  if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }), 60);
};

export default function App() {
  const auth = useSyncExternalStore(subscribeAuth, authState);
  useEffect(() => { void initializeAuth(); }, []);
  if (!auth.ready) return <div className="boot-loading">로그인 확인 중…</div>;
  // 로그인 전: 계정 저장소(StoreProvider)를 만들지 않는 소개 화면만 보여 준다
  if (!auth.user) return <GuestApp errorMessage={auth.error} />;
  return <StoreProvider key={auth.user.id} userId={auth.user.id}><Workspace /></StoreProvider>;
}

function Workspace() {
  useEffect(() => { void refreshAi(); }, []);
  const [page, setPage] = useState<PageKey>(fromHash);
  const [dialog, setDialog] = useState<{ edit?: Project } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 사이드바: 넓은 화면은 접기, 좁은 화면은 메뉴 버튼으로 여는 서랍 (화면 상태만, 저장하지 않음)
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  useEffect(() => {
    const onHash = () => setPage(fromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = useCallback((p: PageKey) => {
    setMenuOpen(false);
    window.location.hash = p;
    setPage(p);
    document.querySelector('.main')?.scrollTo(0, 0);
    scrollToSection(p);
  }, []);
  // 주소로 바로 들어오거나 뒤로 가기로 #library·#dashboard가 되면 해당 영역으로
  useEffect(() => {
    scrollToSection(page);
  }, [page]);

  const nav = useMemo(
    () => ({ go, newProject: () => setDialog({}), editProject: (p: Project) => setDialog({ edit: p }), openSettings: () => setSettingsOpen(true) }),
    [go],
  );


  return (
    <NavContext.Provider value={nav}>
      <div className={`app ${collapsed ? 'side-collapsed' : ''}`}>
        <Sidebar page={page} onNavigate={go} collapsed={collapsed} onToggle={() => setCollapsed((v) => !v)} open={menuOpen} onClose={() => setMenuOpen(false)} />
        {menuOpen && <div className="side-scrim" onClick={() => setMenuOpen(false)} aria-hidden />}
        <main className="main">
          <TopBar page={page} onMenu={() => setMenuOpen(true)} menuOpen={menuOpen} />
          <div className="main-inner">
            {page === 'home' && <Home />}
            {page === 'design' && <Design />}
            {(page === 'collect' || page === 'library') && <Collect key="collect" />}
            {page === 'references' && <Collect key="bib" initialTab="bib" />}
            {page === 'analysis' && <Analysis />}
            {page === 'writing' && <Writing mode="chapters" />}
            {page === 'compose' && <Compose />}
            {(page === 'settings' || page === 'dashboard') && <Settings />}
            {page === 'privacy' && <Privacy />}
          </div>
          <Footer />
        </main>
        {dialog && <ProjectDialog edit={dialog.edit} onClose={() => setDialog(null)} />}
        {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
        <Toasts />
      </div>
    </NavContext.Provider>
  );
}
