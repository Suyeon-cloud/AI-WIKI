// 브라우저 검증용 가짜 Supabase + 정적 파일 서버 (운영 DB에 접속하지 않음).
// - http://localhost:<port> 한 곳에서 테스트 빌드(정적 파일)와 Auth·PostgREST 흉내를 함께 제공한다.
// - 데이터는 이 프로세스 메모리에만 있는 가상 계정·가상 자료다. 서버를 끄면 사라진다.
//
// 사용 순서 (.env.local·Vercel 환경변수는 바꾸지 않는다. 빌드할 때만 주소·키를 덮어쓴다)
//  1) 테스트 빌드 (저장소 밖 폴더에):
//     VITE_SUPABASE_URL=http://localhost:54329 VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_localtest \
//       ./node_modules/.bin/vite build --outDir <임시 폴더> --emptyOutDir
//  2) 서버 실행: node tests/browser/fake-supabase.mjs <임시 폴더> [port=54329]
//     빌드에 운영 Supabase 프로젝트 주소가 들어 있으면 시작하지 않고 멈춘다.
//  3) 브라우저에서 http://localhost:54329 를 열고, 콘솔에서 가상 로그인 상태를 넣은 뒤 새로고침:
//     localStorage.setItem('sb-localhost-auth-token', JSON.stringify({ access_token: 'local-test-token', token_type: 'bearer',
//       expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: 'local-test-refresh',
//       user: { id: '00000000-0000-4000-8000-0000000000aa', aud: 'authenticated', role: 'authenticated', email: 'local-test@example.invalid', user_metadata: { full_name: '로컬 테스트' }, app_metadata: {} } }))
//  4) 검증용 주소: GET /__state (서버 이력·저장 기록), GET /__fail-next (다음 저장 한 번 실패),
//     GET /__material?id=<자료 ID> (저장된 자료 한 건)
//  5) 선택: 세 번째 인자로 가상 자료 JSON 파일({ "materials": [자료, …] })을 주면 프로젝트 P1에 추가한다.
import { createServer } from 'node:http';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const [dir, portArg, seedPath] = process.argv.slice(2);
if (!dir) throw new Error('사용: node tests/browser/fake-supabase.mjs <빌드 폴더> [port] [가상 자료.json]');
const port = Number(portArg ?? 54329);

// 안전장치: 운영 Supabase 프로젝트 주소(<20자 ref>.supabase.co)가 든 빌드는 서비스하지 않는다
for (const f of await readdir(join(dir, 'assets')).catch(() => [])) {
  if (/\.js$/.test(f) && /[a-z0-9]{20}\.supabase\.co/.test(await readFile(join(dir, 'assets', f), 'utf8'))) {
    console.error(`중단: ${f}에 운영 Supabase 주소가 들어 있습니다. 1)의 테스트 빌드로 다시 만드세요.`);
    process.exit(1);
  }
}

