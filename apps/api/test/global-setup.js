/* eslint-disable */
const { execSync } = require('node:child_process');
const path = require('node:path');

/** Point the suite at a dedicated database and bring its schema up to date. */
module.exports = async () => {
  process.env.DATABASE_URL =
    process.env.TEST_DATABASE_URL ?? 'postgresql://todo:todo@localhost:5432/todo_test';
  process.env.JWT_SECRET = 'test-secret-123';
  execSync('pnpm exec prisma migrate deploy', {
    cwd: path.join(__dirname, '..'),
    env: process.env,
    stdio: 'inherit',
  });
};
