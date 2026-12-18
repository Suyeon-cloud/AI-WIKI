import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { openPdf, pdfjsLib, type OpenedPdf } from '../lib/pdf';
import { canvasRatio, clampPage, findInPages, fitWidthScale, nextZoom, renderWindow, spanHits } from '../lib/pdf-view';
import { Modal } from './ui';

type PdfDoc = OpenedPdf['doc'];
type Size = { w: number; h: number };

/** 원본을 읽어 오는 함수. 실패하면 사용자에게 보여 줄 문장으로 Error를 던진다 */
export type PdfLoader = (signal: AbortSignal) => Promise<{ blob: Blob; source: string }>;

export interface PdfViewerProps {
  title: string;
  load: PdfLoader;
  /** 위쪽에 함께 보여 줄 안내 (예: Drive 권한 만료) */
  notices?: string[];
  /** 도구 막대 오른쪽 링크 (예: Drive에서 새 탭으로 열기) */
  links?: ReactNode;
  onClose: () => void;
  /** 쪽마다 덧붙일 표시 (이후 OCR 쪽 선택 등에서 사용) */
  pageExtra?: (page: number) => ReactNode;
  /** 쪽 오른쪽에 나란히 보여 줄 내용 (OCR 결과 비교·수정). 있으면 폭 맞춤이 이 칸을 뺀 폭 기준 */
  pageAside?: (page: number) => ReactNode;
  /** 도구 막대 위에 보여 줄 내용 (OCR 설정·진행 등) */
  header?: ReactNode;
  /** 창 제목 (기본: '원문 PDF — 제목') */
  modalTitle?: string;
}
const ASIDE_W = 380;

/**
 * 앱 내부 PDF 뷰어 (pdf.js). 열람만 한다 — 원문 재등록·재추출·재분석·저장 없음.
 * - 보이는 쪽 앞뒤 2쪽만 캔버스·글자 레이어를 그리고, 벗어난 쪽은 캔버스를 비워 메모리를 돌려준다
 * - 글자 레이어로 텍스트 선택·복사, 쪽별 검색(검색할 때만 쪽 글자를 읽어 메모리에 둠)
 * - 닫으면 문서를 destroy해 워커 메모리를 정리한다
 */
