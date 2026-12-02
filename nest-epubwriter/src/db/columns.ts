import { customType } from 'drizzle-orm/sqlite-core';

/**
 * TypeORM이 저장해 온 날짜 형식 그대로 읽고 쓰는 컬럼 타입.
 * DB 값: '2026-12-02 04:43:40' (UTC, 텍스트)  <->  앱 값: Date
 */
export const datetime = customType<{ data: Date; driverData: string }>({
  dataType() {
    return 'datetime';
  },
  toDriver(value) {
    return value.toISOString().slice(0, 19).replace('T', ' ');
  },
  fromDriver(value) {
    return new Date(value.replace(' ', 'T') + 'Z');
  },
});
