import { Body, Controller, Delete, Get, Headers, Inject, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { StudioService } from './studio.service';
import { VideoService } from './video.service';

@Controller()
export class VideoController {
  constructor(@Inject(StudioService) private studio: StudioService,@Inject(VideoService) private video: VideoService){}
  private user(a:string){return this.studio.actor(a).sub;}
  @Post('shots/:id/video-generations') generate(@Headers('authorization') a:string,@Param('id') id:string,@Body() b:any){return this.video.generate(this.user(a),id,b);}
  @Post('video-generations/:id/resume') resume(@Headers('authorization') a:string,@Param('id') id:string){return this.video.resume(this.user(a),id);}
  @Get('shots/:id/takes') takes(@Headers('authorization') a:string,@Param('id') id:string){return this.video.takes(this.user(a),id);}
  @Get('takes/:id/media') async media(@Headers('authorization') a:string,@Param('id') id:string,@Res() res:Response){const o=await this.video.takeMedia(this.user(a),id);res.setHeader('Content-Type','video/mp4');res.setHeader('Cache-Control','private, no-store');(o.Body as Readable).pipe(res);}
  @Post('takes/:id/review') review(@Headers('authorization') a:string,@Param('id') id:string,@Body() b:{action:'approve'|'reject'}){return this.video.review(this.user(a),id,b.action);}
  @Delete('takes/:id') deleteRejected(@Headers('authorization') a:string,@Param('id') id:string){return this.video.deleteRejected(this.user(a),id);}
}
