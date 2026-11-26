import { HttpStatus } from '@nestjs/common';
import { opError, type ErrorCode, type OpError, type OpErrorDetails } from '@wizico/shared';

const STATUS: Record<ErrorCode, HttpStatus> = {
  VALIDATION: HttpStatus.BAD_REQUEST,
  UNAUTHORIZED: HttpStatus.UNAUTHORIZED,
  NOT_A_MEMBER: HttpStatus.FORBIDDEN,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  LIST_NOT_FOUND: HttpStatus.NOT_FOUND,
  TASK_NOT_FOUND: HttpStatus.NOT_FOUND,
  TASK_DELETED: HttpStatus.GONE,
  TASK_COMPLETED: HttpStatus.CONFLICT,
  CONFIRMATION_REQUIRED: HttpStatus.CONFLICT,
  TEXT_CONFLICT: HttpStatus.CONFLICT,
  INVITE_INVALID: HttpStatus.GONE,
  INTERNAL: HttpStatus.INTERNAL_SERVER_ERROR,
};

/**
 * Expected, user-facing failure (business rule, permission, conflict...).
 * Transport-agnostic: mapped to an HTTP response by the exception filter and to a
 * `{ ok: false, error }` ack by the WebSocket gateway.
 */
export class DomainError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: OpErrorDetails,
  ) {
    super(message);
    this.name = 'DomainError';
  }

  get status(): HttpStatus {
    return STATUS[this.code];
  }

  toOpError(): OpError {
    return opError(this.code, this.message, this.details);
  }
}
