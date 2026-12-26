import { z } from 'zod';
export const placeOrderSchema = z.object({
    confirmation_id: z.string().min(1).max(128),
    high_value_confirmed: z.boolean().default(false),
});
export const cancelOrderSchema = z.object({
    reason: z.string().min(1).max(255).optional(),
});
