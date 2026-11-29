/**
 * 종합 분석 본문 저장소 — 이 기기(IndexedDB) 먼저, 그다음 비공개 Storage 버킷(ai-wiki-fulltext, 사용자 폴더).
 * - 경로: <userId>/synthesis/<projectId>/<id>.json  (사용자·프로젝트별 분리, 버킷 정책상 자기 폴더만)
 * - 덮어쓰기 방지: 저장할 때 기대 판(revision)이 다르면 거부. 새 결과(판 0)는 클라우드에도 덮어쓰기 없이 올린다
 * - 불러올 때 목록 요약의 지문(hash)과 맞는지 확인 (다른 판·손상은 쓰지 않음)
 * - 클라우드 실패는 이 기기에만 저장된 상태(cloud:false)로 남기고 나중에 다시 올린다
 * - 휴지통·고아 파일 정리
 * 저장 방식은 주입받는다 (화면은 IndexedDB·Supabase Storage, 테스트는 가짜)
 */
import type { SynthesisDoc, SynthesisMeta, SynthesisTrash } from '../types';
import { docHashOf, metaOf, normSynthesisDoc, orphanPaths, synthesisPath } from './synthesis';

export interface SynthLocal {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}
export interface SynthCloud {
  upload(path: string, body: string, upsert: boolean): Promise<{ error?: string }>;
  download(path: string): Promise<string | null>;
  remove(paths: string[]): Promise<{ error?: string }>;
  list(prefix: string): Promise<string[]>;
}

export class SynthesisConflictError extends Error {
  constructor(message = '다른 창이나 기기에서 이 종합 분석이 먼저 바뀌었습니다. 다시 불러온 뒤 수정하세요.') {
    super(message);
  }
}

const key = (userId: string, id: string) => `${userId}:${id}`;

export function createSynthesisStore(b: { local: SynthLocal; cloud?: SynthCloud }) {
  /** 이 기기에 있는 본문 (형식이 맞을 때만) */
  async function localDoc(userId: string, id: string): Promise<SynthesisDoc | undefined> {
    try {
      return normSynthesisDoc(await b.local.get(key(userId, id)));
    } catch {
      return undefined;
    }
  }

  return {
    /**
     * 저장. expectedRevision: 마지막으로 불러온 판 (새 결과면 0).
     * 이 기기에 먼저 저장하고(실패하면 throw) 클라우드는 실패해도 cloud:false로 남긴다.
     */
    async save(userId: string, doc: SynthesisDoc, expectedRevision: number, o: { now?: Date; title?: string } = {}): Promise<{ doc: SynthesisDoc; meta: SynthesisMeta; cloudError?: string }> {
      const path = synthesisPath(userId, doc.projectId, doc.id);
      const existing = await localDoc(userId, doc.id);
      if (existing && (existing.revision !== expectedRevision || existing.projectId !== doc.projectId)) throw new SynthesisConflictError();
      if (!existing && expectedRevision === 0 && b.cloud) {
        // 다른 기기에서 같은 id로 먼저 만든 결과가 있으면 덮어쓰지 않음
        const remote = await b.cloud.download(path).catch(() => null);
        if (remote) throw new SynthesisConflictError('같은 종합 분석이 이미 클라우드에 있습니다. 덮어쓰지 않았습니다.');
      }
      if (!existing && expectedRevision > 0 && b.cloud) {
        const remote = normSynthesisDoc(safeJson(await b.cloud.download(path).catch(() => null)));
        if (remote && remote.revision !== expectedRevision) throw new SynthesisConflictError();
      }
      const next: SynthesisDoc = { ...doc, revision: expectedRevision + 1, updatedAt: (o.now ?? new Date()).toISOString() };
      await b.local.put(key(userId, doc.id), next);
      let cloudError: string | undefined;
      if (b.cloud) {
        const r = await b.cloud.upload(path, JSON.stringify(next), expectedRevision > 0).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
        cloudError = r.error;
      } else cloudError = '클라우드 연결 없음';
      return { doc: next, meta: metaOf(next, userId, { cloud: !cloudError, title: o.title }), ...(cloudError ? { cloudError } : {}) };
    },

    /** 불러오기: 이 기기 → 클라우드 (목록 지문과 맞을 때만, 받은 것은 이 기기에 보관) */
    async load(userId: string, meta: SynthesisMeta): Promise<SynthesisDoc | undefined> {
      const ok = (d?: SynthesisDoc) => !!d && d.id === meta.id && d.projectId === meta.projectId && docHashOf(d) === meta.hash;
      const l = await localDoc(userId, meta.id);
      if (ok(l)) return l;
      if (!b.cloud) return undefined;
      const r = normSynthesisDoc(safeJson(await b.cloud.download(synthesisPath(userId, meta.projectId, meta.id)).catch(() => null)));
      if (!ok(r)) return undefined;
      await b.local.put(key(userId, meta.id), r).catch(() => undefined);
      return r;
    },

    /** 클라우드에 못 올린 결과 다시 올리기 (이 기기 본문이 목록 지문과 같을 때만) */
    async retryCloud(userId: string, meta: SynthesisMeta): Promise<SynthesisMeta> {
      if (meta.cloud || !b.cloud) return meta;
      const d = await localDoc(userId, meta.id);
      if (!d || docHashOf(d) !== meta.hash) return meta;
      // 클라우드에 이미 같은 본문이 있으면 올린 것으로 본다 (다른 판이 있으면 덮어쓰지 않음)
      const remote = normSynthesisDoc(safeJson(await b.cloud.download(meta.storagePath).catch(() => null)));
      if (remote && docHashOf(remote) === meta.hash) return { ...meta, cloud: true };
      if (remote && remote.revision >= d.revision) return meta;
      const r = await b.cloud.upload(meta.storagePath, JSON.stringify(d), !!remote).catch((e: unknown) => ({ error: String(e) }));
      return r.error ? meta : { ...meta, cloud: true };
    },

    /** 휴지통 정리: 지운 항목은 빼고, 실패한 항목은 남겨 다음에 다시 시도 */
    async purgeTrash(userId: string, trash: SynthesisTrash[]): Promise<SynthesisTrash[]> {
      const left: SynthesisTrash[] = [];
      for (const t of trash) {
        if (!t.storagePath.startsWith(`${userId}/synthesis/`)) {
          left.push(t); // 다른 사용자 경로는 건드리지 않음
          continue;
        }
        await b.local.del(key(userId, t.id)).catch(() => undefined);
        const r = b.cloud ? await b.cloud.remove([t.storagePath]).catch((e: unknown) => ({ error: String(e) })) : { error: '클라우드 연결 없음' };
        if (r.error) left.push(t);
      }
      return left;
    },

    /** 고아 파일 찾기 (목록·휴지통 어디에도 없는 파일). dryRun이 아니면 지운다 */
    async sweepOrphans(userId: string, metas: SynthesisMeta[], trash: SynthesisTrash[], o: { dryRun?: boolean } = {}): Promise<string[]> {
      if (!b.cloud) return [];
      const listed = await b.cloud.list(`${userId}/synthesis/`);
      const orphans = orphanPaths(listed.filter((p) => p.startsWith(`${userId}/synthesis/`)), metas, trash);
      if (!o.dryRun && orphans.length) await b.cloud.remove(orphans);
      return orphans;
    },

    /** 백업용: 본문 모으기 — 이 기기에 없으면 클라우드에서 받아 온다 (지문이 맞는 것만). 못 받은 id도 돌려줌 */
    async collect(userId: string, metas: SynthesisMeta[]): Promise<SynthesisDoc[] & { missing?: string[] }> {
      const out: SynthesisDoc[] & { missing?: string[] } = [];
      const missing: string[] = [];
      for (const m of metas) {
        const d = await this.load(userId, m).catch(() => undefined);
        if (d) out.push(d);
        else missing.push(m.id);
      }
      if (missing.length) out.missing = missing;
      return out;
    },

    /** 복원: 백업 본문을 이 기기에 넣기 (이미 있는 더 새로운 판은 덮어쓰지 않음) */
    async restoreLocal(userId: string, docs: SynthesisDoc[]): Promise<number> {
      let n = 0;
      for (const d of docs) {
        const cur = await localDoc(userId, d.id);
        if (cur && cur.revision > d.revision) continue;
        await b.local.put(key(userId, d.id), d);
        n++;
      }
      return n;
    },
  };
}
export type SynthesisStore = ReturnType<typeof createSynthesisStore>;

