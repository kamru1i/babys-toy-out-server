<div align="center">

# Baby's Toy Out — Backend API Server

**Production-hardened Express 5 & MongoDB Atlas REST API powering the Baby's Toy Out LEGO marketplace with cryptographic Firebase JWT auth, Zod v4 validation, server-verified checkout, and automated integration tests.**

<p>
  <img src="https://img.shields.io/badge/Node.js-24.x-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 24.x" />
  <img src="https://img.shields.io/badge/Express-5.3.0-000000?style=flat-square&logo=express&logoColor=white" alt="Express 5.3.0" />
  <img src="https://img.shields.io/badge/MongoDB-8.0.0-47A248?style=flat-square&logo=mongodb&logoColor=white" alt="MongoDB 8.0.0" />
  <img src="https://img.shields.io/badge/Zod-4.6.7-3E67B1?style=flat-square" alt="Zod 4.6.7" />
  <img src="https://img.shields.io/badge/Jose-6.3.1-F59E0B?style=flat-square" alt="Jose 6.3.1" />
  <img src="https://img.shields.io/badge/Hosting-Vercel_Fluid_Compute-000000?style=flat-square&logo=vercel&logoColor=white" alt="Vercel Fluid Compute" />
  <img src="https://img.shields.io/badge/npm_audit-0_vulnerabilities-22C55E?style=flat-square" alt="npm audit 0 vulnerabilities" />
  <img src="https://img.shields.io/badge/Tests-7_passing-22C55E?style=flat-square" alt="7 passing integration tests" />
  <img src="https://img.shields.io/github/actions/workflow/status/kamru1i/babys-toy-out-server/ci.yml?branch=main&style=flat-square&label=CI" alt="Server CI Status" />
</p>

<p>
  <a href="https://toy-marketplace-server-side-orpin.vercel.app"><strong>Live REST API</strong></a>
  &nbsp;·&nbsp;
  <a href="https://toy-marketplace-server-side-orpin.vercel.app/health"><strong>Health Check</strong></a>
  &nbsp;·&nbsp;
  <a href="https://babys-toy-out.web.app"><strong>Live Web App</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/kamru1i/babys-toy-out-client"><strong>Frontend Repository</strong></a>
</p>

</div>

---

