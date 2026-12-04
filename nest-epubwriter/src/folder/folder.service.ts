import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Docu } from '../docu/docu.entity'; // 실제 경로로 (why?)
import {
  documents,
  Document as DrizzleDocument,
  Folder as DrizzleFolder,
  folders,
} from 'db/schema';
import { EpubService } from 'epub/epub.service';
import { UpdateFolderDto } from 'folder/dto/folder.request.dto';
import { Folder, FolderKind } from 'folder/folder.entity';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import { DrizzleDB, InjectDrizzle } from 'db/drizzle';
import { and, asc, eq, inArray, isNull, max } from 'drizzle-orm';

export interface CreateFolderParams {
  title: string;
  kind: FolderKind;
  parent: Folder | null;
  userId: string;
}

export interface CheckDuplicateParams {
  title: string;
  parentId: number | null;
  userId: string;
}

/** 1단 사이드바 항목: 시리즈는 children(책)을 갖고, 단독 책은 빈 children */
export type LibraryItem = DrizzleFolder & { children: DrizzleFolder[] };
/** 2단 사이드바 항목: 챕터 + 그 안의 문서 */
export type ChapterWithDocs = DrizzleFolder & { documents: DrizzleDocument[] };

@Injectable()
export class FolderService {
  constructor(
    @InjectDrizzle() private readonly db: DrizzleDB,
    // 아래 둘은 생성/수정(3b, 3c)을 바꿀 때까지 유지
    @InjectRepository(Folder)
    private readonly folderRepository: Repository<Folder>,
    private readonly dataSource: DataSource,
  ) {}

  /** 1단 목록의 책들에 대해 bookId → 마지막 작업 시각 */
  getBookLastEditedMap(topLevel: LibraryItem[]): Map<number, Date> {
    const books = topLevel.flatMap((f) =>
      f.kind === FolderKind.BOOK
        ? [f]
        : f.children.filter((c) => c.kind === FolderKind.BOOK),
    );

    // 기본값: 책 자체의 updatedAt
    const result = new Map<number, Date>(books.map((b) => [b.id, b.updatedAt]));
    if (books.length === 0) return result; // IN () 은 SQL 에러라 미리 반환

    // 책별로 (휴지통 아닌 챕터의) 휴지통 아닌 문서 중 가장 최근 수정 시각
    const rows = this.db
      .select({
        bookId: folders.parentId,
        lastEditedAt: max(documents.updatedAt), // 스키마의 datetime 타입이라 Date로 나옴
      })
      .from(documents)
      .innerJoin(
        folders,
        and(eq(folders.id, documents.chapterId), isNull(folders.deletedAt)),
      )
      .where(
        and(
          inArray(
            folders.parentId,
            books.map((b) => b.id),
          ),
          isNull(documents.deletedAt),
        ),
      )
      .groupBy(folders.parentId)
      .all();

    for (const row of rows) {
      if (row.bookId === null || row.lastEditedAt === null) continue;
      const current = result.get(row.bookId);
      if (!current || row.lastEditedAt > current) {
        result.set(row.bookId, row.lastEditedAt);
      }
    }
    return result;
  }

  /**
   * 1. 시리즈, 책 리스트 조회
   */
  getSeriesAndSingleBookList(userId: string): LibraryItem[] {
    // Series + 바로 아래 자식(책) — 휴지통 제외, sortOrder 순, 동점이면 id 순
    const seriesList = this.db.query.folders
      .findMany({
        where: and(
          eq(folders.userId, userId),
          eq(folders.kind, FolderKind.SERIES),
          isNull(folders.parentId),
          isNull(folders.deletedAt),
        ),
        with: {
          children: {
            where: (child, { isNull }) => isNull(child.deletedAt),
            orderBy: (child) => [asc(child.sortOrder), asc(child.id)],
          },
        },
        orderBy: [asc(folders.sortOrder), asc(folders.id)],
      })
      .sync(); // db.query 동기로 받을 때. better-sqlite3 트랜잭션이 동기니까 나중에 트랜잭션으로 쓰려고 동기로 만듦

    // Root에 있는 단독 Book (자식은 안 불러오므로 빈 배열로 모양만 맞춤)
    const singleBookList = this.db
      .select()
      .from(folders)
      .where(
        and(
          eq(folders.userId, userId),
          eq(folders.kind, FolderKind.BOOK),
          isNull(folders.parentId),
          isNull(folders.deletedAt),
        ),
      )
      .orderBy(asc(folders.sortOrder), asc(folders.id))
      .all()
      .map((book) => ({ ...book, children: [] }));

    return [...seriesList, ...singleBookList];
  }

