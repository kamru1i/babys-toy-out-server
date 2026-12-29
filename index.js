const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
require("dotenv").config({ quiet: true });

const { requireAuth } = require("./middleware/auth");
const {
  createToySchema,
  updateToySchema,
  reviewSchema,
  orderSchema,
  formatZodError,
} = require("./validation/schemas");

const app = express();
const port = process.env.PORT || 5000;

app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

const DEFAULT_ALLOWED_ORIGINS = [
  "https://babys-toy-out.web.app",
  "https://babys-toy-out.firebaseapp.com",
  "http://localhost:5173",
  "http://localhost:4173",
  "http://127.0.0.1:5173",
];

function getAllowedOrigins() {
  const extras = String(process.env.CORS_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...extras]);
}

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) {
        return callback(null, true);
      }
      if (getAllowedOrigins().has(origin)) {
        return callback(null, true);
      }
      const err = new Error("Not allowed by CORS");
      err.statusCode = 403;
      return callback(err);
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === "test",
  message: { error: "Too many requests, please try again later." },
});

app.use(apiLimiter);
app.use(express.json({ limit: "256kb" }));

let clientPromise = null;
let customCollectionProvider = null;

function setCollectionProvider(fn) {
  customCollectionProvider = fn;
}

function resetCollectionProvider() {
  customCollectionProvider = null;
}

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

async function getCollections() {
  if (customCollectionProvider) {
    return customCollectionProvider();
  }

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
    const db = connectedClient.db(dbName);
    return {
      toyCollection: db.collection("toyProducts"),
      reviewsCollection: db.collection("toyReviews"),
      ordersCollection: db.collection("toyOrders"),
    };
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

function parseNumericRating(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  const parsed = Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function buildCategoryFilter(category) {
  const normalizedCategory = String(category || "").trim().toLowerCase();
  if (!normalizedCategory || normalizedCategory === "all") {
    return null;
  }
  if (
    normalizedCategory === "lego architecture" ||
    normalizedCategory === "lego architechture"
  ) {
    return ["lego architecture", "lego architechture"];
  }
  return [normalizedCategory];
}

function buildEmailQuery(email) {
  return {
    sellerEmail: {
      $regex: `^${escapeRegex(normalizeEmail(email))}$`,
      $options: "i",
    },
  };
}

function roundMoney(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function generateOrderNumber() {
  const stamp = Date.now().toString(36).toUpperCase().slice(-6);
  const rand = Math.random().toString(36).toUpperCase().slice(2, 6);
  return `BTO-${stamp}-${rand}`;
}

async function recalculateToyRating(toyId, toyCollection, reviewsCollection) {
  const reviews = await reviewsCollection.find({ toyId }).toArray();
  const reviewCount = reviews.length;
  const avgRating =
    reviewCount > 0
      ? Math.round(
          (reviews.reduce((sum, r) => sum + Number(r.rating || 0), 0) /
            reviewCount) *
            10
        ) / 10
      : 0;

  await toyCollection.updateOne(
    { _id: new ObjectId(toyId) },
    { $set: { rating: avgRating, reviewCount } }
  );

  return { rating: avgRating, reviewCount };
}

// ============================================================================
// PUBLIC ENDPOINTS
// ============================================================================

app.get("/", (req, res) => {
  res.send("Toy marketplace server is running successfully");
});

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    version: "2.0.0",
    dbConfigured: Boolean(getMongoUri() || customCollectionProvider),
  });
});