> **1-Click Live API Quick Check (Real JSON in Your Browser)**
>
> - [Health Check (`GET /health`)](https://toy-marketplace-server-side-orpin.vercel.app/health)
> - [Paginated Catalog (`GET /allToys?meta=true&page=1&limit=8`)](https://toy-marketplace-server-side-orpin.vercel.app/allToys?meta=true&page=1&limit=8)
> - [Category Filter (`GET /categoryFiltered?category=Lego%20Star%20War`)](https://toy-marketplace-server-side-orpin.vercel.app/categoryFiltered?category=Lego%20Star%20War)
> - [Search (`GET /getToyBySearch?name=Ferrari`)](https://toy-marketplace-server-side-orpin.vercel.app/getToyBySearch?name=Ferrari)
> - [Single Toy (`GET /singleToy/6b33cbf076fc3e1874b6226e`)](https://toy-marketplace-server-side-orpin.vercel.app/singleToy/6b33cbf076fc3e1874b6226e)
> - [Toy Reviews (`GET /toys/6b33cbf076fc3e1874b6226e/reviews`)](https://toy-marketplace-server-side-orpin.vercel.app/toys/6b33cbf076fc3e1874b6226e/reviews)

## Table of Contents

- [Overview & System Architecture](#overview--system-architecture)
- [API Endpoints](#api-endpoints)
- [Query Parameters](#query-parameters)
- [Example JSON Responses](#example-json-responses)
- [Security & Engineering Highlights](#security--engineering-highlights)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Local Development Setup](#local-development-setup)
- [Testing, CI/CD & Deployment](#testing-cicd--deployment)
- [Author](#author)

---

## Overview & System Architecture

This serverless-ready REST API (`v2.0.0`) handles catalog querying, seller inventory CRUD, customer review rating aggregation, and atomic demo order processing for **Baby's Toy Out**. It runs on **Vercel Fluid Compute (Node.js 24.x)** backed by **MongoDB Atlas** (`toyMarketplaceDB`).

```mermaid
flowchart LR
  User["Browser Client (React 19 + Vite 8)"] -->|"Static Assets & SPA"| Hosting["Firebase Hosting"]
  User -->|"Email / Google / Demo Auth"| Auth["Firebase Auth"]
  User -->|"REST API + Bearer ID Token"| API["Vercel Serverless (Express 5)"]
  API -->|"JWKS Verify via jose"| Auth
  API -->|"Zod v4 + Rate Limit + Helmet"| DB[("MongoDB Atlas")]
  GHA["GitHub Actions CI/CD"] -->|"Lint, Build & Deploy"| Hosting
  GHA -->|"Test & Trigger Deploy"| API
```

### Database Collections (`toyMarketplaceDB`)

| Collection | Key Fields | Indexes (`npm run seed`) |
| :--- | :--- | :--- |
| **`toyProducts`** | `_id`, `productName`, `image`, `sellerName`, `sellerEmail`, `subCategory`, `price`, `rating`, `reviewCount`, `availableQuantity`, `detailsDescription`, `createdAt`, `updatedAt` | `{ subCategory: 1 }`, `{ sellerEmail: 1 }` |
| **`toyReviews`** | `_id`, `toyId`, `userEmail`, `userName`, `rating` (`1–5`), `comment`, `createdAt`, `updatedAt` | `{ toyId: 1, userEmail: 1 }` *(unique)* |
| **`toyOrders`** | `_id`, `orderNumber` (`BTO-...`), `userEmail`, `userName`, `items[]`, `shippingAddress`, `subtotal`, `shipping`, `tax`, `total`, `status`, `paymentMode`, `createdAt` | `{ userEmail: 1, createdAt: -1 }` |

---

## API Endpoints

| Method | Endpoint | Description | Status Codes |
| :--- | :--- | :--- | :---: |
| `GET` | `/` | Root status text response | `200` |
| `GET` | `/health` | Service health, API version (`2.0.0`), and `dbConfigured` flag | `200` |
| `GET` | `/allToys` | Catalog array (legacy) or paginated `{ toys, total, page, limit, totalPages }` envelope with filters & sorting | `200`, `503` |
| `GET` | `/categoryFiltered` | Filter toys by category (supports `"Lego Architecture"` and legacy spelling) | `200`, `503` |
| `GET` | `/getToyBySearch` | Regex-escaped case-insensitive search on `productName` | `200`, `503` |
| `GET` | `/singleToy/:id` | Fetch single toy by MongoDB `ObjectId` (returns `[toy]` or `[]`) | `200`, `400`, `503` |
| `GET` | `/toys/:id/reviews` | List reviews for a toy sorted newest-first | `200`, `400`, `503` |
| `GET` | `/myToys` | *(Auth)* Listings owned by verified JWT user (`403` if `?user=` mismatches) | `200`, `401`, `403`, `503` |
| `GET` | `/sortBy` | *(Auth)* Current user's toys sorted numerically by price | `200`, `401`, `403`, `503` |
| `POST` | `/addToys` | *(Auth)* Zod-validated toy creation (`sellerEmail` forced from JWT) | `201`, `400`, `401`, `503` |
| `PUT` | `/updateToy/:id` | *(Auth)* Update `price`, `availableQuantity`, or `detailsDescription` (owner only) | `200`, `400`, `401`, `403`, `404` |
| `DELETE` | `/deleteToy/:id` | *(Auth)* Delete owned toy and cascade-delete its reviews (owner only) | `200`, `400`, `401`, `403`, `404` |
| `POST` | `/toys/:id/reviews` | *(Auth)* Upsert 1–5 star review & recalculate toy `rating` / `reviewCount` | `200`, `201`, `400`, `401`, `404` |
| `DELETE` | `/toys/:id/reviews/:reviewId` | *(Auth)* Delete own review & recalculate toy `rating` / `reviewCount` | `200`, `400`, `401`, `403`, `404` |
| `POST` | `/orders` | *(Auth)* Server-computed demo checkout (`subtotal`, shipping, `8%` tax, atomic stock decrement with rollback) | `201`, `400`, `401`, `404`, `409` |
| `GET` | `/orders` | *(Auth)* List authenticated user's orders sorted newest-first | `200`, `401`, `503` |
| `*` | `/*` | Catch-all JSON 404 handler | `404` |

---

## Query Parameters

| Endpoint | Parameter | Type / Values | Default | Description |
| :--- | :--- | :--- | :---: | :--- |
| `/allToys` | `meta` | `true` \| `false` | `false` | Return `{ toys, total, page, limit, totalPages }` envelope |
| `/allToys` | `page` | integer `>= 1` | `1` | Page number (also activates metadata envelope) |
| `/allToys` | `limit` | integer `1–100` | `20` | Clamped items per page |
| `/allToys` | `search` | string | — | Case-insensitive match across `productName`, `subCategory`, `sellerName` |
| `/allToys` | `category` | `All` \| `Lego City` \| `Lego Star War` \| `Lego Architecture` \| `Lego Car` | — | Filter by theme |
| `/allToys` | `minPrice` | number | — | Inclusive lower numeric price filter |
| `/allToys` | `maxPrice` | number | — | Inclusive upper numeric price filter |
| `/allToys` | `minRating` | number (`0–5`) | — | Minimum toy rating filter |
| `/allToys` | `sort` | `price_asc` \| `price_desc` \| `rating_desc` \| `newest` | — | Sort order (numeric price parsing) |
| `/categoryFiltered` | `category` | string | `""` | Exact category filter |
| `/getToyBySearch` | `name` | string | `""` | Regex-escaped search on `productName` |
| `/myToys` / `/sortBy` | `user` | email string | token email | Optional check; returns `403` if mismatched with JWT email |
| `/sortBy` | `sort` | `1` \| `-1` | `-1` | `1` = price ascending, `-1` = price descending |

---

## Example JSON Responses

### `200 OK` — `GET /health`

```json
{"status":"ok","version":"2.0.0","dbConfigured":true}
```

### `200 OK` — `GET /allToys?meta=true&page=1&limit=2&sort=price_desc`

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
      "detailsDescription": "Assemble the galaxy's most iconic freighter with intricate hull plating, lowering boarding ramp, quad laser cannons, and a detailed cockpit interior. A flagship centerpiece crafted for serious Star Wars collectors and display shelves.",
      "reviewCount": 1
    },
    {
      "_id": "6b33cbf176fc3e1874b62271",
      "productName": "LEGO Lord of the Rings Rivendell Sanctuary",
      "image": "/images/toys/lord-of-the-rings.webp",
      "sellerName": "Alaul Bashar",
      "sellerEmail": "alaulbashar@gmail.com",
      "subCategory": "Lego Star War",
      "price": 499,
      "rating": 4.9,
      "availableQuantity": 7,
      "detailsDescription": "Step into an epic fantasy realm with soaring elven arches, cascading waterfalls, and an ornate council ring built from thousands of precision elements. Comes with collectible fantasy figures and rich foliage details across three display sections."
    }
  ],
  "total": 16,
  "page": 1,
  "limit": 2,
  "totalPages": 8
}
```

### `201 Created` — `POST /orders` *(schema)*

```json
{
  "_id": "<objectId>",
  "orderNumber": "BTO-8UKVXF-ET97",
  "userEmail": "demo@babystoyout.com",
  "userName": "Demo Collector",
  "items": [
    {
      "toyId": "6b33cbf076fc3e1874b6226e",
      "productName": "LEGO Star Wars Millennium Falcon Collector",
      "image": "/images/toys/lego-starwar-01.webp",
      "subCategory": "Lego Star War",
      "unitPrice": 549,
      "quantity": 1,
      "lineTotal": 549
    }
  ],
  "shippingAddress": {
    "fullName": "Demo Collector",
    "address": "42 Brick Builders Ave",
    "city": "Chittagong",
    "postalCode": "4312"
  },
  "subtotal": 549,
  "shipping": 0,
  "tax": 43.92,
  "total": 592.92,
  "status": "confirmed",
  "paymentMode": "demo",
  "createdAt": "2026-12-29T15:15:01.000Z"
}
```

### `400 Bad Request` — `GET /singleToy/invalid-id`

```json
{"error":"Invalid toy ID"}
```

### `401 Unauthorized` — `GET /myToys`

```json
{"error":"Authentication required"}
```

### `404 Not Found` — `GET /unknown-route`

```json
{"error":"Route not found"}
```

---

## Security & Engineering Highlights

- **Firebase JWKS Auth (`middleware/auth.js`)**: Dynamic ESM import of `jose` v6 verifies RS256 ID Tokens against Google's `securetoken@system.gserviceaccount.com` JWK set (`issuer`, `audience`, and `email` validated). Exposes `setTokenVerifier` / `resetTokenVerifier` hooks for isolated unit testing.
- **HTTP & Network Hardening (`index.js`)**: `helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } })`, allowlisted `cors` (`babys-toy-out.web.app`, `babys-toy-out.firebaseapp.com`, local Vite ports, plus `CORS_ORIGINS`), `express-rate-limit` (`200` req / `15` min per IP, named export), `trust proxy: 1`, and `256kb` JSON payload limit.
- **Zod v4 Validation (`validation/schemas.js`)**: Enforces types, ranges, enums, and safe image URLs (`https://`, `http://`, or `/images/...`) using `error.issues`.
- **Ownership & Input Safety**: Case-insensitive `403` ownership checks across seller CRUD and review deletion; regex escaping on searches; `ObjectId.isValid` guards on all ID params.
- **Atomic Checkout Integrity**: Server recalculates prices, subtotal, shipping (`$0` at `$200+`, else `$12`), `8%` tax, and total, then decrements `availableQuantity` conditionally (`$gte: qty`) with rollback if any line item conflicts.
- **Serverless MongoDB Pooling**: Lazy promise-cached `MongoClient` returns clean `503` errors instead of crashing cold starts; `module.exports = app` with `if (require.main === module)` listener.
- **Security Audit**: `npm audit` reports **`0 vulnerabilities`**.

---

## Tech Stack

| Layer | Packages / Tools |
| :--- | :--- |
| **Runtime & Framework** | Node.js `24.x` (`>=22.24.0`), Express `5.3.0` |
| **Database** | MongoDB Driver `8.0.0`, MongoDB Atlas `8` |
| **Auth & Validation** | `jose` `6.3.1`, `zod` `4.6.7` |
| **Security & Middleware** | `helmet` `9.0.0`, `cors` `2.8.6`, `express-rate-limit` `8.7.6`, `dotenv` `18.0.10` |
| **Testing & Dev Tools** | Node built-in test runner (`node:test`), `supertest` `7.3.2`, `nodemon` `3.1.15` |
| **Deployment & CI** | Vercel Fluid Compute (`@vercel/node`), GitHub Actions |

---

## Project Structure

```text
babys-toy-out-server/
├── .github/workflows/
│   └── ci.yml                 # Node 24 CI running npm ci & npm test
├── data/
│   └── seedToys.js            # 16 curated LEGO sets (4/category; 4 owned by Demo Collector)
├── middleware/
│   └── auth.js                # Firebase JWKS JWT verification + test hooks
├── scripts/
│   └── seed.js                # Idempotent DB seeder (--reset flag + indexes)
├── tests/
│   └── api.test.js            # 7 integration tests (public, 401, 403, Zod 400, reviews, orders)
├── validation/
│   └── schemas.js             # Zod v4 validation schemas & error formatter
├── .env.example               # Environment variable template
├── index.js                   # Express 5 app, middleware, endpoints & serverless export
├── package.json
└── vercel.json                # Vercel routing to /index.js
```

---

## Local Development Setup

### Prerequisites
- **Node.js `>=22.24.0`** (recommended `24.x`)
- A **MongoDB Atlas** cluster (or local MongoDB URI)

### Steps

```bash
git clone https://github.com/kamru1i/babys-toy-out-server.git
cd babys-toy-out-server
npm install
cp .env.example .env
# Set MONGODB_URI (or DB_USER + DB_PASS) in .env
npm run seed          # Insert missing LEGO sets & create indexes
npm run dev           # Start local server with nodemon (or: npm start)
```

Quick smoke test (`curl`):

```bash
curl http://localhost:5000/health
curl "http://localhost:5000/allToys?meta=true&page=1&limit=4"
```

### Environment Variables (`.env`)

| Variable | Description | Example / Default |
| :--- | :--- | :--- |
| `PORT` | Local HTTP port | `5000` |
| `MONGODB_URI` | MongoDB Atlas SRV connection string (or use `DB_USER` / `DB_PASS`) | `mongodb+srv://<db_user>:<db_pass>@cluster0.towmtg1.mongodb.net/?retryWrites=true&w=majority` |
| `DB_NAME` | Target MongoDB database name | `toyMarketplaceDB` |
| `FIREBASE_PROJECT_ID` | Firebase Project ID for JWKS token verification | `babys-toy-out` |
| `CORS_ORIGINS` | Comma-separated extra allowed CORS origins | `https://babys-toy-out.web.app,http://localhost:5173` |

---

## Testing, CI/CD & Deployment

```bash
npm test
```

Runs **7 passing integration tests** (`node --test tests/*.test.js`) with `supertest` against an in-memory collection provider and mocked token verifier (`178ms`):

1. `GET /health` returns `200` with `version: "2.0.0"`
2. `GET /allToys` supports legacy array and `meta=true` pagination/filter/sort
3. Rejects unauthenticated requests to protected routes with `401`
4. Validates `POST /addToys` with Zod v4 (`400`) and forces `sellerEmail` from token
5. Enforces ownership (`403`) on `PUT`/`DELETE` toy and `GET /myToys`
6. Creates, updates, and deletes reviews with rating & `reviewCount` recalculation
7. Computes order totals (`$0` shipping at `$200+`, else `$12`, `8%` tax) and decrements stock server-side

- **GitHub Actions (`.github/workflows/ci.yml`)**: Runs `npm ci` and `npm test` on Node `24` for every push and PR to `main`.
- **Vercel Deployment (`vercel.json`)**: Auto-deploys `main` to `https://toy-marketplace-server-side-orpin.vercel.app` using `@vercel/node` on Node `24.x` Fluid Compute.

---

## Author

**Kamrul Islam** (`@kamru1i`) — Full-Stack Web Developer  
- GitHub: https://github.com/kamru1i  
- Portfolio: https://kamrulislam.me  
- Live API: https://toy-marketplace-server-side-orpin.vercel.app  
- Companion Frontend Repo: https://github.com/kamru1i/babys-toy-out-client
