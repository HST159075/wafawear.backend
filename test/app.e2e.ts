import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  DeliveryArea,
  OrderStatus,
  PaymentMethod,
  ProductStatus,
  UserRole,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { toNodeHandler } from 'better-auth/node';
import cookieParser from 'cookie-parser';
import express, {
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { SanitizeInputPipe } from '../src/common/pipes/sanitize-input.pipe.js';
import { BetterAuthService } from '../src/modules/better-auth/better-auth.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

interface ApiEnvelope<T = unknown> {
  success: boolean;
  data: T;
  timestamp: string;
}

function extractCookies(
  setCookieHeader: string[] | string | undefined,
): string {
  if (!setCookieHeader) return '';
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : [setCookieHeader];
  return list
    .map((raw) => raw.split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ');
}

function mergeCookies(existing: string, incoming: string): string {
  const jar = new Map<string, string>();
  for (const source of [existing, incoming]) {
    if (!source) continue;
    for (const pair of source.split(';')) {
      const idx = pair.indexOf('=');
      if (idx > 0) {
        const key = pair.slice(0, idx).trim();
        const val = pair.slice(idx + 1).trim();
        if (val) {
          jar.set(key, val);
        } else {
          jar.delete(key);
        }
      }
    }
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

void describe('WAFAA Wear Backend API & Better Auth (E2E)', () => {
  const runSuffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const customerEmail = `e2e.customer.${runSuffix}@wafaawear-test.local`;
  const customerPassword = `WafaaCust!${runSuffix}`;
  const adminEmail = `e2e.admin.${runSuffix}@wafaawear-test.local`;
  const adminPassword = `WafaaAdmin!${runSuffix}`;
  const guestPhone = '01799887766';
  const trustedOrigin = 'http://localhost:3000';

  let app: NestExpressApplication;
  let prisma: PrismaService;
  let notifications: NotificationsService;

  let originalSendVerificationUrlEmail: NotificationsService['sendVerificationUrlEmail'];
  let capturedVerificationUrl = '';

  let testVariantId = '';
  let testProductId = '';
  let guestToken = `guest-e2e-${runSuffix}`;
  let guestOrderId = '';
  let guestOrderNumber = '';
  let guestTrackingToken = '';

  let customerId = '';
  let customerCookies = '';
  let customerAddressId = '';

  let e2eAdminId = '';
  let adminCookies = '';

  before(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });

    const betterAuthService = app.get(BetterAuthService);
    prisma = app.get(PrismaService);
    notifications = app.get(NotificationsService);

    originalSendVerificationUrlEmail =
      notifications.sendVerificationUrlEmail.bind(notifications);
    notifications.sendVerificationUrlEmail = async (
      toEmail: string,
      recipientName: string,
      verificationUrl: string,
    ) => {
      capturedVerificationUrl = verificationUrl;
      return originalSendVerificationUrlEmail(
        toEmail,
        recipientName,
        verificationUrl,
      );
    };

    app.set('trust proxy', 1);

    const authHandler = toNodeHandler(betterAuthService.auth);
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (
        req.originalUrl === '/api/auth' ||
        req.originalUrl.startsWith('/api/auth/')
      ) {
        void authHandler(req, res);
        return;
      }
      next();
    });

    app.use(cookieParser());
    app.use(express.json({ limit: '2mb' }));
    app.use(express.urlencoded({ extended: true, limit: '2mb' }));

    app.setGlobalPrefix('api');
    app.enableVersioning({
      type: VersioningType.URI,
      defaultVersion: '1',
    });
    app.useGlobalPipes(
      new SanitizeInputPipe(),
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );

    await app.init();

    // Provision an isolated ephemeral E2E admin directly via Prisma without touching real user accounts
    const adminPasswordHash = await argon2.hash(adminPassword);
    e2eAdminId = randomUUID();
    await prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id: e2eAdminId,
          email: adminEmail,
          name: 'E2E Verification Admin',
          role: UserRole.admin,
          emailVerified: true,
          isActive: true,
          passwordHash: adminPasswordHash,
        },
      });
      await tx.account.create({
        data: {
          id: randomUUID(),
          accountId: e2eAdminId,
          providerId: 'credential',
          userId: e2eAdminId,
          password: adminPasswordHash,
        },
      });
    });

    // Pick one existing active variant with stock >= 2 cleanly without mutating unrelated catalog rows
    const variant = await prisma.productVariant.findFirst({
      where: {
        isActive: true,
        product: {
          status: ProductStatus.PUBLISHED,
          deletedAt: null,
        },
        inventory: {
          availableQty: { gte: 2 },
        },
      },
      include: { inventory: true },
    });

    if (variant) {
      testVariantId = variant.id;
      testProductId = variant.productId;
    }
  });

  after(async () => {
    if (notifications && originalSendVerificationUrlEmail) {
      notifications.sendVerificationUrlEmail = originalSendVerificationUrlEmail;
    }

    if (prisma) {
      try {
        if (guestOrderId) {
          const order = await prisma.order.findUnique({
            where: { id: guestOrderId },
            include: { items: true },
          });
          if (order && order.orderStatus !== OrderStatus.CANCELLED) {
            for (const item of order.items) {
              if (item.variantId) {
                await prisma.inventory.updateMany({
                  where: { variantId: item.variantId },
                  data: { availableQty: { increment: item.quantity } },
                });
              }
            }
          }
          await prisma.order.deleteMany({ where: { id: guestOrderId } });
        }

        await prisma.order.deleteMany({
          where: { idempotencyKey: { startsWith: 'e2e-guest-' } },
        });
        await prisma.cart.deleteMany({ where: { guestToken } });

        if (customerAddressId) {
          await prisma.address.deleteMany({ where: { id: customerAddressId } });
        }

        if (customerId) {
          await prisma.session.deleteMany({ where: { userId: customerId } });
          await prisma.account.deleteMany({ where: { userId: customerId } });
          await prisma.auditLog.deleteMany({
            where: { actorUserId: customerId },
          });
          await prisma.user.deleteMany({ where: { id: customerId } });
        }

        if (e2eAdminId) {
          await prisma.session.deleteMany({ where: { userId: e2eAdminId } });
          await prisma.account.deleteMany({ where: { userId: e2eAdminId } });
          await prisma.auditLog.deleteMany({
            where: { actorUserId: e2eAdminId },
          });
          await prisma.user.deleteMany({ where: { id: e2eAdminId } });
        }

        await prisma.verification.deleteMany({
          where: {
            OR: [
              { value: { contains: customerEmail } },
              { identifier: { contains: customerEmail } },
            ],
          },
        });
      } catch {
        // Best-effort cleanup of ephemeral E2E records
      }
    }

    if (app) {
      await app.close();
    }
  });

  void it('1. Public health, providers, and unauthenticated protection work', async () => {
    const healthRes = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);
    const healthBody = healthRes.body as ApiEnvelope<{ status: string }>;
    assert.equal(healthBody.success, true);

    const providersRes = await request(app.getHttpServer())
      .get('/api/v1/auth/providers')
      .expect(200);
    const providersBody = providersRes.body as ApiEnvelope<{
      google: boolean;
      facebook: boolean;
      requireAdmin2fa: boolean;
    }>;
    assert.equal(typeof providersBody.data.google, 'boolean');
    assert.equal(typeof providersBody.data.facebook, 'boolean');

    await request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
    await request(app.getHttpServer()).get('/api/v1/orders').expect(401);
    await request(app.getHttpServer()).get('/api/v1/admin/orders').expect(401);
  });

  void it('2. Guest cart + Guest COD Checkout + Public Order Tracking succeed', async () => {
    if (!testVariantId || !testProductId) {
      // Skip order creation assertions gracefully if database has no active stocked products
      return;
    }

    const addCartRes = await request(app.getHttpServer())
      .post('/api/v1/cart/items')
      .set('x-guest-token', guestToken)
      .send({
        variantId: testVariantId,
        quantity: 1,
      })
      .expect(201);
    const cartBody = addCartRes.body as ApiEnvelope<{
      items: Array<{ variantId: string; quantity: number }>;
    }>;
    assert.equal(cartBody.data.items.length, 1);

    const checkoutRes = await request(app.getHttpServer())
      .post('/api/v1/checkout/confirm')
      .set('x-guest-token', guestToken)
      .set('idempotency-key', `e2e-guest-${runSuffix}`)
      .send({
        useCart: true,
        paymentMethod: PaymentMethod.COD,
        deliveryInfo: {
          fullName: 'E2E Guest Shopper',
          phone: guestPhone,
          division: 'Dhaka',
          district: 'Dhaka',
          upazila: 'Banani',
          fullAddress: 'House 10, Road 11, Banani, Dhaka',
          deliveryArea: DeliveryArea.INSIDE_DHAKA,
        },
      })
      .expect(201);

    const orderPayload = checkoutRes.body as ApiEnvelope<{
      id: string;
      orderNumber: string;
      trackingToken?: string;
      isGuest: boolean;
      userId: string | null;
    }>;
    assert.equal(orderPayload.data.isGuest, true);
    assert.equal(orderPayload.data.userId, null);
    guestOrderId = orderPayload.data.id;
    guestOrderNumber = orderPayload.data.orderNumber;
    guestTrackingToken = orderPayload.data.trackingToken ?? '';
    assert.ok(guestOrderId);
    assert.ok(guestOrderNumber);

    // Valid tracking succeeds
    const trackOk = await request(app.getHttpServer())
      .post('/api/v1/orders/track')
      .send({
        orderNumber: guestOrderNumber,
        phone: guestPhone,
      })
      .expect(200);
    assert.equal(
      (trackOk.body as ApiEnvelope<{ orderNumber: string }>).data.orderNumber,
      guestOrderNumber,
    );

    // Mismatched phone tracking is rejected
    const wrongTrack = await request(app.getHttpServer())
      .post('/api/v1/orders/track')
      .send({
        orderNumber: guestOrderNumber,
        phone: '01800000000',
      });
    assert.ok([400, 403, 404].includes(wrongTrack.status));
  });

  void it('3. Better Auth registration enforces CUSTOMER role and authenticates customer', async () => {
    const signUpRes = await request(app.getHttpServer())
      .post('/api/auth/sign-up/email')
      .set('Origin', trustedOrigin)
      .set('X-Forwarded-For', '203.0.113.10')
      .send({
        name: 'E2E Test Customer',
        email: customerEmail,
        password: customerPassword,
        role: 'admin', // Attempt privilege escalation — must be ignored/forced to customer
      })
      .expect(200);

    const signUpBody = signUpRes.body as {
      token?: string | null;
      user: { id: string; email: string; role: string; emailVerified: boolean };
    };
    assert.ok(signUpBody.user?.id);
    customerId = signUpBody.user.id;
    assert.equal(signUpBody.user.role, 'customer');

    if (process.env.REQUIRE_EMAIL_VERIFICATION === 'true') {
      assert.equal(signUpBody.user.emailVerified, false);
      assert.ok(
        capturedVerificationUrl.includes('/api/auth/verify-email'),
        'Verification email callback URL should be dispatched',
      );

      // Unverified user sign-in must be rejected when email verification is enforced
      const unverifiedSignIn = await request(app.getHttpServer())
        .post('/api/auth/sign-in/email')
        .set('Origin', trustedOrigin)
        .set('X-Forwarded-For', '203.0.113.10')
        .send({
          email: customerEmail,
          password: customerPassword,
        });
      assert.equal(unverifiedSignIn.status, 403);

      // Complete email verification using captured Better Auth verification URL
      const parsedUrl = new URL(capturedVerificationUrl);
      const token = parsedUrl.searchParams.get('token') ?? '';
      assert.ok(token.length > 10);

      const verifyRes = await request(app.getHttpServer())
        .get(`/api/auth/verify-email?token=${encodeURIComponent(token)}`)
        .set('Origin', trustedOrigin)
        .set('X-Forwarded-For', '203.0.113.10');
      assert.ok([200, 302].includes(verifyRes.status));
      customerCookies = mergeCookies(
        customerCookies,
        extractCookies(verifyRes.headers['set-cookie']),
      );
    }

    // Sign in directly (works immediately when REQUIRE_EMAIL_VERIFICATION=false, or after verification)
    const signInRes = await request(app.getHttpServer())
      .post('/api/auth/sign-in/email')
      .set('Origin', trustedOrigin)
      .set('X-Forwarded-For', '203.0.113.10')
      .send({
        email: customerEmail,
        password: customerPassword,
        rememberMe: true,
      })
      .expect(200);
    customerCookies = mergeCookies(
      customerCookies,
      extractCookies(signInRes.headers['set-cookie']),
    );
    assert.ok(customerCookies.includes('better-auth.session_token='));
  });

  void it('4. Authenticated customer RBAC, Origin CSRF check, and verified guest-order claiming work', async () => {
    const meRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', customerCookies)
      .expect(200);
    const meBody = meRes.body as ApiEnvelope<{
      id: string;
      email: string;
      role: string;
      emailVerified: boolean;
    }>;
    assert.equal(meBody.data.id, customerId);
    assert.equal(meBody.data.role, 'customer');

    // Customer must be blocked from Admin routes
    await request(app.getHttpServer())
      .get('/api/v1/admin/orders')
      .set('Cookie', customerCookies)
      .expect(403);

    // Untrusted Origin on mutating cookie-authenticated endpoint must be blocked
    await request(app.getHttpServer())
      .post('/api/v1/addresses')
      .set('Cookie', customerCookies)
      .set('Origin', 'https://evil.example.com')
      .send({
        label: 'Untrusted',
        recipientName: 'E2E Test Customer',
        phone: '01712345678',
        division: 'Dhaka',
        district: 'Dhaka',
        upazila: 'Gulshan',
        fullAddress: 'House 20, Road 15, Gulshan, Dhaka',
        deliveryArea: DeliveryArea.INSIDE_DHAKA,
      })
      .expect(403);

    // Trusted Origin succeeds
    const addrRes = await request(app.getHttpServer())
      .post('/api/v1/addresses')
      .set('Cookie', customerCookies)
      .set('Origin', trustedOrigin)
      .send({
        label: 'Home',
        recipientName: 'E2E Test Customer',
        phone: '01712345678',
        division: 'Dhaka',
        district: 'Dhaka',
        upazila: 'Gulshan',
        fullAddress: 'House 20, Road 15, Gulshan, Dhaka',
        deliveryArea: DeliveryArea.INSIDE_DHAKA,
      })
      .expect(201);
    customerAddressId = (addrRes.body as ApiEnvelope<{ id: string }>).data.id;
    assert.ok(customerAddressId);

    // Guest order claiming rejects wrong phone and accepts verified phone
    if (guestOrderNumber) {
      const wrongClaim = await request(app.getHttpServer())
        .post('/api/v1/auth/link-guest-order')
        .set('Cookie', customerCookies)
        .set('Origin', trustedOrigin)
        .send({
          orderNumber: guestOrderNumber,
          phone: '01900000000',
        });
      assert.ok([400, 403, 404].includes(wrongClaim.status));

      const okClaim = await request(app.getHttpServer())
        .post('/api/v1/auth/link-guest-order')
        .set('Cookie', customerCookies)
        .set('Origin', trustedOrigin)
        .send({
          orderNumber: guestOrderNumber,
          ...(guestTrackingToken
            ? { trackingToken: guestTrackingToken }
            : { phone: guestPhone }),
        })
        .expect(200);
      assert.equal(
        (okClaim.body as ApiEnvelope<{ userId: string; isGuest: boolean }>).data
          .userId,
        customerId,
      );
      assert.equal(
        (okClaim.body as ApiEnvelope<{ userId: string; isGuest: boolean }>).data
          .isGuest,
        false,
      );

      const myOrdersRes = await request(app.getHttpServer())
        .get('/api/v1/orders')
        .set('Cookie', customerCookies)
        .expect(200);
      const myOrdersBody = myOrdersRes.body as ApiEnvelope<
        Array<{ id: string }>
      >;
      assert.ok(myOrdersBody.data.some((o) => o.id === guestOrderId));
    }
  });

  void it('5. Better Auth session persistence, sign-out revocation, and inactive user blocking work', async () => {
    const getSessionRes = await request(app.getHttpServer())
      .get('/api/auth/get-session')
      .set('Cookie', customerCookies)
      .set('X-Forwarded-For', '203.0.113.10')
      .expect(200);
    assert.equal(
      (getSessionRes.body as { user?: { id: string } }).user?.id,
      customerId,
    );

    await request(app.getHttpServer())
      .post('/api/auth/sign-out')
      .set('Cookie', customerCookies)
      .set('Origin', trustedOrigin)
      .set('X-Forwarded-For', '203.0.113.10')
      .expect(200);

    // Revoked session must no longer authorize API requests
    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', customerCookies)
      .expect(401);

    // Deactivated customer cannot sign in or maintain access
    await prisma.user.update({
      where: { id: customerId },
      data: { isActive: false },
    });

    const inactiveLoginRes = await request(app.getHttpServer())
      .post('/api/auth/sign-in/email')
      .set('Origin', trustedOrigin)
      .set('X-Forwarded-For', '203.0.113.11')
      .send({
        email: customerEmail,
        password: customerPassword,
      });
    assert.ok([401, 403].includes(inactiveLoginRes.status));
  });

  void it('6. Admin Better Auth sign-in, order management, and RequireRecentAuth check succeed', async () => {
    const adminSignInRes = await request(app.getHttpServer())
      .post('/api/auth/sign-in/email')
      .set('Origin', trustedOrigin)
      .set('X-Forwarded-For', '203.0.113.99')
      .send({
        email: adminEmail,
        password: adminPassword,
      })
      .expect(200);

    adminCookies = extractCookies(adminSignInRes.headers['set-cookie']);
    assert.ok(adminCookies.includes('better-auth.session_token='));

    const adminMe = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', adminCookies)
      .expect(200);
    assert.equal(
      (adminMe.body as ApiEnvelope<{ role: string }>).data.role,
      'admin',
    );

    const adminOrders = await request(app.getHttpServer())
      .get('/api/v1/admin/orders')
      .set('Cookie', adminCookies)
      .expect(200);
    assert.equal((adminOrders.body as ApiEnvelope).success, true);

    if (guestOrderId) {
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/orders/${guestOrderId}/status`)
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .send({ orderStatus: OrderStatus.CONFIRMED })
        .expect(200);

      // Cancel test order to restore inventory before cleanup
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/orders/${guestOrderId}/status`)
        .set('Cookie', adminCookies)
        .set('Origin', trustedOrigin)
        .send({ orderStatus: OrderStatus.CANCELLED, note: 'E2E cleanup' })
        .expect(200);
    }

    // Backdate admin session createdAt > 15m to verify @RequireRecentAuth rejects stale session
    const currentAdminSession = await prisma.session.findFirst({
      where: { userId: e2eAdminId },
      orderBy: { createdAt: 'desc' },
    });
    assert.ok(currentAdminSession);
    await prisma.session.update({
      where: { id: currentAdminSession.id },
      data: { createdAt: new Date(Date.now() - 25 * 60 * 1000) },
    });

    const staleSettingsRes = await request(app.getHttpServer())
      .patch('/api/v1/admin/settings')
      .set('Cookie', adminCookies)
      .set('Origin', trustedOrigin)
      .send({ tagline: 'Stale Session Attempt' });
    assert.ok([401, 403].includes(staleSettingsRes.status));
  });
});
