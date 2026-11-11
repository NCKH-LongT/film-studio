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

@Module({ controllers: [StudioController, ProductionController, GenerationController, VideoController, TimelineController], providers: [Db, StudioService, ProductionService, GenerationService, VideoService, TimelineService, { provide: APP_GUARD, useClass: DeviceGuard }] })
export class AppModule {}
