import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FolderKind } from 'folder/folder.entity';
import { randomUUID } from 'node:crypto';
import {
  TrashBookDto,
  TrashChapterDto,
  TrashDocuDto,
  TrashItemDto,
  TrashSeriesDto,
} from 'trash/dto/trash.response.dto';
import { DrizzleDB, DrizzleExecutor, InjectDrizzle } from 'db/drizzle';
import {
  Document as DrizzleDocument,
  documents,
  Folder as DrizzleFolder,
  folders as foldersTable,
} from 'db/schema';
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

@Injectable()
export class TrashService {
  constructor(@InjectDrizzle() private readonly db: DrizzleDB) {}

  /**
   * 문서 단독 삭제
   */
  moveDocumentToTrash(id: number, userId: string): void {
    this.db.transaction((tx) => {
      // 내 문서이고, 문서도 챕터도 휴지통에 있지 않아야 함
      const docu = tx
        .select({ id: documents.id })
        .from(documents)
        .innerJoin(foldersTable, eq(foldersTable.id, documents.chapterId))
        .where(
          and(
            eq(documents.id, id),
            isNull(documents.deletedAt),
            eq(foldersTable.userId, userId),
            isNull(foldersTable.deletedAt),
          ),
        )
        .get();

      if (!docu) {
        throw new NotFoundException(`ID가 ${id}인 문서를 찾을 수 없습니다.`);
      }

      const result = tx
        .update(documents)
        .set({ deletedAt: new Date(), deletedGroupId: randomUUID() })
        .where(and(eq(documents.id, docu.id), isNull(documents.deletedAt)))
        .run();

      // .run()의 changes = 실제로 바뀐 행 수 (TypeORM의 result.affected)
      if (result.changes !== 1) {
        throw new NotFoundException(`ID가 ${id}인 문서를 찾을 수 없습니다.`);
      }
    });
  }

  /**
   * Chapter + 현재 활성 문서 삭제
   */
  moveChapterToTrash(id: number, userId: string): void {
    this.moveFolderToTrash(id, FolderKind.CHAPTER, userId);
  }

  /**
   * Book + 현재 활성 Chapter/Docu 삭제
   */
  moveBookToTrash(id: number, userId: string): void {
    this.moveFolderToTrash(id, FolderKind.BOOK, userId);
  }

  /**
   * Series + 현재 활성 Book/Chapter/Docu 삭제
   */
  moveSeriesToTrash(id: number, userId: string): void {
    this.moveFolderToTrash(id, FolderKind.SERIES, userId);
  }

  /**
   * Series / Book / Chapter 공통 삭제 처리
   */
  private moveFolderToTrash(id: number, kind: FolderKind, userId: string) {
    this.db.transaction((tx) => {
      const root = this.findOwnedActiveFolderOrThrow(tx, id, kind, userId);

      const groupId = randomUUID();
      const deletedAt = new Date();

      const targets: DrizzleFolder[] = [root];
      let chapters: DrizzleFolder[] = [];

      switch (kind) {
        case FolderKind.CHAPTER: {
          chapters = [root];
          break;
        }

        case FolderKind.BOOK: {
          chapters = this.findActiveChildren(
            tx,
            [root.id],
            FolderKind.CHAPTER,
            userId,
          );

          targets.push(...chapters);
          break;
        }

        case FolderKind.SERIES: {
          const books = this.findActiveChildren(
            tx,
            [root.id],
            FolderKind.BOOK,
            userId,
          );

          const chapterList = this.findActiveChildren(
            tx,
            books.map((book) => book.id),
            FolderKind.CHAPTER,
            userId,
          );

          targets.push(...books, ...chapterList);
          chapters = chapterList;

          break;
        }
      }

      const docs = this.findActiveDocs(
        tx,
        chapters.map((chapter) => chapter.id),
      );

      // 문서부터 표시 (이미 휴지통에 있는 문서는 원래 그룹 유지)
      if (docs.length > 0) {
        tx.update(documents)
          .set({ deletedAt, deletedGroupId: groupId })
          .where(
            and(
              inArray(
                documents.id,
                docs.map((doc) => doc.id),
              ),
              isNull(documents.deletedAt),
            ),
          )
          .run();
      }

      // Folder 전체에 같은 삭제 group 지정
      tx.update(foldersTable)
        .set({ deletedAt, deletedGroupId: groupId })
        .where(
          and(
            inArray(
              foldersTable.id,
              targets.map((folder) => folder.id),
            ),
            isNull(foldersTable.deletedAt),
          ),
        )
        .run();
    });
  }

