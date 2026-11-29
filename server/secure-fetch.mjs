/**
 * 외부 공개 파일을 안전하게 받기 (서버 전용).
 * - https만, 기본 포트(443)만, 주소에 계정 정보 금지
 * - DNS로 확인한 모든 IP가 공인 주소일 때만 연결하고, 확인한 IP로 고정 연결(DNS 재바인딩 차단)
 * - 리디렉션은 직접 따라가며 최대 3회, 매번 같은 검사를 다시 한다
 * - 전체 시간 제한, 크기 상한(Content-Length 선확인 + 받는 중 누적 확인)
 * - 쿠키·인증 헤더를 보내지 않는다
 */
import net from 'node:net';
import dnsPromises from 'node:dns/promises';
import https from 'node:https';

export class SecureFetchError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const v4 = (ip) => ip.split('.').map(Number);
const inV4 = (ip, base, bits) => {
  const a = v4(ip), b = v4(base);
  const n = (x) => ((x[0] << 24) >>> 0) + (x[1] << 16) + (x[2] << 8) + x[3];
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((n(a) & mask) >>> 0) === ((n(b) & mask) >>> 0);
};
const V4_BLOCK = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

/** IPv6 주소를 16바이트로 */
function v6Bytes(ip) {
  let s = ip.toLowerCase().split('%')[0];
  let tail = [];
  const m = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const p = v4(m[1]);
    tail = [((p[0] << 8) | p[1]).toString(16), ((p[2] << 8) | p[3]).toString(16)];
    // 'ffff:' 처럼 끝의 콜론 하나는 떼고, '::'는 그대로 둔다
    s = s.slice(0, -m[1].length);
    if (s.endsWith(':') && !s.endsWith('::')) s = s.slice(0, -1);
  }
  const [head, rest] = s.split('::');
  const h = head ? head.split(':').filter(Boolean) : [];
  const r = rest !== undefined ? (rest ? rest.split(':').filter(Boolean) : []) : [];
  const groups = [...h, ...(rest !== undefined ? Array(8 - h.length - r.length - tail.length).fill('0') : []), ...r, ...tail];
  if (groups.length !== 8) return null;
  return groups.flatMap((g) => { const v = parseInt(g, 16); return [v >> 8, v & 255]; });
}

/** 공인 주소인지 (사설·루프백·링크로컬·CGNAT·문서용·멀티캐스트·메타데이터 등은 false) */
export function isPublicIp(ip) {
  const kind = net.isIP(ip);
  if (kind === 4) return !V4_BLOCK.some(([b, bits]) => inV4(ip, b, bits));
  if (kind !== 6) return false;
  const b = v6Bytes(ip);
  if (!b) return false;
  const zeroTo = (n) => b.slice(0, n).every((x) => x === 0);
  if (zeroTo(16)) return false; // ::
  if (zeroTo(15) && b[15] === 1) return false; // ::1
  if (zeroTo(10) && b[10] === 0xff && b[11] === 0xff) return isPublicIp(b.slice(12).join('.')); // ::ffff:a.b.c.d
  if (zeroTo(12)) return false; // ::a.b.c.d (호환 주소)
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return false; // 64:ff9b::/96 NAT64
  if ((b[0] & 0xfe) === 0xfc) return false; // fc00::/7
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return false; // fe80::/10
  if (b[0] === 0xff) return false; // 멀티캐스트
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return false; // 2001:db8::/32 문서용
  if (b[0] === 0x01 && b[1] === 0x00 && b.slice(2, 8).every((x) => x === 0)) return false; // 100::/64 폐기용
  if (b[0] === 0x20 && b[1] === 0x02) return false; // 2002::/16 6to4 (내부 IPv4로 이어질 수 있음)
  return true;
}

/** https·기본 포트·계정 정보 없음 */
export function checkUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new SecureFetchError('bad_url', '주소 형식이 올바르지 않습니다.'); }
  if (u.protocol !== 'https:') throw new SecureFetchError('bad_url', 'https 주소만 받을 수 있습니다.');
  if (u.port && u.port !== '443') throw new SecureFetchError('bad_url', '기본 포트(443)만 허용합니다.');
  if (u.username || u.password) throw new SecureFetchError('bad_url', '계정 정보가 들어 있는 주소는 받을 수 없습니다.');
  if (net.isIP(u.hostname.replace(/^\[|\]$/g, '')) && !isPublicIp(u.hostname.replace(/^\[|\]$/g, ''))) throw new SecureFetchError('blocked_ip', '내부 주소로는 연결할 수 없습니다.');
  return u;
}