function safeJson(s: string | null): unknown {
  if (!s) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

/* ───────── 실제 저장 방식 (브라우저) ───────── */

const DB = 'ai-wiki-synthesis';
const STORE = 'docs';
function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('이 브라우저는 IndexedDB를 지원하지 않습니다.'));
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.objectStoreNames.contains(STORE) || open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error ?? new Error('종합 분석 저장소를 열지 못했습니다.'));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(req.result as T); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error ?? new Error('종합 분석 저장 실패')); };
    };
  });
}

export async function browserSynthesisStore(): Promise<SynthesisStore> {
  const { supabase } = await import('./supabase');
  const BUCKET = 'ai-wiki-fulltext';
  const local: SynthLocal = {
    get: (k) => idb('readonly', (s) => s.get(k)),
    put: (k, v) => idb('readwrite', (s) => s.put(v, k)).then(() => undefined),
    del: (k) => idb('readwrite', (s) => s.delete(k)).then(() => undefined),
  };
  const cloud: SynthCloud | undefined = supabase
    ? {
        upload: async (path, body, upsert) => {
          const { error } = await supabase!.storage.from(BUCKET).upload(path, new Blob([body], { type: 'application/json' }), { upsert, contentType: 'application/json' });
          return error ? { error: error.message } : {};
        },
        download: async (path) => {
          const { data, error } = await supabase!.storage.from(BUCKET).download(path);
          return error || !data ? null : data.text();
        },
        remove: async (paths) => {
          const { error } = await supabase!.storage.from(BUCKET).remove(paths);
          return error ? { error: error.message } : {};
        },
        list: async (prefix) => {
          // <userId>/synthesis/<projectId>/<id>.json — 프로젝트 폴더를 한 단계씩 나열
          const out: string[] = [];
          const { data: folders } = await supabase!.storage.from(BUCKET).list(prefix.replace(/\/$/, ''), { limit: 1000 });
          for (const f of folders ?? []) {
            const { data: files } = await supabase!.storage.from(BUCKET).list(`${prefix}${f.name}`, { limit: 1000 });
            for (const x of files ?? []) out.push(`${prefix}${f.name}/${x.name}`);
          }
          return out;
        },
      }
    : undefined;
  return createSynthesisStore({ local, cloud });
}
