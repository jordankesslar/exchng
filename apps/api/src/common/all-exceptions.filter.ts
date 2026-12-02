import {
  ArgumentsHost,
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { ZodError } from 'zod';

/** Uniform error envelope; never leaks stack traces or driver internals. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();

    if (response.headersSent) return;

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload = typeof body === 'string' ? { code: 'ERROR', message: body } : (body as Record<string, unknown>);
      response.status(status).json({ ...payload, statusCode: status });
      return;
    }

    if (exception instanceof ZodError) {
      response.status(HttpStatus.BAD_REQUEST).json({
        code: 'VALIDATION_FAILED',
        issues: exception.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        statusCode: HttpStatus.BAD_REQUEST,
      });
      return;
    }

    this.logger.error(exception instanceof Error ? exception.message : String(exception), exception instanceof Error ? exception.stack : undefined);

    if (isPrismaKnownError(exception)) {
      response.status(HttpStatus.CONFLICT).json({ code: 'CONFLICT', message: 'State conflict', statusCode: 409 });
      return;
    }

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: 'INTERNAL',
      message: 'Unexpected error',
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
    });
  }
}

function isPrismaKnownError(exception: unknown): boolean {
  return typeof exception === 'object' && exception !== null && 'code' in exception && String((exception as { code: unknown }).code).startsWith('P');
}
