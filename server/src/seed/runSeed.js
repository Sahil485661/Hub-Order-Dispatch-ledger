import { pathToFileURL } from 'node:url';
import { config } from '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { ItemMaster } from '../models/ItemMaster.js';
import { CityMaster } from '../models/CityMaster.js';
import { ITEM_SEED_DATA, CITY_SEED_DATA } from './seedData.js';

export async function seedMasters() {
  // Retire superseded placeholder names so aliases resolve cleanly to real amil.xlsx items
  await ItemMaster.updateMany(
    {
      canonicalDescription: {
        $in: ['Cambium PoE Injector', 'CAT6 Cable', 'GI Pole 3 Mtr'],
      },
    },
    { $set: { isActive: false } }
  );

  let itemsUpserted = 0;
  for (const item of ITEM_SEED_DATA) {
    await ItemMaster.findOneAndUpdate(
      { canonicalDescription: item.canonicalDescription },
      {
        $set: {
          itemCode: item.itemCode,
          defaultSerial: item.defaultSerial,
          category: item.category,
          isActive: true,
        },
        $addToSet: {
          aliases: { $each: item.aliases },
        },
      },
      { upsert: true, new: true }
    );
    itemsUpserted += 1;
  }

  let citiesUpserted = 0;
  for (const entry of CITY_SEED_DATA) {
    await CityMaster.findOneAndUpdate(
      { city: entry.city },
      {
        $set: {
          district: entry.district,
          isActive: true,
        },
        $addToSet: {
          aliases: { $each: entry.aliases },
        },
      },
      { upsert: true, new: true }
    );
    citiesUpserted += 1;
  }

  return { itemsUpserted, citiesUpserted };
}

async function runCli() {
  await connectDB(config.mongodbUri);
  const result = await seedMasters();
  console.log(
    `[seed] Completed: ${result.itemsUpserted} ItemMaster entries, ${result.citiesUpserted} CityMaster entries.`
  );
  await disconnectDB();
}

const isDirectExecution =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  runCli().catch(async (err) => {
    console.error('[seed] Failed:', err);
    await disconnectDB();
    process.exit(1);
  });
}