// Unified catalog endpoint supporting legacy array AND paginated/filtered meta mode
app.get("/allToys", async (req, res) => {
  const { toyCollection } = await getCollections();

  const wantMeta =
    String(req.query.meta || "").toLowerCase() === "true" ||
    req.query.page !== undefined;

  const parsedLimit = Number.parseInt(req.query.limit, 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), 100)
    : 20;

  const parsedPage = Number.parseInt(req.query.page, 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const search = String(req.query.search || "").trim().toLowerCase();
  const categoryValues = buildCategoryFilter(req.query.category);
  const minPrice =
    req.query.minPrice !== undefined && req.query.minPrice !== ""
      ? Number.parseFloat(req.query.minPrice)
      : null;
  const maxPrice =
    req.query.maxPrice !== undefined && req.query.maxPrice !== ""
      ? Number.parseFloat(req.query.maxPrice)
      : null;
  const minRating =
    req.query.minRating !== undefined && req.query.minRating !== ""
      ? Number.parseFloat(req.query.minRating)
      : null;
  const sort = String(req.query.sort || "").trim();

  let toys = await toyCollection.find({}).toArray();

  if (categoryValues) {
    toys = toys.filter((t) =>
      categoryValues.includes(String(t.subCategory || "").trim().toLowerCase())
    );
  }

  if (search) {
    toys = toys.filter(
      (t) =>
        String(t.productName || "").toLowerCase().includes(search) ||
        String(t.subCategory || "").toLowerCase().includes(search) ||
        String(t.sellerName || "").toLowerCase().includes(search)
    );
  }

  if (Number.isFinite(minPrice)) {
    toys = toys.filter((t) => parseNumericPrice(t.price) >= minPrice);
  }

  if (Number.isFinite(maxPrice)) {
    toys = toys.filter((t) => parseNumericPrice(t.price) <= maxPrice);
  }

  if (Number.isFinite(minRating)) {
    toys = toys.filter((t) => parseNumericRating(t.rating) >= minRating);
  }

  if (sort === "price_asc") {
    toys.sort((a, b) => parseNumericPrice(a.price) - parseNumericPrice(b.price));
  } else if (sort === "price_desc") {
    toys.sort((a, b) => parseNumericPrice(b.price) - parseNumericPrice(a.price));
  } else if (sort === "rating_desc") {
    toys.sort(
      (a, b) => parseNumericRating(b.rating) - parseNumericRating(a.rating)
    );
  } else if (sort === "newest") {
    toys.sort((a, b) => {
      const timeA = Date.parse(a.createdAt || "") || 0;
      const timeB = Date.parse(b.createdAt || "") || 0;
      if (timeB !== timeA) return timeB - timeA;
      return String(b._id || "").localeCompare(String(a._id || ""));
    });
  }

  const total = toys.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * limit;
  const paginated = wantMeta
    ? toys.slice(startIndex, startIndex + limit)
    : toys.slice(0, limit);

  if (wantMeta) {
    return res.json({
      toys: paginated,
      total,
      page: safePage,
      limit,
      totalPages,
    });
  }

  return res.json(paginated);
});

app.get("/categoryFiltered", async (req, res) => {
  const category = String(req.query.category || "").trim();
  if (!category) {
    return res.json([]);
  }

  const { toyCollection } = await getCollections();
  const normalizedCategory = category.toLowerCase();
  const query =
    normalizedCategory === "lego architecture" ||
    normalizedCategory === "lego architechture"
      ? { subCategory: { $in: ["Lego Architecture", "Lego Architechture"] } }
      : { subCategory: category };

  const result = await toyCollection.find(query).toArray();
  return res.json(result);
});

app.get("/getToyBySearch", async (req, res) => {
  const name = String(req.query.name || "").trim();
  const { toyCollection } = await getCollections();

  if (!name) {
    const result = await toyCollection.find().limit(20).toArray();
    return res.json(result);
  }

  const escapedName = escapeRegex(name);
  const result = await toyCollection
    .find({
      productName: { $regex: escapedName, $options: "i" },
    })
    .toArray();
  return res.json(result);
});

app.get("/singleToy/:id", async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid toy ID" });
  }

  const { toyCollection } = await getCollections();
  const toy = await toyCollection.findOne({ _id: new ObjectId(id) });
  return res.json(toy ? [toy] : []);
});

app.get("/toys/:id/reviews", async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid toy ID" });
  }

  const { reviewsCollection } = await getCollections();
  const reviews = await reviewsCollection.find({ toyId: id }).toArray();
  reviews.sort((a, b) => {
    const timeA = Date.parse(a.createdAt || "") || 0;
    const timeB = Date.parse(b.createdAt || "") || 0;
    return timeB - timeA;
  });
  return res.json(reviews);
});

// ============================================================================
// PROTECTED ENDPOINTS (Firebase JWT via requireAuth)
// ============================================================================

app.get("/myToys", requireAuth, async (req, res) => {
  const requestedUser = req.query.user ? normalizeEmail(req.query.user) : null;
  if (requestedUser && requestedUser !== req.user.email) {
    return res.status(403).json({ error: "Forbidden: cannot view other sellers' toys" });
  }

  const { toyCollection } = await getCollections();
  const result = await toyCollection.find(buildEmailQuery(req.user.email)).toArray();
  return res.json(result);
});

app.get("/sortBy", requireAuth, async (req, res) => {
  const requestedUser = req.query.user ? normalizeEmail(req.query.user) : null;
  if (requestedUser && requestedUser !== req.user.email) {
    return res.status(403).json({ error: "Forbidden: cannot view other sellers' toys" });
  }

  const parsedSort = Number.parseInt(req.query.sort, 10);
  const sortDirection = parsedSort === 1 ? 1 : -1;

  const { toyCollection } = await getCollections();
  const toys = await toyCollection.find(buildEmailQuery(req.user.email)).toArray();
  toys.sort(
    (a, b) =>
      (parseNumericPrice(a.price) - parseNumericPrice(b.price)) * sortDirection
  );

  return res.json(toys);
});