  /**
   * 2. 챕터, 문서 리스트 조회
   */
  getChapterAndDocList(bookId: number, userId: string): ChapterWithDocs[] {
    const exists = this.existsFolder({
      folderId: bookId,
      kind: FolderKind.BOOK,
      userId,
    });

    if (!exists) {
      throw new NotFoundException(`책(ID: ${bookId})을 찾을 수 없습니다.`);
    }

    return this.db.query.folders
      .findMany({
        where: and(
          eq(folders.parentId, bookId),
          eq(folders.kind, FolderKind.CHAPTER),
          eq(folders.userId, userId),
          isNull(folders.deletedAt),
        ),
        with: {
          documents: {
            where: (doc, { isNull }) => isNull(doc.deletedAt),
            orderBy: (doc) => [asc(doc.sortOrder), asc(doc.id)],
          },
        },
        orderBy: [asc(folders.sortOrder), asc(folders.id)],
      })
      .sync();
  }

  /**
   * 1. 최상위 시리즈 생성
   */
  async createSeries(title: string, userId: string): Promise<Folder> {
    return this.dataSource.transaction(async (manager) => {
      await this.checkDuplicateTitleWithManager(manager, {
        userId,
        parentId: null,
        title,
      });

      return this.createFolderWithManager(manager, {
        title,
        kind: FolderKind.SERIES,
        parent: null,
        userId,
      });
    });
  }

  /**
   * 2. Book 생성
   */
  async createBook(
    title: string,
    parentSeriesId: number | null,
    userId: string,
  ): Promise<Folder> {
    return this.dataSource.transaction(async (manager) => {
      let parent: Folder | null = null;

      if (parentSeriesId != null) {
        parent = await manager.findOne(Folder, {
          where: { id: parentSeriesId, userId },
        });

        if (!parent) {
          throw new NotFoundException('부모 시리즈를 찾을 수 없습니다.');
        }

        if (parent.kind !== FolderKind.SERIES) {
          throw new BadRequestException(
            'Book은 Series 하위에만 생성할 수 있습니다.',
          );
        }
      }

      await this.checkDuplicateTitleWithManager(manager, {
        userId,
        parentId: parentSeriesId,
        title,
      });

      return this.createFolderWithManager(manager, {
        title,
        kind: FolderKind.BOOK,
        parent,
        userId,
      });
    });
  }

  /**
   * 3. Chapter 생성
   */
  async createChapter(
    title: string,
    parentBookId: number,
    userId: string,
  ): Promise<Folder> {
    return this.dataSource.transaction(async (manager) => {
      const parent = await manager.findOne(Folder, {
        where: { id: parentBookId, userId },
      });

      if (!parent) {
        throw new NotFoundException('부모 책을 찾을 수 없습니다.');
      }

      if (parent.kind !== FolderKind.BOOK) {
        throw new BadRequestException(
          'Chapter는 Book 하위에만 생성할 수 있습니다.',
        );
      }

      await this.checkDuplicateTitleWithManager(manager, {
        userId,
        parentId: parentBookId,
        title,
      });

      return this.createFolderWithManager(manager, {
        title,
        kind: FolderKind.CHAPTER,
        parent,
        userId,
      });
    });
  }

