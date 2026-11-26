import './load-env';
import { PrismaClient } from '@prisma/client';
import { seed } from './seed-data';

const prisma = new PrismaClient();
seed(prisma)
  .then(() => console.log('Seed complete'))
  .catch((err: unknown) => {
    console.error('Seed failed', err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
