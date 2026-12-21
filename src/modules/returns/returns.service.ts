import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InventoryTxType,
  OrderStatus,
  Prisma,
  ReturnStatus,
  UserRole,
} from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes.js';
import { buildPaginationMeta, PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type {
  CreateReturnRequestDto,
  QueryReturnsDto,
  UpdateReturnStatusDto,
} from './dto/returns.dto.js';

const RETURN_TRANSITIONS: Record<ReturnStatus, ReturnStatus[]> = {
  [ReturnStatus.REQUESTED]: [ReturnStatus.APPROVED, ReturnStatus.REJECTED],
  [ReturnStatus.APPROVED]: [ReturnStatus.RECEIVED, ReturnStatus.COMPLETED],
  [ReturnStatus.RECEIVED]: [ReturnStatus.COMPLETED],
  [ReturnStatus.REJECTED]: [],
  [ReturnStatus.COMPLETED]: [],
};

@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
    private readonly auditLogs: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {}

  async createReturnRequest(
    user: AuthenticatedUser,
    dto: CreateReturnRequestDto,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, userId: user.id },
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Order not found.');

    if (order.orderStatus !== OrderStatus.DELIVERED) {
      throw new BadRequestException(
        'Returns, refunds, or exchanges can only be requested for delivered orders.',
      );
    }

    const orderItemMap = new Map(order.items.map((item) => [item.id, item]));
    for (const reqItem of dto.items) {
      const orderItem = orderItemMap.get(reqItem.orderItemId);
      if (!orderItem) {
        throw new BadRequestException(
          `Order item ${reqItem.orderItemId} does not belong to this order.`,
        );
      }

      const existingReturns = await this.prisma.returnItem.aggregate({
        where: {
          orderItemId: orderItem.id,
          returnRequest: { status: { not: ReturnStatus.REJECTED } },
        },
        _sum: { quantity: true },
      });

      const returnedSoFar = existingReturns._sum.quantity ?? 0;
      if (returnedSoFar + reqItem.quantity > orderItem.quantity) {
        throw new BadRequestException(
          `Return quantity exceeds purchased quantity for "${orderItem.productName}".`,
        );
      }
    }

    const returnNumber = `RET-${randomBytes(3).toString('hex').toUpperCase()}`;
    const created = await this.prisma.returnRequest.create({
      data: {
        returnNumber,
        orderId: order.id,
        userId: user.id,
        type: dto.type,
        reason: dto.reason,
        status: ReturnStatus.REQUESTED,
        evidenceImages: dto.evidenceImages ?? [],
        items: {
          create: dto.items.map((i) => ({
            orderItemId: i.orderItemId,
            quantity: i.quantity,
            restoreInventory: i.restoreInventory ?? true,
          })),
        },
      },
      include: {
        items: { include: { orderItem: true } },
        order: { select: { orderNumber: true } },
      },
    });

    await Promise.all([
      this.auditLogs.log({
        actorUserId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'RETURN_REQUESTED',
        entityType: 'ReturnRequest',
        entityId: created.id,
        details: { returnNumber, type: dto.type, orderNumber: order.orderNumber },
      }),
      this.notifications.notifyAdmins(
        'RETURN_REQUESTED',
        `Return ${returnNumber} Requested`,
        `Customer submitted a ${dto.type} request for order ${order.orderNumber}.`,
        { returnRequestId: created.id },
      ),
    ]);

    return created;
  }

  async findMyReturns(userId: string, query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.returnRequest.findMany({
        where: { userId },
        include: {
          order: { select: { id: true, orderNumber: true, grandTotal: true } },
          items: { include: { orderItem: true } },
          refunds: true,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.returnRequest.count({ where: { userId } }),
    ]);

    return {
      items,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adminFindAll(query: QueryReturnsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ReturnRequestWhereInput = query.status
      ? { status: query.status }
      : {};

    const [items, total] = await Promise.all([
      this.prisma.returnRequest.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, email: true, phone: true } },
          order: { select: { id: true, orderNumber: true, grandTotal: true } },
          items: { include: { orderItem: true } },
          refunds: true,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.returnRequest.count({ where }),
    ]);

    return {
      items,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adminUpdateStatus(
    admin: AuthenticatedUser,
    returnId: string,
    dto: UpdateReturnStatusDto,
  ) {
    const existing = await this.prisma.returnRequest.findUnique({
      where: { id: returnId },
      include: {
        order: { select: { orderNumber: true } },
        items: { include: { orderItem: true } },
      },
    });
    if (!existing) throw new NotFoundException('Return request not found.');

    const allowed = RETURN_TRANSITIONS[existing.status] ?? [];
    if (!allowed.includes(dto.status)) {
      throw new BadRequestException({
        message: `Cannot transition return from ${existing.status} to ${dto.status}.`,
        errorCode: ERROR_CODES.INVALID_STATUS_TRANSITION,
      });
    }

    const shouldRestoreStock =
      (dto.status === ReturnStatus.RECEIVED ||
        (dto.status === ReturnStatus.COMPLETED &&
          existing.status !== ReturnStatus.RECEIVED)) &&
      existing.items.some((i) => i.restoreInventory);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (shouldRestoreStock) {
        for (const item of existing.items) {
          if (!item.restoreInventory) continue;
          await this.inventoryService.restoreStockTx(
            tx,
            item.orderItem.variantId,
            item.quantity,
            InventoryTxType.RETURN_RESTORE,
            existing.returnNumber,
            `Restored from return ${existing.returnNumber} (Order ${existing.order.orderNumber})`,
            admin.id,
          );
        }
      }

      return tx.returnRequest.update({
        where: { id: returnId },
        data: {
          status: dto.status,
          ...(dto.adminNote !== undefined ? { adminNote: dto.adminNote } : {}),
        },
        include: {
          items: { include: { orderItem: true } },
          refunds: true,
        },
      });
    });

    await Promise.all([
      this.auditLogs.log({
        actorUserId: admin.id,
        actorEmail: admin.email,
        actorRole: UserRole.admin,
        action: 'RETURN_STATUS_UPDATED',
        entityType: 'ReturnRequest',
        entityId: returnId,
        details: { from: existing.status, to: dto.status, restoredStock: shouldRestoreStock },
      }),
      this.notifications.notifyUser(
        existing.userId,
        'RETURN_STATUS_UPDATED',
        `Return ${existing.returnNumber} ${dto.status}`,
        dto.adminNote ?? `Your return request status updated to ${dto.status}.`,
        { returnRequestId: returnId, status: dto.status },
      ),
    ]);

    return updated;
  }
}
