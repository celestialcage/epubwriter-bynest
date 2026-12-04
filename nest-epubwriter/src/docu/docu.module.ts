import { Module } from '@nestjs/common';
import { DocuCleanupService } from 'docu/docu-cleanup.service';
import { FolderModule } from 'folder/folder.module';
import { TrashModule } from 'trash/trash.module';
import { DocuController } from './docu.controller';
import { DocuService } from './docu.service';

@Module({
  imports: [FolderModule, TrashModule],
  controllers: [DocuController],
  providers: [DocuService, DocuCleanupService],
})
export class DocuModule {}
