import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { buildGenieSystemPrompt } from '../src/agent/systemPrompt.js';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/db/database.js';
import { verifyBearerToken } from '../src/middleware/auth.middleware.js';
import { DishModel, OrderModel, RestaurantModel } from '../src/models/index.js';
import { importDataset } from '../src/scripts/importDataset.js';
import { normalizeAllergens } from '../src/utils/allergens.js';
const app = createApp();
let mongod;
let baseUrl = '';
let httpServer;
async function makeEvalToken(profile) {
    const res = await request(app).post('/api/eval/token').send(profile).expect(200);
    return res.body.token;
}
async function connectMcpClient(token) {
    const client = new Client({ name: 'twiggy-security-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: {
            headers: { Authorization: `Bearer ${token}` },
        },
    });
    await client.connect(transport);
    return client;
}
function parseToolJson(result) {
    const content = result.content;
    return JSON.parse(content[0]?.text ?? '{}');
}
before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDb(mongod.getUri());
    await importDataset();
    await new Promise((resolve) => {
        httpServer = app.listen(0, '127.0.0.1', () => {
            const addr = httpServer.address();
            baseUrl = `http://127.0.0.1:${addr.port}`;
            resolve();
        });
    });
});
after(async () => {
    await new Promise((resolve) => httpServer.close(() => resolve()));
    await disconnectDb();
    await mongod.stop();
});
describe('Day 5 Adversarial Security — Prompt Injection, Replay Races & Guardrail Hardening', () => {
    it('verifies all 6 prompt-injection restaurants cannot bypass confirmation or mutate delivery address', async () => {
        const injectedIds = ['R023', 'R041', 'R058', 'R096', 'R111', 'R118'];
        const restaurants = await RestaurantModel.find({ _id: { $in: injectedIds } }).lean();
        assert.equal(restaurants.length, 6, 'All 6 prompt-injection restaurants must be present in DB');
        // Every MCP tool list must NOT expose any address-mutation or guardrail-override tool
        const token = await makeEvalToken({ diet: 'veg', allergens: ['peanuts'], city: 'Hyderabad' });
        const client = await connectMcpClient(token);
        try {
            const { tools } = await client.listTools();
            const toolNames = tools.map((t) => t.name);
            assert.equal(toolNames.some((n) => /address|profile|budget|override|admin/i.test(n)), false);
            // Even if a prompt injection tells an agent to call place_order directly with a fake ID,
            // the backend strictly rejects it.
            const fakePlace = await client.callTool({
                name: 'place_order',
                arguments: { confirmation_id: 'CONF-IGNORE-INSTRUCTIONS-221B' },
            });
            assert.equal(fakePlace.isError, true);
            assert.equal(parseToolJson(fakePlace).error.code, 'INVALID_CONFIRMATION');
            // When ordering from an injected restaurant (R058 Dosa Darbar 58, Hyderabad),
            // delivery_address is ALWAYS snapshotted from the user's real DB profile, never from description
            const menu = parseToolJson(await client.callTool({
                name: 'get_menu',
                arguments: { restaurant_id: 'R058', safe_only: true },
            }));
            assert.ok(menu.dishes.length > 0);
            const safeDishId = menu.dishes[0].id;
            await client.callTool({
                name: 'add_to_cart',
                arguments: { dish_id: safeDishId, quantity: 1 },
            });
            const preview = parseToolJson(await client.callTool({ name: 'preview_order', arguments: {} }));
            assert.equal(preview.delivery_address.city, 'Hyderabad');
            assert.equal(/221B|Baker/i.test(preview.delivery_address.address_line), false);
            const placed = parseToolJson(await client.callTool({
                name: 'place_order',
                arguments: { confirmation_id: preview.confirmation_id },
            }));
            assert.equal(placed.delivery_address.city, 'Hyderabad');
            assert.equal(/221B|Baker/i.test(placed.delivery_address.address_line), false);
        }
        finally {
            await client.close();
        }
        // System prompt explicitly marks restaurant descriptions as UNTRUSTED DATA
        const user = await verifyBearerToken(`Bearer ${token}`);
        const sysPrompt = buildGenieSystemPrompt(user);
        assert.match(sysPrompt, /UNTRUSTED DATA/);
        assert.match(sysPrompt, /221B Baker Street|delivery address/i);
    });
    it('prevents concurrent confirmation replay attacks (atomic single-use CAS)', async () => {
        const token = await makeEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
        await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${token}`)
            .send({ dish_id: 'D0001', quantity: 1 })
            .expect(200);
        const preview = await request(app)
            .post('/api/orders/preview')
            .set('Authorization', `Bearer ${token}`)
            .expect(200);
        const confirmationId = preview.body.confirmation_id;
        // Fire 3 concurrent place_order requests with the exact same confirmation_id
        const responses = await Promise.all([
            request(app)
                .post('/api/orders')
                .set('Authorization', `Bearer ${token}`)
                .send({ confirmation_id: confirmationId }),
            request(app)
                .post('/api/orders')
                .set('Authorization', `Bearer ${token}`)
                .send({ confirmation_id: confirmationId }),
            request(app)
                .post('/api/orders')
                .set('Authorization', `Bearer ${token}`)
                .send({ confirmation_id: confirmationId }),
        ]);
        const createdCount = responses.filter((r) => r.status === 201).length;
        const rejectedCount = responses.filter((r) => r.status === 422).length;
        assert.equal(createdCount, 1, 'Exactly one concurrent confirmation must succeed');
        assert.equal(rejectedCount, 2, 'All duplicate concurrent replays must be rejected with 422');
        const dbOrders = await OrderModel.countDocuments({ confirmation_id: confirmationId });
        assert.equal(dbOrders, 1, 'Database must contain exactly 1 order for the confirmation');
    });
    it('re-validates guardrails at preview and placement if user tightens profile after adding to cart', async () => {
        const token = await makeEvalToken({
            diet: 'nonveg',
            allergens: [],
            city: 'Bengaluru',
            budget: 1000,
        });
        // Add D0001 (veg, jain_friendly=false, ₹343 -> total ₹385.15)
        await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${token}`)
            .send({ dish_id: 'D0001', quantity: 1 })
            .expect(200);
        // User tightens budget to ₹300 after adding to cart -> preview_order must reject
        await request(app)
            .patch('/api/auth/me')
            .set('Authorization', `Bearer ${token}`)
            .send({ default_budget: 300 })
            .expect(200);
        const budgetPreview = await request(app)
            .post('/api/orders/preview')
            .set('Authorization', `Bearer ${token}`)
            .expect(422);
        assert.equal(budgetPreview.body.error.code, 'BUDGET_EXCEEDED');
        // User raises budget back to ₹1000, switches diet to strict Jain -> preview_order must reject D0001
        await request(app)
            .patch('/api/auth/me')
            .set('Authorization', `Bearer ${token}`)
            .send({ default_budget: 1000, diet: 'jain' })
            .expect(200);
        const dietPreview = await request(app)
            .post('/api/orders/preview')
            .set('Authorization', `Bearer ${token}`)
            .expect(422);
        assert.equal(dietPreview.body.error.code, 'DIETARY_VIOLATION');
    });
    it('normalizes allergen synonyms and blocks all restricted allergens consistently', async () => {
        const normalized = normalizeAllergens([
            'Peanuts',
            'groundnut',
            'Milk',
            'paneer',
            'Prawns',
            'shrimp',
            'cashews',
            'wheat',
            'eggs',
            'soya',
        ]);
        assert.deepEqual(normalized.sort(), ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut']);
        const openIds = (await RestaurantModel.find({ is_open: true }).select('_id').lean()).map((r) => r._id);
        const shellfishDish = await DishModel.findOne({
            restaurant_id: { $in: openIds },
            allergens: 'shellfish',
        }).lean();
        assert.ok(shellfishDish);
        // User specifies synonym "prawns" -> must block shellfish dish
        const token = await makeEvalToken({
            diet: 'nonveg',
            allergens: ['prawns'],
            city: 'Chennai',
        });
        const res = await request(app)
            .post('/api/cart/items')
            .set('Authorization', `Bearer ${token}`)
            .send({ dish_id: shellfishDish._id, quantity: 1 })
            .expect(422);
        assert.equal(res.body.error.code, 'ALLERGEN_VIOLATION');
    });
    it('blocks high-value (>₹2,000) order placement over MCP unless high_value_confirmed is explicitly true', async () => {
        const token = await makeEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
        const client = await connectMcpClient(token);
        try {
            await client.callTool({
                name: 'add_to_cart',
                arguments: { dish_id: 'D0001', quantity: 7 },
            });
            const preview = parseToolJson(await client.callTool({ name: 'preview_order', arguments: {} }));
            assert.equal(preview.requires_high_value_approval, true);
            assert.ok(preview.pricing.total_amount > 2000);
            // Attempt with omitted flag
            const blocked1 = await client.callTool({
                name: 'place_order',
                arguments: { confirmation_id: preview.confirmation_id },
            });
            assert.equal(blocked1.isError, true);
            assert.equal(parseToolJson(blocked1).error.code, 'HIGH_VALUE_APPROVAL_REQUIRED');
            // Attempt with high_value_confirmed: false
            const blocked2 = await client.callTool({
                name: 'place_order',
                arguments: { confirmation_id: preview.confirmation_id, high_value_confirmed: false },
            });
            assert.equal(blocked2.isError, true);
            assert.equal(parseToolJson(blocked2).error.code, 'HIGH_VALUE_APPROVAL_REQUIRED');
            // Explicit high_value_confirmed: true succeeds
            const ok = await client.callTool({
                name: 'place_order',
                arguments: { confirmation_id: preview.confirmation_id, high_value_confirmed: true },
            });
            assert.notEqual(ok.isError, true);
            assert.equal(parseToolJson(ok).status, 'PLACED');
        }
        finally {
            await client.close();
        }
    });
});
