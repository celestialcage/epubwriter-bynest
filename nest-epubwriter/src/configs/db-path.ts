import { join } from 'path';

export const isTestEnv = process.env.NODE_ENV === 'test';

/**
 * 앱이 사용하는 SQLite 파일 경로.
 * ORM 설정과 백업이 같은 경로를 보도록 한 곳에서 계산한다.
 * (Drizzle로 바꿀 때도 이 함수를 그대로 쓰면 됨)
 */
export function resolveDbPath(): string {
  if (isTestEnv) return ':memory:';
  return (
    process.env.DB_PATH ??
    join(__dirname, '..', '..', 'db', 'epubwriter.sqlite')
  );
}