export function PdfViewer({ title, load, notices = [], links, onClose, pageExtra, pageAside, header, modalTitle }: PdfViewerProps) {
  const fitW = (w: number | undefined) => Math.max(240, (w ?? 900) - (pageAside ? ASIDE_W + 24 : 0));
  const [state, setState] = useState<{ kind: 'loading'; text: string } | { kind: 'error'; text: string } | { kind: 'ready'; source: string }>({ kind: 'loading', text: '원본 PDF를 찾는 중…' });
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [base, setBase] = useState<Size>({ w: 595, h: 842 });
  const [sizes, setSizes] = useState<Record<number, Size>>({});
  const [scale, setScale] = useState(1);
  const [visible, setVisible] = useState<number[]>([1]);
  const [pageInput, setPageInput] = useState('1');
  const scroller = useRef<HTMLDivElement>(null);
  const pageEls = useRef(new Map<number, HTMLDivElement>());

  // 열기 · 닫을 때 정리
  useEffect(() => {
    const ctrl = new AbortController();
    let opened: OpenedPdf | null = null;
    (async () => {
      try {
        const { blob, source } = await load(ctrl.signal);
        if (ctrl.signal.aborted) return;
        setState({ kind: 'loading', text: `${source}에서 PDF를 여는 중…` });
        opened = await openPdf(blob);
        if (ctrl.signal.aborted) { void opened.destroy(); return; }
        const p1 = await opened.doc.getPage(1);
        const vp = p1.getViewport({ scale: 1 });
        p1.cleanup();
        setBase({ w: vp.width, h: vp.height });
        setScale(fitWidthScale(fitW(scroller.current?.clientWidth), vp.width));
        setDoc(opened.doc);
        setState({ kind: 'ready', source });
      } catch (e) {
        if (ctrl.signal.aborted) return;
        const msg = e instanceof Error ? e.message : String(e);
        setState({ kind: 'error', text: /Invalid PDF|InvalidPDF|PDF header/i.test(msg) ? '파일이 손상되었거나 PDF 형식이 아니어서 열 수 없습니다.' : /password/i.test(msg) ? '암호가 걸린 PDF는 앱에서 열 수 없습니다.' : msg });
      }
    })();
    return () => {
      ctrl.abort();
      if (opened) void opened.destroy();
    };
  }, [load]);

  const total = doc?.numPages ?? 0;
  const current = visible[0] ?? 1;
  useEffect(() => setPageInput(String(current)), [current]);

  // 보이는 쪽 추적
  useEffect(() => {
    if (!doc || !scroller.current) return;
    const seen = new Set<number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const n = Number((e.target as HTMLElement).dataset.page);
          if (e.isIntersecting) seen.add(n);
          else seen.delete(n);
        }
        const list = [...seen].sort((a, b) => a - b);
        if (list.length) setVisible(list);
      },
      { root: scroller.current, rootMargin: '200px 0px' },
    );
    pageEls.current.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [doc, total]);

  const active = useMemo(() => renderWindow(visible, total, 2), [visible, total]);
  const goPage = useCallback((n: number) => {
    const p = clampPage(n, total);
    pageEls.current.get(p)?.scrollIntoView({ block: 'start' });
  }, [total]);
  const onSize = useCallback((n: number, s: Size) => setSizes((x) => (x[n]?.w === s.w && x[n]?.h === s.h ? x : { ...x, [n]: s })), []);

  // 확대를 바꿔도 보던 쪽을 유지
  const zoomTo = (z: number) => {
    const keep = current;
    setScale(z);
    requestAnimationFrame(() => pageEls.current.get(keep)?.scrollIntoView({ block: 'start' }));
  };

  // 검색: 검색할 때만 쪽 글자를 읽어 메모리에 둔다 (저장하지 않음)
  const texts = useRef<(string | undefined)[]>([]);
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  const [hits, setHits] = useState<{ page: number; count: number }[] | null>(null);
  const [hitIdx, setHitIdx] = useState(0);
  const [scan, setScan] = useState<{ done: number } | null>(null);
  const stopScan = useRef(false);
  useEffect(() => () => { stopScan.current = true; }, []);

  async function search() {
    if (!doc || !query.trim()) { setHits(null); setApplied(''); return; }
    stopScan.current = false;
    for (let n = 1; n <= doc.numPages; n++) {
      if (stopScan.current) break;
      if (texts.current[n - 1] === undefined) {
        try {
          const page = await doc.getPage(n);
          const tc = await page.getTextContent();
          texts.current[n - 1] = tc.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\n' : '') : '')).join('');
          page.cleanup();
        } catch {
          texts.current[n - 1] = '';
        }
      }
      if (n % 10 === 0 || n === doc.numPages) setScan({ done: n });
    }
    setScan(null);
    const found = findInPages(texts.current, query);
    setApplied(query);
    setHits(found);
    setHitIdx(0);
    if (found.length) goPage(found[0].page);
  }
  const jumpHit = (d: 1 | -1) => {
    if (!hits?.length) return;
    const i = (hitIdx + d + hits.length) % hits.length;
    setHitIdx(i);
    goPage(hits[i].page);
  };

  return (
    <Modal title={modalTitle ?? `원문 PDF — ${title}`} onClose={onClose} className="modal-pdf">
      {notices.map((n) => <p key={n} className="notice small pdf-notice">{n}</p>)}
      {header && <div className="pdf-header">{header}</div>}
      {state.kind !== 'ready' ? (
        <div className={state.kind === 'error' ? 'pdf-state error' : 'pdf-state'}>
          {state.kind === 'loading' ? <span className="spinner" aria-hidden /> : null}
          <p>{state.text}</p>
          {links}
        </div>
      ) : (
        <>
          <div className="pdf-toolbar">
            <button className="btn btn-sm" onClick={() => goPage(current - 1)} disabled={current <= 1} aria-label="이전 쪽">‹</button>
            <form onSubmit={(e) => { e.preventDefault(); goPage(Number(pageInput)); }} className="pdf-page-form">
              <input value={pageInput} onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))} aria-label="쪽 번호" inputMode="numeric" />
              <span className="muted small">/ {total}쪽</span>
            </form>
            <button className="btn btn-sm" onClick={() => goPage(current + 1)} disabled={current >= total} aria-label="다음 쪽">›</button>
            <span className="pdf-sep" />
            <button className="btn btn-sm" onClick={() => zoomTo(nextZoom(scale, -1))} aria-label="축소">−</button>
            <span className="small pdf-zoom">{Math.round(scale * 100)}%</span>
            <button className="btn btn-sm" onClick={() => zoomTo(nextZoom(scale, 1))} aria-label="확대">＋</button>
            <button className="btn btn-sm" onClick={() => zoomTo(fitWidthScale(fitW(scroller.current?.clientWidth), base.w))}>폭 맞춤</button>
            <span className="pdf-sep" />
            <form onSubmit={(e) => { e.preventDefault(); void search(); }} className="pdf-search">
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="본문 검색" aria-label="PDF 본문 검색" />
              {scan ? (
                <button type="button" className="btn btn-sm" onClick={() => { stopScan.current = true; }}>중단 ({scan.done}/{total})</button>
              ) : (
                <button className="btn btn-sm">검색</button>
              )}
            </form>
            {hits && (
              <span className="small pdf-hits">
                {hits.length ? (
                  <>
                    {hits[hitIdx].page}쪽 ({hitIdx + 1}/{hits.length}쪽, 전체 {hits.reduce((n, h) => n + h.count, 0)}건)
                    <button className="link small" onClick={() => jumpHit(-1)}>이전</button>
                    <button className="link small" onClick={() => jumpHit(1)}>다음</button>
                  </>
                ) : '찾지 못함'}
              </span>
            )}
            <span className="spacer" />
            <span className="muted small">{state.source}</span>
            {links}
          </div>
          <div className="pdf-scroll" ref={scroller}>
            {Array.from({ length: total }, (_, i) => i + 1).map((n) => {
              const s = sizes[n] ?? base;
              const pageBox = (
                <div
                  key={n}
                  data-page={n}
                  ref={(el) => { if (el) pageEls.current.set(n, el); else pageEls.current.delete(n); }}
                  className="pdf-page"
                  style={{ width: s.w * scale, height: s.h * scale }}
                >
                  {doc && <PdfPage doc={doc} n={n} scale={scale} active={active.has(n)} query={applied} onSize={onSize} />}
                  <span className="pdf-page-no">{n}</span>
                  {pageExtra?.(n)}
                </div>
              );
              return pageAside ? (
                <div key={n} className="pdf-row">
                  {pageBox}
                  <div className="pdf-aside" style={{ width: ASIDE_W }}>{pageAside(n)}</div>
                </div>
              ) : pageBox;
            })}
          </div>
        </>
      )}
    </Modal>
  );
}

