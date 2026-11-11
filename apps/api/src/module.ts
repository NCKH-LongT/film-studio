import { Module } from '@nestjs/common';
import { StudioController } from './studio.controller';
import { StudioService } from './studio.service';
import { Db } from './db';
import { ProductionController } from './production.controller';
import { ProductionService } from './production.service';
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

@Module({ controllers: [StudioController, ProductionController, GenerationController, VideoController, TimelineController, AiStudioController], providers: [Db, StudioService, DriveImportService, ProductionService, GenerationService, VideoService, TimelineService, AiStudioService, { provide: APP_GUARD, useClass: DeviceGuard }] })
export class AppModule {}
