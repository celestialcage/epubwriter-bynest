#!/usr/bin/env node
// ORM 마이그레이션 회귀 확인용: 읽기 전용 GET API 응답을 JSON 파일로 저장한다.
//
// 사용법 (worktree 최상위에서, 백엔드가 스냅샷 DB로 떠 있는 상태):
//   node scripts/api-snapshot.mjs before          # api-snapshots/before/ 에 저장
//   node scripts/api-snapshot.mjs after           # 서비스 교체 후 다시 저장
//   git diff --no-index api-snapshots/before api-snapshots/after
//
// 기본 주소는 http://localhost:3011/api, 바꾸려면 API_BASE 환경변수.
// GET만 보내므로 DB는 바뀌지 않는다.

import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const name = process.argv[2];
if (!name) {
  console.error(
    "사용법: node scripts/api-snapshot.mjs <이름>   예) before, after-docu",
  );
  process.exit(1);
}

const BASE = process.env.API_BASE ?? "http://localhost:3011/api";
const ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "api-snapshots",
  name,
);

let saved = 0;
let failed = 0;

// 응답을 { status, body } 형태로 저장. 404 같은 에러 응답도 "동작"이므로 같이 기록한다.
async function save(path, file) {
  const res = await fetch(BASE + path);
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  const out = join(ROOT, file);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(
    out,
    JSON.stringify({ status: res.status, path, body }, null, 2) + "\n",
  );
  saved++;
  if (!res.ok) failed++;
  return res.ok ? body : null;
}

// EPUB은 zip이라 풀어서 안의 파일(본문 xhtml, 목차, opf)을 텍스트로 저장한다.
// 생성할 때마다 바뀌는 UUID와 시각은 고정 문자열로 바꿔서 diff에 안 잡히게 한다.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;

async function saveEpub(bookId) {
  const res = await fetch(`${BASE}/books/${bookId}/epub`);
  const buf = Buffer.from(await res.arrayBuffer());
  const dir = join(ROOT, "epub", `book-${bookId}`);
  await mkdir(dir, { recursive: true });

  const info = {
    status: res.status,
    path: `/books/${bookId}/epub`,
    contentType: res.headers.get("content-type"),
    contentDisposition: res.headers.get("content-disposition"),
  };
  await writeFile(
    join(dir, "_response.json"),
    JSON.stringify(info, null, 2) + "\n",
  );
  saved++;
  if (!res.ok) {
    failed++;
    return;
  }

  // macOS 기본 unzip 사용
  const tmp = await mkdtemp(join(tmpdir(), "epub-"));
  const zip = join(tmp, "book.epub");
  await writeFile(zip, buf);
  execFileSync("unzip", ["-q", "-o", zip, "-d", join(tmp, "x")]);
  for (const entry of await readdir(join(tmp, "x"), {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const src = join(entry.parentPath ?? entry.path, entry.name);
    const rel = relative(join(tmp, "x"), src);
    const text = (await readFile(src, "utf8"))
      .replace(UUID, "<uuid>")
      .replace(ISO_TIME, "<time>");
    await mkdir(dirname(join(dir, rel)), { recursive: true });
    await writeFile(join(dir, rel), text);
  }
  await rm(tmp, { recursive: true, force: true });
}

async function main() {
  try {
    await fetch(BASE + "/library");
  } catch {
    console.error(
      `서버에 연결할 수 없음: ${BASE}  (./dev-back.sh 로 백엔드를 먼저 켜세요)`,
    );
    process.exit(1);
  }

  await rm(ROOT, { recursive: true, force: true });

  // 1) 1단 사이드바에서 시리즈/책 ID 수집
  const library = (await save("/library", "library.json")) ?? [];
  const seriesIds = [];
  const bookIds = [];
  for (const item of library) {
    if (item.kind === "series") {
      seriesIds.push(item.id);
      for (const b of item.books ?? []) bookIds.push(b.id);
    } else if (item.kind === "book") {
      bookIds.push(item.id);
    }
  }

  // 2) 시리즈/책 메타데이터
  for (const id of [...seriesIds, ...bookIds]) {
    await save(`/folders/${id}/metadata`, `metadata/${id}.json`);
  }

  // 3) 책마다 2단 사이드바(챕터+문서 목록) → 문서 ID 수집
  const docIds = [];
  for (const id of bookIds) {
    const chapters =
      (await save(`/books/${id}/chapters`, `chapters/book-${id}.json`)) ?? [];
    for (const c of chapters) for (const d of c.docs ?? []) docIds.push(d.id);
  }

  // 4) 문서 상세
  for (const id of docIds) {
    await save(`/documents/${id}`, `documents/${id}.json`);
  }

  // 5) 휴지통
  await save("/trash", "trash.json");

  // 6) 없는 ID 요청 시 에러 응답 형태도 기록
  await save("/documents/999999999", "errors/document-not-found.json");
  await save("/books/999999999/chapters", "errors/book-not-found.json");

  // 7) EPUB 생성 → 풀어서 내용 저장
  for (const id of bookIds) await saveEpub(id);

  console.log(
    `저장 완료: api-snapshots/${name}/  (${saved}개 요청, 시리즈 ${seriesIds.length} · 책 ${bookIds.length} · 문서 ${docIds.length})`,
  );
  if (failed)
    console.log(`  ↳ 2xx가 아닌 응답 ${failed}개 (errors/ 의 의도된 404 포함)`);
}

main();
