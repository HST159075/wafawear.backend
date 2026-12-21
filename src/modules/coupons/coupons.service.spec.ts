import { jest } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import { DiscountType, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { CouponsService } from './coupons.service.js';

describe('CouponsService', () => {
  const auditLogs = { log: jest.fn() } as unknown as AuditLogsService;

  it('computes capped percentage discount cleanly', async () => {
    const prisma = {
      coupon: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cpn-1',
          code: 'TREASURE10',
          discountType: DiscountType.PERCENTAGE,
          discountValue: new Prisma.Decimal(10),
          minOrderAmount: new Prisma.Decimal(1000),
          maxDiscountAmount: new Prisma.Decimal(500),
          freeShipping: false,
          usageLimit: 100,
          usedCount: 5,
          perCustomerLimit: 1,
          productId: null,
          categoryId: null,
          startsAt: new Date(Date.now() - 10_000),
          expiresAt: new Date(Date.now() + 86_400_000),
          isActive: true,
        }),
      },
      couponUsage: { count: jest.fn().mockResolvedValue(0) },
    } as unknown as PrismaService;

    const service = new CouponsService(prisma, auditLogs);
    const result = await service.validateCoupon({
      code: 'treasure10',
      subtotal: 8000,
      userId: 'user-1',
    });

    expect(result.valid).toBe(true);
    expect(result.discountAmount).toBe(500); // 10% of 8000 = 800 capped at 500
  });

  it('rejects expired coupon', async () => {
    const prisma = {
      coupon: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cpn-2',
          code: 'EXPIRED',
          discountType: DiscountType.FIXED,
          discountValue: new Prisma.Decimal(200),
          minOrderAmount: new Prisma.Decimal(0),
          maxDiscountAmount: null,
          freeShipping: false,
          usageLimit: 10,
          usedCount: 0,
          perCustomerLimit: 1,
          startsAt: new Date(Date.now() - 200_000),
          expiresAt: new Date(Date.now() - 10_000),
          isActive: true,
        }),
      },
    } as unknown as PrismaService;

    const service = new CouponsService(prisma, auditLogs);
    await expect(
      service.validateCoupon({ code: 'EXPIRED', subtotal: 2000 }),
    ).rejects.toThrow(BadRequestException);
  });
});
