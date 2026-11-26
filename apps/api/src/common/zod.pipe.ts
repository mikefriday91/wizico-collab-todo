import { PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import { DomainError } from './domain-error';

/** Validates & transforms a request body with a shared zod schema. */
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    return parseOrThrow(this.schema, value);
  }
}

export function parseOrThrow<T>(schema: ZodType<T>, value: unknown): T {
  const res = schema.safeParse(value);
  if (!res.success) {
    const issues = res.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
    throw new DomainError('VALIDATION', issues[0] ?? 'Invalid input', { issues });
  }
  return res.data;
}