  private findOwnedActiveFolderOrThrow(
    exec: DrizzleExecutor,
    id: number,
    kind: FolderKind,
    userId: string,
  ): DrizzleFolder {
    const folder = exec
      .select()
      .from(foldersTable)
      .where(
        and(
          eq(foldersTable.id, id),
          eq(foldersTable.kind, kind),
          eq(foldersTable.userId, userId),
          isNull(foldersTable.deletedAt),
        ),
      )
      .get();

    if (!folder) {
      throw new NotFoundException(`${kind}(ID: ${id})를 찾을 수 없습니다.`);
    }

    return folder;
  }

  private findActiveChildren(
    exec: DrizzleExecutor,
    parentIds: number[],
    kind: FolderKind,
    userId: string,
  ): DrizzleFolder[] {
    if (parentIds.length === 0) {
      return []; // IN () 은 SQL 에러라 미리 반환
    }

    return exec
      .select()
      .from(foldersTable)
      .where(
        and(
          inArray(foldersTable.parentId, parentIds),
          eq(foldersTable.kind, kind),
          eq(foldersTable.userId, userId),
          isNull(foldersTable.deletedAt),
        ),
      )
      .all();
  }

  private findActiveDocs(
    exec: DrizzleExecutor,
    chapterIds: number[],
  ): DrizzleDocument[] {
    if (chapterIds.length === 0) {
      return [];
    }

    return exec
      .select()
      .from(documents)
      .where(
        and(
          inArray(documents.chapterId, chapterIds),
          isNull(documents.deletedAt),
        ),
      )
      .all();
  }

  getTrashItems(userId: string): TrashItemDto[] {
    // 휴지통에 있는 내 폴더 + 부모 (부모가 휴지통에 있어도 불러옴)
    // TypeORM의 withDeleted: true = Drizzle에서는 원래 아무 조건도 자동으로 안 붙으니 그냥 조회
    const folders = this.db.query.folders
      .findMany({
        where: and(
          eq(foldersTable.userId, userId),
          isNotNull(foldersTable.deletedAt),
        ),
        with: { parent: true },
        orderBy: asc(foldersTable.id),
      })
      .sync();

    // 휴지통에 있는 내 문서 + 챕터 + 챕터의 부모(책)
    // "챕터가 내 것" 조건은 관계 쿼리 where에서 못 쓰므로 서브쿼리로
    const myFolderIds = this.db
      .select({ id: foldersTable.id })
      .from(foldersTable)
      .where(eq(foldersTable.userId, userId));

    const docs = this.db.query.documents
      .findMany({
        where: and(
          isNotNull(documents.deletedAt),
          inArray(documents.chapterId, myFolderIds),
        ),
        with: { chapter: { with: { parent: true } } },
        orderBy: asc(documents.id),
      })
      .sync();

    // Folder 중 삭제 그룹의 root만
    const rootFolders = folders.filter(
      (folder) =>
        folder.parent == null ||
        folder.parent.deletedGroupId !== folder.deletedGroupId,
    );

    // Docu가 독립적으로 삭제된 경우만
    // Chapter와 같은 group이면 Chapter에 딸려 삭제된 문서이므로 숨김
    const rootDocs = docs.filter(
      (doc) => doc.chapter?.deletedGroupId !== doc.deletedGroupId,
    );

    const folderDtos: TrashItemDto[] = rootFolders.map((folder) => {
      switch (folder.kind) {
        case FolderKind.SERIES:
          return TrashSeriesDto.from(folder);

        case FolderKind.BOOK:
          return TrashBookDto.from(folder);

        case FolderKind.CHAPTER:
          return TrashChapterDto.from(folder);

        default:
          throw new Error(
            `지원하지 않는 휴지통 Folder kind입니다: ${folder.kind}`,
          );
      }
    });

    const docDtos: TrashItemDto[] = rootDocs.map((doc) =>
      TrashDocuDto.from(doc),
    );

    return [...folderDtos, ...docDtos].sort(
      (a, b) => b.deletedAt.getTime() - a.deletedAt.getTime(),
    );
  }

