CREATE TABLE "SharedLibraryItem" (
  "id" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "kind" "AssetType" NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "sourceFingerprint" TEXT NOT NULL,
  "files" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SharedLibraryItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SharedLibraryItem_ownerUserId_sourceFingerprint_key" ON "SharedLibraryItem"("ownerUserId", "sourceFingerprint");
CREATE INDEX "SharedLibraryItem_kind_name_idx" ON "SharedLibraryItem"("kind", "name");
ALTER TABLE "SharedLibraryItem" ADD CONSTRAINT "SharedLibraryItem_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
