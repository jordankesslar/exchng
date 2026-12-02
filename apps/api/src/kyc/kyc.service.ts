import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { MailerService } from '../auth/mailer.service';
import { EventsService } from '../common/events.service';

interface IdentityInput {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  country: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  postalCode: string;
  documentType: 'PASSPORT' | 'NATIONAL_ID' | 'DRIVERS_LICENSE';
  documentNumber: string;
}

/**
 * KYC pipeline with manual review.
 *
 * Documents are stored by key (S3 presigned in production); review is fully
 * manual and works with no external provider. Rejections always carry a reason
 * so the user can resubmit.
 */
@Injectable()
export class KycService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
    private readonly events: EventsService,
  ) {}

  async status(userId: string) {
    const application = await this.prisma.kycApplication.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: { documents: true },
    });
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { kycStatus: true, kycTier: true } });
    return { kycStatus: user?.kycStatus ?? 'NOT_STARTED', kycTier: user?.kycTier ?? 0, application };
  }

  async submit(userId: string, input: IdentityInput) {
    const blocked = await this.prisma.kycApplication.findFirst({
      where: { userId, status: { in: ['PENDING', 'IN_REVIEW', 'APPROVED'] } },
    });
    if (blocked) throw new BadRequestException({ code: 'APPLICATION_EXISTS', status: blocked.status });

    const application = await this.prisma.kycApplication.create({
      data: {
        userId,
        status: 'PENDING',
        firstName: input.firstName,
        lastName: input.lastName,
        dateOfBirth: new Date(input.dateOfBirth),
        country: input.country,
        addressLine1: input.addressLine1,
        addressLine2: input.addressLine2,
        city: input.city,
        postalCode: input.postalCode,
        documentType: input.documentType,
        documentNumber: input.documentNumber,
        submittedAt: new Date(),
      },
    });
    await this.prisma.user.update({ where: { id: userId }, data: { kycStatus: 'PENDING' } });
    return application;
  }

  async attachDocument(
    userId: string,
    applicationId: string,
    body: { kind: 'DOCUMENT_FRONT' | 'DOCUMENT_BACK' | 'SELFIE'; contentType: string; sizeBytes: number; fileName: string },
  ) {
    const application = await this.prisma.kycApplication.findUnique({ where: { id: applicationId } });
    if (!application || application.userId !== userId) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND' });
    if (body.sizeBytes > 12 * 1024 * 1024) throw new BadRequestException({ code: 'FILE_TOO_LARGE' });

    return this.prisma.kycDocument.create({
      data: {
        applicationId,
        kind: body.kind,
        storageKey: `kyc/${userId}/${applicationId}/${body.fileName}`,
        contentType: body.contentType,
        sizeBytes: body.sizeBytes,
      },
    });
  }

  /** Move to the review queue once every required document is attached. */
  async finish(userId: string, applicationId: string) {
    const application = await this.prisma.kycApplication.findUnique({
      where: { id: applicationId },
      include: { documents: true },
    });
    if (!application || application.userId !== userId) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND' });
    const kinds = new Set(application.documents.map((doc) => doc.kind));
    if (!kinds.has('DOCUMENT_FRONT') || !kinds.has('SELFIE')) {
      throw new BadRequestException({ code: 'DOCUMENTS_MISSING' });
    }
    const updated = await this.prisma.kycApplication.update({
      where: { id: applicationId },
      data: { status: 'IN_REVIEW', submittedAt: new Date() },
    });
    await this.prisma.user.update({ where: { id: userId }, data: { kycStatus: 'IN_REVIEW' } });
    this.events.publish('notifications:admin', { type: 'kyc.submitted', applicationId });
    return updated;
  }

  async decide(applicationId: string, decision: 'APPROVE' | 'REJECT', reviewerId: string, reason?: string, note?: string) {
    const application = await this.prisma.kycApplication.findUnique({
      where: { id: applicationId },
      include: { user: true },
    });
    if (!application) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND' });

    if (decision === 'APPROVE') {
      await this.prisma.kycApplication.update({
        where: { id: applicationId },
        data: { status: 'APPROVED', reviewedAt: new Date(), reviewedById: reviewerId, reviewerNote: note },
      });
      await this.prisma.user.update({
        where: { id: application.userId },
        data: { kycStatus: 'APPROVED', kycTier: 2, status: 'ACTIVE' },
      });
      await this.mailer.send('KYC_APPROVED', application.user.email, {});
      this.events.publish(`notifications:${application.userId}`, { type: 'kyc.approved' });
      return { ok: true };
    }

    if (!reason) throw new BadRequestException({ code: 'REASON_REQUIRED' });
    await this.prisma.kycApplication.update({
      where: { id: applicationId },
      data: { status: 'REJECTED', reviewedAt: new Date(), reviewedById: reviewerId, reasonCode: reason, reviewerNote: note },
    });
    await this.prisma.user.update({ where: { id: application.userId }, data: { kycStatus: 'REJECTED' } });
    await this.mailer.send('KYC_REJECTED', application.user.email, { reason, note: note ?? '' });
    this.events.publish(`notifications:${application.userId}`, { type: 'kyc.rejected', reason });
    return { ok: true };
  }
}
