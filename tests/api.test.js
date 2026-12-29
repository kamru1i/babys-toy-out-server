const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const request = require("supertest");

process.env.NODE_ENV = "test";

const app = require("../index");
const { setTokenVerifier, resetTokenVerifier } = require("../middleware/auth");

function matchesFilter(doc, filter = {}) {
  for (const [key, cond] of Object.entries(filter)) {
    const val = doc[key];
    if (cond instanceof ObjectId) {
      if (String(val) !== String(cond)) return false;
    } else if (cond && typeof cond === "object" && !Array.isArray(cond)) {
      if (cond.$regex !== undefined) {
        const re = new RegExp(cond.$regex, cond.$options || "");
        if (!re.test(String(val ?? ""))) return false;
      } else if (cond.$in !== undefined) {
        if (!cond.$in.includes(val)) return false;
      } else if (cond.$gte !== undefined) {
        if (Number(val ?? 0) < Number(cond.$gte)) return false;
      }
    } else if (String(val) !== String(cond)) {
      return false;
    }
  }
  return true;
}

function createMemoryCollection(initial = []) {
  let docs = initial.map((d) => ({ ...d }));
  return {
    find(filter = {}) {
      const matched = docs.filter((d) => matchesFilter(d, filter));
      const chain = {
        limit(n) {
          return {
            async toArray() {
              return matched.slice(0, n).map((d) => ({ ...d }));
            },
          };
        },
        async toArray() {
          return matched.map((d) => ({ ...d }));
        },
      };
      return chain;
    },
    async findOne(filter = {}) {
      const hit = docs.find((d) => matchesFilter(d, filter));
      return hit ? { ...hit } : null;
    },
    async insertOne(doc) {
      const _id = doc._id || new ObjectId();
      docs.push({ ...doc, _id });
      return { acknowledged: true, insertedId: _id };
    },
    async updateOne(filter, update) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return { matchedCount: 0, modifiedCount: 0 };
      const target = { ...docs[idx] };
      if (update.$set) Object.assign(target, update.$set);
      if (update.$inc) {
        for (const [k, v] of Object.entries(update.$inc)) {
          target[k] = Number(target[k] || 0) + Number(v);
        }
      }
      docs[idx] = target;
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async deleteOne(filter) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx === -1) return { deletedCount: 0 };
      docs.splice(idx, 1);
      return { deletedCount: 1 };
    },
    async deleteMany(filter) {
      const before = docs.length;
      docs = docs.filter((d) => !matchesFilter(d, filter));
      return { deletedCount: before - docs.length };
    },
  };
}

let toy1Id;
let toy2Id;

beforeEach(() => {
  toy1Id = new ObjectId();
  toy2Id = new ObjectId();

  const toyCollection = createMemoryCollection([
    {
      _id: toy1Id,
      productName: "LEGO City Police Station",
      image: "/images/toys/lego-city-01.webp",
      sellerName: "Demo Collector",
      sellerEmail: "demo@babystoyout.com",
      subCategory: "Lego City",
      price: 120,
      rating: 4.5,
      availableQuantity: 10,
      detailsDescription: "Awesome city police headquarters build set.",
      reviewCount: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      _id: toy2Id,
      productName: "LEGO Star Wars Falcon",
      image: "/images/toys/lego-starwar-01.webp",
      sellerName: "Other Seller",
      sellerEmail: "other@example.com",
      subCategory: "Lego Star War",
      price: 500,
      rating: 5,
      availableQuantity: 5,
      detailsDescription: "Collector edition starfighter freighter model.",
      reviewCount: 0,
      createdAt: "2026-01-02T00:00:00.000Z",
    },
  ]);

  const reviewsCollection = createMemoryCollection([]);
  const ordersCollection = createMemoryCollection([]);

  app.setCollectionProvider(async () => ({
    toyCollection,
    reviewsCollection,
    ordersCollection,
  }));

  setTokenVerifier(async (token) => {
    if (token === "demo-token") {
      return {
        uid: "u1",
        email: "demo@babystoyout.com",
        name: "Demo Collector",
      };
    }
    if (token === "other-token") {
      return {
        uid: "u2",
        email: "other@example.com",
        name: "Other Seller",
      };
    }
    const err = new Error("Invalid token");
    err.statusCode = 401;
    throw err;
  });
});

after(() => {
  app.resetCollectionProvider();
  resetTokenVerifier();
});

