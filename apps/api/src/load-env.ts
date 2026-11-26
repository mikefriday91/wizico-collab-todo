/**
 * Load `.env` (if present) before any other module reads `process.env`.
 * Must be the first import of every entrypoint. Real env vars take precedence.
 */
try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the real environment (Docker, CI).
}
