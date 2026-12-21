import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PaymentTxType,
  Prisma,
  UserRole,
} from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { normalizeBdPhone } from '../../common/utils/phone.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type {
  AdminUpdatePaymentStatusDto,
  InitiatePaymentDto,
  PaymentWebhookDto,
  VerifyPaymentDto,
} from './dto/payments.dto.js';
import type {
  GatewayInitiationInput,
  GatewayInitiationResult,
  GatewayVerificationResult,
  PaymentProviderAdapter,
} from './payments.interface.js';

@Injectable()
export class PaymentsService {
  private readonly adapters: Map<PaymentMethod, PaymentProviderAdapter>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly auditLogs: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) {
    this.adapters = new Map<PaymentMethod, PaymentProviderAdapter>([
      [PaymentMethod.COD, this.createCodAdapter()],
      [
        PaymentMethod.BKASH,
        this.createMobileBankingAdapter(PaymentMethod.BKASH, 'payments.bkash.appKey'),
      ],
      [
        PaymentMethod.NAGAD,
        this.createMobileBankingAdapter(PaymentMethod.NAGAD, 'payments.nagad.merchantId'),
      ],
      [
        PaymentMethod.ROCKET,
        this.createMobileBankingAdapter(PaymentMethod.ROCKET, 'payments.rocket.merchantId'),
      ],
    ]);
  }

  private createCodAdapter(): PaymentProviderAdapter {
    return {
      method: PaymentMethod.COD,
      isLiveConfigured: () => true,
      initiate: async (input: GatewayInitiationInput): Promise<GatewayInitiationResult> => ({
        isSandbox: false,
        status: PaymentStatus.PENDING,
        providerRef: `COD-${input.orderNumber}`,
        instructions: 'Pay cash in BDT upon delivery. Payment remains Pending until collected.',
        rawPayload: { mode: 'COD', orderNumber: input.orderNumber },
      }),
      verify: async () => ({
        isSandbox: false,
        verified: false,
        status: PaymentStatus.PENDING,
        message: 'Cash on Delivery remains Pending until collected by courier/admin.',
        rawPayload: { mode: 'COD_AWAITING_COLLECTION' },
      }),
    };
  }

  private createMobileBankingAdapter(
    method: PaymentMethod,
    credentialConfigKey: string,
  ): PaymentProviderAdapter {
    const isLive = () => Boolean(this.configService.get<string>(credentialConfigKey));

    return {
      method,
      isLiveConfigured: isLive,
      initiate: async (input: GatewayInitiationInput): Promise<GatewayInitiationResult> => {
        const live = isLive();
        const prefix = method.slice(0, 3);
        const providerRef = `${prefix}-${live ? 'LIVE' : 'SANDBOX'}-${randomBytes(4).toString('hex').toUpperCase()}`;

        return {
          isSandbox: !live,
          status: PaymentStatus.PENDING,
          providerRef,
          instructions: live
            ? `Complete ${method} payment and submit transaction ID for gateway verification.`
            : `SANDBOX MODE (${method} live gateway credentials not configured): Transaction recorded as Pending until verified by backend gateway or admin reconciliation.`,
          rawPayload: {
            mode: live ? 'LIVE_CONFIGURED' : 'SANDBOX_MOCK_ADAPTER',
            method,
            providerRef,
            transactionId: input.transactionId ?? null,
          },
        };
      },
      verify: async (input): Promise<GatewayVerificationResult> => {
        const live = isLive();
        // IMPORTANT: Do NOT claim real live settlement unless live gateway API actually settles & verifies.
        if (!live) {
          return {
            isSandbox: true,
            verified: false,
            status: PaymentStatus.PENDING,
            message: `${method} is running in Sandbox/Mock mode (no live merchant credentials). Payment stays Pending until admin verification or live gateway configuration.`,
            rawPayload: {
              mode: 'SANDBOX_MOCK_ADAPTER',
              submittedTransactionId: input.transactionId ?? null,
              amount: input.amount,
            },
          };
        }

        // Placeholder hook for live HTTP gateway inquiry when credentials are supplied
        return {
          isSandbox: false,
          verified: false,
          status: PaymentStatus.PENDING,
          message: `Gateway inquiry queued for ${method}.`,
          rawPayload: {
            mode: 'LIVE_GATEWAY_PENDING_WEBHOOK',
            submittedTransactionId: input.transactionId ?? null,
          },
        };
      },
    };
  }

  getAvailableMethods() {
    return [
      {
        method: PaymentMethod.COD,
        label: 'Cash on Delivery',
        description: 'Pay in cash when your order is delivered.',
        isSandbox: false,
      },
      {
        method: PaymentMethod.BKASH,
        label: 'bKash',
        description: 'Mobile banking payment via bKash.',
        isSandbox: !this.adapters.get(PaymentMethod.BKASH)!.isLiveConfigured(),
      },
      {
        method: PaymentMethod.NAGAD,
        label: 'Nagad',
        description: 'Mobile banking payment via Nagad.',
        isSandbox: !this.adapters.get(PaymentMethod.NAGAD)!.isLiveConfigured(),
      },
      {
        method: PaymentMethod.ROCKET,
        label: 'Rocket',
        description: 'Mobile banking payment via Rocket.',
        isSandbox: !this.adapters.get(PaymentMethod.ROCKET)!.isLiveConfigured(),
      },
    ];
  }

  async initiatePayment(user: AuthenticatedUser, dto: InitiatePaymentDto) {
    if (dto.idempotencyKey) {
      const existingByKey = await this.prisma.payment.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
        include: { transactions: true },
      });
      if (existingByKey) return existingByKey;
    }

    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, userId: user.id },
      include: { payments: true },
    });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.orderStatus === OrderStatus.CANCELLED) {
      throw new BadRequestException('Cannot pay for a cancelled order.');
    }
    if (order.paymentStatus === PaymentStatus.PAID) {
      throw new ConflictException('Order is already paid.');
    }

    const adapter = this.adapters.get(dto.method)!;
    const amount = Number(order.grandTotal);
    const provisionalRef = `PAY-${order.orderNumber}`;
    const initResult = await adapter.initiate({
      paymentId: provisionalRef,
      orderNumber: order.orderNumber,
      amount,
      method: dto.method,
      senderPhone: dto.senderPhone,
      transactionId: dto.transactionId,
    });

    const payment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          orderId: order.id,
          method: dto.method,
          status: initResult.status,
          amount: order.grandTotal,
          currency: order.currency,
          providerRef: initResult.providerRef,
          senderPhone: dto.senderPhone ? normalizeBdPhone(dto.senderPhone) : null,
          transactionId: dto.transactionId ?? null,
          idempotencyKey: dto.idempotencyKey ?? null,
          isSandbox: initResult.isSandbox,
        },
      });

      await tx.paymentTransaction.create({
        data: {
          paymentId: created.id,
          type: PaymentTxType.INITIATE,
          status: initResult.status,
          amount: order.grandTotal,
          gatewayRef: initResult.providerRef,
          rawPayload: initResult.rawPayload as Prisma.InputJsonValue,
        },
      });

      return created;
    });

    return {
      payment,
      instructions: initResult.instructions,
      isSandbox: initResult.isSandbox,
    };
  }

  async verifyCustomerPayment(user: AuthenticatedUser, dto: VerifyPaymentDto) {
    const payment = await this.prisma.payment.findFirst({
      where: {
        id: dto.paymentId,
        order: { userId: user.id },
      },
      include: { order: true },
    });
    if (!payment) throw new NotFoundException('Payment record not found.');

    const adapter = this.adapters.get(payment.method)!;
    const txId = dto.transactionId ?? payment.transactionId;
    const result = await adapter.verify({
      paymentId: payment.id,
      transactionId: txId,
      amount: Number(payment.amount),
    });

    const updated = await this.prisma.$transaction(async (tx) => {
      const nextPayment = await tx.payment.update({
        where: { id: payment.id },
        data: {
          ...(dto.transactionId ? { transactionId: dto.transactionId } : {}),
          ...(dto.senderPhone
            ? { senderPhone: normalizeBdPhone(dto.senderPhone) }
            : {}),
          status: result.status,
          ...(result.verified ? { verifiedAt: new Date() } : {}),
        },
      });

      await tx.paymentTransaction.create({
        data: {
          paymentId: payment.id,
          type: PaymentTxType.VERIFY,
          status: result.status,
          amount: payment.amount,
          gatewayRef: txId ?? payment.providerRef,
          rawPayload: result.rawPayload as Prisma.InputJsonValue,
        },
      });

      if (result.verified) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: { paymentStatus: PaymentStatus.PAID },
        });
      }

      return nextPayment;
    });

    return {
      payment: updated,
      verified: result.verified,
      isSandbox: result.isSandbox,
      message: result.message,
    };
  }

  async retryFailedPayment(user: AuthenticatedUser, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId: user.id },
    });
    if (!order) throw new NotFoundException('Order not found.');
    if (order.paymentStatus === PaymentStatus.PAID) {
      throw new ConflictException('Order is already paid.');
    }
    return this.initiatePayment(user, {
      orderId,
      method: order.paymentMethod,
    });
  }

  async handleWebhook(
    providerParam: string,
    payload: PaymentWebhookDto,
    headerSecret?: string,
  ) {
    const method = providerParam.toUpperCase() as PaymentMethod;
    if (!this.adapters.has(method)) {
      throw new BadRequestException('Unsupported payment webhook provider.');
    }

    const expectedSecret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (expectedSecret && headerSecret !== expectedSecret) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }

    const payment = await this.prisma.payment.findFirst({
      where: payload.paymentId
        ? { id: payload.paymentId }
        : { transactionId: payload.transactionId },
      include: { order: true },
    });

    if (!payment) {
      throw new NotFoundException('Matching payment not found.');
    }

    // Idempotent check
    if (payment.status === PaymentStatus.PAID) {
      return { processed: true, idempotent: true, status: payment.status };
    }

    const nextStatus =
      payload.status?.toUpperCase() === 'PAID'
        ? PaymentStatus.PAID
        : payload.status?.toUpperCase() === 'FAILED'
          ? PaymentStatus.FAILED
          : PaymentStatus.PENDING;

    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: nextStatus,
          ...(nextStatus === PaymentStatus.PAID
            ? { verifiedAt: new Date() }
            : {}),
        },
      });
      await tx.order.update({
        where: { id: payment.orderId },
        data: { paymentStatus: nextStatus },
      });
      await tx.paymentTransaction.create({
        data: {
          paymentId: payment.id,
          type: PaymentTxType.WEBHOOK,
          status: nextStatus,
          amount: payment.amount,
          gatewayRef: payload.transactionId ?? payment.providerRef,
          rawPayload: payload as unknown as Prisma.InputJsonValue,
        },
      });
    });

    return { processed: true, status: nextStatus };
  }

  async adminUpdatePaymentStatus(
    admin: AuthenticatedUser,
    paymentId: string,
    dto: AdminUpdatePaymentStatusDto,
  ) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { order: true },
    });
    if (!payment) throw new NotFoundException('Payment not found.');

    if (
      payment.status === PaymentStatus.REFUNDED &&
      dto.status !== PaymentStatus.REFUNDED
    ) {
      throw new BadRequestException({
        message: 'Cannot revert a REFUNDED payment.',
        errorCode: ERROR_CODES.INVALID_STATUS_TRANSITION,
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: dto.status,
          ...(dto.providerRef ? { providerRef: dto.providerRef } : {}),
          ...(dto.status === PaymentStatus.PAID && !payment.verifiedAt
            ? { verifiedAt: new Date() }
            : {}),
        },
      });

      await tx.order.update({
        where: { id: payment.orderId },
        data: { paymentStatus: dto.status },
      });

      await tx.paymentTransaction.create({
        data: {
          paymentId: payment.id,
          type:
            dto.status === PaymentStatus.FAILED
              ? PaymentTxType.FAIL
              : PaymentTxType.VERIFY,
          status: dto.status,
          amount: payment.amount,
          gatewayRef: dto.providerRef ?? payment.transactionId ?? payment.providerRef,
          rawPayload: {
            reconciledByAdmin: admin.email,
            note: dto.note ?? null,
          },
        },
      });

      return next;
    });

    await Promise.all([
      this.auditLogs.log({
        actorUserId: admin.id,
        actorEmail: admin.email,
        actorRole: UserRole.admin,
        action: 'PAYMENT_STATUS_UPDATED',
        entityType: 'Payment',
        entityId: payment.id,
        details: {
          orderNumber: payment.order.orderNumber,
          from: payment.status,
          to: dto.status,
        },
      }),
      ...(payment.order.userId
        ? [
            this.notifications.notifyUser(
              payment.order.userId,
              'PAYMENT_STATUS_UPDATED',
              `Payment ${dto.status} for ${payment.order.orderNumber}`,
              dto.note ?? `Your payment status is now ${dto.status}.`,
              { orderId: payment.orderId, paymentStatus: dto.status },
            ),
          ]
        : []),
    ]);

    return updated;
  }
}
