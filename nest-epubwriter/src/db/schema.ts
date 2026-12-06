import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { relations, sql } from 'drizzle-orm';
import { datetime, datetimeMs } from 'db/columns';

const now = sql`(datetime('now'))`;

export const folders = sqliteTable(
  'folders',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    title: text({ length: 200 }).notNull(),
    kind: text({ enum: ['series', 'book', 'chapter'] }).notNull(),
    sortOrder: integer().default(0).notNull(),
    parentId: integer(),
    author: text({ length: 100 }),
    publisher: text({ length: 100 }),
    description: text(),
    language: text({ length: 10 }),
    userId: text({ length: 36 }).notNull(),
    createdAt: datetime().default(now).notNull(),
    updatedAt: datetime()
      .default(now)
      .notNull()
      .$onUpdate(() => new Date()),
    deletedAt: datetimeMs(), // 밀리초까지 (TypeORM이 저장해 온 형식)
    deletedGroupId: text({ length: 36 }),
  },
  (table) => [
    index('IDX_8156cc153c2f7fdd8083a81211').on(
      table.userId,
      table.parentId,
      table.sortOrder,
    ),
    index('IDX_ae134b61ff3b7e46ff58964a52').on(table.parentId, table.sortOrder),
    index('IDX_acc34d7b99d95888e0f92bc449').on(table.deletedGroupId),
    foreignKey({
      columns: [table.parentId],
      foreignColumns: [table.id],
      name: 'folders_parentId_folders_id_fk',
    }).onDelete('cascade'),
    check('folders_check_1', sql`"kind" IN ('series','book','chapter')`),
  ],
);

export const documents = sqliteTable(
  'documents',
  {
    id: integer().primaryKey({ autoIncrement: true }),
    title: text({ length: 200 }).notNull(),
    content: text(),
    sortOrder: integer().default(0).notNull(),
    chapterId: integer()
      .notNull()
      .references(() => folders.id, { onDelete: 'cascade' }),
    createdAt: datetime().default(now).notNull(),
    updatedAt: datetime()
      .default(now)
      .notNull()
      .$onUpdate(() => new Date()),
    deletedAt: datetimeMs(), // 밀리초까지 (TypeORM이 저장해 온 형식)
    deletedGroupId: text({ length: 36 }),
  },
  (table) => [
    index('IDX_32f45a74522c4859634292ecaf').on(
      table.chapterId,
      table.sortOrder,
    ),
    index('IDX_8b9e4b8e5cb9a311d5af3b2798').on(table.deletedGroupId),
  ],
);

// relations.ts 내용을 이름 바꿔서 합침
export const foldersRelations = relations(folders, ({ one, many }) => ({
  parent: one(folders, {
    fields: [folders.parentId],
    references: [folders.id],
    relationName: 'folder_tree',
  }),
  children: many(folders, { relationName: 'folder_tree' }),
  documents: many(documents),
}));

export const documentsRelations = relations(documents, ({ one }) => ({
  chapter: one(folders, {
    fields: [documents.chapterId],
    references: [folders.id],
  }),
}));

// 서비스에서 쓸 타입 (TypeORM 엔티티 클래스 대신)
export type Folder = typeof folders.$inferSelect;
export type NewFolder = typeof folders.$inferInsert;
export type Document = typeof documents.$inferSelect;
export type NewDocument = typeof documents.$inferInsert;
