import { jest } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import { PaymentStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { RefundsService } from './refunds.service.js';

describe('RefundsService', () => {
  it('blocks refund exceeding paid amount', async () => {
    const prisma = {
      payment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'pay-1',
          orderId: 'ord-1',
          status: PaymentStatus.PAID,
          amount: new Prisma.Decimal(2000),
          order: { orderNumber: 'TCC-001', userId: 'u-1' },
        }),
      },
      $transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          refund: {
            aggregate: jest.fn().mockResolvedValue({
              _sum: { amount: new Prisma.Decimal(1500) },
            }),
          },
        }),
      ),
    } as unknown as PrismaService;

    const service = new RefundsService(
      prisma,
      { log: jest.fn() } as unknown as AuditLogsService,
      { notifyUser: jest.fn() } as unknown as NotificationsService,
    );

    await expect(
      service.createRefund(
        {
          id: 'admin-1',
          email: 'admin@tcc.com',
          name: 'Admin',
          role: 'admin',
          isActive: true,
          emailVerified: true,
        },
        {
          orderId: 'ord-1',
          paymentId: 'pay-1',
          amount: 800, // 1500 + 800 = 2300 > 2000 paid
          reason: 'Partial refund request',
        },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
