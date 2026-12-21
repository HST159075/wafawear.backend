import { jest } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import { InventoryTxType, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { InventoryService } from './inventory.service.js';

describe('InventoryService', () => {
  const auditLogs = { log: jest.fn() } as unknown as AuditLogsService;
  const notifications = {
    notifyAdmins: jest.fn(),
  } as unknown as NotificationsService;

  it('deducts stock atomically and writes DEDUCT transaction', async () => {
    const createTx = jest.fn().mockResolvedValue({});
    const tx = {
      inventory: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 'inv-1',
          availableQty: 7,
          lowStockThreshold: 10,
        }),
      },
      inventoryTransaction: { create: createTx },
    } as unknown as Prisma.TransactionClient;

    const service = new InventoryService(
      {} as PrismaService,
      auditLogs,
      notifications,
    );

    const result = await service.deductStockTx(
      tx,
      'variant-1',
      3,
      'order-1',
      'user-1',
    );

    expect(result.remainingQty).toBe(7);
    expect(createTx).toHaveBeenCalledWith({
      data: expect.objectContaining({
        inventoryId: 'inv-1',
        type: InventoryTxType.DEDUCT,
        quantityDelta: -3,
        referenceId: 'order-1',
      }),
    });
  });

  it('throws INSUFFICIENT_STOCK when conditional decrement updates 0 rows', async () => {
    const tx = {
      inventory: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    } as unknown as Prisma.TransactionClient;

    const service = new InventoryService(
      {} as PrismaService,
      auditLogs,
      notifications,
    );

    await expect(
      service.deductStockTx(tx, 'variant-1', 99, 'order-2'),
    ).rejects.toThrow(BadRequestException);
  });
});
