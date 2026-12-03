import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { KycDocKind } from '@exchange/db';
import { PrismaService } from '../common/prisma.service';
import { MailerService } from '../auth/mailer.service';
import { EventsService } from '../common/events.service';

/** 12 MB. A phone photo is 3-5 MB, so this leaves room without inviting abuse. */
export const MAX_DOCUMENT_BYTES = 12 * 1024 * 1024;

/**
 * The image type as the bytes themselves declare it.
 *
 * A browser's `Content-Type` is a claim by the client, so it is worthless for
 * a security decision. Reading the signature means a reviewer's browser is
 * only ever handed a type the file actually is.
 *
 * Returns null for anything not on the list, which includes HEIC -- iPhones
 * shoot it by default and browsers cannot render it, so it is rejected with a
 * message the applicant can act on rather than stored and shown as a blank.
 */
export function sniffImage(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/**
 * The document fields safe to put in a JSON response.
 *
 * `bytes` is excluded on purpose. Prisma's `include: { documents: true }`
 * selects every scalar, so an innocent-looking include would stream every
 * stored identity photo into an API response; images are served one at a time
 * from their own authorised endpoint instead.
 */
export const DOCUMENT_SUMMARY = {
  id: true,
  kind: true,
  contentType: true,
  sizeBytes: true,
  scanStatus: true,
  sha256: true,
  createdAt: true,
} as const;

/** True for a HEIC/HEIF container, so the error can name the real problem. */
export function isHeic(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (buf.subarray(4, 8).toString('ascii') !== 'ftyp') return false;
  const brand = buf.subarray(8, 12).toString('ascii');
  return ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand);
}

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
      // Never `documents: true` here: that pulls `bytes` into the row and
      // would serialise every stored image into this JSON response.
      include: { documents: { select: DOCUMENT_SUMMARY } },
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

  /**
   * Store an uploaded identity document.
   *
   * The declared Content-Type is ignored in favour of the file's own magic
   * bytes: a client can claim anything, and a reviewer's browser rendering an
   * attacker-supplied file under a trusted origin is how an image upload turns
   * into stored XSS.
   *
   * Re-uploading a kind replaces it rather than adding a second row, so the
   * applicant can retake a blurred photo and the reviewer sees exactly one
   * front, one back and one selfie.
   */
  async attachDocument(
    userId: string,
    applicationId: string,
    kind: KycDocKind,
    file: { buffer: Buffer; originalname: string; size: number },
  ) {
    const application = await this.prisma.kycApplication.findUnique({ where: { id: applicationId } });
    if (!application || application.userId !== userId) {
      throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND' });
    }
    // Once it is with a reviewer or decided, the evidence is frozen -- letting
    // an applicant swap a document mid-review would make the decision
    // meaningless.
    if (application.status !== 'PENDING') {
      throw new BadRequestException({ code: 'APPLICATION_LOCKED', status: application.status });
    }
    if (!file?.buffer?.length) throw new BadRequestException({ code: 'FILE_EMPTY' });
    if (file.size > MAX_DOCUMENT_BYTES) throw new BadRequestException({ code: 'FILE_TOO_LARGE' });

    const contentType = sniffImage(file.buffer);
    if (!contentType) {
      throw new BadRequestException({
        code: isHeic(file.buffer) ? 'HEIC_NOT_SUPPORTED' : 'UNSUPPORTED_FILE_TYPE',
      });
    }

    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const safeName = file.originalname.replace(/[^\w.-]+/g, '_').slice(-80) || 'document';

    return this.prisma.$transaction(async (tx) => {
      await tx.kycDocument.deleteMany({ where: { applicationId, kind } });
      const created = await tx.kycDocument.create({
        data: {
          applicationId,
          kind,
          storageKey: `kyc/${userId}/${applicationId}/${kind.toLowerCase()}-${safeName}`,
          contentType,
          sizeBytes: file.buffer.length,
          // A copy into a plain Uint8Array: a pooled Buffer is backed by a
          // shared ArrayBuffer, which is both the wrong type for Prisma and a
          // slice of memory that holds other requests' data.
          bytes: new Uint8Array(file.buffer),
          sha256,
        },
        // `bytes` is deliberately absent: the caller only needs the receipt,
        // and echoing a 12 MB buffer back through JSON would be absurd.
        select: { id: true, kind: true, contentType: true, sizeBytes: true, createdAt: true },
      });
      return created;
    });
  }

  /** The stored image, for the applicant who uploaded it. */
  async document(userId: string, documentId: string) {
    const doc = await this.prisma.kycDocument.findUnique({
      where: { id: documentId },
      include: { application: { select: { userId: true } } },
    });
    if (!doc || doc.application.userId !== userId) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND' });
    if (!doc.bytes) throw new NotFoundException({ code: 'DOCUMENT_EMPTY' });
    return { bytes: Buffer.from(doc.bytes), contentType: doc.contentType };
  }

  /** The stored image, for a reviewer. Authorisation is the caller's guard. */
  async documentForReview(documentId: string) {
    const doc = await this.prisma.kycDocument.findUnique({ where: { id: documentId } });
    if (!doc) throw new NotFoundException({ code: 'DOCUMENT_NOT_FOUND' });
    if (!doc.bytes) throw new NotFoundException({ code: 'DOCUMENT_EMPTY' });
    return { bytes: Buffer.from(doc.bytes), contentType: doc.contentType };
  }

  /** Move to the review queue once every required document is attached. */
  async finish(userId: string, applicationId: string) {
    const application = await this.prisma.kycApplication.findUnique({
      where: { id: applicationId },
      // Only the kinds are needed to decide completeness, so there is no
      // reason to load the images into memory to count them.
      include: { documents: { select: { kind: true } } },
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
