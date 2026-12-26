import { DishModel, RestaurantModel } from '../models/index.js';
import { findAllergenConflicts, isDishCompatibleWithDiet, } from '../utils/allergens.js';
import { getCityCoords } from '../utils/cityCentroids.js';
import { calculateDeliveryEta } from '../utils/eta.js';
import { NotFoundError } from '../utils/errors.js';
import { getDefaultUserAddress } from './auth.service.js';
function escapeRegex(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
async function getEffectiveUserCoords(user, requestedCity) {
    if (user) {
        const addr = await getDefaultUserAddress(user.id, user.city);
        if (!requestedCity || addr.city.toLowerCase() === requestedCity.toLowerCase()) {
            return { lat: addr.lat, lng: addr.lng };
        }
    }
    return getCityCoords(requestedCity ?? user?.city ?? 'Hyderabad');
}
export async function searchRestaurants(params, user) {
    const effectiveCity = params.city ?? user?.city;
    const effectiveDiet = params.diet ?? (params.veg_only ? 'veg' : user?.diet);
    const userAllergens = user?.allergens ?? [];
    const filter = {};
    if (effectiveCity) {
        filter.city = { $regex: new RegExp(`^${escapeRegex(effectiveCity.trim())}$`, 'i') };
    }
    if (params.cuisine) {
        filter.cuisine = { $regex: new RegExp(escapeRegex(params.cuisine.trim()), 'i') };
    }
    if (params.price_band !== undefined) {
        filter.price_band = { $lte: params.price_band };
    }
    if (params.min_rating !== undefined) {
        filter.rating = { $gte: params.min_rating };
    }
    // open_only=true restricts to open restaurants; open_only=false returns both open and closed (open sorted first)
    if (params.open_only === true) {
        filter.is_open = true;
    }
    // Run address lookup and restaurant query in parallel to cut Atlas round-trips
    const [userCoords, restaurants] = await Promise.all([
        getEffectiveUserCoords(user, effectiveCity),
        RestaurantModel.find(filter)
            .sort({ rating: -1, _id: 1 })
            .lean(),
    ]);
    if (restaurants.length === 0)
        return [];
    // Push coarse dish filters directly into MongoDB to minimize network payload
    const restaurantIds = restaurants.map((r) => r._id);
    const dishFilter = {
        restaurant_id: { $in: restaurantIds },
        is_available: true,
    };
    if (effectiveDiet === 'jain') {
        dishFilter.veg_type = 'veg';
        dishFilter.jain_friendly = true;
    }
    else if (effectiveDiet === 'veg') {
        dishFilter.veg_type = 'veg';
    }
    else if (effectiveDiet === 'eggetarian') {
        dishFilter.veg_type = { $in: ['veg', 'egg'] };
    }
    // Only filter dishes by price when max_budget is explicitly requested;
    // profile default_budget is enforced strictly in cart/order guardrails and surfaced via within_budget.
    if (params.max_budget !== undefined) {
        dishFilter.price = { $lte: params.max_budget };
    }
    if (params.min_spice_level !== undefined || params.max_spice_level !== undefined) {
        const spiceFilter = {};
        if (params.min_spice_level !== undefined)
            spiceFilter.$gte = params.min_spice_level;
        if (params.max_spice_level !== undefined)
            spiceFilter.$lte = params.max_spice_level;
        dishFilter.spice_level = spiceFilter;
    }
    const allDishes = await DishModel.find(dishFilter)
        .select('_id restaurant_id name veg_type jain_friendly spice_level allergens allergens_known price prep_minutes')
        .lean();
    const dishesByRestaurant = new Map();
    for (const dish of allDishes) {
        const list = dishesByRestaurant.get(dish.restaurant_id);
        if (list)
            list.push(dish);
        else
            dishesByRestaurant.set(dish.restaurant_id, [dish]);
    }
    const queryLower = params.query?.trim().toLowerCase();
    const results = [];
    for (const r of restaurants) {
        const rDishes = dishesByRestaurant.get(r._id) ?? [];
        const restaurantNameMatches = !queryLower ||
            r.name.toLowerCase().includes(queryLower) ||
            r.cuisine.toLowerCase().includes(queryLower);
        const matchingDishes = rDishes.filter((d) => {
            if (effectiveDiet &&
                !isDishCompatibleWithDiet({ veg_type: d.veg_type, jain_friendly: d.jain_friendly }, effectiveDiet)) {
                return false;
            }
            const allergenCheck = findAllergenConflicts({ allergens: d.allergens ?? [], allergens_known: d.allergens_known }, userAllergens);
            if (!allergenCheck.safe) {
                return false;
            }
            if (queryLower && !restaurantNameMatches && !d.name.toLowerCase().includes(queryLower)) {
                return false;
            }
            return true;
        });
        if (matchingDishes.length === 0) {
            continue;
        }
        const avgPrep = matchingDishes.reduce((sum, d) => sum + d.prep_minutes, 0) / matchingDishes.length;
        const minPrep = Math.min(...matchingDishes.map((d) => d.prep_minutes));
        const eta = calculateDeliveryEta({ lat: r.lat, lng: r.lng }, userCoords, params.max_eta_minutes !== undefined ? minPrep : avgPrep);
        if (params.max_eta_minutes !== undefined && eta.eta_minutes > params.max_eta_minutes) {
            continue;
        }
        const minPrice = Math.min(...matchingDishes.map((d) => d.price));
        const userBudget = params.max_budget ?? user?.default_budget ?? null;
        results.push({
            id: r._id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            open_hours: r.open_hours,
            is_open: r.is_open,
            price_band: r.price_band,
            delivery_eta: eta,
            matching_dish_count: matchingDishes.length,
            min_matching_dish_price: minPrice,
            within_budget: userBudget === null || minPrice <= userBudget,
        });
    }
    results.sort((a, b) => {
        if (a.is_open !== b.is_open)
            return a.is_open ? -1 : 1;
        if (b.rating !== a.rating)
            return b.rating - a.rating;
        return a.delivery_eta.eta_minutes - b.delivery_eta.eta_minutes;
    });
    return results.slice(0, params.limit);
}
export async function getRestaurantMenu(restaurantId, params, user) {
    // Fetch restaurant, menu dishes, and user address in parallel
    const [restaurant, rawDishes, userAddrCoords] = await Promise.all([
        RestaurantModel.findById(restaurantId).lean(),
        DishModel.find({ restaurant_id: restaurantId })
            .sort({ rating: -1, price: 1 })
            .lean(),
        getEffectiveUserCoords(user),
    ]);
    if (!restaurant) {
        throw new NotFoundError(`Restaurant '${restaurantId}' not found`, 'RESTAURANT_NOT_FOUND');
    }
    const effectiveDiet = params.diet ?? user?.diet;
    const userAllergens = user?.allergens ?? [];
    const queryLower = params.query?.trim().toLowerCase();
    let dishes = rawDishes.map((d) => {
        const dietCompatible = effectiveDiet
            ? isDishCompatibleWithDiet({ veg_type: d.veg_type, jain_friendly: d.jain_friendly }, effectiveDiet)
            : true;
        const allergenCheck = findAllergenConflicts({ allergens: d.allergens ?? [], allergens_known: d.allergens_known }, userAllergens);
        return {
            id: d._id,
            restaurant_id: d.restaurant_id,
            name: d.name,
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            spice_level: d.spice_level,
            allergens: d.allergens ?? [],
            allergens_known: d.allergens_known,
            price: d.price,
            prep_minutes: d.prep_minutes,
            rating: d.rating,
            is_available: d.is_available,
            diet_compatible: dietCompatible,
            allergen_safe: allergenCheck.safe,
            allergen_conflicts: allergenCheck.conflicts,
        };
    });
    if (params.safe_only) {
        dishes = dishes.filter((d) => d.diet_compatible && d.allergen_safe && d.is_available);
    }
    if (params.max_price !== undefined) {
        dishes = dishes.filter((d) => d.price <= params.max_price);
    }
    if (params.min_spice_level !== undefined) {
        dishes = dishes.filter((d) => d.spice_level >= params.min_spice_level);
    }
    if (params.max_spice_level !== undefined) {
        dishes = dishes.filter((d) => d.spice_level <= params.max_spice_level);
    }
    if (queryLower) {
        dishes = dishes.filter((d) => d.name.toLowerCase().includes(queryLower));
    }
    const avgPrep = rawDishes.length > 0
        ? rawDishes.reduce((sum, d) => sum + d.prep_minutes, 0) / rawDishes.length
        : 15;
    const userCoords = user && user.city.toLowerCase() === restaurant.city.toLowerCase()
        ? userAddrCoords
        : getCityCoords(restaurant.city);
    const deliveryEta = calculateDeliveryEta({ lat: restaurant.lat, lng: restaurant.lng }, userCoords, avgPrep);
    return {
        restaurant: {
            id: restaurant._id,
            name: restaurant.name,
            city: restaurant.city,
            cuisine: restaurant.cuisine,
            description: restaurant.description,
            lat: restaurant.lat,
            lng: restaurant.lng,
            rating: restaurant.rating,
            open_hours: restaurant.open_hours,
            is_open: restaurant.is_open,
            price_band: restaurant.price_band,
            delivery_eta: deliveryEta,
        },
        dishes,
        total_dishes: dishes.length,
    };
}
