import { createApp } from './app.js';
import { env } from './config/env.js';
import { connectDb } from './db/database.js';
import { RestaurantModel } from './models/index.js';
import { importDataset } from './scripts/importDataset.js';
async function bootstrap() {
    await connectDb();
    console.log('Connected to MongoDB');
    // Auto-seed dataset once on empty database (safe & idempotent for cloud deploys)
    const restaurantCount = await RestaurantModel.countDocuments();
    if (restaurantCount === 0) {
        console.log('MongoDB is empty — auto-importing Twiggy Genie dataset...');
        const report = await importDataset();
        console.log(`Seeded ${report.restaurants.imported} restaurants and ${report.dishes.imported} dishes.`);
    }
    const app = createApp();
    app.listen(env.PORT, () => {
        console.log(`Twiggy Genie Commerce API & MCP Server listening on http://localhost:${env.PORT}`);
        console.log(`MCP Streamable HTTP endpoint: http://localhost:${env.PORT}/mcp`);
    });
}
bootstrap().catch((err) => {
    console.error('Failed to start Twiggy Genie server:', err);
    process.exit(1);
});
