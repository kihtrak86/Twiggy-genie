import { z } from 'zod';
export const addToCartSchema = z.object({
    dish_id: z.string().min(1).max(64),
    quantity: z.number().int().min(1).max(50).default(1),
    replace_cart: z.boolean().default(false),
});
export const updateCartItemSchema = z.object({
    quantity: z.number().int().min(0).max(50),
});