app.post("/addToys", requireAuth, async (req, res) => {
  const parsed = createToySchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json(formatZodError(parsed.error));
  }

  const data = parsed.data;
  const toyDoc = {
    productName: data.productName,
    image: data.image,
    sellerName:
      data.sellerName || req.user.name || req.user.email.split("@")[0],
    sellerEmail: req.user.email,
    subCategory: data.subCategory,
    price: data.price,
    rating: data.rating,
    availableQuantity: data.availableQuantity,
    detailsDescription: data.detailsDescription,
    reviewCount: 0,
    createdAt: new Date().toISOString(),
  };

  const { toyCollection } = await getCollections();
  const result = await toyCollection.insertOne(toyDoc);
  return res.status(201).json({
    acknowledged: result.acknowledged,
    insertedId: result.insertedId,
    toy: { _id: result.insertedId, ...toyDoc },
  });
});

app.put("/updateToy/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid toy ID" });
  }

  const parsed = updateToySchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json(formatZodError(parsed.error));
  }

  const { toyCollection } = await getCollections();
  const existing = await toyCollection.findOne({ _id: new ObjectId(id) });
  if (!existing) {
    return res.status(404).json({ error: "Toy not found" });
  }

  if (normalizeEmail(existing.sellerEmail) !== req.user.email) {
    return res
      .status(403)
      .json({ error: "Forbidden: you can only update your own toys" });
  }

  const fieldsToUpdate = { updatedAt: new Date().toISOString() };
  if (parsed.data.price !== undefined) fieldsToUpdate.price = parsed.data.price;
  if (parsed.data.availableQuantity !== undefined) {
    fieldsToUpdate.availableQuantity = parsed.data.availableQuantity;
  }
  if (parsed.data.detailsDescription !== undefined) {
    fieldsToUpdate.detailsDescription = parsed.data.detailsDescription;
  }

  const result = await toyCollection.updateOne(
    { _id: new ObjectId(id) },
    { $set: fieldsToUpdate }
  );

  return res.json(result);
});

app.delete("/deleteToy/:id", requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid toy ID" });
  }

  const { toyCollection, reviewsCollection } = await getCollections();
  const existing = await toyCollection.findOne({ _id: new ObjectId(id) });
  if (!existing) {
    return res.status(404).json({ error: "Toy not found" });
  }

  if (normalizeEmail(existing.sellerEmail) !== req.user.email) {
    return res
      .status(403)
      .json({ error: "Forbidden: you can only delete your own toys" });
  }

  const result = await toyCollection.deleteOne({ _id: new ObjectId(id) });
  if (result.deletedCount > 0 && reviewsCollection) {
    await reviewsCollection.deleteMany({ toyId: id });
  }
  return res.json(result);
});

app.post("/toys/:id/reviews", requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid toy ID" });
  }

  const parsed = reviewSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json(formatZodError(parsed.error));
  }

  const { toyCollection, reviewsCollection } = await getCollections();
  const toy = await toyCollection.findOne({ _id: new ObjectId(id) });
  if (!toy) {
    return res.status(404).json({ error: "Toy not found" });
  }

  const now = new Date().toISOString();
  const userName =
    parsed.data.userName || req.user.name || req.user.email.split("@")[0];

  const existing = await reviewsCollection.findOne({
    toyId: id,
    userEmail: req.user.email,
  });

  let reviewDoc;
  if (existing) {
    await reviewsCollection.updateOne(
      { _id: existing._id },
      {
        $set: {
          rating: parsed.data.rating,
          comment: parsed.data.comment,
          userName,
          updatedAt: now,
        },
      }
    );
    reviewDoc = {
      ...existing,
      rating: parsed.data.rating,
      comment: parsed.data.comment,
      userName,
      updatedAt: now,
    };
  } else {
    const newDoc = {
      toyId: id,
      userEmail: req.user.email,
      userName,
      rating: parsed.data.rating,
      comment: parsed.data.comment,
      createdAt: now,
      updatedAt: now,
    };
    const inserted = await reviewsCollection.insertOne(newDoc);
    reviewDoc = { _id: inserted.insertedId, ...newDoc };
  }

  const stats = await recalculateToyRating(id, toyCollection, reviewsCollection);
  return res.status(existing ? 200 : 201).json({
    review: reviewDoc,
    rating: stats.rating,
    reviewCount: stats.reviewCount,
  });
});

