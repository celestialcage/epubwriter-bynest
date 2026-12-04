import { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import { Inject } from '@nestjs/common';
import { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import { RunResult } from 'better-sqlite3';

/** Nest DI에서 Drizzle 인스턴스를 찾는 이름표 */
export const DRIZZLE = Symbol('DRIZZLE');
/** better-sqlite3 원본 연결 (종료 시 close용) */
export const SQLITE = Symbol('SQLITE');

/** 서비스에서 쓸 db 타입: 스키마를 알고 있어서 db.query.folders 같은 자동완성이 됨 */
export type DrizzleDB = BetterSQLite3Database<typeof schema>;

/** @Inject(DRIZZLE) 줄임 */
export const InjectDrizzle = () => Inject(DRIZZLE);

/**
 * db 본체와 트랜잭션(tx) 둘 다 받을 수 있는 타입.
 * 헬퍼가 이걸 받으면 트랜잭션 안에서도, 밖에서도 같은 헬퍼를 쓸 수 있다.
 * (better-sqlite3는 동기 드라이버라 첫 번째 인자가 'sync')
 */
export type DrizzleExecutor = BaseSQLiteDatabase<
  'sync',
  RunResult,
  typeof schema
>;
