import { DocuShape, SidebarDocuDto } from 'docu/dto/docu.response.dto';
import { FolderKind } from 'folder/folder.entity';

/**
 * DTO가 실제로 읽는 필드만 적은 "모양" 타입.
 * 마이그레이션 중에는 TypeORM 엔티티(Folder)와 Drizzle 행이 둘 다 들어오는데,
 * TypeScript는 모양만 맞으면 통과시키므로(구조적 타입) 둘 다 받을 수 있다.
 */
export interface FolderShape {
  id: number;
  title: string;
  kind: FolderKind | `${FolderKind}`; // enum 또는 'series' | 'book' | 'chapter'
  sortOrder: number;
  parentId: number | null;
  updatedAt: Date;
  children?: FolderShape[];
  documents?: DocuShape[];
}

function maxDate(dates: Date[]): Date {
  return new Date(Math.max(...dates.map((d) => d.getTime())));
}

// 1단 책 DTO
export class SidebarBookDto {
  id!: number;
  title!: string;
  kind!: FolderKind.BOOK;
  sortOrder!: number;
  parentId!: number | null;
  lastEditedAt!: Date;

  // 팩토리 메서드: Entity -> ResponseDto 변환
  static from(
    entity: FolderShape,
    lastEditedAt: Date = entity.updatedAt,
  ): SidebarBookDto {
    if (entity.kind !== FolderKind.BOOK) {
      throw new Error(
        `SidebarBookDto로 변환할 수 없는 Folder입니다. kind=${entity.kind}`,
      );
    }

    const dto = new SidebarBookDto();

    dto.id = entity.id;
    dto.title = entity.title;
    dto.kind = FolderKind.BOOK; // 위에서 BOOK인 것 확인함
    dto.sortOrder = entity.sortOrder;
    dto.parentId = entity.parentId;
    dto.lastEditedAt = lastEditedAt;

    return dto;
  }
}

// 1단 시리즈 Dto
export class SidebarSeriesDto {
  id!: number;
  title!: string;
  kind!: FolderKind.SERIES;
  sortOrder!: number;

  books!: SidebarBookDto[];

  lastEditedAt!: Date;

  static from(
    entity: FolderShape,
    lastEditedMap = new Map<number, Date>(),
  ): SidebarSeriesDto {
    if (entity.kind !== FolderKind.SERIES) {
      throw new Error(
        `SidebarSeriesDto로 변환할 수 없는 Folder입니다. kind=${entity.kind}`,
      );
    }

    const dto = new SidebarSeriesDto();

    dto.id = entity.id;
    dto.title = entity.title;
    dto.kind = FolderKind.SERIES; // 위에서 SERIES인 것 확인함
    dto.sortOrder = entity.sortOrder;

    dto.books =
      entity.children
        ?.filter((child) => child.kind === FolderKind.BOOK) // sortOrder 조건이 안 걸려 있거나 예상치 못한 자식 들어왔을 경우를 위한... 거름이래
        .map((child) =>
          SidebarBookDto.from(child, lastEditedMap.get(child.id)),
        ) ?? [];

    dto.lastEditedAt = maxDate([
      entity.updatedAt,
      ...dto.books.map((b) => b.lastEditedAt),
    ]);

    return dto;
  }
}

export type FirstSidebarItemDto = SidebarSeriesDto | SidebarBookDto;

// 첫번째 사이드바 from 분기 안하려고 만든 메서드
export function toFirstSidebarItemDto(
  entity: FolderShape,
  lastEditedMap = new Map<number, Date>(),
): FirstSidebarItemDto {
  switch (entity.kind) {
    case FolderKind.SERIES:
      return SidebarSeriesDto.from(entity, lastEditedMap);

    case FolderKind.BOOK:
      return SidebarBookDto.from(entity, lastEditedMap.get(entity.id));

    default:
      throw new Error(
        `1단 사이드바에서 지원하지 않는 Folder kind입니다: ${entity.kind}`,
      );
  }
}

// 2단 챕터 dto
export class SidebarChapterDto {
  id!: number;
  title!: string;
  kind!: FolderKind.CHAPTER;
  sortOrder!: number;
  parentId!: number;

  docs!: SidebarDocuDto[];

  // 팩토리 메서드: Entity -> ResponseDto 변환
  static from(entity: FolderShape): SidebarChapterDto {
    if (entity.kind !== FolderKind.CHAPTER) {
      throw new Error(
        `SidebarChapterDto로 변환할 수 없는 Folder입니다. kind=${entity.kind}`,
      );
    }

    if (entity.parentId === null) {
      throw new Error(
        `SidebarChapterDto로 변환할 수 없습니다. Chapter의 parentId가 null입니다.`,
      );
    }

    const dto = new SidebarChapterDto();

    dto.id = entity.id;
    dto.title = entity.title;
    dto.kind = FolderKind.CHAPTER; // 위에서 CHAPTER인 것 확인함
    dto.sortOrder = entity.sortOrder;
    dto.parentId = entity.parentId;

    dto.docs =
      entity.documents?.map((child) => SidebarDocuDto.from(child)) ?? [];

    return dto;
  }
}

// epub 메타데이터
export class EpubMetaResponseDto {
  author!: string | null;
  publisher!: string | null;
  description!: string | null;
  language!: string;
}
