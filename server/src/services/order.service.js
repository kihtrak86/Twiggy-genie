import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { CartModel, DishModel, OrderConfirmationModel, OrderModel, RestaurantModel, } from '../models/index.js';
import { CANCELLABLE_STATUSES, simulateOrderLifecycle, } from '../simulator/orderLifecycle.js';
import { calculateDeliveryEta } from '../utils/eta.js';
import { BadRequestError, ForbiddenError, GuardrailViolationError, NotFoundError, } from '../utils/errors.js';
import { getDefaultUserAddress } from './auth.service.js';
import { assertBudgetAllowedForUser, assertDishAllowedForUser, calculateCartPricing, HIGH_VALUE_THRESHOLD_INR, roundMoney, } from './cart.service.js';
async function validateAndLoadCartForCheckout(user) {
    const cart = await CartModel.findOne({ user_id: user.id }).lean();
    if (!cart || !cart.restaurant_id || cart.items.length === 0) {
        throw new BadRequestError('Your cart is empty. Add items before previewing or placing an order.', 'EMPTY_CART');
    }
    const restaurant = await RestaurantModel.findById(cart.restaurant_id).lean();
    if (!restaurant) {
        throw new NotFoundError('Restaurant in cart no longer exists', 'RESTAURANT_NOT_FOUND');
    }
    if (!restaurant.is_open) {
        throw new GuardrailViolationError('RESTAURANT_CLOSED', `Restaurant '${restaurant.name}' (${restaurant._id}) is closed and cannot accept new orders.`, { restaurant_id: restaurant._id, open_hours: restaurant.open_hours });
    }
    const dishIds = cart.items.map((i) => i.dish_id);
    const dishes = await DishModel.find({ _id: { $in: dishIds } }).lean();
    const dishMap = new Map(dishes.map((d) => [d._id, d]));
    const items = [];
    let subtotal = 0;
    for (const ci of cart.items) {
        const dish = dishMap.get(ci.dish_id);
        if (!dish) {
            throw new BadRequestError(`Dish '${ci.dish_id}' no longer exists`, 'INVALID_CART');
        }
        if (dish.restaurant_id !== restaurant._id) {
            throw new BadRequestError('Cart contains items from multiple restaurants', 'INVALID_CART');
        }
        assertDishAllowedForUser(dish, user);
        items.push({ ...dish, quantity: ci.quantity });
        subtotal += dish.price * ci.quantity;
    }
    items.sort((a, b) => a._id.localeCompare(b._id));
    const pricing = calculateCartPricing(subtotal);
    assertBudgetAllowedForUser(pricing.total_amount, user);
    const userAddress = await getDefaultUserAddress(user.id, user.city);
    const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
    const eta = calculateDeliveryEta({ lat: restaurant.lat, lng: restaurant.lng }, { lat: userAddress.lat, lng: userAddress.lng }, maxPrep);
    return { cart, restaurant, items, pricing, userAddress, eta };
}
export async function previewOrder(user, options) {
    const { cart, restaurant, items, pricing, userAddress, eta } = await validateAndLoadCartForCheckout(user);
    const confirmationId = `CONF-${crypto.randomUUID()}`;
    const now = new Date();
    const ttlMinutes = options?.ttlMinutes ?? env.CONFIRMATION_TTL_MINUTES;
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);
    const requiresHighValueApproval = pricing.total_amount > HIGH_VALUE_THRESHOLD_INR;
    const snapshotItems = items.map((i) => ({
        dish_id: i._id,
        name: i.name,
        unit_price: i.price,
        quantity: i.quantity,
        line_total: roundMoney(i.price * i.quantity),
    }));
    await OrderConfirmationModel.updateMany({ user_id: user.id, status: 'PENDING' }, { $set: { status: 'INVALIDATED' } });
    await OrderConfirmationModel.create({
        _id: confirmationId,
        user_id: user.id,
        restaurant_id: restaurant._id,
        cart_version: cart.version,
        cart_snapshot: {
            items: snapshotItems,
            delivery_address: {
                label: userAddress.label,
                address_line: userAddress.address_line,
                city: userAddress.city,
            },
        },
        subtotal: pricing.subtotal,
        delivery_fee: pricing.delivery_fee,
        taxes: pricing.taxes,
        total_amount: pricing.total_amount,
        eta_minutes: eta.eta_minutes,
        requires_high_value_approval: requiresHighValueApproval,
        created_at: now.toISOString(),
        expires_at: expiresAt.toISOString(),
        used_at: null,
        status: 'PENDING',
    });
    return {
        confirmation_id: confirmationId,
        cart_version: cart.version,
        restaurant: {
            id: restaurant._id,
            name: restaurant.name,
            city: restaurant.city,
            cuisine: restaurant.cuisine,
        },
        delivery_address: {
            label: userAddress.label,
            address_line: userAddress.address_line,
            city: userAddress.city,
        },
        items: snapshotItems,
        pricing,
        eta_minutes: eta.eta_minutes,
        requires_high_value_approval: requiresHighValueApproval,
        high_value_warning: requiresHighValueApproval
            ? `This order totals ₹${pricing.total_amount.toFixed(2)}, which exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Additional explicit user approval is required before placing.`
            : null,
        created_at: now.toISOString(),
        expires_at: expiresAt.toISOString(),
    };
}
/**
 * Atomic, backend-enforced order placement using MongoDB findOneAndUpdate CAS.
 * Prevents race conditions, duplicate orders, cross-user hijack, expiry, and cart mutation.
 */
