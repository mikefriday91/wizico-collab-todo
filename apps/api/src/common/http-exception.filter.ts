import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import type { OpError } from '@wizico/shared';
import { DomainError } from './domain-error';

/** Uniform HTTP error body: `{ error: { code, message, details? } }`. */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof DomainError) {
      res.status(exception.status).json({ error: exception.toOpError() });
      return;
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const error: OpError = {
        code:
          status === HttpStatus.UNAUTHORIZED
            ? 'UNAUTHORIZED'
            : status === 404
              ? 'LIST_NOT_FOUND'
              : 'VALIDATION',
        message: exception.message,
      };
      res.status(status).json({ error });
      return;
    }
    this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    res
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json({ error: { code: 'INTERNAL', message: 'Internal server error' } satisfies OpError });
  }
}
