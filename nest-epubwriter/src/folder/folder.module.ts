import { Module } from '@nestjs/common';
import { FolderService } from 'folder/folder.service';
import { TrashModule } from 'trash/trash.module';
import { FolderController } from './folder.controller';

@Module({
  imports: [TrashModule],
  controllers: [FolderController],
  providers: [FolderService],
  exports: [FolderService], // 다른 모듈에서 쓸 수 있게 export
})
export class FolderModule {}
