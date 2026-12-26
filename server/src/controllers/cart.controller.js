import { addToCart, clearCart, removeCartItem, updateCartItem, viewCart, } from '../services/cart.service.js';
import { addToCartSchema, updateCartItemSchema } from '../validators/cart.validator.js';
export async function handleViewCart(req, res, next) {
    try {
        const cart = await viewCart(req.user);
        res.status(200).json(cart);
    }
    catch (err) {
        next(err);
    }
}
export async function handleAddToCart(req, res, next) {
    try {
        const input = addToCartSchema.parse(req.body);
        const cart = await addToCart(req.user, input);
        res.status(200).json(cart);
    }
    catch (err) {
        next(err);
    }
}
export async function handleUpdateCartItem(req, res, next) {
    try {
        const input = updateCartItemSchema.parse(req.body);
        const cart = await updateCartItem(req.user, req.params.dishId, input);
        res.status(200).json(cart);
    }
    catch (err) {
        next(err);
    }
}
export async function handleRemoveCartItem(req, res, next) {
    try {
        const cart = await removeCartItem(req.user, req.params.dishId);
        res.status(200).json(cart);
    }
    catch (err) {
        next(err);
    }
}
export async function handleClearCart(req, res, next) {
    try {
        const cart = await clearCart(req.user);
        res.status(200).json(cart);
    }
    catch (err) {
        next(err);
    }
}
