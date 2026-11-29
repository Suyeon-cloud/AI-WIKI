import { useMemo, useState } from 'react';
import { COMPARE_FIELDS, TRIAGE_TIERS, type EvidenceRef, type SynthSnapItem } from '../types';
import { COMPARE_LABEL } from '../lib/compare';
import {
  BASIS_LABEL,
  NO_INFO,
  SOURCE_LABEL,
  UNCLASSIFIED,
  barSvg,
  checkPartition,
  evidenceWhere,
  filterItems,
  methodDistribution,
  subjectDistribution,
  synthesisMarkdown,
  tableCsv,
  tableMarkdown,
  tierDistribution,
  topicList,
  upset,
  upsetSvg,
  venn,
  vennSvg,
  yearDistribution,
  type Distribution,
  type ExportInfo,
  type TableFilter,
} from '../lib/synth-viz';
import { downloadFile } from '../lib/utils';

const MATCH = { exact: '문구 일치', similar: '문구 유사', none: '문구 불일치', unchecked: '문구 확인 전' } as const;
const SUPPORT = { supports: '주장 뒷받침', partial: '일부 뒷받침', contradicts: '주장과 반대', unrelated: '주장과 무관', unchecked: '뒷받침 확인 전' } as const;

/** 논문 표·그림으로 등록할 내용 (AI 집필 › 표·그림 관리) */
export interface FigureDraft {
  kind: '표' | '그림';
  format: 'markdown' | 'svg';
  content: string;
  caption: string;
  view: string;
  filterNote?: string;
}

const fileBase = (info: ExportInfo) => `종합분석-${info.doc.createdAt.slice(0, 10)}-${info.doc.id}`;

