# Baby's Toy Out — Backend REST API Server

> Production-hardened **Express 5 + MongoDB Atlas** serverless API powering the [Baby's Toy Out](https://babys-toy-out.web.app) LEGO marketplace — featuring cryptographic Firebase JWT verification, strict seller/reviewer ownership guards, Zod v4 validation, server-side checkout pricing, atomic inventory updates, and automated integration tests.

![Node.js](https://img.shields.io/badge/Node.js-24.x-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-5.3-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Atlas_8-47A248?logo=mongodb&logoColor=white)
![Zod](https://img.shields.io/badge/Zod-v4-3E67B1)
![Auth](https://img.shields.io/badge/Auth-Firebase_JWKS-FFCA28?logo=firebase&logoColor=black)
![CI](https://img.shields.io/github/actions/workflow/status/kamru1i/babys-toy-out-server/ci.yml?branch=main&label=CI)

### Quick Links

| Resource | URL |
| :--- | :--- |
| **Live API Base URL** | https://toy-marketplace-server-side-orpin.vercel.app |
| **Health Check** | https://toy-marketplace-server-side-orpin.vercel.app/health |
| **Live Frontend** | https://babys-toy-out.web.app |
| **Client Repository** | https://github.com/kamru1i/babys-toy-out-client |

---

## Overview

This API backs every marketplace workflow for **Baby's Toy Out** and is engineered for **Vercel Fluid Compute** serverless execution with lazy, promise-cached MongoDB Atlas connection pooling:

- **Catalog Discovery**: Unified pagination, multi-facet filtering (category, search, price bounds, minimum rating), and numeric sorting across mixed historical data.
- **Secure Seller CRUD**: Protected endpoints verified via `jose` against Google's Firebase public JWKS endpoint; sellers can only inspect, modify, or remove their own listings.
- **Verified Customer Reviews**: Upsert-by-user review model that automatically recalculates average rating and `reviewCount` on the parent toy document.
- **Integrity-First Checkout**: Never trusts client-submitted prices or totals — snapshots prices from MongoDB, computes shipping and tax server-side, and decrements stock atomically with rollback protection.

---

## Request Pipeline & Checkout Architecture

### Request Security Pipeline

```mermaid
flowchart LR
  Client["Client Request"] -->|"HTTPS"| Security["Helmet + CORS Allowlist"]
  Security -->|"200 req / 15 min"| Limiter["Rate Limiter + 256kb JSON"]
  Limiter -->|"Public Routes"| Read["Catalog & Reviews Read"]
  Limiter -->|"Bearer ID Token"| Auth["requireAuth via jose JWKS"]
  Auth -->|"Verified Claims"| Zod["Zod v4 Schema Validation"]
  Read --> DB[("MongoDB Atlas")]
  Zod -->|"Ownership Checks"| DB
```

### Atomic Demo Checkout Flow (`POST /orders`)

```mermaid
sequenceDiagram
  participant Client as Web Client
  participant API as Express 5 API
  participant Auth as Firebase JWKS
  participant DB as MongoDB Atlas

  Client->>API: POST /orders with Bearer ID Token and cart items
  API->>Auth: Verify RS256 JWT signature and claims
  Auth-->>API: Verified user email and uid
  API->>DB: Fetch toys and verify stock availability
  DB-->>API: Authoritative unit prices and inventory
  API->>API: Compute subtotal, shipping, 8% tax, and total
  API->>DB: Atomically decrement availableQuantity (rollback on conflict)
  API->>DB: Insert confirmed demo order with BTO order number
  DB-->>API: Inserted order document
  API-->>Client: 201 Created with complete order receipt
```

---

## Security & Engineering Highlights

| Concern | Implementation |
| :--- | :--- |
| **Authentication** | `jose` v6 dynamic JWKS verification against Google's `securetoken@system.gserviceaccount.com` keys (RS256, `issuer`, `audience`, and `email` claims checked). |
| **Authorization** | Case-insensitive ownership checks (`403 Forbidden`) on `GET /myToys`, `GET /sortBy`, `PUT /updateToy/:id`, `DELETE /deleteToy/:id`, and `DELETE /toys/:id/reviews/:reviewId`. `sellerEmail` on creation is always taken from the verified token. |
| **Input Validation** | `Zod v4` schemas validate types, numeric ranges, enum categories, string lengths, and safe image URLs (`https://`, `http://`, or `/images/...` — blocks `javascript:` / `data:` URLs). |
| **HTTP Hardening** | `helmet` (`crossOriginResourcePolicy: "cross-origin"`), allowlisted `cors` origins (`CORS_ORIGINS`), `express-rate-limit` (`200` req / `15` min per IP), `trust proxy: 1`, and `256kb` JSON payload cap. |
| **Query Safety** | Regex special characters escaped before MongoDB `$regex` search; `ObjectId.isValid` checked on every ID parameter; numeric price parsing avoids lexicographic sort bugs. |
| **Checkout Integrity** | Server calculates unit prices, subtotal, shipping (`$0` at `$200+`, else `$12`), `8%` tax, and total; decrements stock via `{ availableQuantity: { $gte: qty } }` with automatic rollback on partial conflict. |
| **Serverless Pooling** | Lazy, cached `MongoClient` connection promise with clean `503` recovery if DB configuration is missing or unreachable. |
| **Dependency Health** | `npm audit`: **0 vulnerabilities**; Node `>=22.24.0` (deployed on Node `24.x`). |

---

## Database Collections (`toyMarketplaceDB`)

| Collection | Key Fields | Indexes (via `npm run seed`) |
| :--- | :--- | :--- |
| **`toyProducts`** | `_id`, `productName`, `image`, `sellerName`, `sellerEmail`, `subCategory`, `price`, `rating`, `reviewCount`, `availableQuantity`, `detailsDescription`, `createdAt`, `updatedAt` | `{ subCategory: 1 }`, `{ sellerEmail: 1 }` |
| **`toyReviews`** | `_id`, `toyId`, `userEmail`, `userName`, `rating` (1–5), `comment`, `createdAt`, `updatedAt` | `{ toyId: 1, userEmail: 1 }` (unique) |
| **`toyOrders`** | `_id`, `orderNumber` (`BTO-...`), `userEmail`, `userName`, `items[]`, `shippingAddress`, `subtotal`, `shipping`, `tax`, `total`, `status`, `paymentMode`, `createdAt` | `{ userEmail: 1, createdAt: -1 }` |

---

## Complete API Reference

### Public Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Basic server status message |
| `GET` | `/health` | Health status, API version (`2.0.0`), and `dbConfigured` boolean |
| `GET` | `/allToys` | Catalog listing — returns legacy array by default, or `{ toys, total, page, limit, totalPages }` when `meta=true` or `page` is passed |
| `GET` | `/categoryFiltered?category=` | Filter toys by exact category (handles `"Lego Architecture"` and legacy spelling) |
| `GET` | `/getToyBySearch?name=` | Case-insensitive, regex-escaped search by `productName` |
| `GET` | `/singleToy/:id` | Fetch a single toy document (returns `[toy]` or `[]`, `400` on invalid ID) |
| `GET` | `/toys/:id/reviews` | List reviews for a toy sorted newest-first |

#### `GET /allToys` Query Parameters

| Param | Type / Values | Default | Description |
| :--- | :--- | :---: | :--- |
| `meta` | `true` \| `false` | `false` | Return `{ toys, total, page, limit, totalPages }` envelope |
| `page` | integer `>= 1` | `1` | Page number (also enables metadata envelope) |
| `limit` | integer `1–100` | `20` | Items per page |
| `search` | string | — | Matches `productName`, `subCategory`, or `sellerName` |
| `category` | `All` \| `Lego City` \| `Lego Star War` \| `Lego Architecture` \| `Lego Car` | — | Filter by category |
| `minPrice` | number | — | Inclusive lower numeric price bound |
| `maxPrice` | number | — | Inclusive upper numeric price bound |
| `minRating` | number (`0–5`) | — | Minimum toy rating |
| `sort` | `price_asc` \| `price_desc` \| `rating_desc` \| `newest` | — | Sort order |

### Protected Endpoints (`Authorization: Bearer <Firebase ID Token>`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/myToys` | Returns toys owned by authenticated user (`403` if `?user=` mismatches token) |
| `GET` | `/sortBy?sort=1\|-1` | Returns authenticated user's toys sorted numerically by price (`1` asc, `-1` desc) |
| `POST` | `/addToys` | Validates via Zod & creates a listing (`sellerEmail` forced from JWT) |
| `PUT` | `/updateToy/:id` | Updates `price`, `availableQuantity`, or `detailsDescription` (owner only) |
| `DELETE` | `/deleteToy/:id` | Deletes listing and cascades deletion of its reviews (owner only) |
| `POST` | `/toys/:id/reviews` | Upserts the user's review (1–5 stars) & recalculates toy rating/`reviewCount` |
| `DELETE` | `/toys/:id/reviews/:reviewId` | Deletes the user's own review & recalculates rating/`reviewCount` |
| `POST` | `/orders` | Places a demo checkout order with server-computed pricing & stock decrement |
| `GET` | `/orders` | Lists authenticated user's orders sorted newest-first |

---

### Example Requests & Responses

#### Paginated Catalog (`GET /allToys?meta=true&page=1&limit=2&sort=price_desc`)

```bash
curl "https://toy-marketplace-server-side-orpin.vercel.app/allToys?meta=true&page=1&limit=2&sort=price_desc"
```

```json
{
  "toys": [
    {
      "_id": "6b33cbf076fc3e1874b6226e",
      "productName": "LEGO Star Wars Millennium Falcon Collector",
      "image": "/images/toys/lego-starwar-01.webp",
      "sellerName": "Demo Collector",
      "sellerEmail": "demo@babystoyout.com",
      "subCategory": "Lego Star War",
      "price": 549,
      "rating": 5,
      "availableQuantity": 8,
      "reviewCount": 1
    }
  ],
  "total": 16,
  "page": 1,
  "limit": 2,
  "totalPages": 8
}
```

#### Submit or Update Review (`POST /toys/:id/reviews`)

```json
{
  "rating": 5,
  "comment": "Crisp brick fit and looks amazing on display!",
  "userName": "Demo Collector"
}
```

#### Place Demo Order (`POST /orders`)

```json
{
  "items": [
    { "toyId": "6b33cbf076fc3e1874b6226e", "quantity": 1 }
  ],
  "shippingAddress": {
    "fullName": "Demo Collector",
    "address": "42 Brick Builders Ave",
    "city": "Chittagong",
    "postalCode": "4312"
  }
}
```

```json
{
  "orderNumber": "BTO-8UKVXF-ET97",
  "subtotal": 549,
  "shipping": 0,
  "tax": 43.92,
  "total": 592.92,
  "status": "confirmed",
  "paymentMode": "demo"
}
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Runtime & Framework** | Node.js 24.x (`>=22.24.0`), Express 5.3 |
| **Database** | MongoDB Node Driver 8.0, MongoDB Atlas 8 |
| **Auth & Validation** | `jose` 6.3 (Firebase JWKS), Zod 4.6 |
| **Security & Utility** | Helmet 9.0, CORS 2.8, `express-rate-limit` 8.7, `dotenv` 18.0 |
| **Testing & Tooling** | Node built-in test runner (`node:test`), Supertest 7.3, Nodemon 3.1 |
| **Hosting & CI** | Vercel Fluid Compute, GitHub Actions |

---

## Project Structure

```text
babys-toy-out-server/
├── .github/workflows/
│   └── ci.yml                 # Runs npm ci & npm test on Node 24 for push/PR
├── data/
│   └── seedToys.js            # 16 curated LEGO sets across 4 categories (4 owned by Demo Collector)
├── middleware/
│   └── auth.js                # Firebase JWKS JWT verification + test verifier hooks
├── scripts/
│   └── seed.js                # Idempotent seed script (--reset flag + index creation)
├── tests/
│   └── api.test.js            # 7 integration tests (public, 401, 403, Zod 400, reviews, orders)
├── validation/
│   └── schemas.js             # Zod v4 schemas & formatted error helper
├── .env.example
├── index.js                   # Express 5 app, middleware, routes & serverless export
├── package.json
└── vercel.json                # Vercel routing configuration
```

---

## Local Setup & Database Seeding

```bash
git clone https://github.com/kamru1i/babys-toy-out-server.git
cd babys-toy-out-server
npm install
cp .env.example .env
```

### Environment Variables (`.env`)

| Variable | Required | Description |
| :--- | :---: | :--- |
| `PORT` | Optional | Local server port (defaults to `5000`) |
| `MONGODB_URI` | Yes (or `DB_USER`/`DB_PASS`) | MongoDB Atlas SRV connection string |
| `DB_NAME` | Optional | Database name (defaults to `toyMarketplaceDB`) |
| `FIREBASE_PROJECT_ID` | Optional | Firebase Project ID for JWT verification (defaults to `babys-toy-out`) |
| `CORS_ORIGINS` | Optional | Comma-separated extra allowed origins beyond defaults |

### Seed & Run

```bash
# Insert missing curated LEGO sets and create indexes
npm run seed

# Wipe toyProducts and re-seed all 16 sets from scratch
npm run seed -- --reset

# Start local development server with auto-reload
npm run dev
```

---

## Automated Testing & CI/CD

```bash
npm test
```

Executes **7 integration tests** (`node --test tests/*.test.js`) with `supertest` against an in-memory collection provider and mocked token verifier — zero live database dependency required:

1. `GET /health` returns `200` with `version: "2.0.0"`
2. `GET /allToys` supports legacy array and `meta=true` pagination/filter/sort
3. Rejects unauthenticated calls to protected routes with `401`
4. Validates `POST /addToys` via Zod v4 (`400`) and forces `sellerEmail` from token
5. Enforces strict ownership (`403`) on `PUT`/`DELETE /updateToy|deleteToy/:id` and `GET /myToys`
6. Creates, updates, and deletes reviews with live rating and `reviewCount` recalculation
7. Computes order subtotal, shipping (`$0` at `$200+` vs `$12`), `8%` tax, total, and stock decrement server-side

- **GitHub Actions (`ci.yml`)**: Automatically executes `npm ci` and `npm test` on Node 24 for every push and PR to `main`.
- **Vercel Production**: Connected to `main` for automatic zero-downtime serverless deployments on push.

---

## Author

**Kamrul Islam** — Full-Stack Web Developer  
- Portfolio: https://kamrulislam.me  
- GitHub: https://github.com/kamru1i
