import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { typeORMConfig } from 'configs/typeorm.config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DocuModule } from './docu/docu.module';
import { FolderService } from './folder/folder.service';
import { FolderModule } from './folder/folder.module';
import { ScheduleModule } from '@nestjs/schedule';
import { DocuCleanupService } from './docu/docu-cleanup.service';
import { EpubModule } from './epub/epub.module';
import { TrashModule } from './trash/trash.module';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { ConfigModule } from '@nestjs/config';
import { BackupModule } from 'backup/backup.module';
import { DrizzleModule } from 'db/drizzle.module';

@Module({
  imports: [
    // 가장 먼저 환경 변수를 읽어오도록 설정
    ConfigModule.forRoot({
      isGlobal: true, // 전역으로 설정하여 다른 모듈에서도 process.env 사용 가능
    }),
    // 배포 환경에서만 등록: 개발 중엔 Vite가 프론트를 담당
    ...(process.env.NODE_ENV === 'production'
      ? [
          ServeStaticModule.forRoot({
            rootPath:
              process.env.CLIENT_DIST ??
              join(__dirname, '..', '..', 'front-epubwriter', 'dist'),
            exclude: ['/api/(.*)', '/api-docs(.*)'],
          }),
        ]
      : []),
    ScheduleModule.forRoot(), // 스케줄러 모듈 등록
    TypeOrmModule.forRoot(typeORMConfig), // 서비스 교체가 끝나면 제거
    DrizzleModule,
    DocuModule,
    FolderModule,
    EpubModule,
    TrashModule,
    BackupModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
