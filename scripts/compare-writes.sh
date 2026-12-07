#!/bin/bash
# 쓰기 동작 비교: "기준 커밋 빌드" vs "지금 작업 중인 코드 빌드"
#
#   ./scripts/compare-writes.sh          # 기준 = HEAD (마지막 커밋)
#   ./scripts/compare-writes.sh abc1234  # 기준 = 특정 커밋
# ex) ./scripts/compare-writes.sh acf3460   # docu 전환 직전 커밋
#
# 안전장치
# - 운영 DB·운영 서버(3010)는 쓰지 않는다
# - 스냅샷 DB를 임시 폴더에 두 개 복사해서, 서버마다 자기 복사본만 쓰게 한다
#   (스냅샷 원본도 바뀌지 않음)
# - 끝나면(중간에 실패해도) 서버를 끄고 임시 폴더를 지운다
set -euo pipefail

BASE_REF="${1:-HEAD}"
SNAPSHOT="${SNAPSHOT:-$HOME/epub-dev/snapshot.sqlite}"
OLD_PORT=3031
NEW_PORT=3032

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NEST="$ROOT/nest-epubwriter"
TMP="$(mktemp -d)"
OLD_PID=""
NEW_PID=""

cleanup() {
  [ -n "$OLD_PID" ] && kill "$OLD_PID" 2>/dev/null || true
  [ -n "$NEW_PID" ] && kill "$NEW_PID" 2>/dev/null || true
  git -C "$ROOT" worktree remove --force "$TMP/old" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT

if [ ! -f "$SNAPSHOT" ]; then
  echo "스냅샷 없음: $SNAPSHOT"
  exit 1
fi

wait_up() {
  for _ in $(seq 1 60); do
    curl -s "localhost:$1/api/library" >/dev/null && return 0
    sleep 1
  done
  echo "서버($1)가 켜지지 않음. 로그: $2"
  tail -20 "$2"
  exit 1
}

# 비교용 포트가 이미 쓰이고 있으면 (예전 실행이 남았거나 다른 서버) 엉뚱한 서버를 테스트하게 되니 중단
for p in $OLD_PORT $NEW_PORT; do
  if curl -s -o /dev/null "localhost:$p"; then
    echo "포트 $p가 이미 사용 중입니다. 해당 서버를 끄고 다시 실행하세요: lsof -i :$p"
    exit 1
  fi
done

echo "1) 스냅샷을 임시 폴더에 두 벌 복사"
mkdir -p "$TMP/db-old" "$TMP/db-new"
sqlite3 "$SNAPSHOT" ".backup $TMP/db-old/epubwriter.sqlite"
sqlite3 "$SNAPSHOT" ".backup $TMP/db-new/epubwriter.sqlite"

echo "2) 기준($BASE_REF) 빌드 — 임시 worktree에서 (지금 폴더는 건드리지 않음)"
git -C "$ROOT" worktree add --detach --quiet "$TMP/old" "$BASE_REF"

# 패키지 목록(package-lock.json)이 같으면 지금 node_modules를 빌려 쓰고,
# 다르면(패키지를 추가/삭제한 커밋과 비교할 때) 기준 쪽에 따로 설치
if cmp -s "$NEST/package-lock.json" "$TMP/old/nest-epubwriter/package-lock.json"; then
  ln -s "$NEST/node_modules" "$TMP/old/nest-epubwriter/node_modules"
else
  echo "   (패키지 목록이 달라서 기준 버전 의존성을 따로 설치합니다. 1~2분 걸려요)"
  (cd "$TMP/old/nest-epubwriter" && npm ci --silent >/dev/null 2>&1)
fi

(cd "$TMP/old/nest-epubwriter" && npx nest build >/dev/null)

echo "3) 지금 코드 빌드"
(cd "$NEST" && npx nest build >/dev/null)
# 지금 빌드도 임시 폴더로 복사해서 실행 (dev 서버가 dist를 다시 빌드해도 영향 없게)
cp -r "$NEST/dist" "$TMP/new-dist"
ln -s "$NEST/node_modules" "$TMP/node_modules"

echo "4) 서버 두 대 실행 (기준 :$OLD_PORT, 지금 :$NEW_PORT)"
# exec: 괄호 속 셸을 node로 바꿔서 $!가 node 서버 자체의 PID가 되게 함 (끝날 때 확실히 끄려고)
(cd "$TMP/old/nest-epubwriter" && DB_PATH="$TMP/db-old/epubwriter.sqlite" PORT=$OLD_PORT \
  exec node dist/main >"$TMP/old.log" 2>&1) &
OLD_PID=$!
(cd "$TMP" && DB_PATH="$TMP/db-new/epubwriter.sqlite" PORT=$NEW_PORT \
  exec node new-dist/main >"$TMP/new.log" 2>&1) &
NEW_PID=$!
wait_up $OLD_PORT "$TMP/old.log"
wait_up $NEW_PORT "$TMP/new.log"

echo "5) 같은 쓰기 요청 보내기"
node "$ROOT/scripts/write-check.mjs" "http://localhost:$OLD_PORT/api" >"$TMP/old.txt"
node "$ROOT/scripts/write-check.mjs" "http://localhost:$NEW_PORT/api" >"$TMP/new.txt"

echo "6) 쓰기 후 전체 GET 응답도 비교"
API_BASE="http://localhost:$OLD_PORT/api" node "$ROOT/scripts/api-snapshot.mjs" _cmp-old >/dev/null
API_BASE="http://localhost:$NEW_PORT/api" node "$ROOT/scripts/api-snapshot.mjs" _cmp-new >/dev/null

echo
echo "================ 결과 ================"
RESULT=0
if diff -u "$TMP/old.txt" "$TMP/new.txt"; then
  echo "✅ 쓰기 응답 동일 ($(grep -c '^[^ #]' "$TMP/new.txt")개 요청)"
else
  echo "❌ 쓰기 응답이 다름 (위 diff: - 기준, + 지금)"
  RESULT=1
fi
grep '✔' "$TMP/new.txt" || true

# 생성 시각은 두 서버가 몇 초 차이로 돌아서 달라질 수 있으니 시각 줄은 빼고 비교
# (-I를 여러 번 쓰는 건 macOS diff에서도 동작)
if diff -r -I '"createdAt"' -I '"updatedAt"' -I '"lastEditedAt"' -I '"deletedAt"' -I '"deletedGroupId"' \
  "$ROOT/api-snapshots/_cmp-old" "$ROOT/api-snapshots/_cmp-new" >"$TMP/get.diff"; then
  echo "✅ 쓰기 후 GET 응답 동일 (시각 제외)"
else
  echo "❌ 쓰기 후 GET 응답이 다름:"
  cat "$TMP/get.diff"
  RESULT=1
fi
rm -rf "$ROOT/api-snapshots/_cmp-old" "$ROOT/api-snapshots/_cmp-new"
exit $RESULT