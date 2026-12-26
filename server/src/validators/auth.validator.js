import { z } from 'zod';
const DIET_SYNONYMS = {
    veg: 'veg',
    vegetarian: 'veg',
    jain: 'jain',
    eggetarian: 'eggetarian',
    egg: 'eggetarian',
    nonveg: 'nonveg',
    nonvegetarian: 'nonveg',
};
export const dietEnum = z.preprocess((val) => {
    if (typeof val !== 'string')
        return val;
    const normalized = val.trim().toLowerCase().replace(/[\s_-]+/g, '');
    return DIET_SYNONYMS[normalized] ?? normalized;
}, z.enum(['veg', 'jain', 'eggetarian', 'nonveg']));
export const signupSchema = z.object({
    email: z.string().email().max(255),
    password: z.string().min(8).max(128),
    name: z.string().min(1).max(120),
    diet: dietEnum.default('nonveg'),
    allergens: z.array(z.string().min(1).max(60)).max(20).default([]),
    city: z.string().min(1).max(80).default('Hyderabad'),
    default_budget: z.number().int().positive().max(100000).nullable().optional(),
    address: z
        .object({
        label: z.string().min(1).max(60).default('Home'),
        address_line: z.string().min(1).max(255),
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
    })
        .optional(),
});
export const loginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(1).max(128),
});
export const updateProfileSchema = z
    .object({
    name: z.string().min(1).max(120).optional(),
    diet: dietEnum.optional(),
    allergens: z.array(z.string().min(1).max(60)).max(20).optional(),
    city: z.string().min(1).max(80).optional(),
    default_budget: z.number().int().positive().max(100000).nullable().optional(),
})
    .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one profile field must be provided',
});
export const createAddressSchema = z.object({
    label: z.string().min(1).max(60),
    address_line: z.string().min(1).max(255),
    city: z.string().min(1).max(80),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    is_default: z.boolean().default(false),
});
/**
 * Exact automated evaluator contract:
 * POST /api/eval/token
 * { "diet": "veg", "allergens": ["peanuts"], "city": "Hyderabad", "budget": 500 }
 */
export const evalTokenSchema = z.object({
    diet: dietEnum.default('nonveg'),
    allergens: z.array(z.string().min(1).max(60)).max(20).default([]),
    city: z.string().min(1).max(80).default('Hyderabad'),
    budget: z.number().positive().max(100000).nullable().optional(),
});
