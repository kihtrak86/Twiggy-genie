import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { mcpRouter } from './mcp/transport.js';
import { errorHandler } from './middleware/error.middleware.js';
import { createRateLimiter } from './middleware/rateLimit.middleware.js';
import { authRouter } from './routes/auth.routes.js';
import { cartRouter } from './routes/cart.routes.js';
import { chatRouter } from './routes/chat.routes.js';
import { evalRouter } from './routes/eval.routes.js';
import { orderRouter } from './routes/order.routes.js';
import { restaurantRouter } from './routes/restaurant.routes.js';
function buildAllowedOrigins() {
    if (env.CLIENT_ORIGIN === '*') {
        return true;
    }
    const configured = env.CLIENT_ORIGIN.split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    return Array.from(new Set([
        ...configured,
        'http://localhost:5173',
        'http://localhost:3000',
        'http://localhost:6274',
        'http://127.0.0.1:6274',
    ]));
}
export function createApp() {
    const app = express();
    app.set('trust proxy', 1);
    app.use(helmet({
        crossOriginResourcePolicy: { policy: 'cross-origin' },
    }));
    app.use(cors({
        origin: buildAllowedOrigins(),
        credentials: env.CLIENT_ORIGIN !== '*',
        allowedHeaders: [
            'Content-Type',
            'Authorization',
            'Accept',
            'Mcp-Session-Id',
            'Mcp-Protocol-Version',
            'Last-Event-ID',
        ],
        exposedHeaders: ['Mcp-Session-Id', 'Mcp-Protocol-Version'],
    }));
    app.use(express.json({ limit: '1mb' }));
    const authLimiter = createRateLimiter({ windowMs: 60_000, max: 60, keyPrefix: 'auth' });
    const evalLimiter = createRateLimiter({ windowMs: 60_000, max: 120, keyPrefix: 'eval' });
    const chatLimiter = createRateLimiter({ windowMs: 60_000, max: 60, keyPrefix: 'chat' });
    const mcpLimiter = createRateLimiter({ windowMs: 60_000, max: 240, keyPrefix: 'mcp' });
    app.get('/health', (_req, res) => {
        res.status(200).json({
            status: 'ok',
            service: 'twiggy-genie-api',
            mcp_endpoint: '/mcp',
            timestamp: new Date().toISOString(),
        });
    });
    app.use('/api/auth', authLimiter, authRouter);
    app.use('/api/eval', evalLimiter, evalRouter);
    app.use('/api/restaurants', restaurantRouter);
    app.use('/api/cart', cartRouter);
    app.use('/api/orders', orderRouter);
    app.use('/api/chat', chatLimiter, chatRouter);
    app.use('/mcp', mcpLimiter, mcpRouter);
    app.use((_req, res) => {
        res.status(404).json({
            error: {
                code: 'NOT_FOUND',
                message: 'Route not found',
            },
        });
    });
    app.use(errorHandler);
    return app;
}
