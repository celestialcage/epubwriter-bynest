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

/**
 * 밀리초까지 저장하는 날짜 타입 (deletedAt 전용).
 * TypeORM이 휴지통으로 보낼 때 JS Date를 그대로 넣어서 deletedAt만 밀리초가 붙어 있음.
 * DB 값: '2026-12-05 06:59:55.825' (UTC, 텍스트)  <->  앱 값: Date
 * (같은 초에 지운 항목들의 휴지통 순서를 유지하려면 밀리초가 필요)
 */
export const datetimeMs = customType<{ data: Date; driverData: string }>({
  dataType() {
    return 'datetime';
  },
  toDriver(value) {
    return value.toISOString().slice(0, 23).replace('T', ' ');
  },
  fromDriver(value) {
    return new Date(value.replace(' ', 'T') + 'Z');
  },
});
