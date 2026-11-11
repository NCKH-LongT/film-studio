-- CreateTable
CREATE TABLE "FrameDependency" (
    "id" TEXT NOT NULL,
    "fromShotId" TEXT NOT NULL,
    "toShotId" TEXT NOT NULL,
    "sourceRole" TEXT NOT NULL,
    "targetRole" TEXT NOT NULL,

    CONSTRAINT "FrameDependency_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FrameDependency_fromShotId_toShotId_sourceRole_targetRole_key" ON "FrameDependency"("fromShotId", "toShotId", "sourceRole", "targetRole");

-- AddForeignKey
ALTER TABLE "FrameDependency" ADD CONSTRAINT "FrameDependency_fromShotId_fkey" FOREIGN KEY ("fromShotId") REFERENCES "Shot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FrameDependency" ADD CONSTRAINT "FrameDependency_toShotId_fkey" FOREIGN KEY ("toShotId") REFERENCES "Shot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