/** SVG → PNG (기본 3배 해상도, 흰 바탕) */
export async function svgToPng(svg: string, scale = 3): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error('그림을 PNG로 바꾸지 못했습니다.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG 생성 실패'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Figure({ svg, name, onError, onRegister }: { svg: string; name: string; onError: (m: string) => void; onRegister?: () => void }) {
  return (
    <div className="viz-figure">
      <div className="viz-svg" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="actions">
        <button className="btn btn-sm" onClick={() => downloadFile(`${name}.svg`, svg, 'image/svg+xml')}>SVG 내려받기</button>
        <button className="btn btn-sm" onClick={() => void svgToPng(svg).then((b) => downloadBlob(`${name}.png`, b)).catch((e: Error) => onError(e.message))}>PNG 내려받기 (3배 해상도)</button>
        {onRegister && <button className="btn btn-sm" onClick={onRegister}>논문 그림으로 등록</button>}
      </div>
    </div>
  );
}

/** 자료 목록 (영역·막대를 누르면) — 분석 당시 제목, 지금 라이브러리에 있으면 상세로 이동 */
function PaperList({ label, ids, byId, exists, onOpen }: { label: string; ids: string[]; byId: Map<string, SynthSnapItem>; exists: (id: string) => boolean; onOpen: (id: string) => void }) {
  return (
    <div className="viz-papers">
      <b>{label}</b> <span className="muted small">{ids.length}편</span>
      {ids.length === 0 ? (
        <p className="muted small">해당 자료 없음</p>
      ) : (
        <ul>
          {ids.map((id) => {
            const it = byId.get(id);
            return (
              <li key={id}>
                {exists(id) ? <button className="link" onClick={() => onOpen(id)}>{it?.title ?? id}</button> : <span>{it?.title ?? id} <span className="muted small">(라이브러리에서 삭제됨)</span></span>}
                <span className="muted small"> {it?.year ?? '연도 없음'} · {it?.topics.join(', ') || UNCLASSIFIED}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function SynthesisVisuals({ info, exists, onOpen, onSaveOutput, onRegister, toast }: { info: ExportInfo; exists: (id: string) => boolean; onOpen: (id: string) => void; onSaveOutput: (markdown: string) => void; onRegister?: (f: FigureDraft) => void; toast: (m: string, tone?: 'error' | 'success') => void }) {
  const snap = info.doc.snapshot;
  const [filter, setFilter] = useState<TableFilter>({ q: '', topic: '', tier: '', only: '' });
  const [openRow, setOpenRow] = useState<string | null>(null);
  const topics = useMemo(() => (snap ? topicList(snap) : []), [snap]);
  const [picked, setPicked] = useState<string[]>(() => topics.slice(0, 3).map((t) => t.topic));
  const [mode, setMode] = useState<'venn' | 'upset'>(topics.length >= 4 ? 'upset' : 'venn');
  const [region, setRegion] = useState<{ label: string; ids: string[] } | null>(null);
  const [dist, setDist] = useState<'year' | 'method' | 'subjects' | 'tier'>('year');
  const [bucket, setBucket] = useState<{ label: string; ids: string[] } | null>(null);

  if (!snap) return <p className="warn-note small">이 결과는 분석 당시 자료·분류 기준이 저장되기 전(08-C 이전)에 만들어져 비교표·그림을 그리지 않습니다. 현재 자료로 대신 그리면 당시 결과와 섞이므로, 필요하면 종합 분석을 새로 실행하세요.</p>;

  const byId = new Map(snap.items.map((x) => [x.id, x]));
  const rows = filterItems(snap, filter);
  const filterNote = [filter.q && `검색 “${filter.q}”`, filter.topic && `주제 ${filter.topic}`, filter.tier && `분류 ${filter.tier}`, filter.only === 'missing' ? '정보 부족 칸 있음' : filter.only === 'researcher' ? '연구자 수정 있음' : ''].filter(Boolean).join(' · ');
  const all = snap.items.map((x) => x.id);
  const vd = venn(snap, picked);
  const ud = upset(snap);
  const vCheck = checkPartition([...vd.regions.map((r) => r.ids), vd.outside, vd.unclassified], all);
  const uCheck = checkPartition([...ud.combos.map((r) => r.ids), ud.unclassified], all);
  const distData: Distribution = dist === 'year' ? yearDistribution(snap) : dist === 'method' ? methodDistribution(snap) : dist === 'subjects' ? subjectDistribution(snap) : tierDistribution(snap);
  const dCheck = checkPartition(distData.buckets.map((b) => b.ids), all);
  const base = fileBase(info);
  const err = (m: string) => toast(m, 'error');

  return (
    <div className="synth-visuals">
      <p className="muted small">
        아래 비교표·그림은 <b>분석 당시({snap.at.slice(0, 10)}) 자료·분류 기준</b>으로만 계산합니다 (대상 {snap.items.length}편). AI가 만든 수치는 쓰지 않습니다.
        {info.staleParts?.length ? <span className="warn-tag"> 현재 자료와 다름: {info.staleParts.join(', ')} 변경 — 당시 기준 그대로 표시</span> : null}
      </p>

      <section className="synth-section">
        <h4>선행연구 비교표 <span className="muted small">연구자 수정본 우선 · {rows.length}/{snap.items.length}편</span></h4>
        <div className="viz-filters">
          <input type="search" placeholder="제목·저자·내용 검색" aria-label="비교표 검색" value={filter.q} onChange={(e) => setFilter({ ...filter, q: e.target.value })} />
          <select aria-label="주제 필터" value={filter.topic} onChange={(e) => setFilter({ ...filter, topic: e.target.value })}>
            <option value="">전체 주제</option>
            {topics.map((t) => <option key={t.topic} value={t.topic}>{t.topic} ({t.count})</option>)}
            <option value={UNCLASSIFIED}>{UNCLASSIFIED} ({snap.items.filter((x) => !x.topics.length).length})</option>
          </select>
          <select aria-label="분류 필터" value={filter.tier} onChange={(e) => setFilter({ ...filter, tier: e.target.value as TableFilter['tier'] })}>
            <option value="">전체 분류</option>
            {TRIAGE_TIERS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select aria-label="칸 필터" value={filter.only} onChange={(e) => setFilter({ ...filter, only: e.target.value as TableFilter['only'] })}>
            <option value="">모든 자료</option>
            <option value="missing">정보 부족 칸이 있는 자료</option>
            <option value="researcher">연구자 수정이 있는 자료</option>
          </select>
          <button className="btn btn-sm" onClick={() => downloadFile(`${base}-비교표.csv`, tableCsv(info, rows, filterNote), 'text/csv')}>CSV</button>
          <button className="btn btn-sm" onClick={() => downloadFile(`${base}-비교표.md`, tableMarkdown(info, rows, filterNote), 'text/markdown')}>Markdown</button>
          {onRegister && <button className="btn btn-sm" disabled={!rows.length} onClick={() => onRegister({ kind: '표', format: 'markdown', content: tableMarkdown(info, rows, filterNote), caption: `선행연구 비교표${filterNote ? ` (${filterNote})` : ''}`, view: 'table', ...(filterNote ? { filterNote } : {}) })}>논문 표로 등록 ({rows.length}편)</button>}
        </div>
        <div className="table-scroll">
          <table className="table compact compare-table">
            <thead>
              <tr>
                <th>자료</th>
                <th>주제</th>
                {COMPARE_FIELDS.map((f) => <th key={f}>{COMPARE_LABEL[f]}</th>)}
                <th>근거</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((it) => (
                <Row key={it.id} it={it} open={openRow === it.id} onToggle={() => setOpenRow(openRow === it.id ? null : it.id)} exists={exists(it.id)} onOpen={() => onOpen(it.id)} />
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="synth-section">
        <h4>주제 교집합 <span className="muted small">분류 주제 {topics.length}개 · 여러 주제에 속한 자료 포함</span></h4>
        {topics.length < 2 ? (
          <p className="muted small">분류 주제가 2개 이상이어야 교집합을 그릴 수 있습니다 (지금 {topics.length}개 · {UNCLASSIFIED} {vd.unclassified.length}편).</p>
        ) : (
          <>
            <div className="viz-filters">
              <label className="radio"><input type="radio" checked={mode === 'venn'} onChange={() => setMode('venn')} /> 벤다이어그램 (2~3개 주제)</label>
              <label className="radio"><input type="radio" checked={mode === 'upset'} onChange={() => setMode('upset')} /> UpSet (모든 주제 조합{topics.length >= 4 ? ' · 4개 이상 권장' : ''})</label>
            </div>
            {mode === 'venn' && (
              <div className="viz-filters">
                {topics.map((t) => (
                  <label key={t.topic} className="chip">
                    <input
                      type="checkbox"
                      checked={picked.includes(t.topic)}
                      disabled={!picked.includes(t.topic) && picked.length >= 3}
                      onChange={(e) => { setRegion(null); setPicked(e.target.checked ? [...picked, t.topic] : picked.filter((x) => x !== t.topic)); }}
                    />{' '}
                    {t.topic} ({t.count})
                  </label>
                ))}
                <span className="muted small">2~3개 선택</span>
              </div>
            )}
            {mode === 'venn' && vd.topics.length >= 2 && (
              <>
                <Figure svg={vennSvg(vd, info)} name={`${base}-벤다이어그램`} onError={err} onRegister={onRegister && (() => onRegister({ kind: '그림', format: 'svg', content: vennSvg(vd, info), caption: `주제별 선행연구 교집합 (${vd.topics.join(' · ')})`, view: 'venn' }))} />
                <div className="viz-regions">
                  {vd.regions.map((r) => {
                    const label = r.topics.length === 1 ? `${r.topics[0]}만` : r.topics.join(' ∩ ');
                    return <button key={label} className="btn btn-sm" onClick={() => setRegion({ label, ids: r.ids })}>{label} ({r.ids.length})</button>;
                  })}
                  <button className="btn btn-sm" onClick={() => setRegion({ label: '선택 주제 밖', ids: vd.outside })}>선택 주제 밖 ({vd.outside.length})</button>
                  <button className="btn btn-sm" onClick={() => setRegion({ label: UNCLASSIFIED, ids: vd.unclassified })}>{UNCLASSIFIED} ({vd.unclassified.length})</button>
                </div>
                <p className="muted small">‘○○만’은 선택한 주제 가운데서만 따진 것입니다 (선택하지 않은 주제에도 속할 수 있음). 검산: 대상 {vd.total}편 · 누락 {vCheck.missing.length} · 중복 {vCheck.duplicated.length}</p>
              </>
            )}
            {mode === 'venn' && vd.topics.length < 2 && <p className="muted small">주제를 2개 이상 고르세요.</p>}
            {mode === 'upset' && (
              <>
                <Figure svg={upsetSvg(ud, info)} name={`${base}-UpSet`} onError={err} onRegister={onRegister && (() => onRegister({ kind: '그림', format: 'svg', content: upsetSvg(ud, info), caption: '선행연구 주제 조합 분포', view: 'upset' }))} />
                <div className="viz-regions">
                  {ud.combos.map((c) => {
                    const label = c.topics.join(' ∩ ') + (c.topics.length === 1 ? '만' : '');
                    return <button key={label} className="btn btn-sm" onClick={() => setRegion({ label, ids: c.ids })}>{label} ({c.ids.length})</button>;
                  })}
                  <button className="btn btn-sm" onClick={() => setRegion({ label: UNCLASSIFIED, ids: ud.unclassified })}>{UNCLASSIFIED} ({ud.unclassified.length})</button>
                </div>
                <p className="muted small">검산: 대상 {ud.total}편 · 누락 {uCheck.missing.length} · 중복 {uCheck.duplicated.length}</p>
              </>
            )}
            {region && <PaperList label={region.label} ids={region.ids} byId={byId} exists={exists} onOpen={onOpen} />}
          </>
        )}
      </section>

      <section className="synth-section">
        <h4>동향·방법·대상 분포</h4>
        <div className="viz-filters">
          {([['year', '연도별 동향'], ['method', '연구 방법'], ['subjects', '연구 대상'], ['tier', '분류 등급']] as const).map(([k, l]) => (
            <label key={k} className="radio"><input type="radio" checked={dist === k} onChange={() => { setDist(k); setBucket(null); }} /> {l}</label>
          ))}
        </div>
        <Figure svg={barSvg(distData, info)} name={`${base}-${distData.title}`} onError={err} onRegister={onRegister && (() => onRegister({ kind: '그림', format: 'svg', content: barSvg(distData, info), caption: `선행연구 ${distData.title}`, view: dist }))} />
        <div className="viz-regions">
          {distData.buckets.map((b) => (
            <button key={b.label} className={`btn btn-sm${b.special ? ' muted' : ''}`} onClick={() => setBucket({ label: b.label, ids: b.ids })}>{b.label} ({b.ids.length})</button>
          ))}
        </div>
        <p className="muted small">집계 기준: {distData.basis} · 검산: 누락 {dCheck.missing.length} · 중복 {dCheck.duplicated.length}</p>
        {bucket && <PaperList label={bucket.label} ids={bucket.ids} byId={byId} exists={exists} onOpen={onOpen} />}
      </section>

      <section className="synth-section">
        <h4>종합 결과 내보내기</h4>
        <div className="actions">
          <button className="btn btn-sm" onClick={() => downloadFile(`${base}.md`, synthesisMarkdown(info), 'text/markdown')}>종합 결과 Markdown 내려받기</button>
          <button className="btn btn-sm" onClick={() => onSaveOutput(synthesisMarkdown(info))}>AI 결과물 기록에 저장</button>
          <span className="muted small">저장한 기록은 ‘분석 기록’ 탭에서 Drive·Obsidian으로 보낼 수 있습니다. 연구자 수정본 반영 · 숨긴 주장 제외.</span>
        </div>
      </section>
    </div>
  );
}

function Row({ it, open, onToggle, exists, onOpen }: { it: SynthSnapItem; open: boolean; onToggle: () => void; exists: boolean; onOpen: () => void }) {
  const evCount = COMPARE_FIELDS.reduce((a, f) => a + (it.fields[f]?.evidence.length ?? 0), 0);
  return (
    <>
      <tr>
        <td className="cell-title">
          {exists ? <button className="link" onClick={onOpen}>{it.title}</button> : <span>{it.title} <span className="muted small">(삭제됨)</span></span>}
          <div className="muted small">{[it.authors, it.year ?? '연도 없음', it.tier ?? UNCLASSIFIED, SOURCE_LABEL[it.source]].filter(Boolean).join(' · ')}</div>
        </td>
        <td className="small">{it.topics.join(', ') || <span className="muted">{UNCLASSIFIED}</span>}</td>
        {COMPARE_FIELDS.map((f) => {
          const v = it.fields[f];
          return (
            <td key={f} className="small">
              {v ? (
                <>
                  <span className={v.basis === 'researcher' ? 'ok-tag' : v.basis === 'stated' ? 'ok-tag' : 'chip'}>{BASIS_LABEL[v.basis]}</span> {v.text}
                </>
              ) : (
                <span className="warn-tag">{NO_INFO}</span>
              )}
            </td>
          );
        })}
        <td className="small">
          <button className="link small" onClick={onToggle} disabled={!evCount}>{evCount ? `${open ? '접기' : '보기'} (${evCount})` : '없음'}</button>
        </td>
      </tr>
      {open && (
        <tr className="evidence-row">
          <td colSpan={COMPARE_FIELDS.length + 3}>
            <ul className="claim-evidence small">
              {COMPARE_FIELDS.flatMap((f) =>
                (it.fields[f]?.evidence ?? []).map((e: EvidenceRef, i) => (
                  <li key={`${f}${i}`}>
                    <b>{COMPARE_LABEL[f]}</b>
                    {it.fields[f]?.basis === 'researcher' && <span className="muted"> (연구자 수정 전 AI·분석 원본의 근거)</span>}{' '}
                    {evidenceWhere(e) && <span className="muted">[{evidenceWhere(e)}]</span>}{' '}
                    <span className={e.match === 'exact' ? 'ok-tag' : 'warn-tag'}>{MATCH[e.match]}</span> <span className={e.support === 'supports' ? 'ok-tag' : 'chip'}>{SUPPORT[e.support]}</span>
                    {e.quote && (e.match === 'exact' ? <blockquote>{e.quote}</blockquote> : <p className="paraphrase">(직접 인용 아님) {e.quote}</p>)}
                  </li>
                )),
              )}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}
