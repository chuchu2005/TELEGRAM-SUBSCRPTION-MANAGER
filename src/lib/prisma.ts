import type { PrismaClient } from '@prisma/client'
import { createMongoPrisma } from './db/mongo-prisma'

// Database access goes straight to MongoDB through the official `mongodb`
// driver (see ./db/mongo-prisma.ts). Prisma Accelerate is no longer used.
//
// The object is typed as PrismaClient so existing call sites and their
// result types keep working; only the type is imported from @prisma/client,
// so Prisma's query engine is never loaded at runtime.
//
// Connection string: MONGODB_URI (falls back to DIRECT_DATABASE_URL, or
// DATABASE_URL when it is a mongodb:// / mongodb+srv:// URL).
const globalForPrisma = globalThis as unknown as { prisma: PrismaClient | undefined }

export const prisma: PrismaClient =
  globalForPrisma.prisma ?? (createMongoPrisma() as unknown as PrismaClient)

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma
