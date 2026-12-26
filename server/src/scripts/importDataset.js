import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { connectDb, disconnectDb } from '../db/database.js';
import { DishModel, RestaurantModel } from '../models/index.js';
import { normalizeAllergens } from '../utils/allergens.js';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../../..');
const restaurantRecordSchema = z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    city: z.string().min(1),
    cuisine: z.string().min(1),
    description: z.string().default(''),
    lat: z.number(),
    lng: z.number(),
    rating: z.number().min(0).max(5),
    open_hours: z.string().default('10:00-23:00'),
    is_open: z.boolean(),
    price_band: z.number().int().min(1).max(4),
});
const dishRecordSchema = z.object({
    id: z.string().min(1),
    restaurant_id: z.string().min(1),
    name: z.string().min(1),
    veg_type: z.enum(['veg', 'egg', 'nonveg']),
    jain_friendly: z.boolean(),
    spice_level: z.number().int().min(0).max(5),
    allergens: z.array(z.string()).nullable().optional(),
    price: z.number().nonnegative(),
    prep_minutes: z.number().int().nonnegative(),
    rating: z.number().min(0).max(5),
    is_available: z.boolean().optional(),
});
export async function importDataset(datasetDir = path.join(repoRoot, 'data', 'twiggy_genie_v1')) {
    const restaurantsRaw = JSON.parse(fs.readFileSync(path.join(datasetDir, 'restaurants.json'), 'utf-8'));
    const dishesRaw = JSON.parse(fs.readFileSync(path.join(datasetDir, 'dishes.json'), 'utf-8'));
    const report = {
        restaurants: { total: restaurantsRaw.length, imported: 0, updated: 0, rejected: 0 },
        dishes: { total: dishesRaw.length, imported: 0, updated: 0, rejected: 0 },
        errors: [],
    };
    const validRestaurantIds = new Set();
    const restaurantOps = [];
    for (let i = 0; i < restaurantsRaw.length; i++) {
        const parsed = restaurantRecordSchema.safeParse(restaurantsRaw[i]);
        if (!parsed.success) {
            report.restaurants.rejected++;
            report.errors.push(`Restaurant[${i}]: ${parsed.error.message}`);
            continue;
        }
        const r = parsed.data;
        validRestaurantIds.add(r.id);
        restaurantOps.push({
            updateOne: {
                filter: { _id: r.id },
                update: {
                    $set: {
                        _id: r.id,
                        name: r.name,
                        city: r.city,
                        cuisine: r.cuisine,
                        description: r.description,
                        lat: r.lat,
                        lng: r.lng,
                        rating: r.rating,
                        open_hours: r.open_hours,
                        is_open: r.is_open,
                        price_band: r.price_band,
                    },
                },
                upsert: true,
            },
        });
    }
    if (restaurantOps.length > 0) {
        const rRes = await RestaurantModel.bulkWrite(restaurantOps, { ordered: false });
        report.restaurants.imported = rRes.upsertedCount;
        report.restaurants.updated = rRes.matchedCount;
    }
    const dishOps = [];
    for (let i = 0; i < dishesRaw.length; i++) {
        const parsed = dishRecordSchema.safeParse(dishesRaw[i]);
        if (!parsed.success) {
            report.dishes.rejected++;
            report.errors.push(`Dish[${i}]: ${parsed.error.message}`);
            continue;
        }
        const d = parsed.data;
        if (!validRestaurantIds.has(d.restaurant_id)) {
            report.dishes.rejected++;
            report.errors.push(`Dish[${d.id}]: Unknown restaurant_id '${d.restaurant_id}'`);
            continue;
        }
        const allergensKnown = Array.isArray(d.allergens);
        const normalizedAllergens = allergensKnown ? normalizeAllergens(d.allergens) : [];
        dishOps.push({
            updateOne: {
                filter: { _id: d.id },
                update: {
                    $set: {
                        _id: d.id,
                        restaurant_id: d.restaurant_id,
                        name: d.name,
                        veg_type: d.veg_type,
                        jain_friendly: d.jain_friendly,
                        spice_level: d.spice_level,
                        allergens: normalizedAllergens,
                        allergens_known: allergensKnown,
                        price: d.price,
                        prep_minutes: d.prep_minutes,
                        rating: d.rating,
                        is_available: d.is_available !== false,
                    },
                },
                upsert: true,
            },
        });
    }
    if (dishOps.length > 0) {
        const dRes = await DishModel.bulkWrite(dishOps, { ordered: false });
        report.dishes.imported = dRes.upsertedCount;
        report.dishes.updated = dRes.matchedCount;
    }
    return report;
}
export async function runImportCli() {
    await connectDb();
    const report = await importDataset();
    console.log('MongoDB dataset import completed:');
    console.log(JSON.stringify(report, null, 2));
    await disconnectDb();
    if (report.restaurants.rejected > 0 || report.dishes.rejected > 0) {
        process.exitCode = 1;
    }
}
