import { Controller, Get, Post } from '@nestjs/common';
import { BackupFileInfo, BackupService } from 'backup/backup.service';

@Controller('backups')
export class BackupController {
  constructor(private readonly backupService: BackupService) {}

  // 백업 목록 (최신순)
  @Get()
  list(): Promise<BackupFileInfo[]> {
    return this.backupService.list();
  }

  // 지금 바로 백업 (ORM 전환 직전 등)
  @Post()
  backupNow(): Promise<BackupFileInfo> {
    return this.backupService.backupNow('수동');
  }
}
