const { MongoClient, ServerApiVersion } = require("mongodb");
require("dotenv").config({ quiet: true });
const seedToys = require("../data/seedToys");

function getMongoUri() {
  if (process.env.MONGODB_URI && process.env.MONGODB_URI.trim()) {
    return process.env.MONGODB_URI.trim();
  }
  const dbUser = process.env.DB_USER;
  const dbPass = process.env.DB_PASS;
  const dbHost = process.env.DB_HOST || "cluster0.towmtg1.mongodb.net";
  if (dbUser && dbPass) {
    return `mongodb+srv://${encodeURIComponent(dbUser)}:${encodeURIComponent(
      dbPass
    )}@${dbHost}/?retryWrites=true&w=majority`;
  }
  return null;
}

async function run() {
  const uri = getMongoUri();
  if (!uri) {
    console.error("Missing MONGODB_URI or DB_USER/DB_PASS in environment.");
    process.exit(1);
  }

  const shouldReset = process.argv.includes("--reset");
  const dbName = process.env.DB_NAME || "toyMarketplaceDB";
  const client = new MongoClient(uri, {
    serverApi: {
      version: ServerApiVersion.v1,
      strict: true,
      deprecationErrors: true,
    },
  });

  try {
    await client.connect();
    const db = client.db(dbName);
    const toys = db.collection("toyProducts");
    const reviews = db.collection("toyReviews");
    const orders = db.collection("toyOrders");

    if (shouldReset) {
      const del = await toys.deleteMany({});
      console.log(`Removed ${del.deletedCount} existing toy documents.`);
    }

    const now = new Date().toISOString();
    let inserted = 0;
    for (const item of seedToys) {
      const existing = await toys.findOne({
        productName: item.productName,
        sellerEmail: item.sellerEmail,
      });
      if (!existing) {
        await toys.insertOne({ ...item, createdAt: now });
        inserted += 1;
      }
    }

    await toys.createIndex({ subCategory: 1 });
    await toys.createIndex({ sellerEmail: 1 });
    await reviews.createIndex({ toyId: 1, userEmail: 1 }, { unique: true });
    await orders.createIndex({ userEmail: 1, createdAt: -1 });

    console.log(`Seed complete. Inserted ${inserted} new toy documents.`);
    console.log(`Total toys in ${dbName}.toyProducts: ${await toys.countDocuments()}`);
  } finally {
    await client.close();
  }
}

run().catch((err) => {
  console.error("Seed failed:", err.message);
  process.exit(1);
});
