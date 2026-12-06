import {
  Global,
  Inject,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import Database from 'better-sqlite3';
import { isTestEnv, resolveDbPath } from 'configs/db-path';
import { DRIZZLE, SQLITE } from 'db/drizzle';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';

@Global() // 한 번 등록하면 모든 모듈에서 import 없이 주입 가능
@Module({
  providers: [
    {
      provide: SQLITE,
      useFactory: () => {
        const sqlite = new Database(resolveDbPath());
        if (!isTestEnv) sqlite.pragma('journal_mode = WAL');
        sqlite.pragma('foreign_keys = ON'); // 영구삭제의 ON DELETE CASCADE에 필요
        return sqlite;
      },
    },
    {
      provide: DRIZZLE,
      inject: [SQLITE],
      useFactory: (sqlite: Database.Database) =>
        drizzle(sqlite, {
          schema,
        }),
    },
  ],
  exports: [DRIZZLE],
})
export class DrizzleModule implements OnApplicationShutdown {
  private readonly logger = new Logger(DrizzleModule.name);

  constructor(@Inject(SQLITE) private readonly sqlite: Database.Database) {}

  onApplicationShutdown() {
    if (this.sqlite.open) {
      this.sqlite.close();
      this.logger.log('SQLite 연결 종료');
    }
  }
}
