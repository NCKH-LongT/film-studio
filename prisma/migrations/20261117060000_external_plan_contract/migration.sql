CREATE TABLE "ExternalPlanLink" (
    "projectId" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "sourcePlanId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExternalPlanLink_pkey" PRIMARY KEY ("projectId")
);
CREATE UNIQUE INDEX "ExternalPlanLink_ownerUserId_sourcePlanId_key" ON "ExternalPlanLink"("ownerUserId", "sourcePlanId");
ALTER TABLE "ExternalPlanLink" ADD CONSTRAINT "ExternalPlanLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ExternalPlanReceipt" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "sourceRevision" INTEGER,
    "content" TEXT,
    "response" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ExternalPlanReceipt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ExternalPlanReceipt_projectId_idempotencyKey_key" ON "ExternalPlanReceipt"("projectId", "idempotencyKey");
CREATE INDEX "ExternalPlanReceipt_projectId_operation_createdAt_idx" ON "ExternalPlanReceipt"("projectId", "operation", "createdAt");
ALTER TABLE "ExternalPlanReceipt" ADD CONSTRAINT "ExternalPlanReceipt_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
