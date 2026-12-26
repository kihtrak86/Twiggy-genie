import { z } from 'zod';
import { dietEnum } from './auth.validator.js';
const booleanQuery = z
    .union([z.boolean(), z.string()])
    .transform((val) => {
    if (typeof val === 'boolean')
        return val;
    const lowered = val.toLowerCase();
    if (lowered === 'true' || lowered === '1')
        return true;
    if (lowered === 'false' || lowered === '0')
        return false;
    return undefined;
})
    .optional();
export const restaurantSearchSchema = z.object({
    city: z.string().min(1).max(80).optional(),
    cuisine: z.string().min(1).max(80).optional(),
    query: z.string().min(1).max(120).optional(),
    diet: dietEnum.optional(),
    veg_only: booleanQuery,
    max_budget: z.coerce.number().positive().optional(),
    price_band: z.coerce.number().int().min(1).max(4).optional(),
    min_rating: z.coerce.number().min(0).max(5).optional(),
    open_only: booleanQuery,
    max_eta_minutes: z.coerce.number().int().positive().optional(),
    min_spice_level: z.coerce.number().int().min(0).max(5).optional(),
    max_spice_level: z.coerce.number().int().min(0).max(5).optional(),
    limit: z.coerce.number().int().min(1).max(120).default(20),
});
export const menuQuerySchema = z.object({
    diet: dietEnum.optional(),
    max_price: z.coerce.number().positive().optional(),
    min_spice_level: z.coerce.number().int().min(0).max(5).optional(),
    max_spice_level: z.coerce.number().int().min(0).max(5).optional(),
    query: z.string().min(1).max(120).optional(),
    safe_only: booleanQuery,
});
