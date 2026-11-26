import { z } from 'zod';

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(8).default('dev-only-secret-change-me'),
  JWT_TTL: z.string().default('7d'),
  PORT: z.coerce.number().int().positive().default(3001),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  INVITE_TTL_HOURS: z.coerce.number().int().positive().default(72),
});

export type AppConfig = z.infer<typeof EnvSchema>;

let cached: AppConfig | undefined;

/** Fail fast on invalid environment instead of crashing later at first use. */
export function config(): AppConfig {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${z.prettifyError(parsed.error)}`);
  }
  if (
    parsed.data.JWT_SECRET === 'dev-only-secret-change-me' &&
    process.env.NODE_ENV === 'production'
  ) {
    console.warn('[config] JWT_SECRET is the development default — set it in production!');
  }
  cached = parsed.data;
  return cached;
}
