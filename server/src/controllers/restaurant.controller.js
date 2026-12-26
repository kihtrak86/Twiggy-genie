import { getRestaurantMenu, searchRestaurants } from '../services/restaurant.service.js';
import { menuQuerySchema, restaurantSearchSchema } from '../validators/restaurant.validator.js';
export async function handleSearchRestaurants(req, res, next) {
    try {
        const params = restaurantSearchSchema.parse(req.query);
        const restaurants = await searchRestaurants(params, req.user);
        res.status(200).json({
            count: restaurants.length,
            restaurants,
        });
    }
    catch (err) {
        next(err);
    }
}
export async function handleGetMenu(req, res, next) {
    try {
        const params = menuQuerySchema.parse(req.query);
        const menu = await getRestaurantMenu(req.params.restaurantId, params, req.user);
        res.status(200).json(menu);
    }
    catch (err) {
        next(err);
    }
}
