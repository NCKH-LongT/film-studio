CREATE TABLE "WanVideoPreference" (
  "userId" TEXT NOT NULL,
  "model" TEXT NOT NULL DEFAULT 'wan2.7-i2v',
  "region" TEXT NOT NULL DEFAULT 'intl',
  "keySource" TEXT NOT NULL DEFAULT 'personal',
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WanVideoPreference_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "WanVideoPreference" ADD CONSTRAINT "WanVideoPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
