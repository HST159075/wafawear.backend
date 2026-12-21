import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InventoryTxType, Prisma, UserRole } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes.js';
import { buildPaginationMeta, PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { AdjustInventoryDto, QueryInventoryDto } from './dto/inventory.dto.js';

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {}

  async listInventory(query: QueryInventoryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.InventoryWhereInput = {
      variant: {
        product: { deletedAt: null },
      },
    };

    if (query.search) {
      where.variant = {
        product: { deletedAt: null },
        OR: [
          { sku: { contains: query.search, mode: 'insensitive' } },
          { product: { name: { contains: query.search, mode: 'insensitive' } } },
          { product: { sku: { contains: query.search, mode: 'insensitive' } } },
        ],
      };
    }

    if (query.stockStatus === 'OUT_OF_STOCK') {
      where.availableQty = { lte: 0 };
    }

    const rows = await this.prisma.inventory.findMany({
      where,
      include: {
        variant: {
          include: {
            product: {
              select: { id: true, name: true, slug: true, sku: true, status: true },
            },
            size: { select: { id: true, name: true, code: true } },
            color: { select: { id: true, name: true, hexCode: true } },
          },
        },
      },
      orderBy: [{ availableQty: 'asc' }, { updatedAt: 'desc' }],
    });

    const filtered = rows.filter((item) => {
      if (query.stockStatus === 'LOW_STOCK') {
        return item.availableQty > 0 && item.availableQty <= item.lowStockThreshold;
      }
      if (query.stockStatus === 'IN_STOCK') {
        return item.availableQty > item.lowStockThreshold;
      }
      return true;
    });

    const total = filtered.length;
    const paged = filtered.slice(skip, skip + limit).map((item) => ({
      ...item,
      stockStatus:
        item.availableQty <= 0
          ? 'OUT_OF_STOCK'
          : item.availableQty <= item.lowStockThreshold
            ? 'LOW_STOCK'
            : 'IN_STOCK',
    }));

    return {
      items: paged,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async getLowStockAlerts() {
    const all = await this.prisma.inventory.findMany({
      where: {
        variant: {
          isActive: true,
          product: { deletedAt: null },
        },
      },
      include: {
        variant: {
          include: {
            product: { select: { id: true, name: true, slug: true, sku: true } },
            size: { select: { name: true, code: true } },
            color: { select: { name: true, hexCode: true } },
          },
        },
      },
      orderBy: { availableQty: 'asc' },
    });

    return all.filter((i) => i.availableQty <= i.lowStockThreshold);
  }

  async getTransactions(variantId: string, query: PaginationQueryDto) {
    const inventory = await this.prisma.inventory.findUnique({
      where: { variantId },
      select: { id: true },
    });
    if (!inventory) {
      throw new NotFoundException('Inventory record for variant not found.');
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.inventoryTransaction.findMany({
        where: { inventoryId: inventory.id },
        include: {
          createdBy: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.inventoryTransaction.count({
        where: { inventoryId: inventory.id },
      }),
    ]);

    return {
      items,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adjustStock(admin: AuthenticatedUser, dto: AdjustInventoryDto) {
    const existing = await this.prisma.inventory.findUnique({
      where: { variantId: dto.variantId },
      include: {
        variant: {
          include: {
            product: { select: { name: true, sku: true } },
            size: { select: { code: true } },
            color: { select: { name: true } },
          },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('Variant inventory record not found.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.quantityDelta < 0) {
        const dec = Math.abs(dto.quantityDelta);
        const res = await tx.inventory.updateMany({
          where: { variantId: dto.variantId, availableQty: { gte: dec } },
          data: {
            availableQty: { decrement: dec },
            ...(dto.lowStockThreshold !== undefined
              ? { lowStockThreshold: dto.lowStockThreshold }
              : {}),
          },
        });
        if (res.count === 0) {
          throw new BadRequestException({
            message: 'Insufficient stock for negative adjustment.',
            errorCode: ERROR_CODES.INSUFFICIENT_STOCK,
          });
        }
      } else {
        await tx.inventory.update({
          where: { id: existing.id },
          data: {
            availableQty: { increment: dto.quantityDelta },
            ...(dto.lowStockThreshold !== undefined
              ? { lowStockThreshold: dto.lowStockThreshold }
              : {}),
          },
        });
      }

      const txType =
        dto.type ??
        (dto.quantityDelta > 0
          ? InventoryTxType.RESTOCK
          : InventoryTxType.ADJUSTMENT);

      await tx.inventoryTransaction.create({
        data: {
          inventoryId: existing.id,
          type: txType,
          quantityDelta: dto.quantityDelta,
          note: dto.note ?? 'Admin inventory adjustment',
          createdByUserId: admin.id,
        },
      });

      return tx.inventory.findUniqueOrThrow({ where: { id: existing.id } });
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'INVENTORY_ADJUSTED',
      entityType: 'Inventory',
      entityId: existing.id,
      details: {
        variantId: dto.variantId,
        sku: existing.variant.sku,
        quantityDelta: dto.quantityDelta,
        newAvailableQty: updated.availableQty,
      },
    });

    if (updated.availableQty <= updated.lowStockThreshold) {
      await this.notifications.notifyAdmins(
        'LOW_STOCK',
        'Low Stock Alert',
        `${existing.variant.product.name} (${existing.variant.size.code} / ${existing.variant.color.name}) is down to ${updated.availableQty} unit(s).`,
        { variantId: dto.variantId, availableQty: updated.availableQty },
      );
    }

    return updated;
  }

  /**
   * Transaction-safe atomic deduction for checkout/order creation.
   * Uses conditional update (availableQty >= quantity) to guarantee zero overselling.
   */
  async deductStockTx(
    tx: Prisma.TransactionClient,
    variantId: string,
    quantity: number,
    orderReferenceId: string,
    userId?: string,
  ): Promise<{ inventoryId: string; remainingQty: number; lowStockThreshold: number }> {
    if (quantity <= 0) {
      throw new BadRequestException('Quantity must be greater than zero.');
    }

    const updatedCount = await tx.inventory.updateMany({
      where: {
        variantId,
        availableQty: { gte: quantity },
      },
      data: {
        availableQty: { decrement: quantity },
      },
    });

    if (updatedCount.count === 0) {
      throw new BadRequestException({
        message: 'Insufficient stock for one or more selected variants.',
        errorCode: ERROR_CODES.INSUFFICIENT_STOCK,
      });
    }

    const inventory = await tx.inventory.findUniqueOrThrow({
      where: { variantId },
    });

    await tx.inventoryTransaction.create({
      data: {
        inventoryId: inventory.id,
        type: InventoryTxType.DEDUCT,
        quantityDelta: -quantity,
        referenceId: orderReferenceId,
        note: `Order deduction (${orderReferenceId})`,
        createdByUserId: userId ?? null,
      },
    });

    return {
      inventoryId: inventory.id,
      remainingQty: inventory.availableQty,
      lowStockThreshold: inventory.lowStockThreshold,
    };
  }

  /**
   * Transaction-safe atomic stock restoration for order cancellations and returns.
   */
  async restoreStockTx(
    tx: Prisma.TransactionClient,
    variantId: string,
    quantity: number,
    type: InventoryTxType,
    referenceId: string,
    note: string,
    userId?: string,
  ): Promise<void> {
    if (quantity <= 0) return;

    const inventory = await tx.inventory.findUnique({
      where: { variantId },
      select: { id: true },
    });
    if (!inventory) return;

    await tx.inventory.update({
      where: { id: inventory.id },
      data: {
        availableQty: { increment: quantity },
      },
    });

    await tx.inventoryTransaction.create({
      data: {
        inventoryId: inventory.id,
        type,
        quantityDelta: quantity,
        referenceId,
        note,
        createdByUserId: userId ?? null,
      },
    });
  }
}
