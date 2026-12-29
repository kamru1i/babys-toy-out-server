const express = require("express");
const cors = require("cors");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
require("dotenv").config({ quiet: true });

const app = express();
const port = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

let clientPromise = null;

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

function createServiceUnavailableError(message) {
  const err = new Error(message);
  err.statusCode = 503;
  return err;
}

async function getToyCollection() {
  const uri = getMongoUri();
  if (!uri) {
    throw createServiceUnavailableError(
      "Database configuration is missing. Set MONGODB_URI or DB_USER/DB_PASS."
    );
  }

  if (!clientPromise) {
    const client = new MongoClient(uri, {
      serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
      },
      serverSelectionTimeoutMS: 5000,
    });
    clientPromise = client.connect().catch((error) => {
      clientPromise = null;
      throw error;
    });
  }

  try {
    const connectedClient = await clientPromise;
    const dbName = process.env.DB_NAME || "toyMarketplaceDB";
    return connectedClient.db(dbName).collection("toyProducts");
  } catch (error) {
    clientPromise = null;
    console.error("MongoDB connection error:", error.message);
    throw createServiceUnavailableError("Database connection failed");
  }
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseNumericPrice(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const cleaned = String(value ?? "").replace(/[^0-9.-]/g, "");
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeNumber(value, fallback = undefined) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const cleaned = value.replace(/[^0-9.-]/g, "");
    const parsed = Number.parseFloat(cleaned);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

// Initial health endpoints
app.get("/", (req, res) => {
  res.send("Toy marketplace server is running successfully");
});

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    dbConfigured: Boolean(getMongoUri()),
  });
});

// Getting data from server with clamped limit (1-100, default 20)
app.get("/allToys", async (req, res) => {
  const toyCollection = await getToyCollection();
  const parsedLimit = Number.parseInt(req.query.limit, 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), 100)
    : 20;

  const result = await toyCollection.find().limit(limit).toArray();
  res.send(result);
});

// Getting category filtered data
app.get("/categoryFiltered", async (req, res) => {
  const category = String(req.query.category || "").trim();
  if (!category) {
    return res.send([]);
  }

  const toyCollection = await getToyCollection();
  const normalizedCategory = category.toLowerCase();
  const query =
    normalizedCategory === "lego architecture" ||
    normalizedCategory === "lego architechture"
      ? { subCategory: { $in: ["Lego Architecture", "Lego Architechture"] } }
      : { subCategory: category };

  const result = await toyCollection.find(query).toArray();
  res.send(result);
});

// Search by Toy name
app.get("/getToyBySearch", async (req, res) => {
  const name = String(req.query.name || "").trim();
  const toyCollection = await getToyCollection();

  if (!name) {
    const result = await toyCollection.find().limit(20).toArray();
    return res.send(result);
  }

  const escapedName = escapeRegex(name);
  const result = await toyCollection
    .find({
      productName: { $regex: escapedName, $options: "i" },
    })
    .toArray();
  res.send(result);
});

// Get Single Data by Id
app.get("/singleToy/:id", async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid toy ID" });
  }

  const toyCollection = await getToyCollection();
  const toy = await toyCollection.findOne({ _id: new ObjectId(id) });
  res.send(toy ? [toy] : []);
});

// Get toys data by user
app.get("/myToys", async (req, res) => {
  const user = String(req.query.user || "").trim();
  if (!user) {
    return res.status(400).json({ error: "User email is required" });
  }

  const toyCollection = await getToyCollection();
  const result = await toyCollection.find({ sellerEmail: user }).toArray();
  res.send(result);
});

// Get sorted data for user by numeric price
app.get("/sortBy", async (req, res) => {
  const user = String(req.query.user || "").trim();
  if (!user) {
    return res.status(400).json({ error: "User email is required" });
  }

  const parsedSort = Number.parseInt(req.query.sort, 10);
  const sortDirection = parsedSort === 1 ? 1 : -1;

  const toyCollection = await getToyCollection();
  const toys = await toyCollection.find({ sellerEmail: user }).toArray();
  toys.sort(
    (a, b) =>
      (parseNumericPrice(a.price) - parseNumericPrice(b.price)) * sortDirection
  );

  res.send(toys);
});

// Adding data to server
app.post("/addToys", async (req, res) => {
  const body = req.body || {};
  const productName = String(body.productName || "").trim();
  const sellerEmail = String(body.sellerEmail || "").trim();

  if (!productName || !sellerEmail) {
    return res
      .status(400)
      .json({ error: "productName and sellerEmail are required" });
  }

  const toyDoc = {
    productName,
    image: String(body.image || "").trim(),
    sellerName: String(body.sellerName || "").trim(),
    sellerEmail,
    subCategory: String(body.subCategory || "").trim(),
    price: normalizeNumber(body.price, 0),
    rating: normalizeNumber(body.rating, 0),
    availableQuantity: normalizeNumber(body.availableQuantity, 0),
    detailsDescription: String(body.detailsDescription || "").trim(),
  };

  const toyCollection = await getToyCollection();
  const result = await toyCollection.insertOne(toyDoc);
  res.status(201).send(result);
});

// Updating toy info
app.put("/updateToy/:id", async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid toy ID" });
  }

  const updateData = req.body || {};
  const fieldsToUpdate = {};

  if (Object.prototype.hasOwnProperty.call(updateData, "price")) {
    fieldsToUpdate.price = normalizeNumber(updateData.price, updateData.price);
  }
  if (Object.prototype.hasOwnProperty.call(updateData, "availableQuantity")) {
    fieldsToUpdate.availableQuantity = normalizeNumber(
      updateData.availableQuantity,
      updateData.availableQuantity
    );
  }
  if (Object.prototype.hasOwnProperty.call(updateData, "detailsDescription")) {
    fieldsToUpdate.detailsDescription = String(
      updateData.detailsDescription ?? ""
    ).trim();
  }

  if (Object.keys(fieldsToUpdate).length === 0) {
    return res
      .status(400)
      .json({ error: "At least one updatable field is required" });
  }

  const toyCollection = await getToyCollection();
  const result = await toyCollection.updateOne(
    { _id: new ObjectId(id) },
    { $set: fieldsToUpdate }
  );

  res.send(result);
});

// Deleting toy
app.delete("/deleteToy/:id", async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid toy ID" });
  }

  const toyCollection = await getToyCollection();
  const result = await toyCollection.deleteOne({ _id: new ObjectId(id) });
  res.send(result);
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

// Error middleware
app.use((err, req, res, _next) => {
  const statusCode = err.statusCode || 500;
  if (statusCode >= 500) {
    console.error("Server error:", err.message);
  }
  res.status(statusCode).json({
    error: err.message || "Internal server error",
  });
});

if (require.main === module) {
  app.listen(port, () => {
    console.log(`${port} port is running...`);
  });
}

module.exports = app;
