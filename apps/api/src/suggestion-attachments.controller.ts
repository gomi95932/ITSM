import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { SuggestionAttachmentsService } from './suggestion-attachments.service.js';
import { suggestionThumbnail } from './suggestion-thumbnail.js';

@Controller('admin/system-suggestions/:suggestionId/attachments')
export class SuggestionAttachmentsController {
  constructor(private readonly auth:AuthService,private readonly attachments:SuggestionAttachmentsService){}
  private identity(h:Record<string,string|undefined>,write=false){return this.auth.identity({devUser:h['x-dev-user'],cookie:h.cookie,csrf:h['x-csrf-token']},write);}
  private requestId(h:Record<string,string|undefined>){return h['x-request-id']?.slice(0,128)||randomUUID();}
  @Get() async list(@Headers() h:Record<string,string|undefined>,@Param('suggestionId') suggestionId:string){return this.attachments.list(await this.identity(h),suggestionId);}
  @Post('presign') async presign(@Headers() h:Record<string,string|undefined>,@Param('suggestionId') suggestionId:string,@Body() body:unknown){
    return this.attachments.presign(await this.identity(h,true),suggestionId,body,h['idempotency-key']??'',this.requestId(h));
  }
  @Put(':id/content') @HttpCode(200) async upload(@Headers() h:Record<string,string|undefined>,@Param('suggestionId') suggestionId:string,@Param('id') id:string,@Req() req:Request){
    return this.attachments.upload(await this.identity(h,true),suggestionId,id,req,this.requestId(h));
  }
  @Post(':id/download') @HttpCode(200) async grant(@Headers() h:Record<string,string|undefined>,@Param('suggestionId') suggestionId:string,@Param('id') id:string){
    return this.attachments.downloadGrant(await this.identity(h,true),suggestionId,id,this.requestId(h));
  }
  @Get(':id/content') async download(@Headers() h:Record<string,string|undefined>,@Param('suggestionId') suggestionId:string,@Param('id') id:string,@Res() res:Response){
    const result=await this.attachments.download(await this.identity(h),suggestionId,id,h,this.requestId(h));
    try {
    const preview=h['x-itsm-preview']==='thumbnail';
    const bytes=preview?await suggestionThumbnail(result.bytes,result.mime):result.bytes;
    if(res.destroyed){result.release();return;}
    res.setHeader('Content-Type',preview?'image/jpeg':result.mime);res.setHeader('Content-Length',bytes.length);
    res.setHeader('Content-Disposition',`attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(result.name).replace(/['()*]/g,c=>`%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`);
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
    res.setHeader('Cache-Control','private, no-store');res.once('close',result.release);res.end(bytes,result.release);
    } catch(error) {result.release();throw error;}
  }
}
