CREATE TABLE "ProductionSource" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "scriptSha" TEXT NOT NULL,
    "catalogSha" TEXT NOT NULL,
    "scriptText" TEXT NOT NULL,
    "catalogText" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductionSource_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ReferenceDesign" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AssetType" NOT NULL,
    "prompt" TEXT NOT NULL,
    "aspectRatio" TEXT NOT NULL,
    CONSTRAINT "ReferenceDesign_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "SceneReference" (
    "id" TEXT NOT NULL,
    "sceneId" TEXT NOT NULL,
    "designId" TEXT NOT NULL,
    "variant" TEXT NOT NULL DEFAULT 'default',
    "fileName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    CONSTRAINT "SceneReference_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ProductionSource_projectId_scriptSha_catalogSha_key" ON "ProductionSource"("projectId","scriptSha","catalogSha");
CREATE UNIQUE INDEX "ReferenceDesign_projectId_code_key" ON "ReferenceDesign"("projectId","code");
CREATE UNIQUE INDEX "SceneReference_sceneId_designId_variant_role_key" ON "SceneReference"("sceneId","designId","variant","role");
ALTER TABLE "ProductionSource" ADD CONSTRAINT "ProductionSource_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReferenceDesign" ADD CONSTRAINT "ReferenceDesign_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ReferenceDesign" ADD CONSTRAINT "ReferenceDesign_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "ProductionSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SceneReference" ADD CONSTRAINT "SceneReference_sceneId_fkey" FOREIGN KEY ("sceneId") REFERENCES "Scene"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SceneReference" ADD CONSTRAINT "SceneReference_designId_fkey" FOREIGN KEY ("designId") REFERENCES "ReferenceDesign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
