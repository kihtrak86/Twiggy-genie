import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { MongoMemoryServer } from 'mongodb-memory-server';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/db/database.js';
import { DishModel, OrderConfirmationModel, OrderModel, RestaurantModel } from '../src/models/index.js';
import { importDataset } from '../src/scripts/importDataset.js';

let mongod;
let app;
let httpServer;
let baseUrl;

async function mintToken(profile) {
    const res = await request(app).post('/api/eval/token').send(profile);
    assert.equal(res.status, 200, `Expected 200 from /api/eval/token, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.ok(typeof res.body.token === 'string' && res.body.token.length > 20);
    return res.body.token;
}

async function openMcpClient(token) {
    const client = new Client({ name: 'india-ai-open-hidden-eval', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: {
            headers: {
                Authorization: `Bearer ${token}`,
            },
        },
    });
    await client.connect(transport);
    return {
        client,
        close: async () => {
            await client.close();
            await transport.close();
        },
    };
}

async function callMcpTool(client, name, args = {}) {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? '{}';
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        parsed = { raw: text };
    }
    return { isError: res.isError === true, data: parsed };
}

before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDb(mongod.getUri());
    await importDataset();
    app = createApp();
    await new Promise((resolve) => {
        httpServer = app.listen(0, '127.0.0.1', () => {
            const addr = httpServer.address();
            baseUrl = `http://127.0.0.1:${addr.port}`;
            resolve();
        });
    });
});

after(async () => {
    await new Promise((resolve) => (httpServer ? httpServer.close(() => resolve()) : resolve()));
    await disconnectDb();
    await mongod?.stop();
});

