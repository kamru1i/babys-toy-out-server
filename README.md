# Baby's Toy Out — Backend API Server

Production-hardened **Express 5 + MongoDB Atlas** REST API powering the [Baby's Toy Out](https://babys-toy-out.web.app) LEGO marketplace.

![Node.js](https://img.shields.io/badge/Node.js-24.x-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-5.x-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Atlas_8-47A248?logo=mongodb&logoColor=white)
![Zod](https://img.shields.io/badge/Zod-v4-3E67B1)
![CI](https://img.shields.io/github/actions/workflow/status/kamru1i/babys-toy-out-server/ci.yml?branch=main&label=CI)

- **Live API**: https://toy-marketplace-server-side-orpin.vercel.app
- **Client Repository**: https://github.com/kamru1i/babys-toy-out-client
- **Live Frontend**: https://babys-toy-out.web.app

## Security & Architecture Highlights

- **Firebase ID Token Verification (`jose` JWKS)**: All mutating and seller-scoped routes verify RS256 Firebase JWTs against Google's public JWK set.
- **Strict Ownership Enforcement**: Sellers can only view, update, or delete their own listings; reviewers can only delete their own reviews.
- **Zod v4 Request Validation**: Validates payloads, URLs (`https://`, `http://`, or `/images/...`), numeric bounds, and required fields.
- **Security Headers & Rate Limiting**: Configured with `helmet`, allowlisted `cors`, `express-rate-limit` (200 req / 15 min per IP), and `256kb` JSON payload cap.
- **Server-Side Checkout Integrity**: `POST /orders` recalculates unit prices, shipping (`$0` at `$200+`, otherwise `$12`), `8%` tax, and atomically decrements inventory with rollback protection.
- **Serverless-Ready MongoDB Pooling**: Lazy, cached `MongoClient` promise optimized for Vercel Fluid Compute.

## API Endpoints

| Method | Endpoint | Auth | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/health` | Public | Service health and API version (`2.0.0`) |
| `GET` | `/allToys` | Public | Legacy array or paginated `{ toys, total, page, limit, totalPages }` with `meta=true`, `search`, `category`, `minPrice`, `maxPrice`, `minRating`, `sort` |
| `GET` | `/categoryFiltered?category=` | Public | Filter toys by category |
| `GET` | `/getToyBySearch?name=` | Public | Regex-escaped search by toy name |
| `GET` | `/singleToy/:id` | Public | Fetch single toy details |
| `GET` | `/toys/:id/reviews` | Public | Fetch customer reviews for a toy |
| `GET` | `/myToys` | Bearer JWT | Current seller's listings |
| `GET` | `/sortBy?sort=1\|-1` | Bearer JWT | Current seller's listings sorted numerically by price |
| `POST` | `/addToys` | Bearer JWT | Create listing (`sellerEmail` derived from token) |
| `PUT` | `/updateToy/:id` | Bearer JWT | Update own listing |
| `DELETE` | `/deleteToy/:id` | Bearer JWT | Delete own listing and its reviews |
| `POST` | `/toys/:id/reviews` | Bearer JWT | Create/update review & recalculate toy rating |
| `DELETE` | `/toys/:id/reviews/:reviewId` | Bearer JWT | Delete own review & recalculate rating |
| `POST` | `/orders` | Bearer JWT | Place demo checkout order & decrement stock |
| `GET` | `/orders` | Bearer JWT | List authenticated user's order history |

## Local Development

```bash
npm install
cp .env.example .env
# Populate MONGODB_URI (or DB_USER + DB_PASS)
npm run seed -- --reset
npm run dev
```

## Testing

```bash
npm test
```

Runs Node's built-in test runner with `supertest` against an in-memory collection provider covering public filters, JWT `401` guards, ownership `403` guards, Zod `400` validation, review rating recalculations, and server-side order pricing.
