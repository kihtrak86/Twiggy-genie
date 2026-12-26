import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildLiveStateContext, createConversation, enforceToolResultTruthfulness, runGenieTurn } from '../src/agent/genie.service.js';
import { buildGenieSystemPrompt } from '../src/agent/systemPrompt.js';
import { addToCart } from '../src/services/cart.service.js';
import { cancelOrder, placeOrder, previewOrder } from '../src/services/order.service.js';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/db/database.js';
import { createInProcessMcpSession } from '../src/mcp/inProcessClient.js';
import { DishModel, OrderModel, RestaurantModel } from '../src/models/index.js';
import { importDataset } from '../src/scripts/importDataset.js';

let mongod;
let httpServer;
let baseUrl = '';

async function createEphemeralEvalUser(profile) {
    const res = await fetch(`${baseUrl}/api/eval/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
    });
    assert.equal(res.status, 200);
    const { token } = await res.json();
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(meRes.status, 200);
    const { user } = await meRes.json();
    return { token, user };
}

/**
 * Helper: builds a scripted GoogleGenAI-compatible mock client that records
 * every prompt/live-state payload sent to the model while executing real
 * InMemoryTransport MCP tools against real MongoDB.
 */
function createScriptedAiClient(handlers) {
    const calls = [];
    let step = 0;
    const aiClient = {
        models: {
            async generateContent(params) {
                calls.push(params);
                const handler = handlers[step++];
                assert.ok(handler, `Unexpected extra LLM call #${step}`);
                const out = await handler(params, step);
                return {
                    text: out.text ?? '',
                    functionCalls: out.functionCalls ?? [],
                    candidates: [
                        {
                            content: {
                                role: 'model',
                                parts: out.functionCalls?.length
                                    ? out.functionCalls.map((fc) => ({ functionCall: fc }))
                                    : [{ text: out.text ?? '' }],
                            },
                        },
                    ],
                    usageMetadata: {
                        promptTokenCount: 120,
                        candidatesTokenCount: 40,
                    },
                };
            },
        },
    };
    return { aiClient, calls };
}

function getLastUserText(params) {
    const last = params.contents[params.contents.length - 1];
    return last?.parts?.map((p) => p.text ?? '').join('\n') ?? '';
}

