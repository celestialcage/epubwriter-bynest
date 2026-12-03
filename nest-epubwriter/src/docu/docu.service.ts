import { Injectable, NotFoundException } from '@nestjs/common';
import {
  CreateDocuRequest,
  UpdateDocuRequest,
} from 'docu/dto/docu.request.dto';
import { DocuResponseDto } from 'docu/dto/docu.response.dto';
import { FolderKind } from 'folder/folder.entity';
import { FolderService } from 'folder/folder.service';
import { DrizzleDB, InjectDrizzle } from 'db/drizzle';
import { Document, documents, folders, NewDocument } from 'db/schema';
import { and, eq, isNull, max } from 'drizzle-orm';

@Injectable()
export class DocuService {
  constructor(
    @InjectDrizzle() private readonly db: DrizzleDB,
    private readonly folderService: FolderService,
  ) {}

  /**
   * 내부 헬퍼 ===========================================================
   */

  // 내 문서가 아니거나 휴지통에 있으면 404 (남의 문서 존재 여부도 노출하지 않음)
  // where에서 chapter 조건만 쓰고 relations는 로딩하지 않음 → chapterId 변경이 안전
  private findOwnedOrThrow(id: number, userId: string): Document {
    const row = this.db
      .select({ docu: documents })
      .from(documents)
      .innerJoin(folders, eq(documents.chapterId, folders.id))
      .where(
        and(
          eq(documents.id, id),
          isNull(documents.deletedAt),
          eq(folders.userId, userId),
          isNull(folders.deletedAt),
        ),
      )
      .get();

    if (!row) {
      throw new NotFoundException(`ID가 ${id}인 문서를 찾을 수 없습니다.`);
    }
    return row.docu;
  }

  private async assertOwnedChapter(chapterId: number, userId: string) {
    const exists = await this.folderService.existsFolder({
      folderId: chapterId,
      kind: FolderKind.CHAPTER,
      userId,
    });

    if (!exists) {
      throw new NotFoundException(
        `챕터(ID: ${chapterId})가 존재하지 않습니다.`,
      );
    }
  }

  // 챕터의 맨 뒤 순서 (휴지통에 있는 문서는 제외)
  private nextSortOrder(chapterId: number): number {
    const row = this.db
      .select({ max: max(documents.sortOrder) })
      .from(documents)
      .where(
        and(eq(documents.chapterId, chapterId), isNull(documents.deletedAt)),
      )
      .get();
    return (row?.max ?? 0) + 1;
  }

  /**
   * 조회 / 생성 / 수정 ===========================================================
   */

  // 문서 단건 조회
  async getDocumentById(id: number, userId: string): Promise<DocuResponseDto> {
    return DocuResponseDto.from(this.findOwnedOrThrow(id, userId));
  }

  // 문서 생성
  async createDocument(
    req: CreateDocuRequest,
    userId: string,
  ): Promise<DocuResponseDto> {
    // 1. 챕터가 실제로 있고 내 것인지 확인
    await this.assertOwnedChapter(req.chapterId, userId);

    // 요청 DTO를 통째로 넣지 않고 필드를 명시
    // → 요청에 섞여 들어온 값(sortOrder, deletedAt 등)이 저장되는 걸 방지
    const created = this.db
      .insert(documents)
      .values({
        title: req.title,
        content: req.content ?? null,
        chapterId: req.chapterId,
        sortOrder: this.nextSortOrder(req.chapterId),
      })
      .returning() // createdAt 등 DB 기본값까지 채워진 행을 돌려받음
      .get();

    return DocuResponseDto.from(created);
  }

  // 문서 수정
  async updateDocument(
    id: number,
    req: UpdateDocuRequest,
    userId: string,
  ): Promise<DocuResponseDto> {
    const docu = this.findOwnedOrThrow(id, userId);

    // 실제로 바뀌는 값만 모은다 (TypeORM save()가 하던 비교)
    const changes: Partial<NewDocument> = {};

    // 다른 챕터로 이동: 대상 챕터 검증 후 그 챕터의 맨 뒤로
    if (req.chapterId !== undefined && req.chapterId !== docu.chapterId) {
      await this.assertOwnedChapter(req.chapterId, userId);
      changes.chapterId = req.chapterId;
      changes.sortOrder = this.nextSortOrder(req.chapterId);
    }

    if (req.title !== undefined && req.title !== docu.title) {
      changes.title = req.title;
    }
    if (req.content !== undefined && req.content !== docu.content) {
      changes.content = req.content;
    }

    // 바뀐 게 없으면 UPDATE 하지 않음 → updatedAt도 그대로
    if (Object.keys(changes).length === 0) {
      return DocuResponseDto.from(docu);
    }

    const updated = this.db
      .update(documents)
      .set(changes) // updatedAt은 스키마의 $onUpdate가 채움
      .where(eq(documents.id, id))
      .returning()
      .get();

    return DocuResponseDto.from(updated);
  }
}
