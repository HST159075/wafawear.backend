# WAFAA Wear — Backend API

Production-grade modular **NestJS + TypeScript + PostgreSQL + Prisma ORM** REST API powering the **WAFAA Wear** (`wafaawear.com` — *Faith. Trust. Elegance.*) luxury clothing storefront and **WAFAA ADMIN SUITE**.

## Architecture & Tech Stack

- **Framework**: NestJS 12 (strict TypeScript, URI versioning `/api/v1`)
- **Database**: PostgreSQL with Prisma ORM 7 (`@prisma/adapter-pg`)
- **Authentication & RBAC**: Centralized **Better Auth (`v1.7.30`)** backed by PostgreSQL (`sessions`, `accounts`, `verifications`, `two_factors`), `HttpOnly` first-party cookies via same-origin proxy, Argon2 password hashing, TOTP/Backup-Code/Email-OTP 2FA plugin, trusted-origin CSRF verification, and strict 2-role RBAC (`admin` | `customer`) enforced by global `SessionAuthGuard` & `RolesGuard`.
- **Security**: Helmet headers, strict CORS, NestJS Throttler rate limiting, brute-force account lockout, global `SanitizeInputPipe` + `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`, magic-byte upload verification, audit logs
- **API Docs**: Swagger / OpenAPI at `/api/docs`

## Project Structure

```text
backend/
├── prisma/
│   ├── schema.prisma          # 42 normalized relational models
│   ├── migrations/            # Applied SQL migrations
│   └── seed.ts                # Development/demo seed script (blocked in production)
├── scripts/
│   ├── ensure-db.mjs          # Safe DB existence check
│   └── provision-admin.ts     # Environment-driven production admin provisioning CLI
├── src/
│   ├── main.ts                # Helmet, CORS, Versioning, Pipes, Swagger
│   ├── app.module.ts          # Global guards, filters, interceptors, 29 domain modules
│   ├── config/                # Configuration & env validation schema
│   ├── common/                # Decorators, Guards, Filters, Interceptors, Pipes, Utils
│   └── modules/               # Auth, Users, Addresses, Catalog, Inventory, Cart, Checkout, Orders, Payments, ...
├── tsconfig.e2e.json
└── test/
    └── app.e2e.ts             # Full-stack Supertest integration & RBAC security suite
```

## Setup & Local Development

1. **Install dependencies**

```bash
cd backend
npm install
```

2. **Configure environment variables**

Copy `.env.example` to `.env` and set your PostgreSQL connection string and strong 32+ char JWT secrets:

- `DATABASE_URL`
- `BETTER_AUTH_SECRET` (32+ characters, generated with `openssl rand -hex 32`)
- `BETTER_AUTH_URL` (e.g. `http://localhost:3000` in dev, `https://wafaawear.com` in prod)
- `TRUSTED_ORIGINS` (comma-separated allowed origins)
- `FRONTEND_URL` & `BACKEND_URL`
- Optional social & email config: `GOOGLE_CLIENT_ID/SECRET`, `FACEBOOK_CLIENT_ID/SECRET`, `SMTP_*`
- Full documentation in [../docs/BETTER_AUTH_SETUP.md](../docs/BETTER_AUTH_SETUP.md) and [../docs/DEPLOYMENT_GUIDE.md](../docs/DEPLOYMENT_GUIDE.md)

Never commit `.env` to Git.

3. **Run migrations & development seed**

```bash
npx prisma migrate deploy
npx prisma generate
npm run build:scripts
npx prisma db seed
```

4. **Provision an admin account safely (Production or Custom)**

```bash
ADMIN_EMAIL="owner@example.com" ADMIN_PASSWORD="StrongPassword123!" ADMIN_NAME="Store Owner" node dist/scripts/provision-admin.js
```

5. **Run the API server**

```bash
npm run start:dev
```

- API Base: `http://localhost:5000/api/v1`
- Swagger UI: `http://localhost:5000/api/docs`
- Health Check: `http://localhost:5000/api/v1/health`

## Testing & Quality Checks

```bash
npm run build        # Strict TypeScript compilation
npm run lint         # oxlint --type-aware across src/ and test/
npm test             # Jest unit tests
npm run test:e2e     # Full-stack Supertest E2E suite against PostgreSQL
```

## Docker & Backup Notes

- Run PostgreSQL + Backend locally via `docker compose up -d --build`.
- PostgreSQL backups can be taken with `pg_dump "$DATABASE_URL" > backup.sql` and restored via `psql "$DATABASE_URL" < backup.sql`.
- Payment gateways (`bKash`, `Nagad`, `Rocket`) default to explicit sandbox mode when merchant credentials are unset; Cash on Delivery orders stay `PENDING` until collected and reconciled.

## Cloudinary Image Storage & Migration

Set the following credentials in `backend/.env` (never expose `CLOUDINARY_API_KEY` or `CLOUDINARY_API_SECRET` to the frontend):

```env
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
```

- **Folders**: Uploaded assets are stored under `treasure/products`, `treasure/categories`, `treasure/collections`, `treasure/banners`, `treasure/profiles`, and `treasure/reviews`.
- **Allowed Formats**: JPEG, JPG, PNG, WebP, and AVIF validated by both MIME type and binary magic bytes (`UPLOAD_MAX_SIZE_BYTES`, default 5 MB).
- **Storage–DB Consistency**: If saving a product fails after image upload, newly uploaded Cloudinary assets are cleaned up best-effort; removed images during product edits are only deleted from Cloudinary when no other `product_images` row references their `publicId`.
- **Migrate existing local images to Cloudinary**:

```bash
npm run build:scripts
node dist/scripts/migrate-images-to-cloudinary.js --dry-run
node dist/scripts/migrate-images-to-cloudinary.js
```
