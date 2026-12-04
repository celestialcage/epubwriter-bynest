import { Injectable, Logger } from '@nestjs/common';

/**
 * 휴지통 자동 정리 (미구현)
 *
 * 예전 버전은 "deletedAt이 30일 지난 문서"를 하나씩 지웠는데,
 * 지금 휴지통은 deletedGroupId 그룹 단위로 복원/영구삭제하는 구조라 그대로 쓰면
 * 그룹 일부만 지워지는 문제가 생긴다.
 * → 머지 후 그룹 단위 정책으로 새로 구현 (TODO.md "미구현 기능 > 휴지통 자동 정리")
 */
@Injectable()
export class DocuCleanupService {
  private readonly logger = new Logger(DocuCleanupService.name);


}
