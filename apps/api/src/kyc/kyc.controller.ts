import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { kycIdentitySchema, kycSubmitSchema, kycUploadSchema } from '@exchange/contracts';
import { CurrentUser, type AuthUser } from '../common/auth.guard';
import { zod } from '../common/zod.pipe';
import { KycService } from './kyc.service';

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

  @Post(':applicationId/documents')
  upload(
    @CurrentUser() user: AuthUser,
    @Param('applicationId') applicationId: string,
    @Body(zod(kycUploadSchema)) body: { kind: 'DOCUMENT_FRONT' | 'DOCUMENT_BACK' | 'SELFIE'; contentType: string; sizeBytes: number; fileName: string },
  ) {
    return this.kyc.attachDocument(user.id, applicationId, body);
  }

  @Post('submit')
  finish(@CurrentUser() user: AuthUser, @Body(zod(kycSubmitSchema)) body: { applicationId: string }) {
    return this.kyc.finish(user.id, body.applicationId);
  }
}
