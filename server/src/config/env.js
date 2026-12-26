import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');
dotenv.config({ path: path.join(repoRoot, '.env') });
const DEV_FALLBACK_JWT_SECRET = 'twiggy-genie-dev-secret-change-in-prod-2026';
const envSchema = z.object({
    PORT: z.coerce.number().int().positive().default(3001),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    MONGODB_URI: z.string().default('mongodb://127.0.0.1:27017/twiggy_genie'),
    JWT_SECRET: z.string().min(16).default(DEV_FALLBACK_JWT_SECRET),
    JWT_EXPIRES_IN: z.string().default('7d'),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
    CONFIRMATION_TTL_MINUTES: z.coerce.number().int().positive().default(10),
    CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
});
const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
    console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
    process.exit(1);
}
if (parsed.data.NODE_ENV === 'production' &&
    (!process.env.JWT_SECRET || parsed.data.JWT_SECRET === DEV_FALLBACK_JWT_SECRET)) {
    console.error('FATAL: JWT_SECRET must be explicitly set to a strong secret in production.');
    process.exit(1);
}
export const env = {
    ...parsed.data,
    REPO_ROOT: repoRoot,
};