  // 그룹의 폴더와 문서를 불러오고, 내 것이 아니면 404
  // (휴지통 항목을 다루므로 deletedAt 조건 없이 조회 = TypeORM의 withDeleted: true)
  private loadGroup(exec: DrizzleExecutor, groupId: string, userId: string) {
    const folders = exec.query.folders
      .findMany({
        where: and(
          eq(foldersTable.deletedGroupId, groupId),
          eq(foldersTable.userId, userId),
        ),
        with: { parent: true },
        orderBy: asc(foldersTable.id),
      })
      .sync();

    const myFolderIds = exec
      .select({ id: foldersTable.id })
      .from(foldersTable)
      .where(eq(foldersTable.userId, userId));

    const docs = exec.query.documents
      .findMany({
        where: and(
          eq(documents.deletedGroupId, groupId),
          inArray(documents.chapterId, myFolderIds),
        ),
        with: { chapter: true },
        orderBy: asc(documents.id),
      })
      .sync();

    if (folders.length === 0 && docs.length === 0) {
      throw new NotFoundException(`휴지통에서 항목을 찾을 수 없습니다.`);
    }

    return { folders, docs };
  }

  restoreGroup(groupId: string, userId: string): void {
    this.db.transaction((tx) => {
      const { folders, docs } = this.loadGroup(tx, groupId, userId);

      // 루트 = 부모가 같은 그룹이 아닌 항목. 루트의 부모가 살아 있어야 복원 가능
      const rootFolder = folders.find(
        (f) => f.parent?.deletedGroupId !== groupId,
      );
      const parentAlive = rootFolder
        ? rootFolder.parent == null || rootFolder.parent.deletedAt === null
        : docs[0].chapter?.deletedAt === null; // 문서 단독 그룹

      if (!parentAlive) {
        throw new ConflictException(
          '상위 항목이 휴지통에 있습니다. 상위 항목을 먼저 복원하세요.',
        );
      }

      const restored = { deletedAt: null, deletedGroupId: null };
      if (folders.length > 0) {
        tx.update(foldersTable)
          .set(restored)
          .where(
            inArray(
              foldersTable.id,
              folders.map((f) => f.id),
            ),
          )
          .run();
      }
      if (docs.length > 0) {
        tx.update(documents)
          .set(restored)
          .where(
            inArray(
              documents.id,
              docs.map((d) => d.id),
            ),
          )
          .run();
      }
    });
  }

  hardDeleteGroup(groupId: string, userId: string): void {
    this.db.transaction((tx) => {
      const { folders, docs } = this.loadGroup(tx, groupId, userId); // 소유 검증

      // 같은 삭제 그룹 내에서 부모가 같은 group이 아닌 Folder가 root
      const rootFolders = folders.filter(
        (folder) =>
          folder.parent == null || folder.parent?.deletedGroupId !== groupId,
      );

      if (rootFolders.length > 1) {
        throw new ConflictException(
          `삭제 그룹(${groupId})에 루트 폴더가 여러 개 존재합니다.`,
        );
      }

      if (rootFolders.length === 1) {
        const rootFolder = rootFolders[0];

        // DB의 ON DELETE CASCADE가
        // 모든 하위 Folder + Docu를 실제 DELETE (foreign_keys = ON 필요, DrizzleModule에서 켬)
        tx.delete(foldersTable)
          .where(
            and(
              eq(foldersTable.id, rootFolder.id),
              eq(foldersTable.userId, userId),
            ),
          )
          .run();

        return;
      }

      // Folder root가 없다면 독립적으로 삭제된 Docu 그룹
      const rootDocs = docs.filter(
        (doc) => doc.chapter?.deletedGroupId !== groupId,
      );

      if (rootDocs.length !== 1) {
        throw new ConflictException(
          `삭제 그룹(${groupId})의 루트 문서를 결정할 수 없습니다.`,
        );
      }

      tx.delete(documents).where(eq(documents.id, rootDocs[0].id)).run();
    });
  }
}
