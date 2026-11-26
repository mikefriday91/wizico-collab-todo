import type { INestApplication } from '@nestjs/common';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { config } from './config';

/** Shared app configuration for main.ts and integration tests. */
export function configureApp(app: INestApplication): void {
  app.enableCors({ origin: config().CORS_ORIGIN.split(','), credentials: true });
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();
}