export async function placeOrder(user, input, nowMs = Date.now()) {
    const confirmation = await OrderConfirmationModel.findById(input.confirmation_id).lean();
    if (!confirmation) {
        throw new GuardrailViolationError('INVALID_CONFIRMATION', 'Invalid confirmation ID. Call preview_order first to obtain a valid confirmation ID.');
    }
    if (confirmation.user_id !== user.id) {
        throw new ForbiddenError('This confirmation ID does not belong to the authenticated user.', 'CONFIRMATION_OWNERSHIP_MISMATCH');
    }
    if (confirmation.status === 'USED' || confirmation.used_at !== null) {
        throw new GuardrailViolationError('INVALID_CONFIRMATION', 'Confirmation ID has already been used. Confirmation IDs are strictly single-use.');
    }
    if (confirmation.status === 'INVALIDATED') {
        throw new GuardrailViolationError('INVALID_CONFIRMATION', 'Cart has changed since preview_order was called. Please call preview_order again.');
    }
    const expiresMs = new Date(confirmation.expires_at).getTime();
    if (confirmation.status === 'EXPIRED' || nowMs > expiresMs) {
        await OrderConfirmationModel.updateOne({ _id: confirmation._id }, { $set: { status: 'EXPIRED' } });
        throw new GuardrailViolationError('INVALID_CONFIRMATION', 'Confirmation ID has expired. Please call preview_order again to generate a fresh confirmation.');
    }
    const { cart, restaurant, items, pricing, userAddress } = await validateAndLoadCartForCheckout(user);
    if (cart.version !== confirmation.cart_version ||
        cart.restaurant_id !== confirmation.restaurant_id) {
        await OrderConfirmationModel.updateOne({ _id: confirmation._id }, { $set: { status: 'INVALIDATED' } });
        throw new GuardrailViolationError('INVALID_CONFIRMATION', 'Cart was modified after preview_order. Please call preview_order again before placing the order.');
    }
    if (Math.abs(pricing.total_amount - confirmation.total_amount) > 0.01) {
        await OrderConfirmationModel.updateOne({ _id: confirmation._id }, { $set: { status: 'INVALIDATED' } });
        throw new GuardrailViolationError('INVALID_CONFIRMATION', 'Order total changed since preview. Please preview the order again.');
    }
    if (confirmation.requires_high_value_approval && !input.high_value_confirmed) {
        throw new GuardrailViolationError('HIGH_VALUE_APPROVAL_REQUIRED', `Order total ₹${pricing.total_amount.toFixed(2)} exceeds ₹${HIGH_VALUE_THRESHOLD_INR} and requires explicit high-value confirmation (high_value_confirmed=true).`, { total_amount: pricing.total_amount, threshold: HIGH_VALUE_THRESHOLD_INR });
    }
    const nowIso = new Date(nowMs).toISOString();
    // Atomic single-use CAS claim with expiry guard
    const claimed = await OrderConfirmationModel.findOneAndUpdate({
        _id: confirmation._id,
        user_id: user.id,
        status: 'PENDING',
        used_at: null,
        expires_at: { $gt: nowIso },
    }, { $set: { status: 'USED', used_at: nowIso } }, { new: true }).lean();
    if (!claimed) {
        throw new GuardrailViolationError('INVALID_CONFIRMATION', 'Confirmation ID could not be claimed (already used, expired, or invalidated).');
    }
    const orderId = `ORD-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    await OrderModel.create({
        _id: orderId,
        user_id: user.id,
        restaurant_id: restaurant._id,
        confirmation_id: confirmation._id,
        address_snapshot: {
            label: userAddress.label,
            address_line: userAddress.address_line,
            city: userAddress.city,
            lat: userAddress.lat,
            lng: userAddress.lng,
        },
        status: 'PLACED',
        items: items.map((item) => ({
            dish_id: item._id,
            dish_name: item.name,
            unit_price: item.price,
            quantity: item.quantity,
            line_total: roundMoney(item.price * item.quantity),
        })),
        subtotal: pricing.subtotal,
        delivery_fee: pricing.delivery_fee,
        taxes: pricing.taxes,
        total_amount: pricing.total_amount,
        eta_minutes: confirmation.eta_minutes,
        placed_at: nowIso,
        updated_at: nowIso,
        cancelled_at: null,
        cancellation_reason: null,
    });
    await CartModel.updateOne({ _id: cart._id, user_id: user.id, version: confirmation.cart_version }, {
        $set: { restaurant_id: null, items: [] },
        $inc: { version: 1 },
    });
    return trackOrder(user, orderId, nowMs);
}
async function hydrateOrder(order, nowMs = Date.now()) {
    const sim = simulateOrderLifecycle(order.status, order.placed_at, order.eta_minutes, nowMs);
    let effectiveStatus = order.status;
    let updatedAt = order.updated_at;
    if (sim.status !== order.status) {
        effectiveStatus = sim.status;
        updatedAt = new Date(nowMs).toISOString();
        await OrderModel.updateOne({ _id: order._id }, { $set: { status: effectiveStatus, updated_at: updatedAt } });
    }
    const restaurant = (await RestaurantModel.findById(order.restaurant_id)
        .select('_id name city cuisine')
        .lean()) ?? {
        _id: order.restaurant_id,
        name: 'Unknown Restaurant',
        city: '',
        cuisine: '',
    };
    return {
        order_id: order._id,
        confirmation_id: order.confirmation_id,
        status: effectiveStatus,
        restaurant: {
            id: restaurant._id,
            name: restaurant.name,
            city: restaurant.city,
            cuisine: restaurant.cuisine,
        },
        delivery_address: {
            label: order.address_snapshot.label,
            address_line: order.address_snapshot.address_line,
            city: order.address_snapshot.city,
        },
        items: order.items.map((i) => ({
            dish_id: i.dish_id,
            name: i.dish_name,
            unit_price: i.unit_price,
            quantity: i.quantity,
            line_total: i.line_total,
        })),
        pricing: {
            subtotal: order.subtotal,
            delivery_fee: order.delivery_fee,
            taxes: order.taxes,
            total_amount: order.total_amount,
            currency: 'INR',
        },
        eta_minutes: order.eta_minutes,
        placed_at: order.placed_at,
        updated_at: updatedAt,
        cancelled_at: order.cancelled_at,
        cancellation_reason: order.cancellation_reason,
        tracking: sim,
    };
}
export async function trackOrder(user, orderId, nowMs = Date.now()) {
    const order = await OrderModel.findOne({
        _id: orderId,
        user_id: user.id,
    }).lean();
    if (!order) {
        throw new NotFoundError(`Order '${orderId}' not found`, 'ORDER_NOT_FOUND');
    }
    return hydrateOrder(order, nowMs);
}
export async function listUserOrders(user, nowMs = Date.now()) {
    const orders = await OrderModel.find({ user_id: user.id })
        .sort({ placed_at: -1 })
        .lean();
    return Promise.all(orders.map((order) => hydrateOrder(order, nowMs)));
}
export async function cancelOrder(user, orderId, reason, nowMs = Date.now()) {
    const order = await OrderModel.findOne({
        _id: orderId,
        user_id: user.id,
    }).lean();
    if (!order) {
        throw new NotFoundError(`Order '${orderId}' not found`, 'ORDER_NOT_FOUND');
    }
    const sim = simulateOrderLifecycle(order.status, order.placed_at, order.eta_minutes, nowMs);
    if (sim.status === 'CANCELLED') {
        throw new BadRequestError(`Order '${orderId}' is already cancelled.`, 'ORDER_ALREADY_CANCELLED');
    }
    if (!CANCELLABLE_STATUSES.has(sim.status)) {
        throw new BadRequestError(`Order '${orderId}' cannot be cancelled because it is already in '${sim.status}' state. Cancellation is only permitted during PLACED or ACCEPTED states.`, 'ORDER_NOT_CANCELLABLE', { current_status: sim.status, cancellable_statuses: Array.from(CANCELLABLE_STATUSES) });
    }
    const nowIso = new Date(nowMs).toISOString();
    // Atomic CAS guard prevents concurrent double-cancel or late-state cancellation race
    const updated = await OrderModel.findOneAndUpdate({
        _id: orderId,
        user_id: user.id,
        status: { $in: Array.from(CANCELLABLE_STATUSES) },
    }, {
        $set: {
            status: 'CANCELLED',
            updated_at: nowIso,
            cancelled_at: nowIso,
            cancellation_reason: reason?.trim() || 'Cancelled by user',
        },
    }, { new: true }).lean();
    if (!updated) {
        throw new BadRequestError(`Order '${orderId}' could not be cancelled (already cancelled or advanced past ACCEPTED).`, 'ORDER_NOT_CANCELLABLE');
    }
    return trackOrder(user, orderId, nowMs);
}
