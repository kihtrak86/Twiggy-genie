import crypto from 'node:crypto';
import { CartModel, DishModel, OrderConfirmationModel, RestaurantModel, } from '../models/index.js';
import { findAllergenConflicts, isDishCompatibleWithDiet, } from '../utils/allergens.js';
import { calculateDeliveryEta } from '../utils/eta.js';
import { BadRequestError, ConflictError, GuardrailViolationError, NotFoundError, } from '../utils/errors.js';
import { getDefaultUserAddress } from './auth.service.js';
export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const FREE_DELIVERY_THRESHOLD_INR = 500;
export const STANDARD_DELIVERY_FEE_INR = 25;
export const GST_RATE = 0.05;
export const MAX_ITEM_QUANTITY = 50;
const MAX_CART_CAS_RETRIES = 5;
export function roundMoney(amount) {
    return Math.round(amount * 100) / 100;
}
export function calculateCartPricing(subtotal) {
    if (subtotal <= 0) {
        return {
            subtotal: 0,
            delivery_fee: 0,
            taxes: 0,
            total_amount: 0,
            currency: 'INR',
        };
    }
    const roundedSubtotal = roundMoney(subtotal);
    const deliveryFee = roundedSubtotal >= FREE_DELIVERY_THRESHOLD_INR ? 0 : STANDARD_DELIVERY_FEE_INR;
    const taxes = roundMoney(roundedSubtotal * GST_RATE);
    const totalAmount = roundMoney(roundedSubtotal + deliveryFee + taxes);
    return {
        subtotal: roundedSubtotal,
        delivery_fee: deliveryFee,
        taxes,
        total_amount: totalAmount,
        currency: 'INR',
    };
}
export function assertDishAllowedForUser(dish, user) {
    if (!dish.is_available) {
        throw new BadRequestError(`Dish '${dish.name}' (${dish._id}) is currently unavailable`, 'DISH_UNAVAILABLE');
    }
    const allergenCheck = findAllergenConflicts({ allergens: dish.allergens ?? [], allergens_known: dish.allergens_known }, user.allergens);
    if (!allergenCheck.safe) {
        if (allergenCheck.unknownAllergens) {
            throw new GuardrailViolationError('ALLERGEN_VIOLATION', `Cannot add '${dish.name}' (${dish._id}): allergen information is incomplete and your profile lists allergen restrictions (${user.allergens.join(', ')}).`, { dish_id: dish._id, user_allergens: user.allergens, unknown_allergens: true });
        }
        throw new GuardrailViolationError('ALLERGEN_VIOLATION', `Cannot add '${dish.name}' (${dish._id}): contains allergen(s) [${allergenCheck.conflicts.join(', ')}] restricted by your profile.`, { dish_id: dish._id, conflicts: allergenCheck.conflicts });
    }
    const dietOk = isDishCompatibleWithDiet({ veg_type: dish.veg_type, jain_friendly: dish.jain_friendly }, user.diet);
    if (!dietOk) {
        throw new GuardrailViolationError('DIETARY_VIOLATION', `Cannot add '${dish.name}' (${dish._id}): dish (${dish.veg_type}, jain_friendly=${dish.jain_friendly}) violates your '${user.diet}' dietary preference.`, {
            dish_id: dish._id,
            dish_veg_type: dish.veg_type,
            dish_jain_friendly: dish.jain_friendly,
            user_diet: user.diet,
        });
    }
}
export function assertBudgetAllowedForUser(totalAmount, user) {
    if (user.default_budget !== null && totalAmount > user.default_budget) {
        throw new GuardrailViolationError('BUDGET_EXCEEDED', `Cart total ₹${totalAmount.toFixed(2)} exceeds your configured budget limit of ₹${user.default_budget}.`, {
            total_amount: totalAmount,
            budget_limit: user.default_budget,
        });
    }
}
async function getOrCreateCart(userId) {
    const existing = await CartModel.findOne({ user_id: userId }).lean();
    if (existing)
        return existing;
    const id = crypto.randomUUID();
    try {
        const created = await CartModel.create({
            _id: id,
            user_id: userId,
            restaurant_id: null,
            version: 1,
            items: [],
        });
        return created.toObject();
    }
    catch {
        const retried = await CartModel.findOne({ user_id: userId }).lean();
        if (!retried)
            throw new Error('Failed to initialize cart');
        return retried;
    }
}
async function invalidatePendingConfirmations(userId) {
    await OrderConfirmationModel.updateMany({ user_id: userId, status: 'PENDING' }, { $set: { status: 'INVALIDATED' } });
}
function buildCartSummaryFromData(user, cartId, version, cartItems, dishes, restaurantDoc, userAddress) {
    const dishMap = new Map(dishes.map((d) => [d._id, d]));
    const items = [];
    for (const ci of cartItems) {
        const d = dishMap.get(ci.dish_id);
        if (!d)
            continue;
        items.push({
            dish_id: d._id,
            name: d.name,
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            spice_level: d.spice_level,
            allergens: d.allergens ?? [],
            allergens_known: Boolean(d.allergens_known),
            unit_price: d.price,
            quantity: ci.quantity,
            line_total: roundMoney(d.price * ci.quantity),
            prep_minutes: d.prep_minutes,
        });
    }
    items.sort((a, b) => a.dish_id.localeCompare(b.dish_id));
    let restaurant = null;
    let deliveryEta = null;
    let crossCityWarning = null;
    if (restaurantDoc && items.length > 0) {
        restaurant = {
            id: restaurantDoc._id,
            name: restaurantDoc.name,
            city: restaurantDoc.city,
            cuisine: restaurantDoc.cuisine,
            is_open: restaurantDoc.is_open,
            open_hours: restaurantDoc.open_hours,
        };
        if (userAddress) {
            const maxPrep = Math.max(...items.map((item) => item.prep_minutes));
            deliveryEta = calculateDeliveryEta({ lat: restaurantDoc.lat, lng: restaurantDoc.lng }, userAddress, maxPrep);
            if (restaurantDoc.city.toLowerCase() !== userAddress.city.toLowerCase()) {
                crossCityWarning = `Restaurant '${restaurantDoc.name}' is in ${restaurantDoc.city}, while your delivery address is in ${userAddress.city}.`;
            }
        }
    }
    const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
    const pricing = calculateCartPricing(subtotal);
    const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);
    return {
        cart_id: cartId,
        version,
        restaurant,
        items,
        item_count: itemCount,
        pricing,
        delivery_eta: deliveryEta,
        guardrails: {
            default_budget: user.default_budget,
            within_budget: user.default_budget === null || pricing.total_amount <= user.default_budget,
            requires_high_value_approval: pricing.total_amount > HIGH_VALUE_THRESHOLD_INR,
            cross_city_warning: crossCityWarning,
        },
    };
}
export async function viewCart(user) {
    const cart = await getOrCreateCart(user.id);
    const dishIds = cart.items.map((i) => i.dish_id);
    if (dishIds.length === 0 || !cart.restaurant_id) {
        return buildCartSummaryFromData(user, cart._id, cart.version, [], [], null, null);
    }
    const [dishes, restaurantDoc, userAddress] = await Promise.all([
        DishModel.find({ _id: { $in: dishIds } }).lean(),
        RestaurantModel.findById(cart.restaurant_id).lean(),
        getDefaultUserAddress(user.id, user.city),
    ]);
    return buildCartSummaryFromData(user, cart._id, cart.version, cart.items, dishes, restaurantDoc, userAddress);
}
export async function addToCart(user, input) {
    const dish = await DishModel.findById(input.dish_id).lean();
    if (!dish) {
        throw new NotFoundError(`Dish '${input.dish_id}' not found`, 'DISH_NOT_FOUND');
    }
    const restaurant = await RestaurantModel.findById(dish.restaurant_id).lean();
    if (!restaurant) {
        throw new NotFoundError('Restaurant for dish not found', 'RESTAURANT_NOT_FOUND');
    }
    if (!restaurant.is_open) {
        throw new GuardrailViolationError('RESTAURANT_CLOSED', `Restaurant '${restaurant.name}' (${restaurant._id}) is currently closed and cannot accept orders.`, { restaurant_id: restaurant._id, open_hours: restaurant.open_hours });
    }
    // Enforce allergen and dietary guardrails before modifying cart
    assertDishAllowedForUser(dish, user);
    const userAddress = await getDefaultUserAddress(user.id, user.city);
    for (let attempt = 0; attempt < MAX_CART_CAS_RETRIES; attempt++) {
        const cart = await getOrCreateCart(user.id);
        const switchingRestaurant = cart.restaurant_id !== null &&
            cart.items.length > 0 &&
            cart.restaurant_id !== restaurant._id;
        if (switchingRestaurant && !input.replace_cart) {
            throw new ConflictError(`Cart already contains items from restaurant '${cart.restaurant_id}'. Clear cart or set replace_cart=true to order from '${restaurant._id}'.`, 'CART_RESTAURANT_MISMATCH', { current_restaurant_id: cart.restaurant_id, requested_restaurant_id: restaurant._id });
        }
        // replace_cart=true always clears existing cart items (even for the same restaurant)
        const shouldReplace = input.replace_cart === true || switchingRestaurant;
        const existingItems = shouldReplace ? [] : [...cart.items];
        const existingIdx = existingItems.findIndex((i) => i.dish_id === dish._id);
        if (existingIdx >= 0) {
            const nextQty = existingItems[existingIdx].quantity + input.quantity;
            if (nextQty > MAX_ITEM_QUANTITY) {
                throw new BadRequestError(`Maximum quantity per dish is ${MAX_ITEM_QUANTITY} (requested total: ${nextQty}).`, 'MAX_QUANTITY_EXCEEDED', { dish_id: dish._id, max_quantity: MAX_ITEM_QUANTITY, requested_quantity: nextQty });
            }
            existingItems[existingIdx] = {
                dish_id: dish._id,
                quantity: nextQty,
            };
        }
        else {
            if (input.quantity > MAX_ITEM_QUANTITY) {
                throw new BadRequestError(`Maximum quantity per dish is ${MAX_ITEM_QUANTITY}.`, 'MAX_QUANTITY_EXCEEDED', { dish_id: dish._id, max_quantity: MAX_ITEM_QUANTITY, requested_quantity: input.quantity });
            }
            existingItems.push({ dish_id: dish._id, quantity: input.quantity });
        }
        // Fetch only other dishes not already loaded
        const otherDishIds = existingItems.map((i) => i.dish_id).filter((id) => id !== dish._id);
        const otherDishes = otherDishIds.length > 0
            ? await DishModel.find({ _id: { $in: otherDishIds } }).lean()
            : [];
        const allDishes = [dish, ...otherDishes];
        const dishPriceMap = new Map(allDishes.map((d) => [d._id, d.price]));
        const projectedSubtotal = existingItems.reduce((sum, i) => sum + (dishPriceMap.get(i.dish_id) ?? 0) * i.quantity, 0);
        const projectedPricing = calculateCartPricing(projectedSubtotal);
        // Enforce budget on complete cart total (subtotal + delivery + taxes)
        assertBudgetAllowedForUser(projectedPricing.total_amount, user);
        // Atomic optimistic-concurrency update prevents lost updates and concurrent budget bypass
        const updated = await CartModel.findOneAndUpdate({ _id: cart._id, user_id: user.id, version: cart.version }, {
            $set: { restaurant_id: restaurant._id, items: existingItems },
            $inc: { version: 1 },
        }, { new: true }).lean();
        if (!updated) {
            continue;
        }
        await invalidatePendingConfirmations(user.id);
        return buildCartSummaryFromData(user, updated._id, updated.version, existingItems, allDishes, restaurant, userAddress);
    }
    throw new ConflictError('Cart was modified concurrently. Please retry your request.', 'CART_CONFLICT');
}
export async function updateCartItem(user, dishId, input) {
    for (let attempt = 0; attempt < MAX_CART_CAS_RETRIES; attempt++) {
        const cart = await getOrCreateCart(user.id);
        const existingIdx = cart.items.findIndex((i) => i.dish_id === dishId);
        if (existingIdx < 0) {
            throw new NotFoundError(`Dish '${dishId}' is not in your cart`, 'CART_ITEM_NOT_FOUND');
        }
        const nextItems = [...cart.items];
        let allDishes = [];
        let restaurantDoc = null;
        let userAddress = null;
        if (input.quantity === 0) {
            nextItems.splice(existingIdx, 1);
            if (nextItems.length > 0 && cart.restaurant_id) {
                const ids = nextItems.map((i) => i.dish_id);
                [allDishes, restaurantDoc, userAddress] = await Promise.all([
                    DishModel.find({ _id: { $in: ids } }).lean(),
                    RestaurantModel.findById(cart.restaurant_id).lean(),
                    getDefaultUserAddress(user.id, user.city),
                ]);
            }
        }
        else {
            const allDishIds = nextItems.map((i) => i.dish_id);
            [allDishes, restaurantDoc, userAddress] = await Promise.all([
                DishModel.find({ _id: { $in: allDishIds } }).lean(),
                cart.restaurant_id
                    ? RestaurantModel.findById(cart.restaurant_id).lean()
                    : Promise.resolve(null),
                getDefaultUserAddress(user.id, user.city),
            ]);
            if (restaurantDoc && !restaurantDoc.is_open) {
                throw new GuardrailViolationError('RESTAURANT_CLOSED', `Restaurant '${restaurantDoc.name}' (${restaurantDoc._id}) is currently closed and cannot accept orders.`, { restaurant_id: restaurantDoc._id, open_hours: restaurantDoc.open_hours });
            }
            const dish = allDishes.find((d) => d._id === dishId);
            if (!dish) {
                throw new NotFoundError(`Dish '${dishId}' not found`, 'DISH_NOT_FOUND');
            }
            assertDishAllowedForUser(dish, user);
            nextItems[existingIdx] = { dish_id: dishId, quantity: input.quantity };
            const dishPriceMap = new Map(allDishes.map((d) => [d._id, d.price]));
            const projectedSubtotal = nextItems.reduce((sum, i) => sum + (dishPriceMap.get(i.dish_id) ?? 0) * i.quantity, 0);
            const projectedPricing = calculateCartPricing(projectedSubtotal);
            assertBudgetAllowedForUser(projectedPricing.total_amount, user);
        }
        const updated = await CartModel.findOneAndUpdate({ _id: cart._id, user_id: user.id, version: cart.version }, {
            $set: {
                items: nextItems,
                restaurant_id: nextItems.length === 0 ? null : cart.restaurant_id,
            },
            $inc: { version: 1 },
        }, { new: true }).lean();
        if (!updated) {
            continue;
        }
        await invalidatePendingConfirmations(user.id);
        return buildCartSummaryFromData(user, updated._id, updated.version, nextItems, allDishes, nextItems.length === 0 ? null : restaurantDoc, userAddress);
    }
    throw new ConflictError('Cart was modified concurrently. Please retry your request.', 'CART_CONFLICT');
}
export async function removeCartItem(user, dishId) {
    return updateCartItem(user, dishId, { quantity: 0 });
}
export async function clearCart(user) {
    const cart = await getOrCreateCart(user.id);
    const updated = await CartModel.findOneAndUpdate({ _id: cart._id, user_id: user.id }, {
        $set: { restaurant_id: null, items: [] },
        $inc: { version: 1 },
    }, { new: true }).lean();
    await invalidatePendingConfirmations(user.id);
    return buildCartSummaryFromData(user, cart._id, updated?.version ?? cart.version + 1, [], [], null, null);
}
