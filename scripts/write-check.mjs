#!/usr/bin/env node
// 쓰기 API(생성·수정·이동·휴지통)를 정해진 순서로 보내고 결과를 텍스트로 출력한다.
// 직접 실행하지 말고 scripts/compare-writes.sh 가 임시 서버 두 대에 각각 돌린다.
//
//   node scripts/write-check.mjs http://localhost:3031/api > old.txt
//
// ⚠️ 실제로 데이터를 바꾸는 스크립트라서, 3010(운영) 포트로는 실행을 거부한다.

const BASE = process.argv[2];
if (!BASE) {
  console.error("사용법: node scripts/write-check.mjs <API 주소>");
  process.exit(1);
}
if (new URL(BASE).port === "3010") {
  console.error("3010은 운영 서버 포트라서 실행하지 않습니다.");
  process.exit(1);
}

const out = [];
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
// 휴지통 그룹 ID(deletedGroupId)는 보낼 때마다 새 랜덤 UUID라서 가려서 비교
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

async function req(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

// 시각은 두 서버가 몇 초 차이로 돌기 때문에 <time>으로 바꿔서 기록
function record(name, res) {
  out.push(
    `${name}\n  ${JSON.stringify(res).replace(ISO_TIME, "<time>").replace(UUID, "<uuid>")}`,
  );
}
function check(name, ok) {
  out.push(`  ✔ ${name}: ${ok}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1) 테스트에 쓸 ID를 실제 데이터에서 고른다 (두 서버의 DB가 같은 복사본이라 같은 ID가 나옴)
const library = (await req("GET", "/library")).body;
const books = library.flatMap((x) => (x.kind === "series" ? x.books : [x]));
let bookId;
let chapters = [];
for (const b of books) {
  const list = (await req("GET", `/books/${b.id}/chapters`)).body;
  if (list.length > chapters.length) {
    bookId = b.id;
    chapters = list;
  }
  if (chapters.length >= 2) break;
}
if (chapters.length === 0) {
  console.error("챕터가 있는 책이 없어서 테스트할 수 없습니다.");
  process.exit(1);
}
const chA = chapters[0].id;
const chB = chapters[1]?.id; // 챕터가 하나뿐이면 이동 테스트는 건너뜀
out.push(
  `# 사용한 ID: book=${bookId}, chapterA=${chA}, chapterB=${chB ?? "없음"}`,
);
// 쓰기 전 서재는 두 서버가 같은 스냅샷에서 출발하므로 시각까지 같아야 한다 (시각 그대로 기록)
out.push(`# 쓰기 전 서재 (시각 포함)\n  ${JSON.stringify(library)}`);

// 2) 문서 생성
const created = await req("POST", "/documents", {
  title: "쓰기비교-새문서",
  chapterId: chA,
});
record("생성", created);
const id = created.body.id;

record(
  "생성: 없는 챕터",
  await req("POST", "/documents", { title: "x", chapterId: 999999 }),
);
record(
  "생성: 챕터가 아닌 폴더(책)",
  await req("POST", "/documents", { title: "x", chapterId: bookId }),
);
record("조회", await req("GET", `/documents/${id}`));

// 3) 수정 (시각 변화를 보려고 1초 이상 쉰 뒤)
await sleep(1100);
const noop = await req("PATCH", `/documents/${id}`, {
  title: "쓰기비교-새문서",
});
record("수정: 바뀐 것 없음", noop);
check("updatedAt 그대로", noop.body.updatedAt === created.body.updatedAt);

const edited = await req("PATCH", `/documents/${id}`, { content: "본문 수정" });
record("수정: 내용", edited);
check("updatedAt 갱신", edited.body.updatedAt !== created.body.updatedAt);

record(
  "수정: 제목+내용 한 번에",
  await req("PATCH", `/documents/${id}`, {
    title: "쓰기비교-제목변경",
    content: "",
  }),
);

if (chB) {
  record(
    "수정: 다른 챕터로 이동",
    await req("PATCH", `/documents/${id}`, { chapterId: chB }),
  );
  record("이동한 챕터 목록", await req("GET", `/books/${bookId}/chapters`));
}
record(
  "수정: 없는 문서",
  await req("PATCH", "/documents/999999", { title: "x" }),
);
record(
  "수정: 없는 챕터로 이동",
  await req("PATCH", `/documents/${id}`, { chapterId: 999999 }),
);

// 4) EPUB 메타데이터 (책은 비어 있는 값을 시리즈에서 물려받음)
const series = library.find(
  (x) => x.kind === "series" && x.books.some((b) => b.id === bookId),
);
const meta = (await req("GET", `/folders/${bookId}/metadata`)).body;
record("메타데이터 조회: 책", { status: 200, body: meta });
if (series)
  record(
    "메타데이터 조회: 시리즈",
    await req("GET", `/folders/${series.id}/metadata`),
  );

const libBefore = JSON.stringify((await req("GET", "/library")).body);
await sleep(1100);
record(
  "메타데이터 수정: 바뀐 것 없음",
  await req("PATCH", `/folders/${bookId}/metadata`, { author: meta.author }),
);
check(
  "책 lastEditedAt 그대로",
  JSON.stringify((await req("GET", "/library")).body) === libBefore,
);

record(
  "메타데이터 수정: 저자",
  await req("PATCH", `/folders/${bookId}/metadata`, {
    author: "쓰기비교-저자",
    language: "en",
  }),
);
record(
  "메타데이터 수정: 저자 비우기(시리즈 값 상속)",
  await req("PATCH", `/folders/${bookId}/metadata`, { author: null }),
);
if (series) {
  record(
    "메타데이터 수정: 시리즈 설명",
    await req("PATCH", `/folders/${series.id}/metadata`, {
      description: "쓰기비교-시리즈설명",
    }),
  );
  record(
    "시리즈 수정 후 책 조회",
    await req("GET", `/folders/${bookId}/metadata`),
  );
}
record(
  "메타데이터 수정: 챕터(400)",
  await req("PATCH", `/folders/${chA}/metadata`, { author: "x" }),
);
record(
  "메타데이터 수정: 없는 폴더",
  await req("PATCH", "/folders/999999/metadata", { author: "x" }),
);

// 5) 휴지통
record("휴지통으로", await req("DELETE", `/documents/${id}`));
record("휴지통 문서 조회", await req("GET", `/documents/${id}`));
record(
  "휴지통 문서 수정",
  await req("PATCH", `/documents/${id}`, { title: "x" }),
);
record(
  "휴지통 후 새 문서 순서",
  await req("POST", "/documents", {
    title: "쓰기비교-다음",
    chapterId: chB ?? chA,
  }),
);

// 6) 휴지통에 있는 폴더는 "없는 것"으로 취급되는지
//    (새 책·챕터를 만들어 휴지통에 보낸 뒤 접근해 본다)
const newBook = await req("POST", "/books", { title: "쓰기비교-책" });
record("책 생성", newBook);
const keepCh = await req("POST", "/chapters", {
  title: "쓰기비교-챕터",
  parentBookId: newBook.body.id,
});
record("챕터 생성", keepCh);
const goneCh = await req("POST", "/chapters", {
  title: "쓰기비교-지울챕터",
  parentBookId: newBook.body.id,
});
record("챕터 생성 (지울 것)", goneCh);
const doc = await req("POST", "/documents", {
  title: "쓰기비교-책문서",
  chapterId: keepCh.body.id,
});
record("문서 생성", doc);

record("챕터 휴지통으로", await req("DELETE", `/chapters/${goneCh.body.id}`));
record(
  "휴지통 챕터에 문서 생성",
  await req("POST", "/documents", { title: "x", chapterId: goneCh.body.id }),
);
record(
  "휴지통 챕터로 문서 이동",
  await req("PATCH", `/documents/${doc.body.id}`, {
    chapterId: goneCh.body.id,
  }),
);
record(
  "챕터 목록 (휴지통 챕터 빠짐)",
  await req("GET", `/books/${newBook.body.id}/chapters`),
);

record("책 휴지통으로", await req("DELETE", `/books/${newBook.body.id}`));
record(
  "휴지통 책 챕터 목록",
  await req("GET", `/books/${newBook.body.id}/chapters`),
);
record(
  "휴지통 책 메타데이터",
  await req("GET", `/folders/${newBook.body.id}/metadata`),
);
record("휴지통 책 EPUB", {
  status: (await fetch(`${BASE}/books/${newBook.body.id}/epub`)).status,
});
record("휴지통 책 안 문서 조회", await req("GET", `/documents/${doc.body.id}`));
record("서재 (휴지통 책 빠짐)", await req("GET", "/library"));

// 7) 폴더 생성 규칙 (중복 이름, 부모 종류, 휴지통 부모, 휴지통 형제와 같은 이름)
const newSeries = await req("POST", "/series", { title: "쓰기비교-시리즈" });
record("시리즈 생성", newSeries);
record(
  "시리즈 생성: 같은 이름(409)",
  await req("POST", "/series", { title: "쓰기비교-시리즈" }),
);
const seriesBook = await req("POST", "/books", {
  title: "쓰기비교-시리즈책",
  parentSeriesId: newSeries.body.id,
});
record("시리즈 안에 책 생성", seriesBook);
record(
  "시리즈 안에 책 생성: 같은 이름(409)",
  await req("POST", "/books", {
    title: "쓰기비교-시리즈책",
    parentSeriesId: newSeries.body.id,
  }),
);
record(
  "책 생성: 부모가 시리즈 아님(400)",
  await req("POST", "/books", {
    title: "x",
    parentSeriesId: seriesBook.body.id,
  }),
);
record(
  "책 생성: 없는 부모(404)",
  await req("POST", "/books", { title: "x", parentSeriesId: 999999 }),
);
record(
  "챕터 생성: 부모가 책 아님(400)",
  await req("POST", "/chapters", {
    title: "x",
    parentBookId: newSeries.body.id,
  }),
);
record(
  "챕터 생성: 없는 부모(404)",
  await req("POST", "/chapters", { title: "x", parentBookId: 999999 }),
);
record(
  "챕터 생성",
  await req("POST", "/chapters", {
    title: "쓰기비교-새챕터",
    parentBookId: seriesBook.body.id,
  }),
);
record(
  "챕터 생성: 같은 이름(409)",
  await req("POST", "/chapters", {
    title: "쓰기비교-새챕터",
    parentBookId: seriesBook.body.id,
  }),
);

record(
  "시리즈 휴지통으로",
  await req("DELETE", `/series/${newSeries.body.id}`),
);
record(
  "휴지통 시리즈 안에 책 생성(404)",
  await req("POST", "/books", {
    title: "x",
    parentSeriesId: newSeries.body.id,
  }),
);
record(
  "휴지통 시리즈와 같은 이름으로 다시 생성",
  await req("POST", "/series", { title: "쓰기비교-시리즈" }),
);
record("서재 (생성 후)", await req("GET", "/library"));

// 8) 폴더 이름 변경
const renameTarget = seriesBook.body.id; // 7)에서 만든 시리즈 안 책 (시리즈는 휴지통에 감)
const liveBookId = bookId; // 1)에서 고른, 살아 있는 책
const liveChapterId = chA;
const libBeforeRename = JSON.stringify((await req("GET", "/library")).body);
await sleep(1100);
const currentTitle = (await req("GET", "/library")).body
  .flatMap((x) => (x.kind === "series" ? x.books : [x]))
  .find((b) => b.id === liveBookId).title;
record(
  "이름 변경: 같은 이름",
  await req("PATCH", `/folders/${liveBookId}`, { title: currentTitle }),
);
check(
  "같은 이름이면 서재 그대로",
  JSON.stringify((await req("GET", "/library")).body) === libBeforeRename,
);
record(
  "이름 변경: 책",
  await req("PATCH", `/folders/${liveBookId}`, { title: "쓰기비교-새책이름" }),
);
record(
  "이름 변경: 챕터",
  await req("PATCH", `/folders/${liveChapterId}`, {
    title: "쓰기비교-새챕터이름",
  }),
);
const reSeries = (await req("GET", "/library")).body.find(
  (x) => x.kind === "series",
);
if (reSeries)
  record(
    "이름 변경: 시리즈",
    await req("PATCH", `/folders/${reSeries.id}`, {
      title: "쓰기비교-새시리즈이름",
    }),
  );
record(
  "이름 변경: 빈 이름(400)",
  await req("PATCH", `/folders/${liveBookId}`, { title: "   " }),
);
record(
  "이름 변경: 휴지통 폴더(404)",
  await req("PATCH", `/folders/${renameTarget}`, { title: "x" }),
);
record(
  "이름 변경: 없는 폴더(404)",
  await req("PATCH", "/folders/999999", { title: "x" }),
);
record("서재 (이름 변경 후)", await req("GET", "/library"));

// 9) 휴지통 목록 (위에서 보낸 문서·챕터·책·시리즈가 루트 항목만 최신순으로)
record("휴지통 목록", await req("GET", "/trash"));

// 10) 휴지통으로 보내기 규칙
//     (같은 책 안에서: 문서 하나를 먼저 지운 뒤 책 전체를 지워도, 먼저 지운 문서는 원래 그룹에 남아야 함)
const tb = await req("POST", "/books", { title: "쓰기비교-휴지통책" });
const tc1 = await req("POST", "/chapters", {
  title: "쓰기비교-휴지통챕터1",
  parentBookId: tb.body.id,
});
const tc2 = await req("POST", "/chapters", {
  title: "쓰기비교-휴지통챕터2",
  parentBookId: tb.body.id,
});
const td1 = await req("POST", "/documents", {
  title: "쓰기비교-먼저지울문서",
  chapterId: tc1.body.id,
});
const td2 = await req("POST", "/documents", {
  title: "쓰기비교-남은문서",
  chapterId: tc1.body.id,
});
await req("POST", "/documents", {
  title: "쓰기비교-챕터2문서",
  chapterId: tc2.body.id,
});
record("문서 휴지통으로", await req("DELETE", `/documents/${td1.body.id}`));
record(
  "이미 휴지통인 문서(404)",
  await req("DELETE", `/documents/${td1.body.id}`),
);
record("없는 문서(404)", await req("DELETE", "/documents/999999"));
record("챕터 휴지통으로", await req("DELETE", `/chapters/${tc2.body.id}`));
record(
  "이미 휴지통인 챕터(404)",
  await req("DELETE", `/chapters/${tc2.body.id}`),
);
record(
  "종류가 틀린 id: 책 id로 챕터 삭제(404)",
  await req("DELETE", `/chapters/${tb.body.id}`),
);
record(
  "종류가 틀린 id: 챕터 id로 책 삭제(404)",
  await req("DELETE", `/books/${tc1.body.id}`),
);
record("책 휴지통으로", await req("DELETE", `/books/${tb.body.id}`));
record(
  "휴지통 책 안 남은 문서 조회(404)",
  await req("GET", `/documents/${td2.body.id}`),
);
const trashAfterMove = await req("GET", "/trash");
record("휴지통 목록 (문서·챕터·책이 각자 그룹)", trashAfterMove);
// 시각은 <time>으로 가려서 비교하므로, 밀리초가 저장되는지는 따로 확인
// (밀리초를 버리면 모든 deletedAt이 .000Z로 끝남)
check(
  "deletedAt 밀리초까지 저장",
  trashAfterMove.body.some((item) => !item.deletedAt.endsWith(".000Z")),
);

// 11) 복원과 영구삭제
const findGroup = async (kind, id) =>
  (await req("GET", "/trash")).body.find(
    (item) => item.kind === kind && item.id === id,
  )?.deletedGroupId;

const rb = await req("POST", "/books", { title: "쓰기비교-복원책" });
const rc1 = await req("POST", "/chapters", {
  title: "쓰기비교-복원챕터1",
  parentBookId: rb.body.id,
});
const rc2 = await req("POST", "/chapters", {
  title: "쓰기비교-복원챕터2",
  parentBookId: rb.body.id,
});
const rd1 = await req("POST", "/documents", {
  title: "쓰기비교-따로지운문서",
  chapterId: rc1.body.id,
});
await req("POST", "/documents", {
  title: "쓰기비교-같이지울문서",
  chapterId: rc1.body.id,
});
const rd3 = await req("POST", "/documents", {
  title: "쓰기비교-챕터2문서",
  chapterId: rc2.body.id,
});

await req("DELETE", `/documents/${rd1.body.id}`); // 문서 먼저 (자기 그룹)
const gDoc = await findGroup("docu", rd1.body.id);
await req("DELETE", `/books/${rb.body.id}`); // 그다음 책 전체
const gBook = await findGroup("book", rb.body.id);

record(
  "복원: 문서(상위 책이 휴지통, 409)",
  await req("POST", `/trash/${gDoc}/restore`),
);
record("복원: 책", await req("POST", `/trash/${gBook}/restore`));
record(
  "복원 후 챕터 목록 (따로 지운 문서는 아직 휴지통)",
  await req("GET", `/books/${rb.body.id}/chapters`),
);
record(
  "복원: 문서 (이제 상위가 살아 있음)",
  await req("POST", `/trash/${gDoc}/restore`),
);
record(
  "복원 후 챕터 목록 (문서도 돌아옴)",
  await req("GET", `/books/${rb.body.id}/chapters`),
);
record(
  "복원: 이미 복원한 그룹(404)",
  await req("POST", `/trash/${gBook}/restore`),
);

await req("DELETE", `/chapters/${rc2.body.id}`);
const gCh2 = await findGroup("chapter", rc2.body.id);
record("영구삭제: 챕터2", await req("DELETE", `/trash/${gCh2}`));
record(
  "영구삭제 후 챕터2 문서 조회(404)",
  await req("GET", `/documents/${rd3.body.id}`),
);
record("영구삭제: 같은 그룹 또(404)", await req("DELETE", `/trash/${gCh2}`));

// 책 안에 따로 지운 문서가 있을 때 책을 영구삭제하면, 그 문서도 같이 사라짐 (CASCADE)
await req("DELETE", `/documents/${rd1.body.id}`);
const gDoc2 = await findGroup("docu", rd1.body.id);
await req("DELETE", `/books/${rb.body.id}`);
const gBook2 = await findGroup("book", rb.body.id);
record(
  "영구삭제: 책 (안에 따로 지운 문서 포함)",
  await req("DELETE", `/trash/${gBook2}`),
);
record(
  "영구삭제된 책 안의 문서 그룹 복원(404)",
  await req("POST", `/trash/${gDoc2}/restore`),
);

record(
  "없는 그룹 복원(404)",
  await req("POST", "/trash/11111111-1111-4111-8111-111111111111/restore"),
);
record(
  "없는 그룹 영구삭제(404)",
  await req("DELETE", "/trash/11111111-1111-4111-8111-111111111111"),
);
record("UUID 아닌 그룹(400)", await req("POST", "/trash/not-a-uuid/restore"));
record("휴지통 목록 (최종)", await req("GET", "/trash"));
record("서재 (최종)", await req("GET", "/library"));

console.log(out.join("\n"));
