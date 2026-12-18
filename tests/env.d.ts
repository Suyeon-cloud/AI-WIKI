// 검증 스크립트 전용 선언 — esbuild가 .md 픽스처를 문자열로 읽어 넣는다 (package.json의 verify 스크립트 참고).
declare module '*.md' {
  const text: string;
  export default text;
}
declare const process: { exit(code: number): never; cwd(): string };
// 개인정보처리방침 점검(17-32)에서 저장소 파일을 원문 그대로 읽는 데만 쓴다 (Node에서 실행)
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
}
declare module 'node:path' {
  export function join(...parts: string[]): string;
}
