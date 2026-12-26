import { Router } from 'express';
import { handleGetMenu, handleSearchRestaurants } from '../controllers/restaurant.controller.js';
import { optionalAuth } from '../middleware/auth.middleware.js';
export const restaurantRouter = Router();
restaurantRouter.get('/', optionalAuth, handleSearchRestaurants);
restaurantRouter.get('/:restaurantId/menu', optionalAuth, handleGetMenu);
