import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import Database from 'better-sqlite3';
import { isTestEnv, resolveDbPath } from 'configs/db-path';
import { existsSync } from 'fs';
import { mkdir, readdir, rename, rm, stat } from 'fs/promises';
import { dirname, join } from 'path';

export interface BackupFileInfo {
  file: string;
  bytes: number;
  createdAt: Date;
}

// epubwriter-20261202-134500.sqlite
const FILE_PATTERN = /^epubwriter-\d{8}-\d{6}\.sqlite$/;

/**
 * SQLite 자동 백업.
 *
 * - ORM(TypeORM/Drizzle)을 거치지 않고 better-sqlite3 연결을 따로 열어 백업한다.
 *   → ORM을 바꿔도 이 파일은 손댈 필요 없음
 * - better-sqlite3의 backup()은 SQLite 온라인 백업 API라서 서버가 켜져 있어도,
 *   WAL 파일에만 있는 최근 내용까지 포함해 일관된 복사본을 만든다.
 * - 서버 시작 시 + 매시간 확인해서, 마지막 백업이 BACKUP_INTERVAL_HOURS(기본 24)보다
 *   오래됐으면 백업한다. (맥이 새벽에 잠자고 있어도 깨어난 뒤 따라잡도록)
 * - 최근 BACKUP_KEEP(기본 14)개만 남기고 오래된 것은 지운다.
 */
@Injectable()
export class BackupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BackupService.name);

  private readonly dbPath = resolveDbPath();
  private readonly backupDir =
    process.env.BACKUP_DIR ?? join(dirname(this.dbPath), 'backups');
  private readonly keep = Number(process.env.BACKUP_KEEP ?? 14);
  private readonly intervalMs =
    Number(process.env.BACKUP_INTERVAL_HOURS ?? 24) * 60 * 60 * 1000;

  private readonly enabled = !isTestEnv && this.dbPath !== ':memory:';
  private running = false;

  onApplicationBootstrap() {
    if (!this.enabled) return;
    this.logger.log(
      `자동 백업 사용: ${this.backupDir} (최근 ${this.keep}개 보관)`,
    );
    // 서버 시작을 막지 않도록 기다리지 않고 실행
    void this.backupIfDue('서버 시작');
  }

  @Cron(CronExpression.EVERY_HOUR)
  async handleHourly() {
    if (!this.enabled) return;
    await this.backupIfDue('정기 확인');
  }

  /** 마지막 백업이 오래됐을 때만 백업 */
  async backupIfDue(reason: string): Promise<void> {
    try {
      const [latest] = await this.list();
      const age = latest ? Date.now() - latest.createdAt.getTime() : Infinity;
      if (age < this.intervalMs) return;
      await this.backupNow(reason);
    } catch (e) {
      // 백업 실패가 서버를 죽이면 안 되니까 로그만 남김
      this.logger.error(`자동 백업 실패 (${reason})`, (e as Error).stack);
    }
  }

  /** 지금 바로 백업 (수동 API에서도 사용) */
  async backupNow(reason = '수동'): Promise<BackupFileInfo> {
    if (!this.enabled) {
      throw new ServiceUnavailableException(
        '테스트 환경에서는 백업하지 않습니다.',
      );
    }
    if (this.running) {
      throw new ServiceUnavailableException('이미 백업이 진행 중입니다.');
    }
    if (!existsSync(this.dbPath)) {
      throw new ServiceUnavailableException(
        `DB 파일이 없습니다: ${this.dbPath}`,
      );
    }

    this.running = true;
    const file = `epubwriter-${timestamp(new Date())}.sqlite`;
    const finalPath = join(this.backupDir, file);
    const tmpPath = `${finalPath}.tmp`;

    try {
      await mkdir(this.backupDir, { recursive: true });

      // 1) 운영 DB를 읽기 전용으로 따로 열어 온라인 백업
      const source = new Database(this.dbPath, {
        readonly: true,
        fileMustExist: true,
      });
      try {
        await source.backup(tmpPath);
      } finally {
        source.close();
      }

      // 2) 백업 파일을 단독 파일로 만들고(-wal 없이 열리게) 무결성 확인
      const copy = new Database(tmpPath);
      try {
        copy.pragma('journal_mode = DELETE');
        const check = copy.pragma('quick_check', { simple: true });
        if (check !== 'ok') {
          throw new Error(`백업 무결성 검사 실패: ${String(check)}`);
        }
      } finally {
        copy.close();
      }

      // 3) 검사 통과한 것만 최종 이름으로 (중간에 실패하면 .tmp만 남고 지워짐)
      await rename(tmpPath, finalPath);
      const { size } = await stat(finalPath);
      this.logger.log(
        `백업 완료 (${reason}): ${file} (${(size / 1024).toFixed(0)} KB)`,
      );

      await this.prune();
      return { file, bytes: size, createdAt: new Date() };
    } catch (e) {
      await rm(tmpPath, { force: true });
      throw e;
    } finally {
      this.running = false;
    }
  }

  /** 백업 목록 (최신순) */
  async list(): Promise<BackupFileInfo[]> {
    if (!existsSync(this.backupDir)) return [];
    const files = (await readdir(this.backupDir)).filter((f) =>
      FILE_PATTERN.test(f),
    );
    const infos = await Promise.all(
      files.map(async (file) => {
        const s = await stat(join(this.backupDir, file));
        return { file, bytes: s.size, createdAt: s.mtime };
      }),
    );
    // 파일명이 시각 순이라 이름 역순 = 최신순
    return infos.sort((a, b) => b.file.localeCompare(a.file));
  }

  private async prune(): Promise<void> {
    const old = (await this.list()).slice(this.keep);
    for (const { file } of old) {
      await rm(join(this.backupDir, file), { force: true });
      this.logger.log(`오래된 백업 삭제: ${file}`);
    }
  }
}

/** 로컬 시각 기준 20261202-134500 */
function timestamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-` +
    `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  );
}
