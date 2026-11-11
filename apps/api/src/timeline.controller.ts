import { Body, Controller, Get, Headers, Inject, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { StudioService } from './studio.service';
import { TimelineService } from './timeline.service';

@Controller()
export class TimelineController {
  constructor(@Inject(StudioService) private studio:StudioService,@Inject(TimelineService) private timeline:TimelineService){}
  private user(a:string){return this.studio.actor(a).sub;}
  @Get('projects/:id/approved-takes') takes(@Headers('authorization') a:string,@Param('id') id:string){return this.timeline.takes(this.user(a),id);}
  @Get('projects/:id/timeline') get(@Headers('authorization') a:string,@Param('id') id:string){return this.timeline.get(this.user(a),id);}
  @Put('projects/:id/timeline') save(@Headers('authorization') a:string,@Param('id') id:string,@Body() b:any){return this.timeline.save(this.user(a),id,b);}
  @Post('projects/:id/renders') render(@Headers('authorization') a:string,@Param('id') id:string,@Body() b:any){return this.timeline.render(this.user(a),id,b);}
  @Get('projects/:id/renders') renders(@Headers('authorization') a:string,@Param('id') id:string){return this.timeline.renders(this.user(a),id);}
  @Get('renders/:id/media') async media(@Headers('authorization') a:string,@Param('id') id:string,@Res() res:Response){const o=await this.timeline.media(this.user(a),id);res.setHeader('Content-Type','video/mp4');res.setHeader('Cache-Control','private, no-store');(o.Body as Readable).pipe(res);}
  @Get('renders/:id/subtitles') async subtitles(@Headers('authorization') a:string,@Param('id') id:string,@Res() res:Response){const o=await this.timeline.subtitles(this.user(a),id);res.setHeader('Content-Type','text/plain; charset=utf-8');res.setHeader('Cache-Control','private, no-store');(o.Body as Readable).pipe(res);}
}
