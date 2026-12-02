-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SourceItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT NOT NULL,
    "identityKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "summary" TEXT,
    "content" TEXT,
    "author" TEXT,
    "publishedAt" DATETIME,
    "publicationTime" TEXT,
    "backfill" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "isReal" BOOLEAN,
    "relevance" INTEGER,
    "score" INTEGER,
    "importance" TEXT,
    "titleZh" TEXT,
    "summaryZh" TEXT,
    "reason" TEXT,
    "category" TEXT,
    "tagsJson" TEXT,
    "isSelected" BOOLEAN NOT NULL DEFAULT false,
    "analyzedAt" DATETIME,
    "promptHash" TEXT,
    "eventId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SourceItem_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SourceItem_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "SourceEvent" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_SourceItem" ("analyzedAt", "author", "category", "content", "createdAt", "eventId", "id", "identityKey", "importance", "isReal", "isSelected", "promptHash", "publicationTime", "publishedAt", "reason", "relevance", "score", "sourceId", "status", "summary", "summaryZh", "tagsJson", "title", "titleZh", "updatedAt", "url") SELECT "analyzedAt", "author", "category", "content", "createdAt", "eventId", "id", "identityKey", "importance", "isReal", "isSelected", "promptHash", "publicationTime", "publishedAt", "reason", "relevance", "score", "sourceId", "status", "summary", "summaryZh", "tagsJson", "title", "titleZh", "updatedAt", "url" FROM "SourceItem";
DROP TABLE "SourceItem";
ALTER TABLE "new_SourceItem" RENAME TO "SourceItem";
CREATE UNIQUE INDEX "SourceItem_identityKey_key" ON "SourceItem"("identityKey");
CREATE INDEX "SourceItem_status_idx" ON "SourceItem"("status");
CREATE INDEX "SourceItem_publishedAt_idx" ON "SourceItem"("publishedAt");
CREATE INDEX "SourceItem_isSelected_publishedAt_idx" ON "SourceItem"("isSelected", "publishedAt");
CREATE INDEX "SourceItem_eventId_idx" ON "SourceItem"("eventId");
CREATE INDEX "SourceItem_sourceId_createdAt_idx" ON "SourceItem"("sourceId", "createdAt");
CREATE INDEX "SourceItem_backfill_publishedAt_idx" ON "SourceItem"("backfill", "publishedAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- 已有存量：发现时（created_at）已发布超过 48 小时的条目视为旧文，
-- 不再进入精选/热点/日报，也不再消耗 AI 判定（对应 AIHOT 的「旧文不刷屏」规则）。
UPDATE "SourceItem"
SET "backfill" = 1
WHERE "publishedAt" IS NOT NULL
  AND ("createdAt" - "publishedAt") > 172800000;
