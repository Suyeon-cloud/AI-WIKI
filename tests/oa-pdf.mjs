// /api/oa-pdf 보안·다운로드 테스트 — 실제 네트워크·DNS 없이 가짜 응답만 사용
import assert from 'node:assert/strict';
import { isPublicIp, checkUrl, pinnedLookup } from '../server/secure-fetch.mjs';
import nodeNet from 'node:net';
import { createLimiter, createOaPdfHandler, MAX_PDF_BYTES, oaCandidates } from '../server/oa-pdf.mjs';

const env = { VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'public-test' };
const user = { id: 'u1', email: 'a@example.com', email_confirmed_at: '2026-01-01', identities: [{ provider: 'google' }] };
const fetchUser = async (_u, o) => (o.headers.Authorization === 'Bearer ok' ? Response.json(user) : new Response('{}', { status: 401 }));
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2000, 65)]);
const work = (o = {}) => ({ doi: 'https://doi.org/10.1234/abc', display_name: '가상 논문', open_access: { is_oa: true, oa_status: 'gold', oa_url: 'https://journal.example.org/a' },
  best_oa_location: { is_oa: true, pdf_url: 'https://repo.example.org/a.pdf', landing_page_url: 'https://journal.example.org/a', license: 'cc-by', version: 'publishedVersion' }, locations: [], ...o });
async function* chunks(buf, size = 700) { for (let i = 0; i < buf.length; i += size) yield buf.subarray(i, i + size); }