  /**
   * --- Private Helpers (EntityManager 사용) ---
   */
  private async createFolderWithManager(
    manager: EntityManager,
    { title, kind, parent, userId }: CreateFolderParams,
  ): Promise<Folder> {
    const parentId = parent ? parent.id : null;

    // 트랜잭션 내에서 다음 sortOrder 계산
    const nextSortOrder = await this.getNextSortOrderWithManager(
      manager,
      userId,
      parentId,
    );

    const folder = manager.create(Folder, {
      title,
      kind,
      userId,
      parentId: parent?.id ?? null, // parent 객체 대신 FK 값
      sortOrder: nextSortOrder,
    });

    return manager.save(folder);
  }

  private async getNextSortOrderWithManager(
    manager: EntityManager,
    userId: string,
    parentId: number | null,
  ): Promise<number> {
    const query = manager
      .createQueryBuilder(Folder, 'folder')
      .select('MAX(folder.sortOrder)', 'max')
      .where('folder.userId = :userId', { userId });

    if (parentId === null) {
      query.andWhere('folder.parentId IS NULL');
    } else {
      query.andWhere('folder.parentId = :parentId', { parentId });
    }

    const result = await query.getRawOne<{ max: number | null }>();

    return (result?.max ?? 0) + 1;
  }

  private async checkDuplicateTitleWithManager(
    manager: EntityManager,
    { userId, parentId, title }: CheckDuplicateParams,
  ): Promise<void> {
    const query = manager
      .createQueryBuilder(Folder, 'folder')
      .where('folder.userId = :userId', { userId })
      .andWhere('folder.title = :title', { title });

    if (parentId === null) {
      query.andWhere('folder.parentId IS NULL');
    } else {
      query.andWhere('folder.parentId = :parentId', { parentId });
    }

    const exists = await query.getExists();

    if (exists) {
      throw new ConflictException(
        `이미 동일한 이름(${title})의 폴더가 존재합니다.`,
      );
    }
  }

  // 폴더 이름 수정
  async updateFolderTitle(
    id: number,
    userId: string,
    title: string,
  ): Promise<Folder> {
    const folder = await this.folderRepository.findOneBy({
      id,
      userId,
    });

    if (!folder) {
      throw new NotFoundException('폴더를 찾을 수 없습니다.');
    }

    folder.title = title;

    return this.folderRepository.save(folder);
  }

  /**
   * 폴더 존재 여부 확인 메서드
   */
  existsFolder({
    folderId,
    kind,
    userId,
  }: {
    folderId: number;
    kind: FolderKind;
    userId: string;
  }): boolean {
    const row = this.db
      .select({ id: folders.id })
      .from(folders)
      .where(
        and(
          eq(folders.id, folderId),
          eq(folders.kind, kind),
          eq(folders.userId, userId),
          isNull(folders.deletedAt),
        ),
      )
      .get();

    return row !== undefined;
  }

  /**
   * TODO: 순서 변경
   */
  async reorder() {}

  // TODO: 폴더 이동 다시 짜기 - user 검증, kind 검증 들어가야
  /**
   * 폴더 이동 (부모 변경)
   */
  async moveParent(
    folderId: number,
    newParentId: number,
    userId: string,
  ): Promise<Folder> {
    const folder = await this.folderRepository.findOneBy({
      id: folderId,
      userId,
    });
    if (!folder) throw new NotFoundException('폴더를 찾을 수 없습니다.');

    if (newParentId) {
      const newParent = await this.folderRepository.findOneBy({
        id: newParentId,
        userId,
      });
      if (!newParent)
        throw new NotFoundException('새 부모 폴더를 찾을 수 없습니다.');
      folder.parent = newParent;
    } else {
      folder.parent = null; // 최상위 루트 폴더로 이동
    }

    return await this.folderRepository.save(folder);
  }
}
