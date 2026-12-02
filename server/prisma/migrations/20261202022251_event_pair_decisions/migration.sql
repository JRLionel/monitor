-- CreateTable
CREATE TABLE "EventPairDecision" (
    "pairKey" TEXT NOT NULL PRIMARY KEY,
    "decision" TEXT NOT NULL,
    "confidence" REAL,
    "model" TEXT,
    "reason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "EventPairDecision_createdAt_idx" ON "EventPairDecision"("createdAt");
