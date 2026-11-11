/*
  Warnings:

  - Added the required column `actorUserId` to the `ImportDevice` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "ImportDevice" ADD COLUMN     "actorUserId" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "BridgePairCode" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "BridgePairCode_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BridgePairCode_codeHash_key" ON "BridgePairCode"("codeHash");

-- AddForeignKey
ALTER TABLE "BridgePairCode" ADD CONSTRAINT "BridgePairCode_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
