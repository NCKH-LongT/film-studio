import { Body, Controller, Delete, Get, Headers, Inject, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { StudioService } from './studio.service';
import { TimelineService } from './timeline.service';

@Controller()
export class TimelineController {
  constructor(@Inject(StudioService) private studio:StudioService,@Inject(TimelineService) private timeline:TimelineService){}
  private user(a:string){return this.studio.actor(a).sub;}
  @Get('projects/:id/approved-takes') takes(@Headers('authorization') a:string,@Param('id') id:string){return this.timeline.takes(this.user(a),id);}
  @Post('projects/:id/timeline/audio-subtitles') transcribeAudio(@Headers('authorization') a:string,@Param('id') id:string,@Body() b:any){return this.timeline.transcribeAudio(this.user(a),id,b);}
  @Get('projects/:id/timeline/audio-subtitles/:jobId') transcription(@Headers('authorization') a:string,@Param('id') id:string,@Param('jobId') jobId:string){return this.timeline.transcription(this.user(a),id,jobId);}
  @Get('projects/:id/take-versions') takeVersions(@Headers('authorization') a:string,@Param('id') id:string){return this.timeline.takeVersions(this.user(a),id);}
  @Get('projects/:id/timeline/versions') versions(@Headers('authorization') a:string,@Param('id') id:string){return this.timeline.versions(this.user(a),id);}
  @Delete('projects/:id/timeline/versions/:versionId') deleteVersion(@Headers('authorization') a:string,@Param('id') id:string,@Param('versionId') versionId:string){return this.timeline.deleteVersion(this.user(a),id,versionId);}
  @Get('projects/:id/timeline') get(@Headers('authorization') a:string,@Param('id') id:string){return this.timeline.get(this.user(a),id);}
  @Post('projects/:id/timeline/music') @UseInterceptors(FileInterceptor('file',{limits:{fileSize:30*1048576}})) music(@Headers('authorization') a:string,@Param('id') id:string,@UploadedFile() file:Express.Multer.File){return this.timeline.uploadMusic(this.user(a),id,file);}
  @Get('projects/:id/timeline/music') async musicMedia(@Headers('authorization') a:string,@Headers('range') range:string|undefined,@Param('id') id:string,@Query('key') key:string,@Res() res:Response){const o=await this.timeline.musicMedia(this.user(a),id,key,range);res.status(o.ContentRange?206:200);res.setHeader('Content-Type',o.ContentType||'audio/mpeg');res.setHeader('Cache-Control','private, no-store');res.setHeader('Accept-Ranges','bytes');if(o.ContentRange)res.setHeader('Content-Range',o.ContentRange);if(o.ContentLength)res.setHeader('Content-Length',o.ContentLength);(o.Body as Readable).pipe(res);}
  @Put('projects/:id/timeline') save(@Headers('authorization') a:string,@Param('id') id:string,@Body() b:any){return this.timeline.save(this.user(a),id,b);}
  @Post('projects/:id/renders') render(@Headers('authorization') a:string,@Param('id') id:string,@Body() b:any){return this.timeline.render(this.user(a),id,b);}
  @Get('projects/:id/renders') renders(@Headers('authorization') a:string,@Param('id') id:string){return this.timeline.renders(this.user(a),id);}
  @Delete('projects/:id/renders/:renderId') deleteRender(@Headers('authorization') a:string,@Param('id') id:string,@Param('renderId') renderId:string){return this.timeline.deleteRender(this.user(a),id,renderId);}
  @Get('renders/:id/media') async media(@Headers('authorization') a:string,@Headers('range') range:string|undefined,@Param('id') id:string,@Res() res:Response){const o=await this.timeline.media(this.user(a),id,range);res.status(o.ContentRange?206:200);res.setHeader('Content-Type','video/mp4');res.setHeader('Cache-Control','private, no-store');res.setHeader('Accept-Ranges','bytes');if(o.ContentRange)res.setHeader('Content-Range',o.ContentRange);if(o.ContentLength)res.setHeader('Content-Length',o.ContentLength);(o.Body as Readable).pipe(res);}
  @Get('renders/:id/subtitles') async subtitles(@Headers('authorization') a:string,@Param('id') id:string,@Res() res:Response){const o=await this.timeline.subtitles(this.user(a),id);res.setHeader('Content-Type','text/plain; charset=utf-8');res.setHeader('Cache-Control','private, no-store');(o.Body as Readable).pipe(res);}
}
