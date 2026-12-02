import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { isTestEnv, resolveDbPath } from 'configs/db-path';

export const typeORMConfig: TypeOrmModuleOptions = {
  type: 'better-sqlite3',
  database: resolveDbPath(),
  enableWAL: !isTestEnv,
  dropSchema: isTestEnv,
  entities: [],
  synchronize: false,
  autoLoadEntities: true,
};