app.delete("/toys/:id/reviews/:reviewId", requireAuth, async (req, res) => {
  const { id, reviewId } = req.params;
  if (!ObjectId.isValid(id) || !ObjectId.isValid(reviewId)) {
    return res.status(400).json({ error: "Invalid toy or review ID" });
  }

  const { toyCollection, reviewsCollection } = await getCollections();
  const existing = await reviewsCollection.findOne({
    _id: new ObjectId(reviewId),
    toyId: id,
  });
  if (!existing) {
    return res.status(404).json({ error: "Review not found" });
  }

  if (normalizeEmail(existing.userEmail) !== req.user.email) {
    return res
      .status(403)
      .json({ error: "Forbidden: you can only delete your own review" });
  }

  const result = await reviewsCollection.deleteOne({
    _id: new ObjectId(reviewId),
  });
  const stats = await recalculateToyRating(id, toyCollection, reviewsCollection);
  return res.json({
    deletedCount: result.deletedCount,
    rating: stats.rating,
    reviewCount: stats.reviewCount,
  });
});

app.post("/orders", requireAuth, async (req, res) => {
  const parsed = orderSchema.safeParse(req.body || {});
  if (!parsed.success) {
    return res.status(400).json(formatZodError(parsed.error));
  }

  const { toyCollection, ordersCollection } = await getCollections();

  // Merge duplicate toyId rows
  const quantityMap = new Map();
  for (const item of parsed.data.items) {
    if (!ObjectId.isValid(item.toyId)) {
      return res.status(400).json({ error: `Invalid toy ID: ${item.toyId}` });
    }
    quantityMap.set(item.toyId, (quantityMap.get(item.toyId) || 0) + item.quantity);
  }

  const orderItems = [];
  let subtotal = 0;

  // Validate existence and snapshot unit prices from DB (never trust client price)
  for (const [toyId, quantity] of quantityMap.entries()) {
    const toy = await toyCollection.findOne({ _id: new ObjectId(toyId) });
    if (!toy) {
      return res.status(404).json({ error: `Toy not found: ${toyId}` });
    }
    const available = Number(toy.availableQuantity || 0);
    if (available < quantity) {
      return res.status(409).json({
        error: `Insufficient stock for ${toy.productName} (available: ${available})`,
      });
    }
    const unitPrice = parseNumericPrice(toy.price);
    const lineTotal = roundMoney(unitPrice * quantity);
    subtotal = roundMoney(subtotal + lineTotal);
    orderItems.push({
      toyId,
      productName: toy.productName,
      image: toy.image,
      subCategory: toy.subCategory,
      unitPrice,
      quantity,
      lineTotal,
    });
  }

  // Atomically decrement stock with rollback on failure
  const decremented = [];
  for (const line of orderItems) {
    const updateRes = await toyCollection.updateOne(
      {
        _id: new ObjectId(line.toyId),
        availableQuantity: { $gte: line.quantity },
      },
      { $inc: { availableQuantity: -line.quantity } }
    );
    if (updateRes.modifiedCount !== 1) {
      for (const prev of decremented) {
        await toyCollection.updateOne(
          { _id: new ObjectId(prev.toyId) },
          { $inc: { availableQuantity: prev.quantity } }
        );
      }
      return res.status(409).json({
        error: `Stock changed for ${line.productName}. Please refresh your cart.`,
      });
    }
    decremented.push(line);
  }

  const shipping = subtotal >= 200 ? 0 : 12;
  const tax = roundMoney(subtotal * 0.08);
  const total = roundMoney(subtotal + shipping + tax);

  const orderDoc = {
    orderNumber: generateOrderNumber(),
    userEmail: req.user.email,
    userName: req.user.name || parsed.data.shippingAddress.fullName,
    items: orderItems,
    shippingAddress: parsed.data.shippingAddress,
    subtotal,
    shipping,
    tax,
    total,
    status: "confirmed",
    paymentMode: "demo",
    createdAt: new Date().toISOString(),
  };

  const result = await ordersCollection.insertOne(orderDoc);
  return res.status(201).json({ _id: result.insertedId, ...orderDoc });
});

app.get("/orders", requireAuth, async (req, res) => {
  const { ordersCollection } = await getCollections();
  const orders = await ordersCollection
    .find({ userEmail: req.user.email })
    .toArray();
  orders.sort((a, b) => {
    const timeA = Date.parse(a.createdAt || "") || 0;
    const timeB = Date.parse(b.createdAt || "") || 0;
    return timeB - timeA;
  });
  return res.json(orders);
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

app.setCollectionProvider = setCollectionProvider;
app.resetCollectionProvider = resetCollectionProvider;

module.exports = app;
