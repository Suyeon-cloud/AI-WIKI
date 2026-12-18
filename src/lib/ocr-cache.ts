/**
 * OCR 쪽 캐시 (이 브라우저의 IndexedDB, 서버로 보내지 않음).
 * 키: 자료 ID · 원본 PDF 해시 · 언어 조합 · 쪽 — 같은 PDF·같은 언어면 다시 열어도 완료한 쪽을 재사용한다.
 * 연구자가 고친 결과도 여기에 저장된다. 승인 전까지 원문 보관소(기존 추출 텍스트)는 건드리지 않는다.
 */
import type { OcrPageResult } from './ocr';

const DB = 'aiwiki-ocr';
const STORE = 'pages';
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
const prefix = (materialId: string, pdfSha: string, lang: string) => `${materialId}|${pdfSha}|${lang}|`;

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
    });
  } finally {
    db.close();
  }
}

/** 이 PDF·언어의 저장된 쪽 결과 전부 */
export async function loadOcrPages(materialId: string, pdfSha: string, lang: string): Promise<Map<number, OcrPageResult>> {
  const p = prefix(materialId, pdfSha, lang);
  const out = new Map<number, OcrPageResult>();
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(STORE, 'readonly');
      const req = t.objectStore(STORE).openCursor(IDBKeyRange.bound(p, `${p}\uffff`));
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return;
        out.set(Number(String(c.key).slice(p.length)), c.value as OcrPageResult);
        c.continue();
      };
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  } finally {
    db.close();
  }
  return out;
}

export const saveOcrPage = (materialId: string, pdfSha: string, lang: string, page: number, r: OcrPageResult) =>
  tx('readwrite', (s) => s.put(r, `${prefix(materialId, pdfSha, lang)}${page}`));

/** 이 PDF·언어의 캐시 비우기 (연구자가 요청할 때만) */
export const clearOcrPages = (materialId: string, pdfSha: string, lang: string) =>
  tx('readwrite', (s) => { s.delete(IDBKeyRange.bound(prefix(materialId, pdfSha, lang), `${prefix(materialId, pdfSha, lang)}\uffff`)); });
