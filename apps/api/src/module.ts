import { Module } from '@nestjs/common';
import { StudioController } from './studio.controller';
import { StudioService } from './studio.service';
import { Db } from './db';
import { ProductionController } from './production.controller';
import { ProductionService } from './production.service';
import { ScriptTransferService } from './script-transfer.service';
import { DeviceGuard } from './device.guard';
import { APP_GUARD } from '@nestjs/core';
import { GenerationController } from './generation.controller';
import { GenerationService } from './generation.service';
import { VideoController } from './video.controller';
import { VideoService } from './video.service';
import { TimelineController } from './timeline.controller';
import { TimelineService } from './timeline.service';
import { AiStudioController } from './ai-studio.controller';
import { AiStudioService } from './ai-studio.service';
import { DriveImportService } from './drive-import.service';
import { ImagePromptCatalogService } from './image-prompt-catalog.service';
import { ImagePromptCatalogController } from './image-prompt-catalog.controller';
import { ProductionImportService } from './production-import.service';
import { ProductionImportController } from './production-import.controller';
import { ProductionVideoService } from './production-video.service';
import { ProductionVideoController } from './production-video.controller';
import { ProjectDeletionService } from './project-deletion.service';
import { JobMonitorController } from './job-monitor.controller';
import { JobMonitorService } from './job-monitor.service';
import { FirebaseStorageService } from './firebase-storage.service';
import { ProjectOverviewController } from './project-overview.controller';
import { ProjectOverviewService } from './project-overview.service';

@Module({ controllers: [StudioController, ProjectOverviewController, ProductionController, GenerationController, VideoController, TimelineController, AiStudioController, ImagePromptCatalogController, ProductionImportController, ProductionVideoController, JobMonitorController], providers: [Db, FirebaseStorageService, StudioService, ProjectOverviewService, ProjectDeletionService, DriveImportService, ImagePromptCatalogService, ProductionImportService, ProductionVideoService, ProductionService, ScriptTransferService, GenerationService, VideoService, TimelineService, AiStudioService, JobMonitorService, { provide: APP_GUARD, useClass: DeviceGuard }] })
export class AppModule {}