/** 가짜 인터넷: 호스트 → IP, URL → 응답 */
function net({ dns = {}, pages = {}, openalex = () => Response.json(work()) } = {}) {
  const seen = [];
  return {
    seen,
    fetch: async (url) => openalex(url),
    lookup: async (h) => { if (!(h in dns)) throw new Error('nx'); const v = dns[h]; return (Array.isArray(v) ? v : [v]).map((address) => ({ address, family: address.includes(':') ? 6 : 4 })); },
    request: async (u, o) => {
      seen.push({ url: u.toString(), address: o.address, headers: o.headers });
      const p = pages[u.toString()];
      if (!p) return { status: 404, headers: {}, body: chunks(Buffer.alloc(0)), destroy() {} };
      if (p === 'hang') return new Promise((_r, rej) => o.signal.addEventListener('abort', () => rej(new Error('aborted'))));
      return { status: p.status ?? 200, headers: p.headers ?? { 'content-type': 'application/pdf' }, body: p.body ?? chunks(PDF), destroy() {} };
    },
    wait: async () => {},
  };
}
const handlerFor = (n, extra = {}) => createOaPdfHandler(env, { fetchUser, fetch: n.fetch, lookup: n.lookup, request: n.request, wait: n.wait, ...extra });
const post = (h, body, token = 'ok') => h(new Request('http://localhost/api/oa-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
const json = async (r) => { assert.equal(r.headers.get('content-type')?.includes('json'), true, 'JSON 응답이어야 함'); return r.json(); };
const okNet = (pages = {}, more = {}) => net({ ...more, dns: { 'repo.example.org': '93.184.216.34', ...(more.dns ?? {}) }, pages: { 'https://repo.example.org/a.pdf': {}, ...pages } });

// ── 주소 판정 ──
for (const ip of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.5.4', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '198.18.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::3', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2001:db8::1', 'ff02::1', '2002:a00:1::1', '100::1'])
  assert.equal(isPublicIp(ip), false, `차단해야 함: ${ip}`);
for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111', '::ffff:93.184.216.34']) assert.equal(isPublicIp(ip), true, `허용해야 함: ${ip}`);
assert.throws(() => checkUrl('http://repo.example.org/a.pdf'), /https/);
assert.throws(() => checkUrl('https://repo.example.org:8443/a.pdf'), /443/);
assert.throws(() => checkUrl('https://user:pw@repo.example.org/a.pdf'), /계정/);
assert.throws(() => checkUrl('https://127.0.0.1/a.pdf'), /내부/);
assert.throws(() => checkUrl('https://[::1]/a.pdf'), /내부/);
console.log('PASS: private / loopback / link-local / metadata / mapped IPv6 addresses blocked; only https on 443 without credentials');

// ── 인증·입력 ──
{
  const n = okNet();
  const h = handlerFor(n);
  assert.equal((await post(h, { doi: '10.1234/abc' }, null)).status, 401);
  assert.equal((await post(h, { doi: '10.1234/abc' }, 'forged')).status, 401);
  assert.equal((await post(h, { doi: 'not-a-doi' })).status, 400);
  assert.equal((await post(h, { doi: '10.1234/abc', url: 'https://evil.example/x.pdf' })).status, 400);
  assert.equal((await post(h, { url: 'https://evil.example/x.pdf' })).status, 400);
  assert.equal((await post(h, 'x'.repeat(2000))).status, 413);
  assert.equal((await h(new Request('http://localhost/api/oa-pdf', { method: 'GET', headers: { Authorization: 'Bearer ok' } }))).status, 405);
  assert.equal(n.seen.length, 0);
  console.log('PASS: login required; only a DOI is accepted (no URLs or extra fields); size and method checks');
}

// ── 정상 다운로드 (스트리밍) ──
{
  const n = okNet();
  const r = await post(handlerFor(n), { doi: '10.1234/ABC' });
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  const meta = JSON.parse(Buffer.from(r.headers.get('x-oa-meta'), 'base64').toString());
  assert.deepEqual([meta.provider, meta.doi, meta.pdfUrl, meta.license, meta.oaStatus, meta.title], ['openalex', '10.1234/abc', 'https://repo.example.org/a.pdf', 'cc-by', 'gold', '가상 논문']);
  const got = Buffer.from(await r.arrayBuffer());
  assert.ok(got.equals(PDF));
  assert.equal(n.seen[0].address, '93.184.216.34', '확인한 IP로 고정 연결');
  assert.ok(!('Cookie' in n.seen[0].headers) && !('Authorization' in n.seen[0].headers), '쿠키·인증 헤더를 보내지 않음');
  console.log('PASS: OpenAlex OA location downloaded and streamed with metadata; pinned IP; no cookies or auth headers');
}

// ── OpenAlex 결과 구분 ──
{
  const notFound = await json(await post(handlerFor(okNet({}, { openalex: () => new Response('{}', { status: 404 }) })), { doi: '10.1234/abc' }));
  assert.ok(notFound.status === 'not_found' && /OpenAlex에서 원문 미확인/.test(notFound.message), 'OpenAlex 404 → OpenAlex에서 원문 미확인');
  const closed = await json(await post(handlerFor(okNet({}, { openalex: () => Response.json(work({ open_access: { is_oa: false, oa_status: 'closed' }, best_oa_location: null })) })), { doi: '10.1234/abc' }));
  assert.deepEqual([closed.status, closed.oaStatus], ['not_found', 'closed']);
  const landingOnly = await json(await post(handlerFor(okNet({}, { openalex: () => Response.json(work({ best_oa_location: { is_oa: true, pdf_url: null, landing_page_url: 'https://journal.example.org/a' } })) })), { doi: '10.1234/abc' }));
  assert.ok(landingOnly.status === 'not_found' && landingOnly.landingUrl === 'https://journal.example.org/a' && /OpenAlex에서 원문 미확인/.test(landingOnly.message) && /PDF 주소 없음/.test(landingOnly.message));
  const httpOnly = await json(await post(handlerFor(okNet({}, { openalex: () => Response.json(work({ best_oa_location: { is_oa: true, pdf_url: 'http://repo.example.org/a.pdf' } })) })), { doi: '10.1234/abc' }));
  assert.equal(httpOnly.status, 'not_found', 'http 주소는 후보에서 제외');
  assert.equal(oaCandidates(work({ locations: [{ is_oa: false, pdf_url: 'https://x.example/closed.pdf' }, { is_oa: true, pdf_url: 'https://repo.example.org/a.pdf' }] })).length, 1, '비공개 위치·중복 주소 제외');
  let calls = 0, waited = 0;
  const flaky = await post(handlerFor(okNet({}, { openalex: () => (++calls < 2 ? new Response('', { status: 429, headers: { 'retry-after': '2' } }) : Response.json(work())) }), { wait: async (ms) => { waited += ms; } }), { doi: '10.1234/abc' });
  assert.ok(flaky.headers.get('content-type') === 'application/pdf' && calls === 2 && waited === 2000, '429 → Retry-After만큼 기다린 뒤 재시도');
  let c2 = 0;
  const limited = await json(await post(handlerFor(okNet({}, { openalex: () => { c2++; return new Response('', { status: 429, headers: { 'retry-after': '60' } }); } })), { doi: '10.1234/abc' }));
  assert.ok(limited.status === 'error' && limited.retryAfter === 60 && c2 === 1, '긴 대기는 재시도하지 않고 다시 시도 시각을 알림');
  console.log('PASS: OpenAlex 404 / closed / landing-only / http-only → not_found; 429 retried within Retry-After, long waits reported');
}

// ── SSRF · 리디렉션 · DNS 재바인딩 ──
{
  const privDns = await json(await post(handlerFor(okNet({}, { dns: { 'repo.example.org': '10.0.0.5' } })), { doi: '10.1234/abc' }));
  assert.ok(privDns.status === 'error' && /내부 주소/.test(privDns.message));
  const mixed = await json(await post(handlerFor(okNet({}, { dns: { 'repo.example.org': ['93.184.216.34', '127.0.0.1'] } })), { doi: '10.1234/abc' }));
  assert.ok(/내부 주소/.test(mixed.message), '공인+내부 섞인 DNS도 차단');
  const meta = await json(await post(handlerFor(okNet({}, { dns: { 'repo.example.org': '169.254.169.254' } })), { doi: '10.1234/abc' }));
  assert.ok(/내부 주소/.test(meta.message), '클라우드 메타데이터 주소 차단');
  const v6 = await json(await post(handlerFor(okNet({}, { dns: { 'repo.example.org': '::ffff:127.0.0.1' } })), { doi: '10.1234/abc' }));
  assert.ok(/내부 주소/.test(v6.message), 'IPv4 매핑 IPv6 루프백 차단');
  const port = await json(await post(handlerFor(okNet({}, { openalex: () => Response.json(work({ best_oa_location: { is_oa: true, pdf_url: 'https://repo.example.org:8443/a.pdf' } })) })), { doi: '10.1234/abc' }));
  assert.ok(port.status === 'error' && /443/.test(port.message));
  const redir = (to) => ({ status: 302, headers: { location: to }, body: chunks(Buffer.alloc(0)) });
  const toHttp = await json(await post(handlerFor(okNet({ 'https://repo.example.org/a.pdf': redir('http://repo.example.org/b.pdf') })), { doi: '10.1234/abc' }));
  assert.ok(/https/.test(toHttp.message), 'http로 가는 리디렉션 차단');
  const toPrivate = okNet({ 'https://repo.example.org/a.pdf': redir('https://internal.example/x.pdf') }, { dns: { 'internal.example': '192.168.0.10' } });
  const tp = await json(await post(handlerFor(toPrivate), { doi: '10.1234/abc' }));
  assert.ok(/내부 주소/.test(tp.message) && toPrivate.seen.length === 1, '리디렉션 대상도 매번 다시 검사 (내부 주소면 연결 안 함)');
  const chain = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`https://repo.example.org/${i === 0 ? 'a' : `r${i}`}.pdf`, redir(`https://repo.example.org/r${i + 1}.pdf`)]));
  const three = okNet({ ...chain(3), 'https://repo.example.org/r3.pdf': {} });
  assert.equal((await post(handlerFor(three), { doi: '10.1234/abc' })).headers.get('content-type'), 'application/pdf', '리디렉션 3회까지 허용');
  const four = await json(await post(handlerFor(okNet({ ...chain(4), 'https://repo.example.org/r4.pdf': {} })), { doi: '10.1234/abc' }));
  assert.ok(/3회/.test(four.message), '리디렉션 4회째 차단');
  let flip = 0;
  const rebinding = okNet({}, { dns: {} });
  rebinding.lookup = async () => [{ address: flip++ === 0 ? '93.184.216.34' : '127.0.0.1', family: 4 }];
  const rb = await post(handlerFor(rebinding), { doi: '10.1234/abc' });
  assert.ok(rb.headers.get('content-type') === 'application/pdf' && rebinding.seen[0].address === '93.184.216.34', 'DNS 재바인딩: 검사한 IP로만 연결 (다시 조회한 값 사용 안 함)');
  console.log('PASS: SSRF blocked (private/mixed/metadata/mapped DNS, non-443 port, http redirect); redirects re-validated each hop, max 3; pinned IP defeats DNS rebinding');
}

