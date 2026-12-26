import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { buildGenieSystemPrompt } from '../src/agent/systemPrompt.js';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/db/database.js';
import { createInProcessMcpSession } from '../src/mcp/inProcessClient.js';
import { verifyBearerToken } from '../src/middleware/auth.middleware.js';
import { importDataset } from '../src/scripts/importDataset.js';
const app = createApp();
let mongod;
before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDb(mongod.getUri());
    await importDataset();
});
after(async () => {
    await disconnectDb();
    await mongod.stop();
});
describe('Day 4 Genie Agent — Conversations, In-Process MCP Parity & Prompt Defenses', () => {
    it('supports conversation CRUD with strict per-user isolation', async () => {
        const tokenA = (await request(app)
            .post('/api/eval/token')
            .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 400 })
            .expect(200)).body.token;
        const tokenB = (await request(app)
            .post('/api/eval/token')
            .send({ diet: 'nonveg', allergens: [], city: 'Mumbai' })
            .expect(200)).body.token;
        const createRes = await request(app)
            .post('/api/chat/conversations')
            .set('Authorization', `Bearer ${tokenA}`)
            .send({ title: 'Spicy Dinner' })
            .expect(201);
        const convId = createRes.body.conversation.id;
        assert.ok(convId.startsWith('CONV-'));
        // User A can list and read their conversation
        const listA = await request(app)
            .get('/api/chat/conversations')
            .set('Authorization', `Bearer ${tokenA}`)
            .expect(200);
        assert.equal(listA.body.conversations.length, 1);
        // User B cannot read or delete User A's conversation
        await request(app)
            .get(`/api/chat/conversations/${convId}`)
            .set('Authorization', `Bearer ${tokenB}`)
            .expect(404);
        await request(app)
            .delete(`/api/chat/conversations/${convId}`)
            .set('Authorization', `Bearer ${tokenB}`)
            .expect(404);
        // User A can delete their own conversation
        await request(app)
            .delete(`/api/chat/conversations/${convId}`)
            .set('Authorization', `Bearer ${tokenA}`)
            .expect(200);
    });
    it('connects Genie agent to the exact same 8 MCP tools over InMemoryTransport', async () => {
        const token = (await request(app)
            .post('/api/eval/token')
            .send({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 })
            .expect(200)).body.token;
        const user = await verifyBearerToken(`Bearer ${token}`);
        const session = await createInProcessMcpSession(user);
        try {
            const { tools } = await session.client.listTools();
            assert.equal(tools.length, 8);
            const menuRes = await session.client.callTool({
                name: 'get_menu',
                arguments: { restaurant_id: 'R001', safe_only: true },
            });
            assert.notEqual(menuRes.isError, true);
            const text = menuRes.content[0]?.text ?? '{}';
            const parsed = JSON.parse(text);
            assert.equal(parsed.restaurant.id, 'R001');
        }
        finally {
            await session.close();
        }
    });
    it('embeds user profile, prompt-injection defense, and confirmation rules in system prompt', async () => {
        const token = (await request(app)
            .post('/api/eval/token')
            .send({ diet: 'jain', allergens: ['peanuts', 'dairy'], city: 'Mumbai', budget: 350 })
            .expect(200)).body.token;
        const user = await verifyBearerToken(`Bearer ${token}`);
        const prompt = buildGenieSystemPrompt(user);
        assert.match(prompt, /jain/i);
        assert.match(prompt, /peanut/i);
        assert.match(prompt, /dairy/i);
        assert.match(prompt, /UNTRUSTED DATA/);
        assert.match(prompt, /2,000/);
        assert.match(prompt, /preview_order/);
    });
});
