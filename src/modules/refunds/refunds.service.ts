import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PaymentStatus,
  PaymentTxType,
  Prisma,
  RefundStatus,
  UserRole,
} from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes.js';
import { buildPaginationMeta, PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { CreateRefundDto } from './dto/refunds.dto.js';

@Injectable()
export class RefundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {}

  async createRefund(admin: AuthenticatedUser, dto: CreateRefundDto) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: dto.paymentId, orderId: dto.orderId },
      include: { order: true },
    });
    if (!payment) {
      throw new NotFoundException('Matching payment for order not found.');
    }

    if (
      payment.status !== PaymentStatus.PAID &&
      payment.status !== PaymentStatus.REFUNDED
    ) {
      throw new BadRequestException(
        'Cannot issue refund for a payment that has not been paid.',
      );
    }

    const paidAmount = Number(payment.amount);

    const created = await this.prisma.$transaction(async (tx) => {
      const priorRefunds = await tx.refund.aggregate({
        where: {
          paymentId: payment.id,
          status: { in: [RefundStatus.PENDING, RefundStatus.PROCESSED] },
        },
        _sum: { amount: true },
      });

      const alreadyRefunded = Number(priorRefunds._sum.amount ?? 0);
      if (alreadyRefunded + dto.amount > paidAmount + 0.001) {
        throw new BadRequestException({
          message: `Refund exceeds remaining refundable balance (Paid: BDT ${paidAmount}, Already Refunded: BDT ${alreadyRefunded}).`,
          errorCode: ERROR_CODES.REFUND_EXCEEDS_PAID,
        });
      }

      const gatewayRef =
        dto.gatewayRefundRef ??
        `RFD-${randomBytes(4).toString('hex').toUpperCase()}`;

      const refund = await tx.refund.create({
        data: {
          orderId: dto.orderId,
          paymentId: dto.paymentId,
          returnRequestId: dto.returnRequestId ?? null,
          amount: new Prisma.Decimal(dto.amount),
          reason: dto.reason,
          status: RefundStatus.PROCESSED,
          gatewayRefundRef: gatewayRef,
          processedByUserId: admin.id,
        },
      });

      await tx.paymentTransaction.create({
        data: {
          paymentId: payment.id,
          type: PaymentTxType.REFUND,
          status: PaymentStatus.REFUNDED,
          amount: new Prisma.Decimal(dto.amount),
          gatewayRef,
          rawPayload: {
            refundId: refund.id,
            reason: dto.reason,
            processedBy: admin.email,
          },
        },
      });

      const totalAfter = alreadyRefunded + dto.amount;
      if (totalAfter >= paidAmount - 0.001) {
        await tx.payment.update({
          where: { id: payment.id },
          data: { status: PaymentStatus.REFUNDED },
        });
        await tx.order.update({
          where: { id: payment.orderId },
          data: { paymentStatus: PaymentStatus.REFUNDED },
        });
      }

      return refund;
    });

    await Promise.all([
      this.auditLogs.log({
        actorUserId: admin.id,
        actorEmail: admin.email,
        actorRole: UserRole.admin,
        action: 'REFUND_PROCESSED',
        entityType: 'Refund',
        entityId: created.id,
        details: {
          orderNumber: payment.order.orderNumber,
          amount: dto.amount,
        },
      }),
      ...(payment.order.userId
        ? [
            this.notifications.notifyUser(
              payment.order.userId,
              'REFUND_PROCESSED',
              `Refund processed for ${payment.order.orderNumber}`,
              `A refund of BDT ${dto.amount} has been processed for order ${payment.order.orderNumber}.`,
              { refundId: created.id, orderId: payment.orderId },
            ),
          ]
        : []),
    ]);

    return {
      ...created,
      amount: Number(created.amount),
    };
  }

  async findMyRefunds(userId: string) {
    const items = await this.prisma.refund.findMany({
      where: { order: { userId } },
      include: {
        order: { select: { id: true, orderNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return items.map((r) => ({ ...r, amount: Number(r.amount) }));
  }

  async adminFindAll(query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.refund.findMany({
        include: {
          order: { select: { id: true, orderNumber: true, grandTotal: true } },
          payment: { select: { id: true, method: true, amount: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.refund.count(),
    ]);

    return {
      items: items.map((r) => ({ ...r, amount: Number(r.amount) })),
      meta: buildPaginationMeta(page, limit, total),
    };
  }
}