/** 모든 DNS 결과가 공인 주소일 때 첫 주소를 돌려준다 */
export async function resolvePublic(host, lookup = (h) => dnsPromises.lookup(h, { all: true, verbatim: true })) {
  const bare = host.replace(/^\[|\]$/g, '');
  if (net.isIP(bare)) {
    if (!isPublicIp(bare)) throw new SecureFetchError('blocked_ip', '내부 주소로는 연결할 수 없습니다.');
    return { address: bare, family: net.isIP(bare) };
  }
  let list;
  try { list = await lookup(bare); } catch { throw new SecureFetchError('dns', '주소를 찾지 못했습니다.'); }
  if (!Array.isArray(list) || !list.length) throw new SecureFetchError('dns', '주소를 찾지 못했습니다.');
  if (list.some((a) => !isPublicIp(a.address))) throw new SecureFetchError('blocked_ip', '내부 주소로 연결되는 호스트는 받을 수 없습니다.');
  return { address: list[0].address, family: list[0].family ?? net.isIP(list[0].address) };
}

/**
 * 확인한 IP 하나로만 연결하는 lookup (다른 주소로 다시 묻지 않음 — DNS 재바인딩 차단).
 * Node 20+는 autoSelectFamily(기본 켜짐) 때문에 lookup을 { all: true }로 불러 주소 배열을 기대한다.
 * 예전 방식(address, family)으로만 답하면 'Invalid IP address: undefined'로 모든 연결이 실패한다.
 */
export const pinnedLookup = (address, family) => (_host, opts, cb) => {
  const done = typeof opts === 'function' ? opts : cb;
  if (opts && typeof opts === 'object' && opts.all) done(null, [{ address, family }]);
  else done(null, address, family);
};

/** 기본 연결: 확인한 IP로 고정 (SNI·Host는 원래 호스트) */
function nodeRequest(u, { address, family, headers, signal }) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { protocol: 'https:', hostname: u.hostname, port: 443, path: `${u.pathname}${u.search}`, method: 'GET', headers, servername: u.hostname.replace(/^\[|\]$/g, ''), signal,
        lookup: pinnedLookup(address, family), agent: false },
      (res) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res, destroy: () => res.destroy() }),
    );
    req.on('error', reject);
    req.end();
  });
}

const header = (h, k) => {
  const v = h?.[k] ?? h?.[k.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * 안전하게 GET. 리디렉션이 아닌 최종 응답을 돌려준다 (본문은 호출 측이 limitStream으로 읽음).
 * deps: { lookup, request } — 테스트에서 가짜 DNS·연결로 바꾼다.
 */
export async function secureGet(raw, o = {}) {
  const { maxRedirects = 3, signal, headers = {}, deps = {} } = o;
  const request = deps.request ?? nodeRequest;
  let url = raw;
  for (let hop = 0; ; hop++) {
    if (signal?.aborted) throw new SecureFetchError('timeout', '시간이 초과되었습니다.');
    const u = checkUrl(url);
    const ip = await resolvePublic(u.hostname, deps.lookup);
    let res;
    try {
      res = await request(u, { ...ip, signal, headers: { 'User-Agent': 'AI-WIKI-OA-Fetch/1.0', Accept: 'application/pdf', ...headers } });
    } catch (e) {
      if (e instanceof SecureFetchError) throw e;
      throw new SecureFetchError(signal?.aborted ? 'timeout' : 'network', signal?.aborted ? '시간이 초과되었습니다.' : '연결하지 못했습니다.');
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      res.destroy?.();
      const loc = header(res.headers, 'location');
      if (!loc) throw new SecureFetchError('network', '이동할 주소가 없는 리디렉션입니다.');
      if (hop >= maxRedirects) throw new SecureFetchError('too_many_redirects', `리디렉션이 ${maxRedirects}회를 넘었습니다.`);
      url = new URL(loc, u).toString();
      continue;
    }
    return { status: res.status, headers: res.headers, url: u.toString(), body: res.body, destroy: res.destroy };
  }
}

/** 응답 본문을 상한 안에서 읽는 비동기 반복 (넘으면 too_large) */
export async function* limitStream(body, maxBytes) {
  let n = 0;
  for await (const chunk of body) {
    const b = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk);
    n += b.length;
    if (n > maxBytes) throw new SecureFetchError('too_large', `파일이 ${Math.round(maxBytes / 1024 / 1024)}MB를 넘습니다.`);
    yield b;
  }
}

export { header as responseHeader };
