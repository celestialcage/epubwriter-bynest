import { defineConfig } from 'drizzle-kit';
import { resolveDbPath } from 'configs/db-path';

export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts', // 관리할 스키마 위치
  out: './drizzle', // pull/generate 결과가 나오는 폴더
  dbCredentials: {
    url: resolveDbPath(), // 앱·백업과 같은 경로 규칙
  },
});
