import { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import { Inject } from '@nestjs/common';

/** Nest DI에서 Drizzle 인스턴스를 찾는 이름표 */
export const DRIZZLE = Symbol('DRIZZLE');
/** better-sqlite3 원본 연결 (종료 시 close용) */
export const SQLITE = Symbol('SQLITE');

/** 서비스에서 쓸 db 타입: 스키마를 알고 있어서 db.query.folders 같은 자동완성이 됨 */
export type DrizzleDB = BetterSQLite3Database<typeof schema>;

/** @Inject(DRIZZLE) 줄임 */
export const InjectDrizzle = () => Inject(DRIZZLE);
