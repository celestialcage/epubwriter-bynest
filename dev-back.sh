#!/bin/bash
# 개발용: 스냅샷 DB로 백엔드를 3011 포트에 실행 (운영 서버 3010과 분리)

SNAPSHOT="$HOME/epub-dev/snapshot.sqlite"

# 스냅샷이 없으면 SQLite가 빈 DB를 새로 만들어버리니까 미리 막기
if [ ! -f "$SNAPSHOT" ]; then
  echo "스냅샷 없음: $SNAPSHOT"
  exit 1
fi

export DB_PATH="$SNAPSHOT"
export PORT=3011
cd "$(dirname "$0")/nest-epubwriter"
npm run start:dev