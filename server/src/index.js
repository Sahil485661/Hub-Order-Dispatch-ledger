import { config } from './config/env.js';
import { connectDB } from './config/db.js';
import { createApp } from './app.js';
import { ItemMaster } from './models/ItemMaster.js';
import { CityMaster } from './models/CityMaster.js';
import { seedMasters } from './seed/runSeed.js';

async function bootstrap() {
  await connectDB(config.mongodbUri);
  const redactedUri = config.mongodbUri.replace(/\/\/([^:]+):([^@]+)@/, '//$1:***@');
  console.log(`[db] Connected to MongoDB (${redactedUri})`);

  const [itemCount, cityCount] = await Promise.all([
    ItemMaster.countDocuments(),
    CityMaster.countDocuments(),
  ]);

  if (itemCount === 0 || cityCount === 0) {
    const seeded = await seedMasters();
    console.log(
      `[seed] Auto-seeded ${seeded.itemsUpserted} items and ${seeded.citiesUpserted} cities.`
    );
  }

  const app = createApp();
  app.listen(config.port, () => {
    console.log(`[server] HubOrder API listening on http://localhost:${config.port}`);
  });
}

bootstrap().catch((err) => {
  console.error('[server] Failed to start:', err);
  process.exit(1);
});
