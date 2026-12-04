import { Module } from '@nestjs/common';
import { EpubService } from './epub.service';
import { EpubController } from './epub.controller';

@Module({
  providers: [EpubService],
  exports: [EpubService],
  controllers: [EpubController],
})
export class EpubModule {}