// ── 접근 제한 · 형식 · 크기 · 시간 ──
{
  const status403 = await json(await post(handlerFor(okNet({ 'https://repo.example.org/a.pdf': { status: 403 } })), { doi: '10.1234/abc' }));
  assert.equal(status403.status, 'restricted');
  const html = await json(await post(handlerFor(okNet({ 'https://repo.example.org/a.pdf': { headers: { 'content-type': 'text/html' }, body: chunks(Buffer.from('<html>login</html>')) } })), { doi: '10.1234/abc' }));
  assert.ok(html.status === 'restricted' && /웹 페이지/.test(html.message), '로그인·안내 HTML은 접근 제한');
  const fake = await json(await post(handlerFor(okNet({ 'https://repo.example.org/a.pdf': { body: chunks(Buffer.from('GIF89a........')) } })), { doi: '10.1234/abc' }));
  assert.ok(/시작 바이트/.test(fake.message), 'PDF 시작 바이트(%PDF-) 확인');
  const zip = await json(await post(handlerFor(okNet({ 'https://repo.example.org/a.pdf': { headers: { 'content-type': 'application/zip' } } })), { doi: '10.1234/abc' }));
  assert.ok(zip.status === 'error' && /PDF가 아닌/.test(zip.message), 'Content-Type 확인');
  const big = await json(await post(handlerFor(okNet({ 'https://repo.example.org/a.pdf': { headers: { 'content-type': 'application/pdf', 'content-length': String(MAX_PDF_BYTES + 1) } } })), { doi: '10.1234/abc' }));
  assert.ok(/30MB/.test(big.message), '선언 크기 30MB 초과 차단');
  async function* huge() { yield Buffer.from('%PDF-1.4\n'); for (let i = 0; i < 40; i++) yield Buffer.alloc(1024 * 1024); }
  const streamBig = await post(handlerFor(okNet({ 'https://repo.example.org/a.pdf': { body: huge() } })), { doi: '10.1234/abc' });
  assert.equal(streamBig.headers.get('content-type'), 'application/pdf');
  await assert.rejects(streamBig.arrayBuffer(), '받는 중 30MB를 넘으면 스트림 중단');
  const slow = await json(await post(handlerFor(okNet({ 'https://repo.example.org/a.pdf': 'hang' }), { timeoutMs: 50 }), { doi: '10.1234/abc' }));
  assert.ok(slow.status === 'error' && /시간/.test(slow.message), '시간 제한');
  const both = await json(await post(handlerFor(okNet({ 'https://repo.example.org/a.pdf': { status: 403 }, 'https://mirror.example.org/a.pdf': { status: 500 } }, { dns: { 'mirror.example.org': '93.184.216.35' }, openalex: () => Response.json(work({ locations: [{ is_oa: true, pdf_url: 'https://mirror.example.org/a.pdf' }] })) })), { doi: '10.1234/abc' }));
  assert.equal(both.status, 'restricted', '여러 위치 중 접근 제한이 있으면 접근 제한으로 알림');
  console.log('PASS: 401/403 and HTML login pages → restricted; content type and %PDF- magic checked; 30 MB cap (declared and streamed); timeout');
}