const USER = { id: '00000000-0000-4000-8000-0000000000aa', aud: 'authenticated', role: 'authenticated', email: 'local-test@example.invalid', user_metadata: { full_name: '로컬 테스트' }, app_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
const project = (id, name) => ({ id, name, topic: name, keywords: ['가상'], overview: '', defaultView: '', status: '진행 중', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', degree: '석사', department: '시험학과', advisor: '', student: '로컬 테스트', studentEn: '', departmentEn: '' });
const material = (id, projectId, title) => ({ id, title, sourceType: 'PDF', origin: '원본 자료', topic: '', keywords: [], relevance: 3, para: 'Resources', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', viewStatus: '미작성', bibStatus: '서지정보 확인 필요', citationIncluded: false, projectId });

// 변경분 저장(B안) 방식으로 전환된 가상 계정
const db = {
  meta: { revision: 1, state: { schemaVersion: 3, settings: {}, writing: {}, selectedId: null, projects: [project('P1', '가상 프로젝트 A'), project('P2', '가상 프로젝트 B')], currentProjectId: 'P1', events: [], aiOutputs: [], theses: [], materialOrder: ['v1', 'v2', 'v3'] } },
  materials: new Map([['v1', { position: 0, data: material('v1', 'P1', '가상 자료 1') }], ['v2', { position: 1, data: material('v2', 'P1', '가상 자료 2') }], ['v3', { position: 2, data: material('v3', 'P2', '가상 자료 3') }]]),
  log: [], // 받은 저장 요청 기록 (검증용)
};
if (seedPath) {
  const seed = JSON.parse((await readFile(seedPath, 'utf8')).replace(/^﻿/, ''));
  for (const m of seed.materials ?? []) {
    const data = { ...material(m.id, 'P1', m.title), ...m };
    db.materials.set(m.id, { position: db.materials.size, data });
    db.meta.state.materialOrder.push(m.id);
  }
  for (const [id, patch] of Object.entries(seed.projectPatch ?? {})) { const pr = db.meta.state.projects.find((x) => x.id === id); if (pr) Object.assign(pr, patch); } // 예: 기본 관점
  if (Array.isArray(seed.theses)) db.meta.state.theses = seed.theses;
  if (Array.isArray(seed.aiOutputs)) db.meta.state.aiOutputs = seed.aiOutputs; // 기존 분석 기록 보존 확인용 // 가상 원고(목차) — AI 집필 화면 확인용
}


/** 글자가 들어 있는 한 쪽짜리 PDF (테스트용, ASCII) */
function makePdf(lines) {
  const NL = String.fromCharCode(10);
  const BS = String.fromCharCode(92);
  const esc = (t) => String(t).split('').map((c) => (c === BS || c === '(' || c === ')' ? BS + c : c)).join('');
  const stream = ['BT /F1 11 Tf 50 780 Td 14 TL', ...lines.map((l) => '(' + esc(l) + ') Tj T*'), 'ET'].join(NL);
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + Buffer.byteLength(stream) + ' >>' + NL + 'stream' + NL + stream + NL + 'endstream',
  ];
  let out = '%PDF-1.4' + NL;
  const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += (i + 1) + ' 0 obj' + NL + o + NL + 'endobj' + NL; });
  const xref = Buffer.byteLength(out);
  out += 'xref' + NL + '0 ' + (objs.length + 1) + NL + '0000000000 65535 f ' + NL + offs.map((o) => String(o).padStart(10, '0') + ' 00000 n ' + NL).join('');
  out += 'trailer' + NL + '<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>' + NL + 'startxref' + NL + xref + NL + '%%EOF' + NL;
  return Buffer.from(out, 'latin1');
}

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'access-control-expose-headers': 'content-range', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
};
// 여러 조각으로 온 본문은 바이트로 모은 뒤 한 번에 UTF-8로 읽는다 (한글이 조각 경계에서 깨지지 않게)
const readBody = (req) => new Promise((ok) => { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => { const s = Buffer.concat(parts).toString('utf8'); ok(s ? JSON.parse(s) : null); }); });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.pdf': 'application/pdf', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const p = url.pathname;
  if (req.method === 'OPTIONS') return send(res, 204);
  // ── Auth ──
  if (p === '/auth/v1/user') return send(res, 200, USER);
  if (p === '/auth/v1/token') return send(res, 200, { access_token: 'local-test-token', token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: 'local-test-refresh', user: USER });
  if (p === '/auth/v1/logout') return send(res, 204);
  // ── PostgREST ──
  if (p === '/rest/v1/ai_wiki_user_meta') {
    const row = { state: db.meta.state, revision: db.meta.revision };
    return (req.headers.accept ?? '').includes('vnd.pgrst.object') ? send(res, 200, row) : send(res, 200, [row]);
  }
  if (p === '/rest/v1/ai_wiki_materials') {
    const rows = [...db.materials].filter(([, r]) => !r.deleted_at).sort((a, b) => a[1].position - b[1].position || a[0].localeCompare(b[0])).map(([id, r]) => ({ id, position: r.position, data: r.data }));
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? rows.length);
    return send(res, 200, rows.slice(offset, offset + limit));
  }
  if (p === '/rest/v1/ai_wiki_user_state') return send(res, 200, []);
  if (p === '/rest/v1/rpc/ai_wiki_save_changes' && req.method === 'POST') {
    const b = await readBody(req);
    const failing = url.searchParams.get('fail') ?? db.failNext;
    if (failing) { db.failNext = 0; db.log.push({ at: new Date().toISOString(), result: 'fail' }); return send(res, 500, { code: '57014', message: 'fake timeout' }); }
    if (b.p_expected_revision !== db.meta.revision) { db.log.push({ result: 'conflict' }); return send(res, 409, { code: 'PT409', message: 'revision conflict' }); }
    for (const u of b.p_upserts ?? []) db.materials.set(u.data.id, { position: u.position, data: u.data });
    for (const id of b.p_deletes ?? []) { const r = db.materials.get(id); if (r) r.deleted_at = new Date().toISOString(); }
    if (b.p_meta) db.meta.state = b.p_meta;
    db.meta.revision += 1;
    const count = [...db.materials.values()].filter((r) => !r.deleted_at).length;
    db.log.push({ at: new Date().toISOString(), result: 'ok', upserts: (b.p_upserts ?? []).length, meta: !!b.p_meta, revision: db.meta.revision });
    return send(res, 200, { revision: db.meta.revision, count });
  }
  // ── 검증용 ──
  if (p === '/__state') return send(res, 200, { revision: db.meta.revision, events: db.meta.state.events, materials: [...db.materials.keys()], log: db.log });
  if (p === '/__fail-next') { db.failNext = 1; return send(res, 200, { ok: true }); }
  if (p === '/__ai-delay') { db.aiDelay = Number(url.searchParams.get('ms') ?? 0); return send(res, 200, { ok: true }); }
  if (p === '/__ai-fail-next') { db.aiFailNext = 1; return send(res, 200, { ok: true }); }
  if (p === '/__material') return send(res, 200, db.materials.get(url.searchParams.get('id') ?? '')?.data ?? null);
  // Storage 버킷이 아직 없는 상태 (마이그레이션 미적용) — 앱은 이 기기에만 저장해야 한다
  if (p.startsWith('/storage/')) return send(res, 400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
  // 가짜 Claude: 실제 API를 부르지 않고, 요청한 스키마에 맞는 가상 결과와 사용량을 스트리밍한다
  if (p === '/api/claude' && req.method === 'GET') return send(res, 200, { ready: true, mode: 'byok', model: 'claude-haiku-5-5', models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'] });
  if (p === '/api/claude' && req.method === 'POST') {
    const b = await readBody(req);
    const c = String(b.content);
    db.aiCalls = [...(db.aiCalls ?? []), { model: b.model, maxTokens: b.maxTokens, chars: c.length, hasFulltext: c.includes('<원문 절='), hasWritingEvidence: c.includes('[관련 원문 근거'), hasAiAnalysisBlock: c.includes('[AI 분석 ·'), hasResearcherBlock: c.includes('[연구자 기록'), hasReferences: c.includes('References'), hasClipNoise: c.includes('인기 검색어'), hasSynthesisLink: c.includes('[종합 분석 결과 연계'), hasFigureRefs: c.includes('[이 장에 배치된 표·그림'), content: c.includes('[종합 분석 결과 연계') ? c.slice(c.indexOf('[종합 분석 결과 연계'), c.indexOf('[종합 분석 결과 연계') + 1500) : undefined }];
    const props = Object.keys(b.schema?.properties ?? {});
    const firstChunk = c.match(/<원문 절="([^"]+)"[^>]*>\n([^\n]{30,})/);
    // 스키마 모양대로 가상 값 (배열은 1개 항목: 목차 등 화면 흐름 확인용)
    const sample = (s, k = '') => s?.type === 'array' ? [sample(s.items, k)] : s?.type === 'object' ? Object.fromEntries(Object.keys(s.properties ?? {}).map((x) => [x, sample(s.properties[x], x)])) : s?.type === 'integer' ? 4 : `가상 ${k || '값'}`;
    const data = sample(b.schema);
    if (props.includes('evidence') && firstChunk) data.evidence = [{ section: firstChunk[1], quote: firstChunk[2].slice(0, 60), point: '가상 근거' }, { section: 'x', quote: '원문에 없는 가상 인용 문장입니다', point: '' }];
    if (props.includes('themes')) Object.assign(data, { themes: [], debates: [], gaps: [], materialNotes: [] });
    // 자료 분류: 요청한 자료 id마다 순서대로 핵심·보조·관련성 낮음·판단 보류를 돌려준다 (분류 주제 목록의 첫 주제 배정)
    if (b.schema?.properties?.results?.items?.properties?.tier) {
      const ids = [...c.matchAll(/<자료 id="(\d+)">/g)].map((m) => m[1]);
      const topic = (c.match(/분류 주제 목록: ([^\n(]+)/) ?? [])[1]?.split(' / ')[0]?.trim();
      const tiers = ['핵심', '보조', '관련성 낮음', '판단 보류'];
      data.results = ids.map((id, i) => ({ id, tier: tiers[i % 4], score: [88, 60, 20, 45][i % 4], topics: topic ? [topic] : [], reason: `가상 판단 근거 ${id}`, holdReason: i % 4 === 3 ? '판단 애매' : '' }));
    }
    // 비교 카드: 자료마다 '채울 항목'을 그 자료 텍스트 첫 문장 인용으로 채운다 (명시)
    if (b.schema?.properties?.results?.items?.properties?.fields) {
      data.results = [...c.matchAll(/<자료 id="(\d+)">([\s\S]*?)<\/자료>/g)].map(([, id, body]) => {
        const need = ((body.match(/채울 항목: ([^\n]+)/) ?? [])[1] ?? '').split(', ').map((x) => x.split('(')[0]).filter(Boolean);
        const src = body.match(/<텍스트 절="([^"]*)">\n([^\n]+)/);
        const quote = src ? src[2].slice(0, 40) : '';
        return { id, fields: need.map((field) => ({ field, text: `가상 ${field} 요약 ${id}`, basis: quote ? 'stated' : 'missing', quote, section: src?.[1] ?? '', supports: quote ? 'supports' : '' })) };
      });
    }
    // 주제별·최종 종합: 영역마다 주장 1개 — 확인된 인용 그대로 1건 + 원문에 없는 인용 1건 · 공백은 근거 없음
    if (b.schema?.properties?.claims?.items?.properties?.section) {
      // 최종 종합(새 형식): 주제별 주장 id를 이어받은 주장을 영역마다 하나씩
      const topicIds = [...c.matchAll(/^- \[([^\]]+)\][^{]*\{근거 자료: ([^}]*)\}/gm)].map(([, id, ms]) => ({ id, ms: ms.split(', ').filter((x) => x !== '없음') }));
      const t = topicIds[0];
      data.claims = b.schema.properties.claims.items.properties.section.enum.map((sec) => sec === 'gaps'
        ? { section: sec, text: `가상 ${sec}: 분석 범위 안에서 다루지 않은 점`, kind: 'inference', basis: 'papers', evidence: [], from: [] }
        : { section: sec, text: `가상 최종 ${sec}`, kind: 'supported', basis: sec === 'differentiation' || sec === 'questions' ? 'researcher' : 'papers', evidence: (t?.ms ?? []).slice(0, 1).map((m) => ({ materialId: m, quote: '', supports: 'supports' })), from: t ? [t.id] : [] });
    }
    if (b.schema?.properties?.commonalities) {
      const isFinal = !!b.schema.properties.commonalities.items?.properties?.from;
      const blocks = [...c.matchAll(/<자료 id="([^"]+)">([\s\S]*?)<\/자료>/g)].map(([, id, body]) => ({ id, quote: (body.match(/원문 확인 인용\([^)]*\): "([^"]+)"/) ?? [])[1] ?? '' }));
      const topicIds = [...c.matchAll(/^- \[([^\]]+)\][^{]*\{근거 자료: ([^}]*)\}/gm)].map(([, id, ms]) => ({ id, ms: ms.split(', ').filter((x) => x !== '없음') }));
      const claim = (sec) => {
        if (sec === 'gaps') return { text: `가상 ${sec}: 분석 범위 안에서 다루지 않은 점`, kind: 'inference', basis: 'papers', evidence: [], ...(isFinal ? { from: [] } : {}) };
        if (isFinal) { const t = topicIds[0]; return { text: `가상 최종 ${sec}`, kind: 'supported', basis: sec === 'differentiation' || sec === 'questions' ? 'researcher' : 'papers', evidence: (t?.ms ?? []).slice(0, 1).map((m) => ({ materialId: m, quote: '', supports: 'supports' })), from: t ? [t.id] : [] }; }
        const ev = blocks.slice(0, 2).map((x, i) => ({ materialId: x.id, quote: i === 0 ? x.quote : '원문에 없는 가상 인용 문장입니다', supports: i === 0 ? 'supports' : 'partial' }));
        return { text: `가상 주제 ${sec} (${blocks.map((x) => x.id).join(',')})`, kind: 'supported', basis: 'papers', evidence: ev };
      };
      for (const k of Object.keys(b.schema.properties)) data[k] = [claim(k)];
    }
    db.aiCalls[db.aiCalls.length - 1].kind = b.schema?.properties?.results?.items?.properties?.fields ? 'compare' : b.schema?.properties?.claims?.items?.properties?.section ? 'final' : b.schema?.properties?.commonalities ? (b.schema.properties.commonalities.items?.properties?.from ? 'final' : 'topic') : 'other';
    if (db.aiDelay) await new Promise((r) => setTimeout(r, db.aiDelay));
    if (db.aiFailNext) { db.aiFailNext = 0; res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8' }); res.end(JSON.stringify({ type: 'error', error: '가상 AI 오류' }) + '\n'); return; }
    res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8' });
    res.end([{ type: 'text', text: JSON.stringify(data) }, { type: 'done', model: b.model, usage: { inputTokens: Math.ceil(String(b.content).length / 2), outputTokens: 900 } }].map((x) => JSON.stringify(x)).join('\n') + '\n');
    return;
  }
  // 가짜 공개 원문 서버(/api/oa-pdf): 실제 OpenAlex·외부 다운로드 없이 DOI별로 정해진 결과를 돌려준다
  if (p === '/api/oa-pdf' && req.method === 'POST') {
    const b = await readBody(req);
    const doi = String(b?.doi ?? '').toLowerCase();
    db.oaCalls = [...(db.oaCalls ?? []), doi];
    if (db.aiDelay) await new Promise((r) => setTimeout(r, db.aiDelay));
    const meta = (extra = {}) => Buffer.from(JSON.stringify({ provider: 'openalex', doi, pdfUrl: `https://repo.example.org/${doi}.pdf`, landingUrl: `https://journal.example.org/${doi}`, license: 'cc-by', oaStatus: 'gold', ...extra })).toString('base64');
    const pdf = (lines) => { res.writeHead(200, { 'content-type': 'application/pdf', 'x-oa-meta': meta() }); res.end(makePdf(lines)); };
    const title = String(b?.title ?? '');
    const filler = Array.from({ length: 14 }, (_, i) => `Body paragraph ${i + 1} about AI media curation in language and culture education research methods.`);
    if (doi === '10.1000/restricted') return send(res, 200, { provider: 'openalex', status: 'restricted', doi, landingUrl: 'https://journal.example.org/restricted', message: '접근이 제한된 원문입니다 (403). 소개 페이지에서 직접 받아 등록하세요.' });
    if (doi === '10.1000/none') return send(res, 200, { provider: 'openalex', status: 'not_found', doi, message: 'OpenAlex에서 원문 미확인 (등록되지 않은 DOI)' });
    if (doi === '10.1000/corrupt') { res.writeHead(200, { 'content-type': 'application/pdf', 'x-oa-meta': meta() }); return res.end('%PDF-1.4\nthis is not a real pdf'); }
    if (doi === '10.1000/wrongdoi') return pdf(['A Different Paper Entirely', 'DOI: 10.9999/other', ...filler]);
    if (doi === '10.1000/failsonce') {
      db.failsOnce = (db.failsOnce ?? 0) + 1;
      // 처음에는 글자가 거의 없는 PDF(본문 추출 실패), 두 번째부터 정상
      if (db.failsOnce === 1) return pdf(['Fails Once Paper', 'DOI: 10.1000/failsonce']);
      return pdf(['Fails Once Paper', 'DOI: 10.1000/failsonce', ...filler]);
    }
    return pdf([`Fake Open Paper ${doi.split('/')[1]}`, `DOI: ${doi}`, title, ...filler]);
  }
  if (p === '/__oa') return send(res, 200, db.oaCalls ?? []);
  if (p === '/__ai') return send(res, 200, db.aiCalls ?? []);
  if (p.startsWith('/api/')) return send(res, 200, { configured: false, message: '로컬 테스트: AI 서버 없음' });
  // ── 정적 파일 (SPA) ──
  const file = normalize(join(dir, p === '/' ? 'index.html' : p));
  if (!file.startsWith(normalize(dir))) return send(res, 403, { error: 'forbidden' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    const html = await readFile(join(dir, 'index.html'));
    res.writeHead(200, { 'content-type': MIME['.html'] });
    res.end(html);
  }
}).listen(port, 'localhost', () => console.log(`fake supabase + app on http://localhost:${port}`));
