-- CreateTable
CREATE TABLE "Source" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'rss',
    "config" TEXT NOT NULL DEFAULT '{}',
    "tier" TEXT NOT NULL DEFAULT 'T2',
    "participationMode" TEXT NOT NULL DEFAULT 'editorial',
    "acquisition" TEXT NOT NULL DEFAULT 'feed',
    "intervalMinutes" INTEGER NOT NULL DEFAULT 60,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "cursor" TEXT,
    "lastFetchAt" DATETIME,
    "lastOkAt" DATETIME,
    "failCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "nextFetchAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SourceItem" (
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

-- CreateTable
CREATE TABLE "SourceEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "digest" TEXT,
    "heat" REAL NOT NULL DEFAULT 0,
    "sourceCount" INTEGER NOT NULL DEFAULT 0,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "firstSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "DailyReport" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "date" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "trigger" TEXT NOT NULL DEFAULT 'schedule',
    "title" TEXT,
    "overview" TEXT,
    "sectionsJson" TEXT,
    "itemCount" INTEGER NOT NULL DEFAULT 0,
    "model" TEXT,
    "generatedBy" TEXT,
    "error" TEXT,
    "sentAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME
);

-- CreateIndex
CREATE UNIQUE INDEX "Source_slug_key" ON "Source"("slug");

-- CreateIndex
CREATE INDEX "Source_enabled_nextFetchAt_idx" ON "Source"("enabled", "nextFetchAt");

-- CreateIndex
CREATE UNIQUE INDEX "SourceItem_identityKey_key" ON "SourceItem"("identityKey");

-- CreateIndex
CREATE INDEX "SourceItem_status_idx" ON "SourceItem"("status");

-- CreateIndex
CREATE INDEX "SourceItem_publishedAt_idx" ON "SourceItem"("publishedAt");

-- CreateIndex
CREATE INDEX "SourceItem_isSelected_publishedAt_idx" ON "SourceItem"("isSelected", "publishedAt");

-- CreateIndex
CREATE INDEX "SourceItem_eventId_idx" ON "SourceItem"("eventId");

-- CreateIndex
CREATE INDEX "SourceItem_sourceId_createdAt_idx" ON "SourceItem"("sourceId", "createdAt");

-- CreateIndex
CREATE INDEX "SourceEvent_heat_idx" ON "SourceEvent"("heat");

-- CreateIndex
CREATE INDEX "SourceEvent_lastSeenAt_idx" ON "SourceEvent"("lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "DailyReport_date_key" ON "DailyReport"("date");

-- CreateIndex
CREATE INDEX "DailyReport_createdAt_idx" ON "DailyReport"("createdAt");

-- CreateIndex
CREATE INDEX "DailyReport_status_idx" ON "DailyReport"("status");
