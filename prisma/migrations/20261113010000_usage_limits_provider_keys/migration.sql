ALTER TABLE "Project" ADD COLUMN "createdByUserId" TEXT;
ALTER TABLE "Project" ADD COLUMN "firebaseBucket" TEXT;
ALTER TABLE "Project" ADD COLUMN "firebaseKeyOwnerUserId" TEXT;
ALTER TABLE "GenerationJob" ADD COLUMN "actorUserId" TEXT;
UPDATE "Project" p SET "createdByUserId" = (SELECT m."userId" FROM "WorkspaceMember" m WHERE m."workspaceId" = p."workspaceId" AND m."role" = 'OWNER' ORDER BY m."userId" LIMIT 1) WHERE p."createdByUserId" IS NULL;

CREATE TABLE "UserQuota" (
  "userId" TEXT NOT NULL,
  "maxProjects" INTEGER,
  "maxProjectBytes" BIGINT,
  "maxTokenCalls" INTEGER,
  "maxVideoSeconds" INTEGER,
  "usedTokenCalls" INTEGER NOT NULL DEFAULT 0,
  "usedVideoSeconds" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "UserQuota_pkey" PRIMARY KEY ("userId")
);
CREATE TABLE "UserProviderKey" (
  "userId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "encryptedValue" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UserProviderKey_pkey" PRIMARY KEY ("userId","provider")
);
CREATE TABLE "ProjectStatsSnapshot" (
  "projectId" TEXT NOT NULL,
  "data" JSONB NOT NULL,
  "storageBytes" BIGINT NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectStatsSnapshot_pkey" PRIMARY KEY ("projectId")
);
CREATE TABLE "SystemResourceScan" (
  "id" TEXT NOT NULL,
  "data" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SystemResourceScan_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "UserQuota" ADD CONSTRAINT "UserQuota_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserProviderKey" ADD CONSTRAINT "UserProviderKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProjectStatsSnapshot" ADD CONSTRAINT "ProjectStatsSnapshot_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "Project_createdByUserId_idx" ON "Project"("createdByUserId");
CREATE INDEX "GenerationJob_actorUserId_idx" ON "GenerationJob"("actorUserId");
