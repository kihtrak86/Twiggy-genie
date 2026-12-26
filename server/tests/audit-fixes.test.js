import { MongoMemoryServer } from 'mongodb-memory-server';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/db/database.js';
import { createInProcessMcpSession } from '../src/mcp/inProcessClient.js';
import { DishModel, RestaurantModel } from '../src/models/index.js';
import { importDataset } from '../src/scripts/importDataset.js';
import { addToCart, updateCartItem } from '../src/services/cart.service.js';
import { cancelOrder, placeOrder, previewOrder } from '../src/services/order.service.js';
import { verifyBearerToken } from '../src/middleware/auth.middleware.js';

let mongod;
let app;

before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDb(mongod.getUri());
    await importDataset();
    app = createApp();
});

after(async () => {
    await disconnectDb();
    await mongod?.stop();
});

describe('Audit P0/P1 Hardening Verification', () => {
    it('POST /api/eval/token accepts budget:null, alternate diet casing, and expanded allergen aliases', async () => {
        const res = await request(app)
            .post('/api/eval/token')
            .send({ diet: 'Non-Veg', allergens: ['Curd', 'Groundnuts', 'Tofu'], city: 'Bengaluru', budget: null });
        assert.equal(res.status, 200);
        assert.ok(res.body.token);

        const meRes = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${res.body.token}`);
        assert.equal(meRes.status, 200);
        assert.equal(meRes.body.user.diet, 'nonveg');
        assert.equal(meRes.body.user.default_budget, null);
        assert.deepEqual(meRes.body.user.allergens.sort(), ['dairy', 'peanut', 'soy']);
    });

    it('search_restaurants open_only=false returns both open and closed restaurants and does not silently hide above default_budget', async () => {
        const tokenRes = await request(app)
            .post('/api/eval/token')
            .send({ diet: 'nonveg', allergens: [], city: 'Hyderabad', budget: 50 });
        assert.equal(tokenRes.status, 200);

        const res = await request(app)
            .get('/api/restaurants?city=Hyderabad&open_only=false&limit=50')
            .set('Authorization', `Bearer ${tokenRes.body.token}`);
        assert.equal(res.status, 200);
        const restaurants = res.body.restaurants;
        assert.ok(restaurants.length > 0, 'Should return restaurants even when default_budget is ₹50');
        const hasOpen = restaurants.some((r) => r.is_open === true);
        const hasClosed = restaurants.some((r) => r.is_open === false);
        assert.ok(hasOpen, 'open_only=false must still include open restaurants');
        assert.ok(hasClosed, 'open_only=false must include closed restaurants');
        assert.equal(typeof restaurants[0].within_budget, 'boolean');
    });

    it('MCP tools expose annotations and _data_notice on search_restaurants and get_menu', async () => {
        const tokenRes = await request(app)
            .post('/api/eval/token')
            .send({ diet: 'nonveg', allergens: [], city: 'Hyderabad', budget: 1000 });
        const user = await verifyBearerToken(`Bearer ${tokenRes.body.token}`);
        const session = await createInProcessMcpSession(user);
        try {
            const { tools } = await session.client.listTools();
            const searchTool = tools.find((t) => t.name === 'search_restaurants');
            const cancelTool = tools.find((t) => t.name === 'cancel_order');
            assert.equal(searchTool?.annotations?.readOnlyHint, true);
            assert.equal(cancelTool?.annotations?.destructiveHint, true);

            const searchRes = await session.client.callTool({
                name: 'search_restaurants',
                arguments: { city: 'Hyderabad', limit: 3 },
            });
            const parsedSearch = JSON.parse(searchRes.content[0].text);
            assert.ok(parsedSearch._data_notice, 'search_restaurants should include _data_notice');

            const menuRes = await session.client.callTool({
                name: 'get_menu',
                arguments: { restaurant_id: 'R001' },
            });
            const parsedMenu = JSON.parse(menuRes.content[0].text);
            assert.ok(parsedMenu._data_notice, 'get_menu should include _data_notice');
        }
        finally {
            await session.close();
        }
    });

    it('updateCartItem blocks closed restaurants, cart items include allergens_known, and concurrent cancelOrder is atomic', async () => {
        const openRest = await RestaurantModel.findOne({ is_open: true }).lean();
        const dish = await DishModel.findOne({ restaurant_id: openRest._id, is_available: true }).lean();

        const tokenRes = await request(app)
            .post('/api/eval/token')
            .send({ diet: 'nonveg', allergens: [], city: openRest.city, budget: 5000 });
        const user = await verifyBearerToken(`Bearer ${tokenRes.body.token}`);

        const cart = await addToCart(user, { dish_id: dish._id, quantity: 1, replace_cart: true });
        assert.equal(typeof cart.items[0].allergens_known, 'boolean');
        assert.equal(cart.guardrails.cross_city_warning, null);

        // Temporarily close restaurant and verify updateCartItem rejects quantity increase
        await RestaurantModel.updateOne({ _id: openRest._id }, { $set: { is_open: false } });
        await assert.rejects(
            () => updateCartItem(user, dish._id, { quantity: 2 }),
            (err) => err?.code === 'RESTAURANT_CLOSED',
        );
        await RestaurantModel.updateOne({ _id: openRest._id }, { $set: { is_open: true } });

        // Place order and fire 2 concurrent cancelOrder calls — only 1 should succeed
        const preview = await previewOrder(user);
        const order = await placeOrder(user, { confirmation_id: preview.confirmation_id, high_value_confirmed: false });
        const results = await Promise.allSettled([
            cancelOrder(user, order.order_id, 'First cancel'),
            cancelOrder(user, order.order_id, 'Second cancel'),
        ]);
        const fulfilled = results.filter((r) => r.status === 'fulfilled');
        const rejected = results.filter((r) => r.status === 'rejected');
        assert.equal(fulfilled.length, 1);
        assert.equal(rejected.length, 1);
    });
});
