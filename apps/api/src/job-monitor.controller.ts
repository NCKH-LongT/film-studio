import { Controller, Get, Headers, Inject, Param } from '@nestjs/common';
import { JobKind } from '@film/job-telemetry';
import { StudioService } from './studio.service';
import { JobMonitorService } from './job-monitor.service';

@Controller('projects/:id/monitor/jobs')
export class JobMonitorController {
  constructor(@Inject(StudioService) private studio: StudioService, @Inject(JobMonitorService) private monitor: JobMonitorService) {}
  @Get() list(@Headers('authorization') authorization: string, @Param('id') id: string) { return this.monitor.list(this.studio.actor(authorization).sub, id); }
  @Get(':kind/:jobId') detail(@Headers('authorization') authorization: string, @Param('id') id: string, @Param('kind') kind: JobKind, @Param('jobId') jobId: string) { return this.monitor.detail(this.studio.actor(authorization).sub, id, kind, jobId); }
}