/** 한 쪽: active일 때만 캔버스·글자 레이어를 그리고, 벗어나면 비운다 */
const PdfPage = memo(function PdfPage({ doc, n, scale, active, query, onSize }: { doc: PdfDoc; n: number; scale: number; active: boolean; query: string; onSize: (n: number, s: Size) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const textDiv = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(0);

  useEffect(() => {
    const c = canvas.current;
    const t = textDiv.current;
    if (!c || !t) return;
    if (!active) {
      c.width = 0;
      c.height = 0;
      t.replaceChildren();
      return;
    }
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    let layer: { cancel: () => void } | null = null;
    let pageRef: { cleanup: () => void } | null = null;
    (async () => {
      try {
        const page = await doc.getPage(n);
        pageRef = page;
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        onSize(n, { w: base.width, h: base.height });
        const vp = page.getViewport({ scale });
        const ratio = canvasRatio(window.devicePixelRatio, vp.width, vp.height);
        c.width = Math.floor(vp.width * ratio);
        c.height = Math.floor(vp.height * ratio);
        c.style.width = `${vp.width}px`;
        c.style.height = `${vp.height}px`;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        task = page.render({ canvasContext: ctx, viewport: vp, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
        await task.promise;
        if (cancelled) return;
        const lib = await pdfjsLib();
        t.replaceChildren();
        t.style.setProperty('--scale-factor', String(vp.scale));
        const tl = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: t, viewport: vp });
        layer = tl;
        await tl.render();
        if (!cancelled) setDrawn((x) => x + 1);
      } catch {
        /* 취소(쪽 이동·확대) 또는 그리기 실패 — 자리만 남긴다 */
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
      layer?.cancel();
      pageRef?.cleanup();
    };
  }, [doc, n, scale, active, onSize]);

  // 검색어가 든 글자 조각 강조
  useEffect(() => {
    textDiv.current?.querySelectorAll('span').forEach((s) => s.classList.toggle('pdf-hit', spanHits(s.textContent ?? '', query)));
  }, [query, drawn]);

  return (
    <>
      <canvas ref={canvas} className="pdf-canvas" />
      <div ref={textDiv} className="textLayer" />
    </>
  );
});
