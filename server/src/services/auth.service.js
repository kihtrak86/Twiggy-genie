import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { signUserToken } from '../middleware/auth.middleware.js';
import { AddressModel, OrderConfirmationModel, UserModel } from '../models/index.js';
import { normalizeAllergens } from '../utils/allergens.js';
import { getCityCoords } from '../utils/cityCentroids.js';
import { ConflictError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
const BCRYPT_ROUNDS = 10;
const EVAL_USER_TTL_MS = 24 * 60 * 60 * 1000;
function mapUser(doc) {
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
function mapAddress(doc) {
    return {
        id: doc._id,
        user_id: doc.user_id,
        label: doc.label,
        address_line: doc.address_line,
        city: doc.city,
        lat: doc.lat,
        lng: doc.lng,
        is_default: Boolean(doc.is_default),
        created_at: doc.created_at instanceof Date
            ? doc.created_at.toISOString()
            : String(doc.created_at ?? new Date().toISOString()),
    };
}
export async function signupUser(input) {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await UserModel.findOne({ email: normalizedEmail }).select('_id').lean();
    if (existing) {
        throw new ConflictError('An account with this email already exists', 'EMAIL_EXISTS');
    }
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    const userId = crypto.randomUUID();
    const normalizedAllergens = normalizeAllergens(input.allergens);
    const cityCoords = getCityCoords(input.city);
    try {
        await UserModel.create({
            _id: userId,
            email: normalizedEmail,
            password_hash: passwordHash,
            name: input.name.trim(),
            diet: input.diet,
            allergens: normalizedAllergens,
            city: input.city.trim(),
            default_budget: input.default_budget ?? null,
            is_eval_user: false,
            expires_at: null,
        });
    }
    catch (err) {
        if (err?.code === 11000) {
            throw new ConflictError('An account with this email already exists', 'EMAIL_EXISTS');
        }
        throw err;
    }
    await AddressModel.create({
        _id: crypto.randomUUID(),
        user_id: userId,
        label: input.address?.label ?? 'Home',
        address_line: input.address?.address_line ?? cityCoords.defaultAddress,
        city: input.city.trim(),
        lat: input.address?.lat ?? cityCoords.lat,
        lng: input.address?.lng ?? cityCoords.lng,
        is_default: true,
        expires_at: null,
    });
    const user = {
        id: userId,
        email: normalizedEmail,
        name: input.name.trim(),
        diet: input.diet,
        allergens: normalizedAllergens,
        city: input.city.trim(),
        default_budget: input.default_budget ?? null,
        is_eval_user: false,
    };
    const token = signUserToken({ id: user.id, email: user.email });
    const addresses = await listUserAddresses(user.id);
    return { token, user, addresses };
}
export async function loginUser(input) {
    const normalizedEmail = input.email.trim().toLowerCase();
    const doc = await UserModel.findOne({ email: normalizedEmail }).lean();
    if (!doc || !doc.password_hash) {
        throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
    }
    const valid = await bcrypt.compare(input.password, doc.password_hash);
    if (!valid) {
        throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
    }
    const user = mapUser(doc);
    const token = signUserToken({ id: user.id, email: user.email });
    const addresses = await listUserAddresses(user.id);
    return { token, user, addresses };
}
/**
 * Exact automated evaluator contract:
 * POST /api/eval/token -> creates a fresh isolated user (24h TTL) and returns { token }.
 */
export async function createEvalUserToken(input) {
    const userId = crypto.randomUUID();
    const email = `eval_${userId}@twiggy-eval.local`;
    const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 6);
    const normalizedAllergens = normalizeAllergens(input.allergens);
    const cityCoords = getCityCoords(input.city);
    const expiresAt = new Date(Date.now() + EVAL_USER_TTL_MS);
    await UserModel.create({
        _id: userId,
        email,
        password_hash: passwordHash,
        name: `Eval User (${input.city})`,
        diet: input.diet,
        allergens: normalizedAllergens,
        city: input.city.trim(),
        default_budget: input.budget ?? null,
        is_eval_user: true,
        expires_at: expiresAt,
    });
    await AddressModel.create({
        _id: crypto.randomUUID(),
        user_id: userId,
        label: 'Default',
        address_line: cityCoords.defaultAddress,
        city: input.city.trim(),
        lat: cityCoords.lat,
        lng: cityCoords.lng,
        is_default: true,
        expires_at: expiresAt,
    });
    const token = signUserToken({ id: userId, email });
    return { token, userId };
}
export async function getUserProfile(userId) {
    const doc = await UserModel.findById(userId)
        .select('_id email name diet allergens city default_budget is_eval_user')
        .lean();
    if (!doc) {
        throw new NotFoundError('User not found');
    }
    return {
        user: mapUser(doc),
        addresses: await listUserAddresses(userId),
    };
}
export async function updateUserProfile(userId, input) {
    const updates = {};
    if (input.name !== undefined)
        updates.name = input.name.trim();
    if (input.diet !== undefined)
        updates.diet = input.diet;
    if (input.allergens !== undefined)
        updates.allergens = normalizeAllergens(input.allergens);
    if (input.city !== undefined)
        updates.city = input.city.trim();
    if (input.default_budget !== undefined)
        updates.default_budget = input.default_budget;
    const doc = await UserModel.findByIdAndUpdate(userId, { $set: updates }, { new: true })
        .select('_id email name diet allergens city default_budget is_eval_user')
        .lean();
    if (!doc) {
        throw new NotFoundError('User not found');
    }
    if (input.city !== undefined) {
        await OrderConfirmationModel.updateMany({ user_id: userId, status: 'PENDING' }, { $set: { status: 'INVALIDATED' } });
    }
    return mapUser(doc);
}
export async function listUserAddresses(userId) {
    const docs = await AddressModel.find({ user_id: userId })
        .sort({ is_default: -1, created_at: 1 })
        .lean();
    return docs.map(mapAddress);
}
export async function getDefaultUserAddress(userId, fallbackCity) {
    const addresses = await listUserAddresses(userId);
    if (addresses.length > 0) {
        return addresses[0];
    }
    const coords = getCityCoords(fallbackCity);
    return {
        id: 'virtual-default',
        user_id: userId,
        label: 'Default',
        address_line: coords.defaultAddress,
        city: fallbackCity,
        lat: coords.lat,
        lng: coords.lng,
        is_default: true,
        created_at: new Date().toISOString(),
    };
}
export async function addUserAddress(userId, input) {
    const coords = getCityCoords(input.city);
    const id = crypto.randomUUID();
    if (input.is_default) {
        await AddressModel.updateMany({ user_id: userId }, { $set: { is_default: false } });
    }
    const created = await AddressModel.create({
        _id: id,
        user_id: userId,
        label: input.label.trim(),
        address_line: input.address_line.trim(),
        city: input.city.trim(),
        lat: input.lat ?? coords.lat,
        lng: input.lng ?? coords.lng,
        is_default: input.is_default,
        expires_at: null,
    });
    return mapAddress(created.toObject());
}
export async function deleteUserAddress(userId, addressId) {
    const deleted = await AddressModel.findOneAndDelete({ _id: addressId, user_id: userId });
    if (!deleted) {
        throw new NotFoundError('Address not found');
    }
}