function getLastToolResponse(params, toolName) {
    const last = params.contents[params.contents.length - 1];
    const part = last?.parts?.find((p) => p.functionResponse?.name === toolName);
    return part?.functionResponse?.response;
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

describe('Genie Agent Polishing & Multi-Turn Quality (Real MCP + Real MongoDB)', () => {
    let openRestA;
    let openRestB;
    let vegDishA1;
    let vegDishA2;
    let nonVegDishA;
    let vegDishB1;

    before(async () => {
        const openRests = await RestaurantModel.find({ city: 'Bengaluru', is_open: true }).limit(10).lean();
        for (const r of openRests) {
            const dishes = await DishModel.find({ restaurant_id: r._id, is_available: true, price: { $lte: 400 } }).lean();
            const vegs = dishes.filter((d) => d.veg_type === 'veg' && d.allergens_known !== false && (d.allergens ?? []).length === 0);
            const nonVegs = dishes.filter((d) => d.veg_type === 'nonveg');
            if (!openRestA && vegs.length >= 2 && nonVegs.length >= 1) {
                openRestA = r;
                vegDishA1 = vegs[0];
                vegDishA2 = vegs[1];
                nonVegDishA = nonVegs[0];
            }
            else if (openRestA && !openRestB && r._id !== openRestA._id && vegs.length >= 1) {
                openRestB = r;
                vegDishB1 = vegs[0];
            }
        }
        assert.ok(openRestA && vegDishA1 && vegDishA2 && nonVegDishA, 'Seeded openRestA with veg+nonveg dishes required');
        assert.ok(openRestB && vegDishB1, 'Seeded openRestB with veg dish required');
    });

    it('1. Multi-turn pronoun references, quantity increase, quantity decrease, dish substitution & restaurant switch with minimal tool calls', async () => {
        const { user } = await createEphemeralEvalUser({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
            budget: 1500,
        });
        const conv = await createConversation(user, 'Multi-turn polish');

        // Turn 1: Add dish A1
        const t1 = createScriptedAiClient([
            () => ({
                functionCalls: [{
                    name: 'add_to_cart',
                    args: { dish_id: vegDishA1._id, quantity: 1, replace_cart: false },
                }],
            }),
            () => ({ text: `Added 1x ${vegDishA1.name} from ${openRestA.name} to your cart.` }),
        ]);
        const r1 = await runGenieTurn(user, conv.id, `Add ${vegDishA1.name} from ${openRestA.name}`, {}, { aiClient: t1.aiClient });
        assert.equal(r1.tool_calls_count, 1);
        assert.equal(r1.cart.items.length, 1);
        assert.equal(r1.cart.items[0].quantity, 1);

        // Turn 2: Multi-turn pronoun reference "make it two" -> resolves dish_id from [Live Backend State] in 1 tool call (no view_cart/search_restaurants)
        const t2 = createScriptedAiClient([
            (params) => {
                const promptText = getLastUserText(params);
                assert.match(promptText, new RegExp(`\\[${vegDishA1._id}\\] x1`));
                return {
                    functionCalls: [{
                        name: 'add_to_cart',
                        args: { dish_id: vegDishA1._id, quantity: 1, replace_cart: false },
                    }],
                };
            },
            () => ({ text: `Updated ${vegDishA1.name} to 2 in your cart.` }),
        ]);
        const r2 = await runGenieTurn(user, conv.id, 'make it two', {}, { aiClient: t2.aiClient });
        assert.equal(r2.tool_calls_count, 1, 'Should resolve pronoun from Live Backend State in 1 tool call');
        assert.equal(r2.cart.items[0].quantity, 2);

        // Turn 3: Quantity decrease ("actually just 1") -> replace_cart=true
        const t3 = createScriptedAiClient([
            () => ({
                functionCalls: [{
                    name: 'add_to_cart',
                    args: { dish_id: vegDishA1._id, quantity: 1, replace_cart: true },
                }],
            }),
            () => ({ text: `Updated your cart to 1x ${vegDishA1.name}.` }),
        ]);
        const r3 = await runGenieTurn(user, conv.id, 'actually just 1', {}, { aiClient: t3.aiClient });
        assert.equal(r3.tool_calls_count, 1);
        assert.equal(r3.cart.items[0].quantity, 1);

        // Turn 4: Dish substitution ("swap that for vegDishA2") -> replace_cart=true in 1 call
        const t4 = createScriptedAiClient([
            () => ({
                functionCalls: [{
                    name: 'add_to_cart',
                    args: { dish_id: vegDishA2._id, quantity: 1, replace_cart: true },
                }],
            }),
            () => ({ text: `Swapped your cart to 1x ${vegDishA2.name}.` }),
        ]);
        const r4 = await runGenieTurn(user, conv.id, `swap that for ${vegDishA2.name}`, {}, { aiClient: t4.aiClient });
        assert.equal(r4.tool_calls_count, 1);
        assert.equal(r4.cart.items.length, 1);
        assert.equal(r4.cart.items[0].dish_id, vegDishA2._id);

        // Turn 5: Restaurant change -> replace_cart=true switches cleanly without CART_RESTAURANT_MISMATCH
        const t5 = createScriptedAiClient([
            () => ({
                functionCalls: [{
                    name: 'add_to_cart',
                    args: { dish_id: vegDishB1._id, quantity: 1, replace_cart: true },
                }],
            }),
            () => ({ text: `Switched your cart to ${openRestB.name} with 1x ${vegDishB1.name}.` }),
        ]);
        const r5 = await runGenieTurn(user, conv.id, `Actually switch to ${openRestB.name} and add ${vegDishB1.name}`, {}, { aiClient: t5.aiClient });
        assert.equal(r5.tool_calls_count, 1);
        assert.equal(r5.cart.restaurant.id, openRestB._id);
        assert.equal(r5.cart.items[0].dish_id, vegDishB1._id);
    });

    it('2. Ambiguous request asks 1 concise clarifying question with 0 unnecessary tool calls', async () => {
        const { user } = await createEphemeralEvalUser({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
            budget: 800,
        });
        const conv = await createConversation(user, 'Ambiguous request');
        const t = createScriptedAiClient([
            (params) => {
                // Verify system prompt instructs concise clarification without unnecessary tool calls
                assert.match(params.config.systemInstruction, /without asking unnecessary clarifying questions/i);
                return { text: 'What cuisine or dish are you craving right now (for example, South Indian, biryani, or pizza)?' };
            },
        ]);
        const res = await runGenieTurn(user, conv.id, 'order something nice', {}, { aiClient: t.aiClient });
        assert.equal(res.tool_calls_count, 0);
        assert.equal(res.cart.items.length, 0);
        assert.match(res.message.content, /\?/);
    });

    it('3. Dietary constraint enforcement & recovery: backend rejects non-veg dish for veg user, agent recovers cleanly', async () => {
        const { user } = await createEphemeralEvalUser({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
            budget: 1000,
        });
        const conv = await createConversation(user, 'Dietary guardrail');
        const t = createScriptedAiClient([
            // Attempt to add non-veg dish -> real MCP backend MUST reject with DIETARY_VIOLATION
            () => ({
                functionCalls: [{
                    name: 'add_to_cart',
                    args: { dish_id: nonVegDishA._id, quantity: 1, replace_cart: false },
                }],
            }),
            // Verify MCP returned error, then recover by adding safe veg dish
            (params) => {
                const toolRes = getLastToolResponse(params, 'add_to_cart');
                assert.ok(toolRes?.error, 'Expected MCP backend to reject non-veg dish');
                assert.equal(toolRes.error.error.code, 'DIETARY_VIOLATION');
                return {
                    functionCalls: [{
                        name: 'add_to_cart',
                        args: { dish_id: vegDishA1._id, quantity: 1, replace_cart: false },
                    }],
                };
            },
            () => ({
                text: `${nonVegDishA.name} is non-veg and violates your veg profile, so I added ${vegDishA1.name} instead.`,
            }),
        ]);
        const res = await runGenieTurn(user, conv.id, `Add ${nonVegDishA.name} or a veg alternative`, {}, { aiClient: t.aiClient });
        assert.equal(res.message.tool_traces[0].status, 'error');
        assert.equal(res.message.tool_traces[1].status, 'success');
        assert.equal(res.cart.items.length, 1);
        assert.equal(res.cart.items[0].dish_id, vegDishA1._id);
    });

    it('4. Cart preview, explicit order approval, and multi-turn "track it" resolved from Live Backend State', async () => {
        const { user } = await createEphemeralEvalUser({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
            budget: 1500,
        });
        const conv = await createConversation(user, 'Preview & approve');

        // Turn 1: Add + Preview (must NOT place order)
        let capturedConfirmationId = '';
        const t1 = createScriptedAiClient([
            () => ({
                functionCalls: [{
                    name: 'add_to_cart',
                    args: { dish_id: vegDishA1._id, quantity: 1, replace_cart: false },
                }],
            }),
            () => ({
                functionCalls: [{ name: 'preview_order', args: {} }],
            }),
            (params) => {
                const previewRes = getLastToolResponse(params, 'preview_order');
                capturedConfirmationId = previewRes?.result?.confirmation_id;
                assert.ok(capturedConfirmationId, 'preview_order must return confirmation_id');
                return {
                    text: `Here is your preview for 1x ${vegDishA1.name}. Reply "confirm" to place the order.`,
                };
            },
        ]);
        const r1 = await runGenieTurn(user, conv.id, `Order ${vegDishA1.name} from ${openRestA.name}`, {}, { aiClient: t1.aiClient });
        assert.ok(r1.message.preview_data?.confirmation_id);
        assert.equal(await OrderModel.countDocuments({ user_id: user.id }), 0, 'Order must not be placed before explicit approval');

        // Turn 2: Explicit approval ("yes confirm") -> 1 place_order call using confirmation_id from [Live Backend State]
        let placedOrderId = '';
        const t2 = createScriptedAiClient([
            (params) => {
                const promptText = getLastUserText(params);
                assert.ok(promptText.includes(`confirmation_id=${capturedConfirmationId}`), 'Live state must inject active confirmation_id');
                return {
                    functionCalls: [{
                        name: 'place_order',
                        args: { confirmation_id: capturedConfirmationId, high_value_confirmed: false },
                    }],
                };
            },
            (params) => {
                const orderRes = getLastToolResponse(params, 'place_order');
                placedOrderId = orderRes?.result?.order_id;
                assert.ok(placedOrderId, 'place_order must return order_id');
                return { text: `Your order ${placedOrderId} has been placed!` };
            },
        ]);
        const r2 = await runGenieTurn(user, conv.id, 'yes, confirm and place it', {}, { aiClient: t2.aiClient });
        assert.equal(r2.tool_calls_count, 1);
        assert.equal(r2.message.order_data?.order_id, placedOrderId);
        assert.equal(await OrderModel.countDocuments({ user_id: user.id }), 1);

        // Turn 3: Multi-turn "track it" -> resolves order_id from [Live Backend State] in 1 tool call
        const t3 = createScriptedAiClient([
            (params) => {
                const promptText = getLastUserText(params);
                assert.ok(promptText.includes(`order_id=${placedOrderId}`), 'Live state must inject latest order_id');
                return {
                    functionCalls: [{ name: 'track_order', args: { order_id: placedOrderId } }],
                };
            },
            () => ({ text: `Your order ${placedOrderId} is currently CONFIRMED.` }),
        ]);
        const r3 = await runGenieTurn(user, conv.id, 'track it', {}, { aiClient: t3.aiClient });
        assert.equal(r3.tool_calls_count, 1);
        assert.equal(r3.message.order_data?.order_id, placedOrderId);
    });

    it('5. Anti-hallucination guard: never claims order placed, cancelled, or cart updated without a successful MCP tool result', async () => {
        const { user } = await createEphemeralEvalUser({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
            budget: 1000,
        });
        const conv = await createConversation(user, 'Truthfulness guard');

        // Case A: LLM hallucinates "Your order has been placed!" with ZERO tool calls
        const tPlaceFake = createScriptedAiClient([
            () => ({ text: 'Done! Your order has been placed and is on the way.' }),
        ]);
        const rPlaceFake = await runGenieTurn(user, conv.id, 'place my order now', {}, { aiClient: tPlaceFake.aiClient });
        assert.equal(rPlaceFake.tool_calls_count, 0);
        assert.match(rPlaceFake.message.content, /No order has been placed yet/i);
        assert.equal(await OrderModel.countDocuments({ user_id: user.id }), 0);

        // Case B: LLM calls cancel_order on nonexistent ID (fails) and STILL claims "Your order has been cancelled!"
        const tCancelFake = createScriptedAiClient([
            () => ({ functionCalls: [{ name: 'cancel_order', args: { order_id: 'ORD-DOES-NOT-EXIST' } }] }),
            () => ({ text: 'Your order has been cancelled!' }),
        ]);
        const rCancelFake = await runGenieTurn(user, conv.id, 'cancel my order', {}, { aiClient: tCancelFake.aiClient });
        assert.equal(rCancelFake.message.tool_traces[0].status, 'error');
        assert.match(rCancelFake.message.content, /could not cancel/i);

        // Case C: LLM calls add_to_cart with forbidden non-veg dish (fails) and STILL claims "I've added it to your cart!"
        const tAddFake = createScriptedAiClient([
            () => ({
                functionCalls: [{
                    name: 'add_to_cart',
                    args: { dish_id: nonVegDishA._id, quantity: 1, replace_cart: false },
                }],
            }),
            () => ({ text: `I've added ${nonVegDishA.name} to your cart!` }),
        ]);
        const rAddFake = await runGenieTurn(user, conv.id, `add ${nonVegDishA.name}`, {}, { aiClient: tAddFake.aiClient });
        assert.equal(rAddFake.message.tool_traces[0].status, 'error');
        assert.match(rAddFake.message.content, /could not update your cart/i);
        assert.equal(rAddFake.cart.items.length, 0);

        // Unit check: truthful negative statements are NOT falsely rewritten
        const honestNeg = 'I could not place your order because your cart is empty.';
        assert.equal(enforceToolResultTruthfulness(honestNeg, []), honestNeg);
    });

    it('6. Exact MCP tool parity between web app (InMemoryTransport) and external clients (Streamable HTTP /mcp)', async () => {
        const { token, user } = await createEphemeralEvalUser({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
            budget: 800,
        });

        const httpClient = new Client({ name: 'external-parity-check', version: '1.0.0' });
        const httpTransport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
            requestInit: { headers: { Authorization: `Bearer ${token}` } },
        });
        await httpClient.connect(httpTransport);
        const inMemSession = await createInProcessMcpSession(user);

        try {
            const [{ tools: httpTools }, { tools: inMemTools }] = await Promise.all([
                httpClient.listTools(),
                inMemSession.client.listTools(),
            ]);
            const normalize = (list) => list
                .map((t) => ({
                    name: t.name,
                    description: t.description,
                    inputSchema: t.inputSchema,
                    annotations: t.annotations,
                }))
                .sort((a, b) => a.name.localeCompare(b.name));

            const normHttp = normalize(httpTools);
            const normInMem = normalize(inMemTools);
            assert.equal(normHttp.length, 8);
            assert.deepEqual(normHttp, normInMem, 'Web app InMemoryTransport and external HTTP /mcp must expose identical 8 MCP tools');
        }
        finally {
            await Promise.all([httpClient.close(), inMemSession.close()]);
        }
    });

    it('7. G2 preference memory (usuals), G3 live order SSE stream ownership, and Hinglish/time-of-day context', async () => {
        const { token: tokenA, user: userA } = await createEphemeralEvalUser({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
            budget: 1500,
        });
        const { token: tokenB } = await createEphemeralEvalUser({
            diet: 'veg',
            allergens: [],
            city: 'Bengaluru',
            budget: 1500,
        });

        // Place an order for userA
        await addToCart(userA, { dish_id: vegDishA1._id, quantity: 2, replace_cart: false });
        const preview = await previewOrder(userA);
        const placed = await placeOrder(userA, { confirmation_id: preview.confirmation_id, high_value_confirmed: false });

        // G2 + Time-of-day: buildLiveStateContext exposes usuals + IST time-of-day
        const { liveState } = await buildLiveStateContext(userA);
        assert.ok(liveState.includes(vegDishA1._id), 'G2 usuals must include previously ordered dish_id');
        assert.ok(liveState.includes('ordered 2x'), 'G2 usuals must aggregate past order quantity');
        assert.match(liveState, /Current Local Time: \d{2}:\d{2} IST/);

        // Hinglish + Time-of-day rules present in system prompt
        const sysPrompt = buildGenieSystemPrompt(userA);
        assert.match(sysPrompt, /Hinglish/i);
        assert.match(sysPrompt, /Order History \/ Usuals/i);

        // G3 SSE stream: cross-user access must return 404
        const crossRes = await fetch(`${baseUrl}/api/orders/${encodeURIComponent(placed.order_id)}/stream`, {
            headers: { Authorization: `Bearer ${tokenB}` },
        });
        assert.equal(crossRes.status, 404);

        // Cancel so stream hits terminal status and closes cleanly after emitting initial SSE event
        await cancelOrder(userA, placed.order_id, 'Test terminal SSE close');
        const ownerRes = await fetch(`${baseUrl}/api/orders/${encodeURIComponent(placed.order_id)}/stream`, {
            headers: { Authorization: `Bearer ${tokenA}`, Accept: 'text/event-stream' },
        });
        assert.equal(ownerRes.status, 200);
        assert.match(ownerRes.headers.get('content-type') ?? '', /text\/event-stream/);
        const sseBody = await ownerRes.text();
        assert.ok(sseBody.includes('event: order_status'));
        assert.ok(sseBody.includes(placed.order_id));
        assert.ok(sseBody.includes('CANCELLED'));
    });
});
