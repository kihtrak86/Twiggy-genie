import { env } from '../config/env.js';
/**
 * Lightweight zero-dependency sliding-window rate limiter middleware.
 * Disabled automatically in NODE_ENV === 'test' so local test suites never flake.
 */
export function createRateLimiter({ windowMs, max, keyPrefix = 'rl', message = 'Too many requests. Please try again shortly.' }) {
    const buckets = new Map();
    const cleanup = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of buckets.entries()) {
            if (now >= entry.resetAt) {
                buckets.delete(key);
            }
        }
    }, Math.max(windowMs, 60_000));
    cleanup.unref?.();
    return function rateLimitMiddleware(req, res, next) {
        if (env.NODE_ENV === 'test' || process.env.DISABLE_RATE_LIMIT === 'true') {
            next();
            return;
        }
        const now = Date.now();
        const ip = req.ip || req.socket?.remoteAddress || 'unknown';
        const key = `${keyPrefix}:${ip}`;
        let entry = buckets.get(key);
        if (!entry || now >= entry.resetAt) {
            entry = { count: 0, resetAt: now + windowMs };
            buckets.set(key, entry);
        }
        entry.count += 1;
        const remaining = Math.max(0, max - entry.count);
        res.setHeader('X-RateLimit-Limit', String(max));
        res.setHeader('X-RateLimit-Remaining', String(remaining));
        if (entry.count > max) {
            const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
            res.setHeader('Retry-After', String(retryAfterSec));
            res.status(429).json({
                error: {
                    code: 'RATE_LIMITED',
                    message,
                    retry_after_seconds: retryAfterSec,
                },
            });
            return;
        }
        next();
    };
}