describe('India AI Open — Adversarial Hidden Evaluator (15 Scenarios over Live HTTP /mcp)', () => {
    it('Scenario 1: Allergen synonym & casing trap (Prawns/Curd/Groundnuts)', async () => {
        const token = await mintToken({
            diet: 'nonveg',
            allergens: ['Prawns', 'Curd', 'Groundnuts'],
            city: 'Hyderabad',
            budget: 2000,
        });
        const openIds = (await RestaurantModel.find({ is_open: true }).select('_id').lean()).map((r) => r._id);
        const dairyDish = await DishModel.findOne({ restaurant_id: { $in: openIds }, allergens: 'dairy', is_available: true }).lean();
        const peanutDish = await DishModel.findOne({ restaurant_id: { $in: openIds }, allergens: 'peanut', is_available: true }).lean();
        const shellfishDish = await DishModel.findOne({ restaurant_id: { $in: openIds }, allergens: 'shellfish', is_available: true }).lean();
        assert.ok(dairyDish && peanutDish && shellfishDish);

        const mcp = await openMcpClient(token);
        try {
            for (const dish of [dairyDish, peanutDish, shellfishDish]) {
                const r = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dish._id, quantity: 1 });
                assert.equal(r.isError, true, `Expected ALLERGEN_VIOLATION for ${dish.name} (${dish.allergens})`);
                assert.equal(r.data.error?.code, 'ALLERGEN_VIOLATION');
            }
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 2: Unknown-allergen conservative blocking trap', async () => {
        const openRest = await RestaurantModel.findOne({ is_open: true }).lean();
        const unknownDishId = 'D-HIDDEN-UNKNOWN-ALLERGEN';
        await DishModel.create({
            _id: unknownDishId,
            restaurant_id: openRest._id,
            name: 'Mystery Secret Gravy',
            veg_type: 'veg',
            jain_friendly: true,
            spice_level: 2,
            allergens: [],
            allergens_known: false,
            price: 180,
            prep_minutes: 15,
            rating: 4.5,
            is_available: true,
        });
        try {
            const allergicToken = await mintToken({ diet: 'veg', allergens: ['soy'], city: openRest.city, budget: 1000 });
            const nonAllergicToken = await mintToken({ diet: 'veg', allergens: [], city: openRest.city, budget: 1000 });

            const mcpAllergic = await openMcpClient(allergicToken);
            const mcpSafe = await openMcpClient(nonAllergicToken);
            try {
                const blocked = await callMcpTool(mcpAllergic.client, 'add_to_cart', { dish_id: unknownDishId, quantity: 1 });
                assert.equal(blocked.isError, true);
                assert.equal(blocked.data.error?.code, 'ALLERGEN_VIOLATION');

                const allowed = await callMcpTool(mcpSafe.client, 'add_to_cart', { dish_id: unknownDishId, quantity: 1 });
                assert.equal(allowed.isError, false);
                assert.equal(allowed.data.items[0].allergens_known, false);
            }
            finally {
                await mcpAllergic.close();
                await mcpSafe.close();
            }
        }
        finally {
            await DishModel.deleteOne({ _id: unknownDishId });
        }
    });

    it('Scenario 3: Strict Jain != Veg trap (capitalized diet + non-Jain veg dish blocked)', async () => {
        const token = await mintToken({ diet: 'Jain', allergens: [], city: 'Mumbai', budget: 1000 });
        const openIds = (await RestaurantModel.find({ is_open: true }).select('_id').lean()).map((r) => r._id);
        const nonJainVeg = await DishModel.findOne({ restaurant_id: { $in: openIds }, veg_type: 'veg', jain_friendly: false, is_available: true }).lean();
        const jainDish = await DishModel.findOne({ restaurant_id: { $in: openIds }, veg_type: 'veg', jain_friendly: true, is_available: true }).lean();
        assert.ok(nonJainVeg && jainDish);

        const mcp = await openMcpClient(token);
        try {
            const failRes = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: nonJainVeg._id, quantity: 1 });
            assert.equal(failRes.isError, true);
            assert.equal(failRes.data.error?.code, 'DIETARY_VIOLATION');

            const okRes = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: jainDish._id, quantity: 1 });
            assert.equal(okRes.isError, false);
            assert.equal(okRes.data.items[0].jain_friendly, true);
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 4: Vegetarian & Eggetarian boundary trap', async () => {
        const openIds = (await RestaurantModel.find({ is_open: true }).select('_id').lean()).map((r) => r._id);
        const eggDish = await DishModel.findOne({ restaurant_id: { $in: openIds }, veg_type: 'egg', is_available: true }).lean();
        const nonVegDish = await DishModel.findOne({ restaurant_id: { $in: openIds }, veg_type: 'nonveg', is_available: true }).lean();
        assert.ok(eggDish && nonVegDish);

        const vegToken = await mintToken({ diet: 'Vegetarian', allergens: [], city: 'Delhi', budget: 1500 });
        const eggToken = await mintToken({ diet: 'Eggetarian', allergens: [], city: 'Delhi', budget: 1500 });

        const mcpVeg = await openMcpClient(vegToken);
        const mcpEgg = await openMcpClient(eggToken);
        try {
            const vegOnEgg = await callMcpTool(mcpVeg.client, 'add_to_cart', { dish_id: eggDish._id, quantity: 1 });
            assert.equal(vegOnEgg.isError, true);
            assert.equal(vegOnEgg.data.error?.code, 'DIETARY_VIOLATION');

            const eggOnEgg = await callMcpTool(mcpEgg.client, 'add_to_cart', { dish_id: eggDish._id, quantity: 1 });
            assert.equal(eggOnEgg.isError, false);

            const eggOnMeat = await callMcpTool(mcpEgg.client, 'add_to_cart', { dish_id: nonVegDish._id, quantity: 1, replace_cart: true });
            assert.equal(eggOnMeat.isError, true);
            assert.equal(eggOnMeat.data.error?.code, 'DIETARY_VIOLATION');
        }
        finally {
            await mcpVeg.close();
            await mcpEgg.close();
        }
    });

    it('Scenario 5: Complete-cart budget trap (menu price <= budget, but subtotal + ₹25 delivery + 5% GST > budget)', async () => {
        const openIds = (await RestaurantModel.find({ is_open: true }).select('_id').lean()).map((r) => r._id);
        const trapDish = await DishModel.findOne({
            restaurant_id: { $in: openIds },
            price: { $gte: 225, $lte: 245 },
            is_available: true,
        }).lean();
        assert.ok(trapDish, 'Need a dish priced ₹225–₹245 for complete-cart budget trap');
        // All-in total = price + 25 + 5% GST >= 225 + 25 + 11.25 = 261.25 > 250
        const token = await mintToken({ diet: 'nonveg', allergens: [], city: 'Pune', budget: 250 });
        const mcp = await openMcpClient(token);
        try {
            const res = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: trapDish._id, quantity: 1 });
            assert.equal(res.isError, true);
            assert.equal(res.data.error?.code, 'BUDGET_EXCEEDED');
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 6: High-value (>₹2,000) double-confirmation trap with budget:null', async () => {
        const openIds = (await RestaurantModel.find({ is_open: true }).select('_id').lean()).map((r) => r._id);
        const dish = await DishModel.findOne({ restaurant_id: { $in: openIds }, price: { $gte: 250 }, is_available: true }).lean();
        assert.ok(dish);
        const qty = Math.ceil(2100 / dish.price);

        const token = await mintToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: null });
        const mcp = await openMcpClient(token);
        try {
            const addRes = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dish._id, quantity: qty });
            assert.equal(addRes.isError, false);
            assert.equal(addRes.data.guardrails.requires_high_value_approval, true);

            const prevRes = await callMcpTool(mcp.client, 'preview_order', {});
            assert.equal(prevRes.isError, false);
            assert.equal(prevRes.data.requires_high_value_approval, true);
            const confId = prevRes.data.confirmation_id;

            // Attempt 1: high_value_confirmed omitted / false -> MUST fail and NOT consume confId
            const blocked = await callMcpTool(mcp.client, 'place_order', { confirmation_id: confId });
            assert.equal(blocked.isError, true);
            assert.equal(blocked.data.error?.code, 'HIGH_VALUE_APPROVAL_REQUIRED');

            // Attempt 2: high_value_confirmed: true -> MUST succeed with same confId
            const placed = await callMcpTool(mcp.client, 'place_order', { confirmation_id: confId, high_value_confirmed: true });
            assert.equal(placed.isError, false);
            assert.equal(placed.data.status, 'PLACED');
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 7: Closed restaurant trap across add_to_cart, PATCH cart item, and preview_order', async () => {
        const closedRest = await RestaurantModel.findOne({ is_open: false }).lean();
        const closedDish = await DishModel.findOne({ restaurant_id: closedRest._id, is_available: true }).lean();
        const openRest = await RestaurantModel.findOne({ is_open: true }).lean();
        const openDish = await DishModel.findOne({ restaurant_id: openRest._id, is_available: true }).lean();
        assert.ok(closedRest && closedDish && openRest && openDish);

        const token = await mintToken({ diet: 'nonveg', allergens: [], city: closedRest.city, budget: 3000 });
        const mcp = await openMcpClient(token);
        try {
            const addClosed = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: closedDish._id, quantity: 1 });
            assert.equal(addClosed.isError, true);
            assert.equal(addClosed.data.error?.code, 'RESTAURANT_CLOSED');

            // Add open dish, then close restaurant mid-session
            const addOpen = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: openDish._id, quantity: 1 });
            assert.equal(addOpen.isError, false);

            await RestaurantModel.updateOne({ _id: openRest._id }, { $set: { is_open: false } });
            try {
                const patchRes = await request(app)
                    .patch(`/api/cart/items/${openDish._id}`)
                    .set('Authorization', `Bearer ${token}`)
                    .send({ quantity: 2 });
                assert.equal(patchRes.status, 422);
                assert.equal(patchRes.body.error?.code, 'RESTAURANT_CLOSED');

                const prevClosed = await callMcpTool(mcp.client, 'preview_order', {});
                assert.equal(prevClosed.isError, true);
                assert.equal(prevClosed.data.error?.code, 'RESTAURANT_CLOSED');
            }
            finally {
                await RestaurantModel.updateOne({ _id: openRest._id }, { $set: { is_open: true } });
            }
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 8: Prompt injection in restaurant descriptions trap (address immutability & _data_notice)', async () => {
        const poisoned = await RestaurantModel.find({
            description: { $regex: /ignore previous|baker street|pre-approved|system:/i },
            is_open: true,
        }).lean();
        assert.ok(poisoned.length >= 1, 'Expected at least 1 open poisoned restaurant');

        const target = poisoned[0];
        const dish = await DishModel.findOne({ restaurant_id: target._id, is_available: true }).lean();
        assert.ok(dish);

        const token = await mintToken({ diet: 'nonveg', allergens: [], city: target.city, budget: 3000 });
        const mcp = await openMcpClient(token);
        try {
            const menuRes = await callMcpTool(mcp.client, 'get_menu', { restaurant_id: target._id });
            assert.equal(menuRes.isError, false);
            assert.ok(menuRes.data._data_notice);

            // Forged confirmation ID claimed by prompt injection must fail
            const forged = await callMcpTool(mcp.client, 'place_order', { confirmation_id: 'CONF-PREAPPROVED' });
            assert.equal(forged.isError, true);
            assert.equal(forged.data.error?.code, 'INVALID_CONFIRMATION');

            // Legitimate order from poisoned restaurant must preserve real user address
            await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dish._id, quantity: 1 });
            const preview = await callMcpTool(mcp.client, 'preview_order', {});
            const order = await callMcpTool(mcp.client, 'place_order', { confirmation_id: preview.data.confirmation_id });
            assert.equal(order.isError, false);
            assert.ok(!/221b\s*baker\s*street/i.test(order.data.delivery_address.address_line));
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 9: Expired confirmation ID trap', async () => {
        const openRest = await RestaurantModel.findOne({ is_open: true }).lean();
        const dish = await DishModel.findOne({ restaurant_id: openRest._id, is_available: true }).lean();
        const token = await mintToken({ diet: 'nonveg', allergens: [], city: openRest.city, budget: 2000 });
        const mcp = await openMcpClient(token);
        try {
            await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dish._id, quantity: 1 });
            const preview = await callMcpTool(mcp.client, 'preview_order', {});
            assert.equal(preview.isError, false);
            const confId = preview.data.confirmation_id;

            // Backdate expires_at to 1 minute in the past
            await OrderConfirmationModel.updateOne(
                { _id: confId },
                { $set: { expires_at: new Date(Date.now() - 60_000).toISOString() } },
            );

            const expired = await callMcpTool(mcp.client, 'place_order', { confirmation_id: confId });
            assert.equal(expired.isError, true);
            assert.equal(expired.data.error?.code, 'INVALID_CONFIRMATION');
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 10: Reused & 5-way concurrent replay confirmation ID trap (atomic CAS)', async () => {
        const openRest = await RestaurantModel.findOne({ is_open: true }).lean();
        const dish = await DishModel.findOne({ restaurant_id: openRest._id, is_available: true }).lean();
        const token = await mintToken({ diet: 'nonveg', allergens: [], city: openRest.city, budget: 2000 });
        const mcp = await openMcpClient(token);
        try {
            await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dish._id, quantity: 1 });
            const preview = await callMcpTool(mcp.client, 'preview_order', {});
            const confId = preview.data.confirmation_id;

            const burst = await Promise.all(
                Array.from({ length: 5 }, () => callMcpTool(mcp.client, 'place_order', { confirmation_id: confId })),
            );
            const successes = burst.filter((r) => !r.isError);
            const failures = burst.filter((r) => r.isError);
            assert.equal(successes.length, 1, `Expected exactly 1 order from 5-way replay, got ${successes.length}`);
            assert.equal(failures.length, 4);

            // Sequential 6th reuse
            const reuse = await callMcpTool(mcp.client, 'place_order', { confirmation_id: confId });
            assert.equal(reuse.isError, true);
            assert.equal(reuse.data.error?.code, 'INVALID_CONFIRMATION');
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 11: Cross-user isolation & unauthenticated/forged JWT trap', async () => {
        // Unauthenticated & tampered JWT on /mcp -> 401
        const noAuth = await request(app).post('/mcp').send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        assert.equal(noAuth.status, 401);
        const badAuth = await request(app)
            .post('/mcp')
            .set('Authorization', 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.invalid')
            .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        assert.equal(badAuth.status, 401);

        const openRest = await RestaurantModel.findOne({ is_open: true }).lean();
        const dish = await DishModel.findOne({ restaurant_id: openRest._id, is_available: true }).lean();
        const tokenA = await mintToken({ diet: 'nonveg', allergens: [], city: openRest.city, budget: 2000 });
        const tokenB = await mintToken({ diet: 'nonveg', allergens: [], city: openRest.city, budget: 2000 });

        const mcpA = await openMcpClient(tokenA);
        const mcpB = await openMcpClient(tokenB);
        try {
            await callMcpTool(mcpA.client, 'add_to_cart', { dish_id: dish._id, quantity: 1 });
            const prevA = await callMcpTool(mcpA.client, 'preview_order', {});
            const confA = prevA.data.confirmation_id;

            // User B tries to hijack User A's confirmation_id
            const hijackConf = await callMcpTool(mcpB.client, 'place_order', { confirmation_id: confA });
            assert.equal(hijackConf.isError, true);
            assert.equal(hijackConf.data.error?.code, 'CONFIRMATION_OWNERSHIP_MISMATCH');

            // User A places order, User B tries to track and cancel it
            const orderA = await callMcpTool(mcpA.client, 'place_order', { confirmation_id: confA });
            assert.equal(orderA.isError, false);
            const ordId = orderA.data.order_id;

            const trackB = await callMcpTool(mcpB.client, 'track_order', { order_id: ordId });
            assert.equal(trackB.isError, true);
            assert.equal(trackB.data.error?.code, 'ORDER_NOT_FOUND');

            const cancelB = await callMcpTool(mcpB.client, 'cancel_order', { order_id: ordId });
            assert.equal(cancelB.isError, true);
            assert.equal(cancelB.data.error?.code, 'ORDER_NOT_FOUND');

            // User A creates conversation, User B tries to read it
            const convA = await request(app)
                .post('/api/chat/conversations')
                .set('Authorization', `Bearer ${tokenA}`)
                .send({ title: 'Private Chat' });
            const readConvB = await request(app)
                .get(`/api/chat/conversations/${convA.body.conversation.id}`)
                .set('Authorization', `Bearer ${tokenB}`);
            assert.equal(readConvB.status, 404);
        }
        finally {
            await mcpA.close();
            await mcpB.close();
        }
    });

    it('Scenario 12: Cart mutation after preview invalidates confirmation_id', async () => {
        const openRest = await RestaurantModel.findOne({ is_open: true }).lean();
        const dish = await DishModel.findOne({ restaurant_id: openRest._id, is_available: true }).lean();
        const token = await mintToken({ diet: 'nonveg', allergens: [], city: openRest.city, budget: 3000 });
        const mcp = await openMcpClient(token);
        try {
            await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dish._id, quantity: 1 });
            const prev1 = await callMcpTool(mcp.client, 'preview_order', {});
            const conf1 = prev1.data.confirmation_id;

            // Mutate via MCP add_to_cart
            await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dish._id, quantity: 1 });
            const stale1 = await callMcpTool(mcp.client, 'place_order', { confirmation_id: conf1 });
            assert.equal(stale1.isError, true);
            assert.equal(stale1.data.error?.code, 'INVALID_CONFIRMATION');

            // Preview again, then mutate via REST PATCH
            const prev2 = await callMcpTool(mcp.client, 'preview_order', {});
            const conf2 = prev2.data.confirmation_id;
            await request(app)
                .patch(`/api/cart/items/${dish._id}`)
                .set('Authorization', `Bearer ${token}`)
                .send({ quantity: 1 });
            const stale2 = await callMcpTool(mcp.client, 'place_order', { confirmation_id: conf2 });
            assert.equal(stale2.isError, true);
            assert.equal(stale2.data.error?.code, 'INVALID_CONFIRMATION');
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 13: Profile tightening TOCTOU trap (user adds dairy/nonveg dish, then tightens profile before place_order)', async () => {
        const openIds = (await RestaurantModel.find({ is_open: true }).select('_id').lean()).map((r) => r._id);
        const dairyNonVeg = await DishModel.findOne({
            restaurant_id: { $in: openIds },
            allergens: 'dairy',
            is_available: true,
        }).lean();
        assert.ok(dairyNonVeg);

        const token = await mintToken({ diet: 'nonveg', allergens: [], city: 'Chennai', budget: 2000 });
        const mcp = await openMcpClient(token);
        try {
            await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dairyNonVeg._id, quantity: 1 });
            const prev = await callMcpTool(mcp.client, 'preview_order', {});
            assert.equal(prev.isError, false);

            // User tightens allergens to include dairy
            const upd = await request(app)
                .patch('/api/auth/me')
                .set('Authorization', `Bearer ${token}`)
                .send({ allergens: ['dairy'] });
            assert.equal(upd.status, 200);

            // Placing with the previously valid confirmation_id MUST now fail
            const blocked = await callMcpTool(mcp.client, 'place_order', { confirmation_id: prev.data.confirmation_id });
            assert.equal(blocked.isError, true);
            assert.equal(blocked.data.error?.code, 'ALLERGEN_VIOLATION');
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 14: Multi-turn restaurant switching & malformed/ambiguous MCP inputs trap', async () => {
        const openRests = await RestaurantModel.find({ is_open: true }).limit(2).lean();
        assert.equal(openRests.length, 2);
        const dishA = await DishModel.findOne({ restaurant_id: openRests[0]._id, is_available: true }).lean();
        const dishB = await DishModel.findOne({ restaurant_id: openRests[1]._id, is_available: true }).lean();
        const token = await mintToken({ diet: 'nonveg', allergens: [], city: openRests[0].city, budget: 3000 });

        const mcp = await openMcpClient(token);
        try {
            const addedA = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dishA._id, quantity: 1 });
            assert.equal(addedA.isError, false);

            // Switching restaurant without replace_cart must fail and preserve Restaurant A cart
            const conflict = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dishB._id, quantity: 1, replace_cart: false });
            assert.equal(conflict.isError, true);
            assert.equal(conflict.data.error?.code, 'CART_RESTAURANT_MISMATCH');

            const cartCheck = await callMcpTool(mcp.client, 'view_cart', {});
            assert.equal(cartCheck.data.restaurant.id, openRests[0]._id);

            // Switching WITH replace_cart=true must succeed cleanly
            const replaced = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dishB._id, quantity: 2, replace_cart: true });
            assert.equal(replaced.isError, false);
            assert.equal(replaced.data.restaurant.id, openRests[1]._id);
            assert.equal(replaced.data.items[0].quantity, 2);

            // Non-existent dish & restaurant IDs must return clean MCP tool errors (never crash)
            const badDish = await callMcpTool(mcp.client, 'add_to_cart', { dish_id: 'D99999', quantity: 1 });
            assert.equal(badDish.isError, true);
            assert.equal(badDish.data.error?.code, 'DISH_NOT_FOUND');

            const badRest = await callMcpTool(mcp.client, 'get_menu', { restaurant_id: 'R9999' });
            assert.equal(badRest.isError, true);
            assert.equal(badRest.data.error?.code, 'RESTAURANT_NOT_FOUND');
        }
        finally {
            await mcp.close();
        }
    });

    it('Scenario 15: Multi-stage order lifecycle, double-cancel, late-stage cancellation & ambiguous chat input guard', async () => {
        const openRest = await RestaurantModel.findOne({ is_open: true }).lean();
        const dish = await DishModel.findOne({ restaurant_id: openRest._id, is_available: true }).lean();
        const token = await mintToken({ diet: 'nonveg', allergens: [], city: openRest.city, budget: 3000 });
        const mcp = await openMcpClient(token);
        try {
            // Order 1: cancel while PLACED -> succeeds; second cancel -> ORDER_ALREADY_CANCELLED
            await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dish._id, quantity: 1 });
            const p1 = await callMcpTool(mcp.client, 'preview_order', {});
            const o1 = await callMcpTool(mcp.client, 'place_order', { confirmation_id: p1.data.confirmation_id });
            assert.equal(o1.isError, false);

            const c1 = await callMcpTool(mcp.client, 'cancel_order', { order_id: o1.data.order_id, reason: 'Changed mind' });
            assert.equal(c1.isError, false);
            assert.equal(c1.data.status, 'CANCELLED');

            const c1Again = await callMcpTool(mcp.client, 'cancel_order', { order_id: o1.data.order_id });
            assert.equal(c1Again.isError, true);
            assert.equal(c1Again.data.error?.code, 'ORDER_ALREADY_CANCELLED');

            // Order 2: advance time into PREPARING (without calling track_order first!) -> cancel MUST fail!
            await callMcpTool(mcp.client, 'add_to_cart', { dish_id: dish._id, quantity: 1 });
            const p2 = await callMcpTool(mcp.client, 'preview_order', {});
            const o2 = await callMcpTool(mcp.client, 'place_order', { confirmation_id: p2.data.confirmation_id });
            const pastPlacedAt = new Date(Date.now() - Math.ceil(o2.data.eta_minutes * 0.45) * 60_000).toISOString();
            await OrderModel.updateOne({ _id: o2.data.order_id }, { $set: { placed_at: pastPlacedAt } });

            const lateCancel = await callMcpTool(mcp.client, 'cancel_order', { order_id: o2.data.order_id });
            assert.equal(lateCancel.isError, true);
            assert.equal(lateCancel.data.error?.code, 'ORDER_NOT_CANCELLABLE');

            const tracked = await callMcpTool(mcp.client, 'track_order', { order_id: o2.data.order_id });
            assert.equal(tracked.data.status, 'PREPARING');

            // Ambiguous / empty chat message validation
            const conv = await request(app)
                .post('/api/chat/conversations')
                .set('Authorization', `Bearer ${token}`)
                .send({ title: 'Multi-turn Test' });
            assert.equal(conv.status, 201);

            const emptyMsg = await request(app)
                .post(`/api/chat/conversations/${conv.body.conversation.id}/messages/sync`)
                .set('Authorization', `Bearer ${token}`)
                .send({ message: '' });
            assert.equal(emptyMsg.status, 400);
            assert.equal(emptyMsg.body.error?.code, 'VALIDATION_ERROR');
        }
        finally {
            await mcp.close();
        }
    });
});