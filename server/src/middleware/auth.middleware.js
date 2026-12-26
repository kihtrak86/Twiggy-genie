import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { UserModel } from '../models/index.js';
import { UnauthorizedError } from '../utils/errors.js';
export function signUserToken(user) {
    return jwt.sign({ sub: user.id, email: user.email }, env.JWT_SECRET, {
        algorithm: 'HS256',
        expiresIn: env.JWT_EXPIRES_IN,
    });
}
export async function verifyBearerToken(authHeader) {
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
        throw new UnauthorizedError('Missing or invalid Authorization Bearer token');
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
        throw new UnauthorizedError('Empty Bearer token');
    }
    let payload;
    try {
        payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    }
    catch {
        throw new UnauthorizedError('Invalid or expired Bearer token');
    }
    if (!payload || typeof payload !== 'object' || typeof payload.sub !== 'string' || payload.sub.length === 0) {
        throw new UnauthorizedError('Invalid Bearer token payload');
    }
    const doc = await UserModel.findById(payload.sub)
        .select('_id email name diet allergens city default_budget is_eval_user')
        .lean();
    if (!doc) {
        throw new UnauthorizedError('Authenticated user no longer exists');
    }
    return {
        id: doc._id,
        email: doc.email,
        name: doc.name,
        diet: doc.diet,
        allergens: doc.allergens ?? [],
        city: doc.city,
        default_budget: doc.default_budget ?? null,
        is_eval_user: Boolean(doc.is_eval_user),
    };
}
export async function requireAuth(req, _res, next) {
    try {
        req.user = await verifyBearerToken(req.headers.authorization);
        next();
    }
    catch (err) {
        next(err);
    }
}
export async function optionalAuth(req, _res, next) {
    if (!req.headers.authorization) {
        next();
        return;
    }
    try {
        req.user = await verifyBearerToken(req.headers.authorization);
        next();
    }
    catch (err) {
        next(err);
    }
}
