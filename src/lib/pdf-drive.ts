/**
 * 원문 PDF를 프로젝트 Drive '자료' 폴더에 올리는 함수 (PDF 원문 확보 화면 · 자료의 원문 등록 공통).
 * 새 파일로만 올리고 덮어쓰지 않는다. 자료 ID·파일 해시를 앱 속성으로 남겨 중복을 찾는다.
 */
import type { Material, Project } from '../types';
import { ensureProjectFolders, findAppPdf, uploadNewPdf } from './drive';
import { PROJECT_SUBFOLDERS, folderName } from './projects';
import { driveUploader } from './pdf-acquire';
import { safeFileName } from './utils';

export async function sha256(b: Blob): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', await b.arrayBuffer());
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const baseName = (m: Material) => safeFileName(m.title).slice(0, 80) || 'paper';

/** 공개 원문 확보용 (기존 동작 그대로: 자료 ID 또는 해시가 같은 파일이 있으면 재사용) */
export const oaDriveUploader = (project: Project) =>
  driveUploader({
    folder: async () => (await ensureProjectFolders(folderName(project), PROJECT_SUBFOLDERS, project.driveFolderId)).materials,
    find: findAppPdf,
    create: uploadNewPdf,
    name: (m) => `${baseName(m)} [${m.id}].pdf`,
  });

/** 직접 등록 PDF용: 같은 자료 ID '그리고' 같은 해시 파일만 재사용 — 원본을 바꾸면 새 파일로 (이름에 해시 앞 8자) */
export const manualDriveUploader = (project: Project) =>
  driveUploader({
    folder: async () => (await ensureProjectFolders(folderName(project), PROJECT_SUBFOLDERS, project.driveFolderId)).materials,
    find: (parent, id, sha) => findAppPdf(parent, id, sha, true),
    create: uploadNewPdf,
    name: (m, sha) => `${baseName(m)} [${m.id}]${sha ? ` ${sha.slice(0, 8)}` : ''}.pdf`,
  });