// ── 사용자별 요청 제한 ──
{
  let t = 0;
  const lim = createLimiter({ windowMs: 1000, max: 3, concurrent: 2 }, () => t);
  const a = lim.take('u'), b = lim.take('u');
  assert.ok(a.ok && b.ok && !lim.take('u').ok, '동시 요청 2건 초과 차단');
  assert.ok(lim.take('other').ok, '다른 사용자는 따로 계산');
  a.release(); b.release();
  assert.ok(lim.take('u').ok, '해제 후 다시 가능');
  const l2 = createLimiter({ windowMs: 1000, max: 2, concurrent: 5 }, () => t);
  l2.take('x').release(); l2.take('x').release();
  const over = l2.take('x');
  assert.ok(!over.ok && over.retryAfter > 0, '시간당 요청 수 초과 차단');
  t = 1500;
  assert.ok(l2.take('x').ok, '시간이 지나면 다시 허용');
  const n = okNet();
  const h = handlerFor(n, { limiter: createLimiter({ windowMs: 60_000, max: 100, concurrent: 1 }) });
  const first = await post(h, { doi: '10.1234/abc' });
  assert.equal((await post(h, { doi: '10.1234/abc' })).status, 429, '받는 중인 스트림이 있으면 동시 요청 제한');
  await first.arrayBuffer();
  assert.equal((await post(h, { doi: '10.1234/abc' })).headers.get('content-type'), 'application/pdf', '스트림을 다 받으면 슬롯 반환');
  console.log('PASS: per-user rate and concurrency limits; slot released after the stream ends');
}

