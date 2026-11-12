CREATE TYPE "SystemRole" AS ENUM ('ADMIN', 'USER');
ALTER TABLE "User" ADD COLUMN "role" "SystemRole" NOT NULL DEFAULT 'USER';
UPDATE "User" SET "role" = 'ADMIN' WHERE LOWER("email") = 'truonglongkt2021@gmail.com';