describe("Baby's Toy Out API v2.0", () => {
  it("GET /health returns v2.0.0 ok status", async () => {
    const res = await request(app).get("/health");
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "ok");
    assert.equal(res.body.version, "2.0.0");
  });

  it("GET /allToys supports legacy array and meta pagination/filter/sort", async () => {
    const legacy = await request(app).get("/allToys?limit=10");
    assert.equal(legacy.status, 200);
    assert.equal(Array.isArray(legacy.body), true);
    assert.equal(legacy.body.length, 2);

    const paged = await request(app).get(
      "/allToys?meta=true&page=1&limit=1&sort=price_desc"
    );
    assert.equal(paged.status, 200);
    assert.equal(paged.body.total, 2);
    assert.equal(paged.body.totalPages, 2);
    assert.equal(paged.body.toys[0].productName, "LEGO Star Wars Falcon");

    const filtered = await request(app).get(
      "/allToys?meta=true&category=Lego%20City&maxPrice=200"
    );
    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.total, 1);
    assert.equal(filtered.body.toys[0].subCategory, "Lego City");
  });

  it("rejects unauthenticated requests to protected routes with 401", async () => {
    const r1 = await request(app).get("/myToys");
    assert.equal(r1.status, 401);

    const r2 = await request(app).post("/addToys").send({});
    assert.equal(r2.status, 401);

    const r3 = await request(app).delete(`/deleteToy/${toy1Id}`);
    assert.equal(r3.status, 401);
  });

  it("validates POST /addToys with Zod and forces sellerEmail from token", async () => {
    const invalid = await request(app)
      .post("/addToys")
      .set("Authorization", "Bearer demo-token")
      .send({ productName: "A", price: -5 });
    assert.equal(invalid.status, 400);
    assert.ok(Array.isArray(invalid.body.details));

    const created = await request(app)
      .post("/addToys")
      .set("Authorization", "Bearer demo-token")
      .send({
        productName: "LEGO Architecture Taj",
        image: "/images/toys/lego-arch-01.webp",
        subCategory: "Lego Architecture",
        price: 129,
        rating: 4.9,
        availableQuantity: 15,
        detailsDescription: "Iconic architectural landmark collector kit.",
        sellerEmail: "spoofed@evil.com",
      });
    assert.equal(created.status, 201);
    assert.equal(created.body.toy.sellerEmail, "demo@babystoyout.com");
  });

  it("enforces ownership (403) on PUT/DELETE toy and GET /myToys", async () => {
    const mismatch = await request(app)
      .get("/myToys?user=other@example.com")
      .set("Authorization", "Bearer demo-token");
    assert.equal(mismatch.status, 403);

    const updateDenied = await request(app)
      .put(`/updateToy/${toy2Id}`)
      .set("Authorization", "Bearer demo-token")
      .send({ price: 99 });
    assert.equal(updateDenied.status, 403);

    const deleteDenied = await request(app)
      .delete(`/deleteToy/${toy2Id}`)
      .set("Authorization", "Bearer demo-token");
    assert.equal(deleteDenied.status, 403);

    const updateOk = await request(app)
      .put(`/updateToy/${toy1Id}`)
      .set("Authorization", "Bearer demo-token")
      .send({ price: 135 });
    assert.equal(updateOk.status, 200);
    assert.equal(updateOk.body.modifiedCount, 1);
  });

  it("supports creating, updating, and deleting reviews with rating recalculation", async () => {
    const rev1 = await request(app)
      .post(`/toys/${toy1Id}/reviews`)
      .set("Authorization", "Bearer demo-token")
      .send({ rating: 5, comment: "Fantastic quality and fast build!" });
    assert.equal(rev1.status, 201);
    assert.equal(rev1.body.rating, 5);
    assert.equal(rev1.body.reviewCount, 1);

    const rev2 = await request(app)
      .post(`/toys/${toy1Id}/reviews`)
      .set("Authorization", "Bearer other-token")
      .send({ rating: 3, comment: "Good set overall." });
    assert.equal(rev2.status, 201);
    assert.equal(rev2.body.rating, 4);
    assert.equal(rev2.body.reviewCount, 2);

    const delDenied = await request(app)
      .delete(`/toys/${toy1Id}/reviews/${rev2.body.review._id}`)
      .set("Authorization", "Bearer demo-token");
    assert.equal(delDenied.status, 403);

    const delOk = await request(app)
      .delete(`/toys/${toy1Id}/reviews/${rev2.body.review._id}`)
      .set("Authorization", "Bearer other-token");
    assert.equal(delOk.status, 200);
    assert.equal(delOk.body.rating, 5);
    assert.equal(delOk.body.reviewCount, 1);
  });

  it("creates server-computed orders and decrements stock", async () => {
    const orderRes = await request(app)
      .post("/orders")
      .set("Authorization", "Bearer demo-token")
      .send({
        items: [{ toyId: String(toy1Id), quantity: 1 }],
        shippingAddress: {
          fullName: "Demo Buyer",
          address: "123 Brick Lane",
          city: "Chittagong",
          postalCode: "4312",
        },
      });
    assert.equal(orderRes.status, 201);
    assert.equal(orderRes.body.subtotal, 120);
    assert.equal(orderRes.body.shipping, 12);
    assert.equal(orderRes.body.tax, 9.6);
    assert.equal(orderRes.body.total, 141.6);
    assert.ok(orderRes.body.orderNumber.startsWith("BTO-"));

    const afterToy = await request(app).get(`/singleToy/${toy1Id}`);
    assert.equal(afterToy.body[0].availableQuantity, 9);

    const freeShipOrder = await request(app)
      .post("/orders")
      .set("Authorization", "Bearer demo-token")
      .send({
        items: [{ toyId: String(toy2Id), quantity: 1 }],
        shippingAddress: {
          fullName: "Demo Buyer",
          address: "123 Brick Lane",
          city: "Chittagong",
          postalCode: "4312",
        },
      });
    assert.equal(freeShipOrder.status, 201);
    assert.equal(freeShipOrder.body.shipping, 0);

    const listRes = await request(app)
      .get("/orders")
      .set("Authorization", "Bearer demo-token");
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.length, 2);
  });
});