// ── OpenAlex ID로 받기 · 제목 검색 (/api/oa-search) ──
{
  const { createOaSearchHandler, toCandidates } = await import('../server/oa-search.mjs');
  const urls = [];
  const n = okNet({}, { openalex: (url) => { urls.push(url); return Response.json(work({ doi: null, id: 'https://openalex.org/W123' })); } });
  const byId = await post(handlerFor(n), { openalexId: 'W123' });
  const meta = JSON.parse(Buffer.from(byId.headers.get('x-oa-meta'), 'base64').toString());
  assert.ok(byId.headers.get('content-type') === 'application/pdf' && urls[0].startsWith('https://api.openalex.org/works/W123?') && meta.openalexId === 'W123' && meta.doi === undefined, 'OpenAlex ID로 단건 조회 후 다운로드 (DOI 없는 작업)');
  assert.equal((await post(handlerFor(n), { openalexId: 'W123', doi: '10.1234/abc' })).status, 400, 'DOI와 ID를 함께 보내면 거부');
  assert.equal((await post(handlerFor(n), { openalexId: 'https://evil.example/W1' })).status, 400, 'ID 형식 아니면 거부 (URL 불가)');
  console.log('PASS: download by OpenAlex work id (single lookup, free); only one of doi / openalexId accepted');

  const seen = [];
  const hit = (results, headers = {}) => async (url) => { seen.push(url); return Response.json({ results }, { headers }); };
  const rows = [{ id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1000/A', display_name: 'Paper A', publication_year: 2024, authorships: [{ author: { display_name: 'Minji Kim' } }], open_access: { is_oa: true }, best_oa_location: { pdf_url: 'https://x/a.pdf' } }, { id: 'bad', display_name: 'x' }];
  const sh = (f, extra = {}) => createOaSearchHandler(env, { fetchUser, fetch: f, wait: async () => {}, ...extra });
  const spost = (h, body, token = 'ok') => h(new Request('http://localhost/api/oa-search', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }));
  assert.equal((await spost(sh(hit(rows)), { title: 'A long enough title' }, null)).status, 401);
  assert.equal((await spost(sh(hit(rows)), { title: 'A long enough title', url: 'https://evil' })).status, 400, '제목·연도 외 필드 거부');
  assert.equal((await spost(sh(hit(rows)), { title: 'short' })).status, 400, '너무 짧은 제목 거부');
  assert.equal((await spost(sh(hit(rows)), { title: 'A long enough title', year: 'x' })).status, 400);
  const ok = await (await spost(sh(hit(rows, { 'x-ratelimit-remaining': '0.087' })), { title: 'A long enough title', year: 2024 })).json();
  assert.ok(ok.status === 'ok' && ok.candidates.length === 1 && ok.candidates[0].doi === '10.1000/a' && ok.candidates[0].authors[0] === 'Minji Kim' && ok.remaining === 0.087, '후보 정리 (형식 틀린 결과 제외, 남은 무료 예산 전달)');
  const q = new URL(seen.at(-1));
  assert.ok(q.origin === 'https://api.openalex.org' && q.searchParams.get('search.title') === 'A long enough title' && q.searchParams.get('select') && !q.searchParams.has('api_key') && q.searchParams.get('per_page') === '10', '공식 search.title · select · API 키 없음');
  const budget = await (await spost(sh(async () => new Response(JSON.stringify({ reason: 'daily_budget' }), { status: 429 })), { title: 'A long enough title' })).json();
  assert.ok(budget.status === 'budget' && /무료/.test(budget.message), '일일 무료 한도 초과 → budget');
  let tries = 0;
  const retry = await (await spost(sh(async () => (++tries < 2 ? new Response('{}', { status: 429, headers: { 'retry-after': '1' } }) : Response.json({ results: [] }))), { title: 'A long enough title' })).json();
  assert.ok(retry.status === 'ok' && tries === 2, '초당 한도 429는 짧게 재시도');
  assert.equal(toCandidates({ results: 'x' }).length, 0);
  console.log('PASS: /api/oa-search — login, title/year only, search.title without API key, candidate cleanup, daily budget reported, short 429 retry');
}

// 실제 Node 연결 코드로 IP 고정 lookup 확인 (로컬 TCP 서버만 사용, 외부 연결 없음)
// Node 20+의 autoSelectFamily는 lookup을 { all: true }로 불러 주소 배열을 기대한다 — 예전 방식으로만 답해 모든 다운로드가 실패했던 회귀
{
  const server = nodeNet.createServer((sock) => sock.end('ok'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const connect = (lk, opts = {}) =>
    new Promise((resolve) => {
      const asked = [];
      const sock = nodeNet.connect({ host: 'pinned.example.invalid', port, lookup: (h, o, cb) => { asked.push(h); lk(h, o, cb); }, ...opts });
      let got = '';
      sock.on('data', (d) => (got += d));
      sock.on('end', () => resolve({ ok: got === 'ok', asked }));
      sock.on('error', (e) => resolve({ ok: false, error: e.code ?? e.message, asked }));
    });
  const old = await connect((_h, _o, cb) => cb(null, '127.0.0.1', 4));
  assert.ok(!old.ok && old.error === 'ERR_INVALID_IP_ADDRESS', `수정 전 방식은 기본 연결에서 실패함을 재현: ${old.error}`);
  const auto = await connect(pinnedLookup('127.0.0.1', 4));
  assert.ok(auto.ok, `기본 연결(autoSelectFamily)에서 고정 IP로 연결: ${auto.error ?? ''}`);
  const legacy = await connect(pinnedLookup('127.0.0.1', 4), { autoSelectFamily: false });
  assert.ok(legacy.ok, `예전 방식 lookup 호출도 연결: ${legacy.error ?? ''}`);
  assert.ok([...auto.asked, ...legacy.asked].every((h) => h === 'pinned.example.invalid'), '원래 호스트 이름으로만 묻고, 확인한 IP 하나로만 연결');
  server.close();
  console.log('PASS: pinned-IP lookup works with Node autoSelectFamily ({ all: true }) and legacy lookup on a real socket; the old 3-arg form reproduces ERR_INVALID_IP_ADDRESS');
}
