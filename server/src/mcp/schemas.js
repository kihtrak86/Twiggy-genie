import { z } from 'zod';
import { AppError } from '../utils/errors.js';
export const dietSchema = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);
export const searchRestaurantsInputSchema = {
    city: z.string().min(1).max(80).optional().describe('City to search in (defaults to user profile city). Supported: Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai.'),
    cuisine: z.string().min(1).max(80).optional().describe('Cuisine filter, e.g. South Indian, North Indian, Chinese, Biryani, Desserts, Street Food, Healthy, Seafood.'),
    query: z.string().min(1).max(120).optional().describe('Keyword matching restaurant name, cuisine, or dish name.'),
    diet: dietSchema.optional().describe('Dietary filter (defaults to user profile diet).'),
    veg_only: z.boolean().optional().describe('Set true to restrict to vegetarian dishes.'),
    max_budget: z.number().positive().optional().describe('Maximum dish price in INR (defaults to user profile budget if set).'),
    price_band: z.number().int().min(1).max(4).optional().describe('Maximum restaurant price band (1=budget to 4=premium).'),
    min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0 to 5).'),
    open_only: z.boolean().optional().default(true).describe('When true (default), return only currently open restaurants.'),
    max_eta_minutes: z.number().int().positive().optional().describe('Maximum estimated delivery time in minutes.'),
    min_spice_level: z.number().int().min(0).max(5).optional().describe('Minimum dish spice level (0=not spicy to 5=very spicy).'),
    max_spice_level: z.number().int().min(0).max(5).optional().describe('Maximum dish spice level (0 to 5).'),
    limit: z.number().int().min(1).max(50).optional().default(15).describe('Maximum number of restaurants to return.'),
};
export const getMenuInputSchema = {
    restaurant_id: z.string().min(1).max(32).describe('Exact restaurant ID, e.g. R001.'),
    diet: dietSchema.optional().describe('Optional dietary override for safety flags (defaults to user profile diet).'),
    max_price: z.number().positive().optional().describe('Optional maximum dish price in INR.'),
    min_spice_level: z.number().int().min(0).max(5).optional().describe('Minimum spice level (0-5).'),
    max_spice_level: z.number().int().min(0).max(5).optional().describe('Maximum spice level (0-5).'),
    query: z.string().min(1).max(120).optional().describe('Optional dish name search keyword.'),
    safe_only: z.boolean().optional().default(false).describe('When true, return only dishes safe for the user diet and allergens.'),
};
export const addToCartInputSchema = {
    dish_id: z.string().min(1).max(64).describe('Exact dish ID to add, e.g. D0001.'),
    quantity: z.number().int().min(1).max(50).optional().default(1).describe('Quantity to add (1 to 50).'),
    replace_cart: z.boolean().optional().default(false).describe('Set true to replace an existing cart from a different restaurant.'),
};
export const viewCartInputSchema = {};
export const previewOrderInputSchema = {};
export const placeOrderInputSchema = {
    confirmation_id: z.string().min(1).max(128).describe('Exact single-use confirmation_id returned by preview_order after explicit user approval.'),
    high_value_confirmed: z.boolean().optional().default(false).describe('Must be true only after explicit second user approval when order total exceeds INR 2000.'),
};
export const trackOrderInputSchema = {
    order_id: z.string().min(1).max(64).describe('Exact order_id returned by place_order, e.g. ORD-A1B2C3D4.'),
};
export const cancelOrderInputSchema = {
    order_id: z.string().min(1).max(64).describe('Exact order_id to cancel (only eligible during PLACED or ACCEPTED states).'),
    reason: z.string().min(1).max(255).optional().describe('Optional cancellation reason.'),
};
export function toolSuccess(data) {
    return {
        content: [
            {
                type: 'text',
                text: JSON.stringify(data, null, 2),
            },
        ],
    };
}
export function toolError(err) {
    if (err instanceof AppError) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: JSON.stringify({
                        error: {
                            code: err.code,
                            message: err.message,
                            ...(err.details !== undefined ? { details: err.details } : {}),
                        },
                    }, null, 2),
                },
            ],
        };
    }
    console.error('Unhandled MCP tool error:', err);
    return {
        isError: true,
        content: [
            {
                type: 'text',
                text: JSON.stringify({
                    error: {
                        code: 'INTERNAL_ERROR',
                        message: 'Unexpected tool execution error',
                    },
                }, null, 2),
            },
        ],
    };
}
