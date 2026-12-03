import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { kycIdentitySchema, kycSubmitSchema } from '@exchange/contracts';
import { CurrentUser, type AuthUser } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { KycService, MAX_DOCUMENT_BYTES } from './kyc.service';

const DOC_KINDS = ['DOCUMENT_FRONT', 'DOCUMENT_BACK', 'SELFIE'] as const;
type DocKind = (typeof DOC_KINDS)[number];

/** What multer hands back, without pulling in @types/multer for one shape. */
interface UploadedImage {
  buffer: Buffer;
  originalname: string;
  size: number;
  mimetype: string;
}

@Controller('kyc')
export class KycController {
  constructor(private readonly kyc: KycService) {}

  @Get()
  status(@CurrentUser() user: AuthUser) {
    return this.kyc.status(user.id);
  }

  @Post()
  submit(
    @CurrentUser() user: AuthUser,
    @Body(zod(kycIdentitySchema)) body: Record<string, string>,
  ) {
    return this.kyc.submit(user.id, body as never);
  }

  /**
   * Upload one identity document.
   *
   * Multipart rather than JSON: base64 inflates a 12 MB photo to 16 MB and
   * forces the whole thing through a JSON parser. The file is kept in memory
   * because it goes straight into Postgres -- writing it to the container's
   * disk first would leave identity documents in the image layer.
   *
   * The multer limit is a cheap first gate that rejects an oversized body
   * before it is fully buffered; the service checks the real length again.
   */
  @Post(':applicationId/documents')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 },
    }),
  )
  upload(
    @CurrentUser() user: AuthUser,
    @Param('applicationId') applicationId: string,
    @Body('kind') kind: string,
    @UploadedFile() file: UploadedImage | undefined,
  ) {
    if (!DOC_KINDS.includes(kind as DocKind)) {
      throw new BadRequestException({ code: 'BAD_DOCUMENT_KIND' });
    }
    if (!file) throw new BadRequestException({ code: 'FILE_MISSING' });
    return this.kyc.attachDocument(user.id, applicationId, kind as DocKind, file);
  }

  /**
   * An applicant's own uploaded image, so the review screen can show what was
   * sent rather than only a filename.
   */
  @Get('documents/:id')
  async document(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const doc = await this.kyc.document(user.id, id);
    res.setHeader('Content-Type', doc.contentType);
    // The type came from the file's own magic bytes, and `nosniff` stops the
    // browser second-guessing it and rendering an upload as markup.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.send(doc.bytes);
  }

  @Post('submit')
  finish(@CurrentUser() user: AuthUser, @Body(zod(kycSubmitSchema)) body: { applicationId: string }) {
    return this.kyc.finish(user.id, body.applicationId);
  }
}
