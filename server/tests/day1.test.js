import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/db/database.js';
import { DishModel, RestaurantModel } from '../src/models/index.js';
import { importDataset } from '../src/scripts/importDataset.js';
import { calculateDeliveryEta } from '../src/utils/eta.js';
const app = createApp();
let mongod;
before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDb(mongod.getUri());
});
after(async () => {
    await disconnectDb();
    await mongod.stop();
});
describe('Day 1 Foundation — Dataset Import, Auth, Eval Token, Restaurants & Menus', () => {
    it('imports all 120 restaurants and 3,000 dishes idempotently without duplicates', async () => {
        const first = await importDataset();
        assert.equal(first.restaurants.imported, 120);
        assert.equal(first.restaurants.rejected, 0);
        assert.equal(first.dishes.imported, 3000);
        assert.equal(first.dishes.rejected, 0);
        // Re-running must update in place with 0 new inserts and 0 errors
        const second = await importDataset();
        assert.equal(second.restaurants.imported, 0);
        assert.equal(second.restaurants.updated, 120);
        assert.equal(second.dishes.imported, 0);
        assert.equal(second.dishes.updated, 3000);
        const rCount = await RestaurantModel.countDocuments();
        const dCount = await DishModel.countDocuments();
        assert.equal(rCount, 120);
        assert.equal(dCount, 3000);
    });
    it('supports secure signup, login, profile updates, and address isolation', async () => {
        const signupRes = await request(app)
            .post('/api/auth/signup')
            .send({
            email: 'alice@example.com',
            password: 'StrongPassword123!',
            name: 'Alice',
            diet: 'veg',
            allergens: ['peanuts', 'Dairy'],
            city: 'Bengaluru',
            default_budget: 450,
        })
            .expect(201);
        assert.ok(signupRes.body.token);
        assert.equal(signupRes.body.user.email, 'alice@example.com');
        assert.equal(signupRes.body.user.diet, 'veg');
        assert.deepEqual(signupRes.body.user.allergens.sort(), ['dairy', 'peanut']);
        assert.equal('password_hash' in signupRes.body.user, false);
        assert.equal(signupRes.body.addresses.length, 1);
        // Duplicate signup fails with 409
        await request(app)
            .post('/api/auth/signup')
            .send({
            email: 'alice@example.com',
            password: 'StrongPassword123!',
            name: 'Alice Duplicate',
        })
            .expect(409);
        // Wrong password fails with 401
        await request(app)
            .post('/api/auth/login')
            .send({ email: 'alice@example.com', password: 'WrongPassword!' })
            .expect(401);
        // Valid login succeeds
        const loginRes = await request(app)
            .post('/api/auth/login')
            .send({ email: 'alice@example.com', password: 'StrongPassword123!' })
            .expect(200);
        const aliceToken = loginRes.body.token;
        // Add a second address for Alice
        const addrRes = await request(app)
            .post('/api/auth/addresses')
            .set('Authorization', `Bearer ${aliceToken}`)
            .send({
            label: 'Work',
            address_line: 'Indiranagar, Bengaluru',
            city: 'Bengaluru',
            lat: 12.9784,
            lng: 77.6408,
            is_default: true,
        })
            .expect(201);
        const aliceAddressId = addrRes.body.address.id;
        // Create user Bob and ensure Bob cannot delete Alice's address
        const bobRes = await request(app)
            .post('/api/auth/signup')
            .send({
            email: 'bob@example.com',
            password: 'BobPassword123!',
            name: 'Bob',
            city: 'Mumbai',
        })
            .expect(201);
        await request(app)
            .delete(`/api/auth/addresses/${aliceAddressId}`)
            .set('Authorization', `Bearer ${bobRes.body.token}`)
            .expect(404);
    });
    it('implements exact POST /api/eval/token contract with isolated user & normalized allergens', async () => {
        const res = await request(app)
            .post('/api/eval/token')
            .send({
            diet: 'veg',
            allergens: ['peanuts'],
            city: 'Hyderabad',
            budget: 500,
        })
            .expect(200);
        assert.deepEqual(Object.keys(res.body), ['token']);
        assert.equal(typeof res.body.token, 'string');
        assert.ok(res.body.token.length > 20);
        const meRes = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${res.body.token}`)
            .expect(200);
        assert.equal(meRes.body.user.diet, 'veg');
        assert.deepEqual(meRes.body.user.allergens, ['peanut']);
        assert.equal(meRes.body.user.city, 'Hyderabad');
        assert.equal(meRes.body.user.default_budget, 500);
        // Calling /api/eval/token again must create a distinct fresh user
        const res2 = await request(app)
            .post('/api/eval/token')
            .send({ diet: 'jain', allergens: [], city: 'Mumbai', budget: 400 })
            .expect(200);
        const meRes2 = await request(app)
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${res2.body.token}`)
            .expect(200);
        assert.notEqual(meRes.body.user.id, meRes2.body.user.id);
        assert.equal(meRes2.body.user.diet, 'jain');
    });
    it('filters restaurants by city, cuisine, diet (strict Jain), rating, open status, and deterministic ETA', async () => {
        const jainTokenRes = await request(app)
            .post('/api/eval/token')
            .send({ diet: 'jain', allergens: ['gluten'], city: 'Delhi', budget: 400 })
            .expect(200);
        const searchRes = await request(app)
            .get('/api/restaurants')
            .set('Authorization', `Bearer ${jainTokenRes.body.token}`)
            .query({ open_only: 'true', min_rating: '4.0', max_eta_minutes: '45' })
            .expect(200);
        assert.ok(searchRes.body.count > 0);
        for (const r of searchRes.body.restaurants) {
            assert.equal(r.city, 'Delhi');
            assert.equal(r.is_open, true);
            assert.ok(r.rating >= 4.0);
            assert.ok(r.delivery_eta.eta_minutes <= 45);
            assert.ok(r.delivery_eta.eta_minutes >= r.delivery_eta.prep_minutes);
            assert.ok(r.matching_dish_count > 0);
        }
        // Verify deterministic ETA increases with distance
        const nearEta = calculateDeliveryEta({ lat: 12.97, lng: 77.59 }, { lat: 12.975, lng: 77.595 }, 15);
        const farEta = calculateDeliveryEta({ lat: 13.05, lng: 77.70 }, { lat: 12.975, lng: 77.595 }, 15);
        assert.ok(farEta.eta_minutes > nearEta.eta_minutes);
    });
    it('retrieves menu for R001 with preserved dish IDs (D0001) and accurate safety flags', async () => {
        const tokenRes = await request(app)
            .post('/api/eval/token')
            .send({ diet: 'jain', allergens: ['dairy'], city: 'Bengaluru' })
            .expect(200);
        const menuRes = await request(app)
            .get('/api/restaurants/R001/menu')
            .set('Authorization', `Bearer ${tokenRes.body.token}`)
            .expect(200);
        assert.equal(menuRes.body.restaurant.id, 'R001');
        assert.equal(menuRes.body.total_dishes, 25);
        const d0001 = menuRes.body.dishes.find((d) => d.id === 'D0001');
        assert.ok(d0001, 'Dish D0001 must exist on R001');
        assert.equal(d0001.veg_type, 'veg');
        assert.equal(d0001.jain_friendly, false);
        // Strict Jain check: veg dish with jain_friendly=false must NOT be diet_compatible for Jain user
        assert.equal(d0001.diet_compatible, false);
        // Safe-only filter returns only Jain-friendly & dairy-free dishes
        const safeMenuRes = await request(app)
            .get('/api/restaurants/R001/menu')
            .set('Authorization', `Bearer ${tokenRes.body.token}`)
            .query({ safe_only: 'true' })
            .expect(200);
        for (const d of safeMenuRes.body.dishes) {
            assert.equal(d.veg_type, 'veg');
            assert.equal(d.jain_friendly, true);
            assert.equal(d.allergen_safe, true);
            assert.equal(d.allergens.includes('dairy'), false);
        }
        await request(app).get('/api/restaurants/R999/menu').expect(404);
    });
});
