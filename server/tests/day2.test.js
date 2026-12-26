import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/db/database.js';
import { verifyBearerToken } from '../src/middleware/auth.middleware.js';
import { DishModel, RestaurantModel } from '../src/models/index.js';
import { importDataset } from '../src/scripts/importDataset.js';
import { cancelOrder, placeOrder, previewOrder, trackOrder } from '../src/services/order.service.js';
const app = createApp();
let mongod;
async function makeEvalToken(profile) {
    const res = await request(app).post('/api/eval/token').send(profile).expect(200);
    return res.body.token;
}
before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDb(mongod.getUri());
    await importDataset();
});
after(async () => {
    await disconnectDb();
    await mongod.stop();
});
describe('Day 2 Commerce Backend — Cart, Guardrails, Confirmation Security & Order Lifecycle', () => {
    it('supports cart add/update/remove/clear and server-side total recalculation', async () => {
        const token = await makeEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
        // Add D0001 from R001 (price 343)
        const addRes = await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${token}`)
            .send({ dish_id: 'D0001', quantity: 1 })
            .expect(200);
        assert.equal(addRes.body.restaurant.id, 'R001');
        assert.equal(addRes.body.items.length, 1);
        assert.equal(addRes.body.pricing.subtotal, 343);
        assert.equal(addRes.body.pricing.delivery_fee, 25); // < 500
        assert.equal(addRes.body.pricing.taxes, 17.15); // 5% GST
        assert.equal(addRes.body.pricing.total_amount, 385.15);
        assert.ok(addRes.body.delivery_eta.eta_minutes > 10);
        // Update quantity to 2 -> subtotal 686 (>= 500 -> free delivery)
        const updRes = await request(app)
            .patch('/api/cart/items/D0001')
            .set('Authorization', `Bearer ${token}`)
            .send({ quantity: 2 })
            .expect(200);
        assert.equal(updRes.body.pricing.subtotal, 686);
        assert.equal(updRes.body.pricing.delivery_fee, 0);
        assert.equal(updRes.body.pricing.taxes, 34.3);
        assert.equal(updRes.body.pricing.total_amount, 720.3);
        // Remove item
        const delRes = await request(app)
            .delete('/api/cart/items/D0001')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        assert.equal(delRes.body.items.length, 0);
        assert.equal(delRes.body.restaurant, null);
        assert.equal(delRes.body.pricing.total_amount, 0);
    });
    it('enforces allergen, strict dietary (Jain/veg/eggetarian), closed restaurant, and unknown-allergen guardrails', async () => {
        const openRestaurants = await RestaurantModel.find({ is_open: true }).select('_id').lean();
        const openIds = openRestaurants.map((r) => r._id);
        const closedRestaurants = await RestaurantModel.find({ is_open: false }).select('_id').lean();
        const closedIds = closedRestaurants.map((r) => r._id);
        // Find a peanut dish on an open restaurant
        const peanutDish = await DishModel.findOne({
            restaurant_id: { $in: openIds },
            allergens: 'peanut',
        }).lean();
        assert.ok(peanutDish, 'Must find a peanut dish on an open restaurant');
        const peanutToken = await makeEvalToken({
            diet: 'nonveg',
            allergens: ['peanuts'],
            city: 'Bengaluru',
        });
        const allergenRes = await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${peanutToken}`)
            .send({ dish_id: peanutDish._id, quantity: 1 })
            .expect(422);
        assert.equal(allergenRes.body.error.code, 'ALLERGEN_VIOLATION');
        // Unknown allergen info treated conservatively for user with allergens
        await DishModel.create({
            _id: 'D_UNK_ALLERGEN',
            restaurant_id: 'R001',
            name: 'Mystery Special',
            veg_type: 'veg',
            jain_friendly: true,
            spice_level: 1,
            allergens: [],
            allergens_known: false,
            price: 200,
            prep_minutes: 15,
            rating: 4.2,
            is_available: true,
        });
        const unkRes = await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${peanutToken}`)
            .send({ dish_id: 'D_UNK_ALLERGEN', quantity: 1 })
            .expect(422);
        assert.equal(unkRes.body.error.code, 'ALLERGEN_VIOLATION');
        // Strict Jain check: D0001 is veg but jain_friendly=false -> must reject
        const jainToken = await makeEvalToken({ diet: 'jain', allergens: [], city: 'Bengaluru' });
        const jainRes = await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${jainToken}`)
            .send({ dish_id: 'D0001', quantity: 1 })
            .expect(422);
        assert.equal(jainRes.body.error.code, 'DIETARY_VIOLATION');
        // Eggetarian check: egg dish allowed, nonveg dish rejected
        const eggDish = await DishModel.findOne({
            restaurant_id: { $in: openIds },
            veg_type: 'egg',
        }).lean();
        const nonvegDish = await DishModel.findOne({
            restaurant_id: { $in: openIds },
            veg_type: 'nonveg',
        }).lean();
        assert.ok(eggDish && nonvegDish);
        const eggToken = await makeEvalToken({ diet: 'eggetarian', allergens: [], city: 'Bengaluru' });
        await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${eggToken}`)
            .send({ dish_id: eggDish._id, quantity: 1 })
            .expect(200);
        const nvRes = await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${eggToken}`)
            .send({ dish_id: nonvegDish._id, quantity: 1, replace_cart: true })
            .expect(422);
        assert.equal(nvRes.body.error.code, 'DIETARY_VIOLATION');
        // Closed restaurant check
        const closedDish = await DishModel.findOne({
            restaurant_id: { $in: closedIds },
        }).lean();
        assert.ok(closedDish);
        const openUserToken = await makeEvalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
        const closedRes = await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${openUserToken}`)
            .send({ dish_id: closedDish._id, quantity: 1 })
            .expect(422);
        assert.equal(closedRes.body.error.code, 'RESTAURANT_CLOSED');
    });
    it('enforces complete cart total budget limit and ₹2,000 high-value explicit re-approval', async () => {
        // Budget 360: D0001 price is 343 (<360), but with delivery (25) + 5% GST (17.15) = 385.15 > 360!
        const tightBudgetToken = await makeEvalToken({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
            budget: 360,
        });
        const budgetRes = await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${tightBudgetToken}`)
            .send({ dish_id: 'D0001', quantity: 1 })
            .expect(422);
        assert.equal(budgetRes.body.error.code, 'BUDGET_EXCEEDED');
        // High-value > ₹2,000 order (no budget cap, 7 x D0001 = 2401 + 5% GST = 2521.05)
        const highValueToken = await makeEvalToken({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
        });
        await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${highValueToken}`)
            .send({ dish_id: 'D0001', quantity: 7 })
            .expect(200);
        const previewRes = await request(app)
            .post('/api/orders/preview')
            .set('Authorization', `Bearer ${highValueToken}`)
            .expect(200);
        assert.equal(previewRes.body.requires_high_value_approval, true);
        assert.ok(previewRes.body.pricing.total_amount > 2000);
        // Placing without high_value_confirmed=true must fail
        const blockedRes = await request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${highValueToken}`)
            .send({ confirmation_id: previewRes.body.confirmation_id })
            .expect(422);
        assert.equal(blockedRes.body.error.code, 'HIGH_VALUE_APPROVAL_REQUIRED');
        // Placing with high_value_confirmed=true succeeds
        const placedRes = await request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${highValueToken}`)
            .send({
            confirmation_id: previewRes.body.confirmation_id,
            high_value_confirmed: true,
        })
            .expect(201);
        assert.equal(placedRes.body.status, 'PLACED');
    });
    it('enforces confirmation security: unknown ID, cross-user ownership, cart mutation, expiry, and single-use reuse', async () => {
        const tokenA = await makeEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
        const tokenB = await makeEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
        await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ dish_id: 'D0001', quantity: 1 })
            .expect(200);
        // 1. Unknown confirmation ID rejected
        await request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ confirmation_id: 'CONF-does-not-exist' })
            .expect(422);
        // 2. Preview order for User A
        const prev1 = await request(app)
            .post('/api/orders/preview')
            .set('Authorization', `Bearer ${tokenA}`)
            .expect(200);
        const conf1 = prev1.body.confirmation_id;
        // 3. Cross-user confirmation attempt by User B rejected (403)
        await request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${tokenB}`)
            .send({ confirmation_id: conf1 })
            .expect(403);
        // 4. Mutating cart after preview invalidates conf1
        await request(app)
            .patch('/api/cart/items/D0001')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ quantity: 2 })
            .expect(200);
        const mutatedRes = await request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ confirmation_id: conf1 })
            .expect(422);
        assert.equal(mutatedRes.body.error.code, 'INVALID_CONFIRMATION');
        // 5. Expired confirmation rejected
        const userA = await verifyBearerToken(`Bearer ${tokenA}`);
        const shortPreview = await previewOrder(userA, { ttlMinutes: 1 });
        const futureMs = Date.now() + 2 * 60 * 1000;
        await assert.rejects(() => placeOrder(userA, { confirmation_id: shortPreview.confirmation_id, high_value_confirmed: false }, futureMs), /expired/i);
        // 6. Fresh preview -> place succeeds once -> reuse fails
        const prev2 = await request(app)
            .post('/api/orders/preview')
            .set('Authorization', `Bearer ${tokenA}`)
            .expect(200);
        const conf2 = prev2.body.confirmation_id;
        const placed = await request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ confirmation_id: conf2 })
            .expect(201);
        assert.ok(placed.body.order_id.startsWith('ORD-'));
        // Reusing conf2 must fail
        const reuseRes = await request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ confirmation_id: conf2 })
            .expect(422);
        assert.equal(reuseRes.body.error.code, 'INVALID_CONFIRMATION');
    });
    it('simulates deterministic order lifecycle (PLACED -> DELIVERED), enforces cancellation rules, and isolates orders across users', async () => {
        const tokenA = await makeEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
        const tokenB = await makeEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
        const userA = await verifyBearerToken(`Bearer ${tokenA}`);
        await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ dish_id: 'D0001', quantity: 1 })
            .expect(200);
        const prev = await request(app)
            .post('/api/orders/preview')
            .set('Authorization', `Bearer ${tokenA}`)
            .expect(200);
        const t0 = Date.now();
        const order = await placeOrder(userA, { confirmation_id: prev.body.confirmation_id, high_value_confirmed: false }, t0);
        assert.equal(order.status, 'PLACED');
        // User B cannot track or cancel User A's order
        await request(app)
            .get(`/api/orders/${order.order_id}`)
            .set('Authorization', `Bearer ${tokenB}`)
            .expect(404);
        await request(app)
            .post(`/api/orders/${order.order_id}/cancel`)
            .set('Authorization', `Bearer ${tokenB}`)
            .expect(404);
        // Deterministic progression across all 5 stages
        const etaMs = order.eta_minutes * 60 * 1000;
        assert.equal((await trackOrder(userA, order.order_id, t0 + etaMs * 0.15)).status, 'ACCEPTED');
        assert.equal((await trackOrder(userA, order.order_id, t0 + etaMs * 0.4)).status, 'PREPARING');
        // Cancellation rejected in PREPARING state
        await assert.rejects(() => cancelOrder(userA, order.order_id, 'Too late', t0 + etaMs * 0.4), /cannot be cancelled/i);
        assert.equal((await trackOrder(userA, order.order_id, t0 + etaMs * 0.75)).status, 'OUT_FOR_DELIVERY');
        assert.equal((await trackOrder(userA, order.order_id, t0 + etaMs * 1.1)).status, 'DELIVERED');
        // Cancellation succeeds on a fresh PLACED order
        await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ dish_id: 'D0001', quantity: 1 })
            .expect(200);
        const prevCancel = await request(app)
            .post('/api/orders/preview')
            .set('Authorization', `Bearer ${tokenA}`)
            .expect(200);
        const freshOrder = await request(app)
            .post('/api/orders')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ confirmation_id: prevCancel.body.confirmation_id })
            .expect(201);
        const cancelled = await request(app)
            .post(`/api/orders/${freshOrder.body.order_id}/cancel`)
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ reason: 'Changed my mind' })
            .expect(200);
        assert.equal(cancelled.body.status, 'CANCELLED');
        assert.equal(cancelled.body.cancellation_reason, 'Changed my mind');
    });
});
