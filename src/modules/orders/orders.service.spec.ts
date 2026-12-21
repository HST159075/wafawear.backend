import { jest } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { CouponsService } from '../coupons/coupons.service.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { ShippingService } from '../shipping/shipping.service.js';
import { OrdersService } from './orders.service.js';

describe('OrdersService', () => {
  it('blocks invalid order status transition from DELIVERED to PENDING', async () => {
    const prisma = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ord-1',
          orderNumber: 'TCC-20261208-AAA111',
          orderStatus: OrderStatus.DELIVERED,
          items: [],
        }),
      },
    } as unknown as PrismaService;

    const service = new OrdersService(
      prisma,
      {} as InventoryService,
      {} as CouponsService,
      {} as ShippingService,
      { log: jest.fn() } as unknown as AuditLogsService,
      { notifyUser: jest.fn(), notifyAdmins: jest.fn() } as unknown as NotificationsService,
    );

    await expect(
      service.adminUpdateStatus(
        {
          id: 'admin-1',
          email: 'admin@tcc.com',
          name: 'Admin',
          role: 'admin',
          isActive: true,
          emailVerified: true,
        },
        'ord-1',
        { orderStatus: OrderStatus.PENDING },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
