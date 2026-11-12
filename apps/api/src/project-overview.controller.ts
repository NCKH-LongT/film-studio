import { Controller, Get, Headers, Inject, Param } from "@nestjs/common";
import { StudioService } from "./studio.service";
import { ProjectOverviewService } from "./project-overview.service";

@Controller()
export class ProjectOverviewController {
  constructor(
    @Inject(StudioService) private studio: StudioService,
    @Inject(ProjectOverviewService) private overview: ProjectOverviewService,
  ) {}
  @Get("projects/:id/overview") get(
    @Headers("authorization") authorization: string,
    @Param("id") id: string,
  ) {
    return this.overview.get(this.studio.actor(authorization).sub, id);
  }
}
