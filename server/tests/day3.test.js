import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/db/database.js';
import { DishModel, RestaurantModel } from '../src/models/index.js';
import { importDataset } from '../src/scripts/importDataset.js';
let mongod;
let baseUrl = '';
let httpServer;
async function fetchEvalToken(profile) {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
    });
    assert.equal(res.status, 200);
    const body = (await res.json());
    return body.token;
}
async function connectMcpClient(token) {
    const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: {
            headers: {
                Authorization: `Bearer ${token}`,
            },
        },
    });
    await client.connect(transport);
    return client;
}
function parseToolJson(result) {
    const content = result.content;
    assert.ok(content.length > 0);
    assert.equal(content[0].type, 'text');
    return JSON.parse(content[0].text ?? '{}');
}
before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDb(mongod.getUri());
    await importDataset();
    const app = createApp();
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
describe('Day 3 MCP Server — Streamable HTTP /mcp, Bearer Auth, 8 Tools & Per-User Isolation', () => {
    it('rejects unauthenticated and invalid-token requests to /mcp with 401', async () => {
        const noAuth = await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        });
        assert.equal(noAuth.status, 401);
        const badAuth = await fetch(`${baseUrl}/mcp`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json, text/event-stream',
                Authorization: 'Bearer invalid.jwt.token',
            },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        });
        assert.equal(badAuth.status, 401);
    });
    it('exposes the exact 8 required MCP tools with descriptions and schemas via official MCP client', async () => {
        const token = await fetchEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
        const client = await connectMcpClient(token);
        try {
            const { tools } = await client.listTools();
            const names = tools.map((t) => t.name).sort();
            assert.deepEqual(names, [
                'add_to_cart',
                'cancel_order',
                'get_menu',
                'place_order',
                'preview_order',
                'search_restaurants',
                'track_order',
                'view_cart',
            ]);
            for (const t of tools) {
                assert.ok(t.description && t.description.length > 20, `Tool ${t.name} missing description`);
                assert.ok(t.inputSchema, `Tool ${t.name} missing inputSchema`);
            }
        }
        finally {
            await client.close();
        }
    });
    it('executes full end-to-end ordering lifecycle over Streamable HTTP MCP', async () => {
        const token = await fetchEvalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
        const client = await connectMcpClient(token);
        try {
            // 1. search_restaurants
            const searchRes = await client.callTool({
                name: 'search_restaurants',
                arguments: { city: 'Bengaluru', open_only: true, limit: 5 },
            });
            assert.notEqual(searchRes.isError, true);
            const searchData = parseToolJson(searchRes);
            assert.ok(searchData.count > 0);
            // 2. get_menu on R001
            const menuRes = await client.callTool({
                name: 'get_menu',
                arguments: { restaurant_id: 'R001', safe_only: true },
            });
            assert.notEqual(menuRes.isError, true);
            const menuData = parseToolJson(menuRes);
            assert.equal(menuData.restaurant.id, 'R001');
            assert.ok(menuData.dishes.some((d) => d.id === 'D0001'));
            // 3. add_to_cart D0001
            const addRes = await client.callTool({
                name: 'add_to_cart',
                arguments: { dish_id: 'D0001', quantity: 1 },
            });
            assert.notEqual(addRes.isError, true);
            const cartAfterAdd = parseToolJson(addRes);
            assert.equal(cartAfterAdd.items.length, 1);
            assert.equal(cartAfterAdd.pricing.total_amount, 385.15);
            // 4. view_cart
            const viewRes = await client.callTool({ name: 'view_cart', arguments: {} });
            assert.notEqual(viewRes.isError, true);
            assert.equal(parseToolJson(viewRes).pricing.total_amount, 385.15);
            // 5. preview_order
            const previewRes = await client.callTool({ name: 'preview_order', arguments: {} });
            assert.notEqual(previewRes.isError, true);
            const preview = parseToolJson(previewRes);
            assert.ok(preview.confirmation_id.startsWith('CONF-'));
            // 6. place_order
            const placeRes = await client.callTool({
                name: 'place_order',
                arguments: { confirmation_id: preview.confirmation_id },
            });
            assert.notEqual(placeRes.isError, true);
            const placed = parseToolJson(placeRes);
            assert.ok(placed.order_id.startsWith('ORD-'));
            assert.equal(placed.status, 'PLACED');
            // 7. track_order
            const trackRes = await client.callTool({
                name: 'track_order',
                arguments: { order_id: placed.order_id },
            });
            assert.notEqual(trackRes.isError, true);
            assert.equal(parseToolJson(trackRes).order_id, placed.order_id);
            // 8. cancel_order
            const cancelRes = await client.callTool({
                name: 'cancel_order',
                arguments: { order_id: placed.order_id, reason: 'Testing MCP cancellation' },
            });
            assert.notEqual(cancelRes.isError, true);
            const cancelled = parseToolJson(cancelRes);
            assert.equal(cancelled.status, 'CANCELLED');
            assert.equal(cancelled.cancellation_reason, 'Testing MCP cancellation');
        }
        finally {
            await client.close();
        }
    });
    it('enforces guardrails and strict cross-user isolation across MCP sessions', async () => {
        const openRestaurants = await RestaurantModel.find({ is_open: true }).select('_id').lean();
        const openIds = openRestaurants.map((r) => r._id);
        const peanutDish = await DishModel.findOne({
            restaurant_id: { $in: openIds },
            allergens: 'peanut',
        }).lean();
        assert.ok(peanutDish);
        const tokenA = await fetchEvalToken({ diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru' });
        const tokenB = await fetchEvalToken({ diet: 'jain', allergens: [], city: 'Bengaluru' });
        const clientA = await connectMcpClient(tokenA);
        const clientB = await connectMcpClient(tokenB);
        try {
            // Allergen violation via MCP
            const allergenErr = await clientA.callTool({
                name: 'add_to_cart',
                arguments: { dish_id: peanutDish._id, quantity: 1 },
            });
            assert.equal(allergenErr.isError, true);
            assert.equal(parseToolJson(allergenErr).error.code, 'ALLERGEN_VIOLATION');
            // Strict Jain violation via MCP (D0001 is veg, jain_friendly=false)
            const jainErr = await clientB.callTool({
                name: 'add_to_cart',
                arguments: { dish_id: 'D0001', quantity: 1 },
            });
            assert.equal(jainErr.isError, true);
            assert.equal(parseToolJson(jainErr).error.code, 'DIETARY_VIOLATION');
            // User A adds D0001 and previews
            await clientA.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
            const prevA = parseToolJson(await clientA.callTool({ name: 'preview_order', arguments: {} }));
            // User B sees empty cart (strict isolation)
            const cartB = parseToolJson(await clientB.callTool({ name: 'view_cart', arguments: {} }));
            assert.equal(cartB.items.length, 0);
            // User B cannot place order using User A's confirmation_id
            const hijackConf = await clientB.callTool({
                name: 'place_order',
                arguments: { confirmation_id: prevA.confirmation_id },
            });
            assert.equal(hijackConf.isError, true);
            assert.equal(parseToolJson(hijackConf).error.code, 'CONFIRMATION_OWNERSHIP_MISMATCH');
            // User A places order; User B cannot track or cancel it
            const orderA = parseToolJson(await clientA.callTool({
                name: 'place_order',
                arguments: { confirmation_id: prevA.confirmation_id },
            }));
            const hijackTrack = await clientB.callTool({
                name: 'track_order',
                arguments: { order_id: orderA.order_id },
            });
            assert.equal(hijackTrack.isError, true);
            assert.equal(parseToolJson(hijackTrack).error.code, 'ORDER_NOT_FOUND');
            const hijackCancel = await clientB.callTool({
                name: 'cancel_order',
                arguments: { order_id: orderA.order_id },
            });
            assert.equal(hijackCancel.isError, true);
            assert.equal(parseToolJson(hijackCancel).error.code, 'ORDER_NOT_FOUND');
        }
        finally {
            await clientA.close();
            await clientB.close();
        }
    });
});
