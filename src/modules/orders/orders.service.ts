import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  DeliveryArea,
  InventoryTxType,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PaymentTxType,
  Prisma,
  ProductStatus,
  UserRole,
} from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes.js';
import { buildPaginationMeta } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { normalizeBdPhone } from '../../common/utils/phone.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { CouponsService } from '../coupons/coupons.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ShippingService } from '../shipping/shipping.service.js';
import type {
  QueryOrdersDto,
  TrackGuestOrderDto,
  UpdateOrderStatusDto,
} from './dto/orders.dto.js';

export interface CreateOrderFromCheckoutInput {
  user?: AuthenticatedUser;
  guestToken?: string;
  items?: Array<{ variantId: string; quantity: number }>;
  useCart?: boolean;
  deliveryInfo: {
    fullName: string;
    phone: string;
    altPhone?: string;
    email?: string;
    division: string;
    district: string;
    upazila: string;
    postalCode?: string;
    fullAddress: string;
    deliveryArea: DeliveryArea;
  };
  saveAddress?: boolean;
  addressLabel?: string;
  paymentMethod: PaymentMethod;
  mobileBanking?: {
    senderNumber: string;
    transactionId: string;
  };
  couponCode?: string;
  orderNotes?: string;
  idempotencyKey?: string;
}

const VALID_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.PENDING]: [
    OrderStatus.CONFIRMED,
    OrderStatus.PROCESSING,
    OrderStatus.CANCELLED,
  ],
  [OrderStatus.CONFIRMED]: [
    OrderStatus.PROCESSING,
    OrderStatus.SHIPPED,
    OrderStatus.CANCELLED,
  ],
  [OrderStatus.PROCESSING]: [OrderStatus.SHIPPED, OrderStatus.CANCELLED],
  [OrderStatus.SHIPPED]: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
  [OrderStatus.DELIVERED]: [],
  [OrderStatus.CANCELLED]: [],
};

const ORDER_DETAIL_INCLUDE = {
  items: true,
  address: true,
  statusHistory: { orderBy: { createdAt: 'asc' as const } },
  payments: {
    orderBy: { createdAt: 'desc' as const },
    include: { transactions: { orderBy: { createdAt: 'asc' as const } } },
  },
  user: { select: { id: true, name: true, email: true, phone: true } },
} as const;

type OrderDetailPayload = Prisma.OrderGetPayload<{
  include: typeof ORDER_DETAIL_INCLUDE;
}>;

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryService: InventoryService,
    private readonly couponsService: CouponsService,
    private readonly shippingService: ShippingService,
    private readonly auditLogs: AuditLogsService,
    private readonly notifications: NotificationsService,
  ) { }

  private serializeOrder(order: OrderDetailPayload) {
    const { guestTrackingTokenHash: _hiddenHash, ...safeOrder } = order;
    return {
      ...safeOrder,
      subtotal: Number(order.subtotal),
      productDiscount: Number(order.productDiscount),
      couponDiscount: Number(order.couponDiscount),
      deliveryCharge: Number(order.deliveryCharge),
      grandTotal: Number(order.grandTotal),
      items: order.items.map((i) => ({
        ...i,
        unitPrice: Number(i.unitPrice),
        originalPrice: Number(i.originalPrice),
        lineTotal: Number(i.lineTotal),
      })),
      payments: order.payments.map((p) => ({
        ...p,
        amount: Number(p.amount),
        transactions: p.transactions.map((t) => ({
          ...t,
          amount: Number(t.amount),
        })),
      })),
    };
  }

  private hashTrackingToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private generateOrderNumber(): string {
    const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    return `TCC-${datePart}-${suffix}`;
  }

  async createOrderFromCheckout(input: CreateOrderFromCheckoutInput) {
    if (input.idempotencyKey) {
      const existing = await this.prisma.order.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: ORDER_DETAIL_INCLUDE,
      });
      if (existing) {
        if (existing.userId && existing.userId !== input.user?.id) {
          throw new ConflictException('Idempotency key belongs to another order.');
        }
        return this.serializeOrder(existing);
      }
    }

    const normalizedPhone = normalizeBdPhone(input.deliveryInfo.phone);
    const normalizedAltPhone = input.deliveryInfo.altPhone
      ? normalizeBdPhone(input.deliveryInfo.altPhone)
      : null;

    if (
      input.deliveryInfo.fullName.trim().length < 2 ||
      input.deliveryInfo.fullAddress.trim().length < 5
    ) {
      throw new BadRequestException(
        'Please provide a valid full name and complete delivery address.',
      );
    }

    if (
      input.paymentMethod !== PaymentMethod.COD &&
      (!input.mobileBanking?.senderNumber || !input.mobileBanking?.transactionId)
    ) {
      throw new BadRequestException(
        'Mobile banking payments require senderNumber and transactionId.',
      );
    }

    // Duplicate / spam order submission guard (same phone + payment method within 45s)
    const recentWindowStart = new Date(Date.now() - 45_000);
    const recentOrder = await this.prisma.order.findFirst({
      where: {
        createdAt: { gte: recentWindowStart },
        paymentMethod: input.paymentMethod,
        address: { phone: normalizedPhone },
      },
      select: { id: true, orderNumber: true },
    });
    if (recentOrder && !input.idempotencyKey) {
      throw new ConflictException(
        `A recent order (${recentOrder.orderNumber}) was already submitted for this phone number. Please wait before placing another order.`,
      );
    }

    const isGuestOrder = !input.user;
    const guestTrackingToken = isGuestOrder
      ? randomBytes(24).toString('hex')
      : null;
    const guestTrackingTokenHash = guestTrackingToken
      ? this.hashTrackingToken(guestTrackingToken)
      : null;

    const lowStockAlerts: Array<{ variantSku: string; remainingQty: number }> = [];

    const createdOrder = await this.prisma.$transaction(async (tx) => {
      let requestedItems = input.items ?? [];
      let cartIdToClear: string | null = null;
      let cartCouponCode: string | undefined;

      if ((input.useCart ?? requestedItems.length === 0) && requestedItems.length === 0) {
        const cart = input.user
          ? await tx.cart.findUnique({
            where: { userId: input.user.id },
            include: { items: true },
          })
          : input.guestToken
            ? await tx.cart.findUnique({
              where: { guestToken: input.guestToken },
              include: { items: true },
            })
            : null;
        if (!cart || cart.items.length === 0) {
          throw new BadRequestException('Your shopping cart is empty.');
        }
        requestedItems = cart.items.map((i) => ({
          variantId: i.variantId,
          quantity: i.quantity,
        }));
        cartIdToClear = cart.id;
        cartCouponCode = cart.couponCode ?? undefined;
      }

      if (requestedItems.length === 0) {
        throw new BadRequestException('No order items provided.');
      }

      // Deduplicate variant quantities if duplicates exist
      const qtyByVariant = new Map<string, number>();
      for (const item of requestedItems) {
        if (item.quantity <= 0) {
          throw new BadRequestException('Item quantity must be at least 1.');
        }
        qtyByVariant.set(
          item.variantId,
          (qtyByVariant.get(item.variantId) ?? 0) + item.quantity,
        );
      }

      const variantIds = [...qtyByVariant.keys()];
      const variants = await tx.productVariant.findMany({
        where: { id: { in: variantIds }, isActive: true },
        include: {
          size: true,
          color: true,
          product: {
            include: {
              images: { orderBy: { displayOrder: 'asc' }, take: 1 },
            },
          },
        },
      });

      if (variants.length !== variantIds.length) {
        throw new NotFoundException(
          'One or more selected product variants are unavailable.',
        );
      }

      let subtotal = 0;
      let productDiscount = 0;
      const productIds: string[] = [];
      const categoryIds: string[] = [];

      const orderItemsData: Array<{
        productId: string;
        variantId: string;
        productName: string;
        variantSku: string;
        sizeName: string;
        colorName: string;
        imageUrl: string;
        quantity: number;
        unitPrice: Prisma.Decimal;
        originalPrice: Prisma.Decimal;
        lineTotal: Prisma.Decimal;
      }> = [];

      const orderNumber = this.generateOrderNumber();

      for (const variant of variants) {
        if (
          variant.product.deletedAt ||
          variant.product.status !== ProductStatus.PUBLISHED
        ) {
          throw new BadRequestException(
            `Product "${variant.product.name}" is no longer available.`,
          );
        }

        const quantity = qtyByVariant.get(variant.id)!;
        const deductResult = await this.inventoryService.deductStockTx(
          tx,
          variant.id,
          quantity,
          orderNumber,
          input.user?.id,
        );

        if (deductResult.remainingQty <= deductResult.lowStockThreshold) {
          lowStockAlerts.push({
            variantSku: variant.sku,
            remainingQty: deductResult.remainingQty,
          });
        }

        const regularPrice = Number(variant.product.regularPrice);
        const variantPrice =
          variant.price !== null ? Number(variant.price) : null;
        const salePrice =
          variant.product.salePrice !== null
            ? Number(variant.product.salePrice)
            : null;
        const unitPrice =
          variantPrice ??
          (salePrice !== null && salePrice < regularPrice
            ? salePrice
            : regularPrice);
        const originalPrice = Math.max(regularPrice, unitPrice);
        const lineTotal = Math.round(unitPrice * quantity * 100) / 100;

        subtotal += lineTotal;
        productDiscount += Math.max(0, (originalPrice - unitPrice) * quantity);
        productIds.push(variant.productId);
        categoryIds.push(variant.product.categoryId);

        orderItemsData.push({
          productId: variant.productId,
          variantId: variant.id,
          productName: variant.product.name,
          variantSku: variant.sku,
          sizeName: variant.size.code,
          colorName: variant.color.name,
          imageUrl: variant.product.images[0]?.url ?? '',
          quantity,
          unitPrice: new Prisma.Decimal(unitPrice),
          originalPrice: new Prisma.Decimal(originalPrice),
          lineTotal: new Prisma.Decimal(lineTotal),
        });
      }

      subtotal = Math.round(subtotal * 100) / 100;
      productDiscount = Math.round(productDiscount * 100) / 100;

      const effectiveCouponCode = input.couponCode ?? cartCouponCode;
      let couponId: string | null = null;
      let resolvedCouponCode: string | null = null;
      let couponDiscount = 0;
      let couponFreeShipping = false;

      if (effectiveCouponCode) {
        const couponValidation = await this.couponsService.validateCoupon(
          {
            code: effectiveCouponCode,
            subtotal,
            userId: input.user?.id,
            productIds,
            categoryIds,
          },
          tx,
        );

        // Atomically claim coupon usage slot to prevent concurrent over-redemption
        const claimed = await tx.coupon.updateMany({
          where: {
            id: couponValidation.coupon.id,
            usedCount: {
              lt: await tx.coupon.findUniqueOrThrow({
                where: { id: couponValidation.coupon.id },
                select: { usageLimit: true },
              }).then((c) => c.usageLimit)
            },
          },
          data: { usedCount: { increment: 1 } },
        });
        if (claimed.count === 0) {
          throw new BadRequestException({
            message: 'Coupon usage limit exceeded.',
            errorCode: ERROR_CODES.COUPON_INVALID,
          });
        }

        couponId = couponValidation.coupon.id;
        resolvedCouponCode = couponValidation.coupon.code;
        couponDiscount = couponValidation.discountAmount;
        couponFreeShipping = couponValidation.freeShipping;
      }

      const shippingQuote = await this.shippingService.calculateShipping(
        {
          deliveryArea: input.deliveryInfo.deliveryArea,
          district: input.deliveryInfo.district,
          subtotal: Math.max(0, subtotal - couponDiscount),
          couponFreeShipping,
        },
        tx,
      );

      const grandTotal =
        Math.round(
          Math.max(
            0,
            subtotal - couponDiscount + shippingQuote.deliveryCharge,
          ) * 100,
        ) / 100;

      // COD stays PENDING until collected; Mobile banking stays PENDING until verified
      const order = await tx.order.create({
        data: {
          orderNumber,
          userId: input.user?.id ?? null,
          isGuest: isGuestOrder,
          guestTrackingTokenHash,
          shippingZoneId: shippingQuote.shippingZoneId,
          couponId,
          couponCode: resolvedCouponCode,
          subtotal: new Prisma.Decimal(subtotal),
          productDiscount: new Prisma.Decimal(productDiscount),
          couponDiscount: new Prisma.Decimal(couponDiscount),
          deliveryCharge: new Prisma.Decimal(shippingQuote.deliveryCharge),
          grandTotal: new Prisma.Decimal(grandTotal),
          currency: 'BDT',
          orderStatus: OrderStatus.PENDING,
          paymentStatus: PaymentStatus.PENDING,
          paymentMethod: input.paymentMethod,
          orderNotes: input.orderNotes ?? null,
          idempotencyKey: input.idempotencyKey ?? null,
          items: {
            create: orderItemsData,
          },
          address: {
            create: {
              fullName: input.deliveryInfo.fullName,
              phone: normalizedPhone,
              altPhone: normalizedAltPhone,
              email: input.deliveryInfo.email ?? input.user?.email ?? null,
              division: input.deliveryInfo.division,
              district: input.deliveryInfo.district,
              upazila: input.deliveryInfo.upazila,
              postalCode: input.deliveryInfo.postalCode ?? null,
              fullAddress: input.deliveryInfo.fullAddress,
              deliveryArea: input.deliveryInfo.deliveryArea,
            },
          },
          statusHistory: {
            create: {
              fromStatus: null,
              toStatus: OrderStatus.PENDING,
              note: isGuestOrder
                ? 'Order placed via guest checkout.'
                : 'Order placed by customer.',
              changedByUserId: input.user?.id ?? null,
            },
          },
        },
      });

      if (couponId) {
        await tx.couponUsage.create({
          data: {
            couponId,
            userId: input.user?.id ?? null,
            orderId: order.id,
            discountApplied: new Prisma.Decimal(couponDiscount),
          },
        });
      }

      const isSandboxPayment = input.paymentMethod !== PaymentMethod.COD;
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          method: input.paymentMethod,
          status: PaymentStatus.PENDING,
          amount: new Prisma.Decimal(grandTotal),
          currency: 'BDT',
          senderPhone: input.mobileBanking?.senderNumber
            ? normalizeBdPhone(input.mobileBanking.senderNumber)
            : null,
          transactionId: input.mobileBanking?.transactionId ?? null,
          isSandbox: isSandboxPayment,
        },
      });

      await tx.paymentTransaction.create({
        data: {
          paymentId: payment.id,
          type: PaymentTxType.INITIATE,
          status: PaymentStatus.PENDING,
          amount: new Prisma.Decimal(grandTotal),
          gatewayRef: input.mobileBanking?.transactionId ?? null,
          rawPayload: {
            mode:
              input.paymentMethod === PaymentMethod.COD
                ? 'COD_PENDING_COLLECTION'
                : 'MOBILE_BANKING_SANDBOX_PENDING_VERIFICATION',
            paymentMethod: input.paymentMethod,
          },
        },
      });

      if (input.saveAddress && input.user) {
        const existingCount = await tx.address.count({
          where: { userId: input.user.id, deletedAt: null },
        });
        await tx.address.create({
          data: {
            userId: input.user.id,
            label: input.addressLabel ?? 'Checkout Address',
            recipientName: input.deliveryInfo.fullName,
            phone: normalizedPhone,
            altPhone: normalizedAltPhone,
            division: input.deliveryInfo.division,
            district: input.deliveryInfo.district,
            upazila: input.deliveryInfo.upazila,
            postalCode: input.deliveryInfo.postalCode ?? null,
            fullAddress: input.deliveryInfo.fullAddress,
            deliveryArea: input.deliveryInfo.deliveryArea,
            isDefault: existingCount === 0,
          },
        });
      }

      // Clear customer cart when checkout completes
      if (cartIdToClear) {
        await tx.cartItem.deleteMany({ where: { cartId: cartIdToClear } });
        await tx.cart.update({
          where: { id: cartIdToClear },
          data: { couponCode: null },
        });
      }

      return tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: ORDER_DETAIL_INCLUDE,
      });
    },
      { timeout: 20000, maxWait: 10000 },
    );

    await Promise.all([
      this.auditLogs.log({
        actorUserId: input.user?.id ?? undefined,
        actorEmail:
          input.user?.email ??
          input.deliveryInfo.email ??
          normalizedPhone,
        actorRole: input.user?.role ?? UserRole.customer,
        action: isGuestOrder ? 'GUEST_ORDER_CREATED' : 'ORDER_CREATED',
        entityType: 'Order',
        entityId: createdOrder.id,
        details: {
          orderNumber: createdOrder.orderNumber,
          isGuest: isGuestOrder,
          paymentMethod: createdOrder.paymentMethod,
          grandTotal: Number(createdOrder.grandTotal),
        },
      }),
      ...(input.user
        ? [
          this.notifications.notifyUser(
            input.user.id,
            'ORDER_PLACED',
            `Order ${createdOrder.orderNumber} placed`,
            `Thank you! Your order ${createdOrder.orderNumber} (BDT ${Number(createdOrder.grandTotal)}) has been received.`,
            { orderId: createdOrder.id, orderNumber: createdOrder.orderNumber },
          ),
        ]
        : []),
      this.notifications.notifyAdmins(
        'NEW_ORDER',
        `New ${isGuestOrder ? 'Guest ' : ''}Order ${createdOrder.orderNumber}`,
        `${isGuestOrder ? `Guest (${input.deliveryInfo.fullName})` : 'Customer'} placed ${createdOrder.orderNumber} for BDT ${Number(createdOrder.grandTotal)} via ${createdOrder.paymentMethod}.`,
        {
          orderId: createdOrder.id,
          orderNumber: createdOrder.orderNumber,
          isGuest: isGuestOrder,
        },
      ),
      ...lowStockAlerts.map((alert) =>
        this.notifications.notifyAdmins(
          'LOW_STOCK',
          'Low Stock After Order',
          `SKU ${alert.variantSku} has only ${alert.remainingQty} unit(s) left.`,
          alert,
        ),
      ),
      ...(input.deliveryInfo.email || input.user?.email
        ? [
            this.notifications.sendOrderConfirmationEmail({
              email: (input.deliveryInfo.email ?? input.user?.email)!,
              customerName: input.deliveryInfo.fullName,
              orderNumber: createdOrder.orderNumber,
              grandTotal: Number(createdOrder.grandTotal),
              paymentMethod: createdOrder.paymentMethod,
              trackingToken: guestTrackingToken,
            }),
          ]
        : []),
    ]);

    return {
      ...this.serializeOrder(createdOrder),
      ...(guestTrackingToken ? { trackingToken: guestTrackingToken } : {}),
    };
  }

  async trackGuestOrder(dto: TrackGuestOrderDto) {
    const rawPhone = dto.phone?.trim();
    const rawToken = dto.trackingToken?.trim();
    if (!rawPhone && !rawToken) {
      throw new BadRequestException(
        'Please provide your phone number or tracking token to track your order.',
      );
    }

    const order = await this.prisma.order.findUnique({
      where: { orderNumber: dto.orderNumber.trim().toUpperCase() },
      include: {
        items: true,
        address: true,
        statusHistory: { orderBy: { createdAt: 'asc' } },
      },
    });

    const invalidMessage =
      'Order not found or verification details did not match.';
    if (!order) {
      throw new NotFoundException(invalidMessage);
    }

    let verified = false;
    if (rawToken && order.guestTrackingTokenHash) {
      const providedBuf = Buffer.from(this.hashTrackingToken(rawToken), 'hex');
      const expectedBuf = Buffer.from(order.guestTrackingTokenHash, 'hex');
      if (
        providedBuf.length === expectedBuf.length &&
        timingSafeEqual(providedBuf, expectedBuf)
      ) {
        verified = true;
      }
    }

    if (!verified && rawPhone && order.address) {
      try {
        const normalizedProvided = normalizeBdPhone(rawPhone);
        if (
          order.address.phone === normalizedProvided ||
          order.address.altPhone === normalizedProvided
        ) {
          verified = true;
        }
      } catch {
        verified = false;
      }
    }

    if (!verified) {
      throw new NotFoundException(invalidMessage);
    }

    const maskedPhone = order.address?.phone
      ? `${order.address.phone.slice(0, 4)}***${order.address.phone.slice(-3)}`
      : null;

    return {
      orderNumber: order.orderNumber,
      isGuest: order.isGuest,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentMethod,
      trackingNumber: order.trackingNumber,
      courierName: order.courierName,
      subtotal: Number(order.subtotal),
      productDiscount: Number(order.productDiscount),
      couponDiscount: Number(order.couponDiscount),
      deliveryCharge: Number(order.deliveryCharge),
      grandTotal: Number(order.grandTotal),
      currency: order.currency,
      createdAt: order.createdAt,
      recipientName: order.address?.fullName ?? 'Customer',
      maskedPhone,
      deliveryArea: order.address?.deliveryArea ?? null,
      deliveryLocation: order.address
        ? `${order.address.upazila}, ${order.address.district}, ${order.address.division}`
        : null,
      items: order.items.map((item) => ({
        id: item.id,
        productName: item.productName,
        sizeName: item.sizeName,
        colorName: item.colorName,
        imageUrl: item.imageUrl,
        quantity: item.quantity,
        unitPrice: Number(item.unitPrice),
        lineTotal: Number(item.lineTotal),
      })),
      history: order.statusHistory.map((h) => ({
        id: h.id,
        fromStatus: h.fromStatus,
        toStatus: h.toStatus,
        note: h.note,
        createdAt: h.createdAt,
      })),
    };
  }

  /**
   * Explicitly claims an unlinked guest order for a newly authenticated customer
   * ONLY after verifying orderNumber + matching phone or trackingToken.
   */
  async linkVerifiedGuestOrder(
    user: AuthenticatedUser,
    dto: TrackGuestOrderDto,
  ) {
    const rawPhone = dto.phone?.trim();
    const rawToken = dto.trackingToken?.trim();
    if (!rawPhone && !rawToken) {
      throw new BadRequestException(
        'Phone number or guest tracking token is required to verify order ownership.',
      );
    }

    const order = await this.prisma.order.findUnique({
      where: { orderNumber: dto.orderNumber.trim().toUpperCase() },
      include: { address: true },
    });

    if (!order || order.userId) {
      throw new NotFoundException(
        'No unlinked guest order matched the verification details.',
      );
    }

    let verified = false;
    if (rawToken && order.guestTrackingTokenHash) {
      const providedBuf = Buffer.from(this.hashTrackingToken(rawToken), 'hex');
      const expectedBuf = Buffer.from(order.guestTrackingTokenHash, 'hex');
      if (
        providedBuf.length === expectedBuf.length &&
        timingSafeEqual(providedBuf, expectedBuf)
      ) {
        verified = true;
      }
    }

    if (!verified && rawPhone && order.address) {
      try {
        const normalizedProvided = normalizeBdPhone(rawPhone);
        verified =
          order.address.phone === normalizedProvided ||
          order.address.altPhone === normalizedProvided;
      } catch {
        verified = false;
      }
    }

    if (!verified) {
      throw new NotFoundException(
        'No unlinked guest order matched the verification details.',
      );
    }

    const updated = await this.prisma.order.update({
      where: { id: order.id },
      data: {
        userId: user.id,
        isGuest: false,
      },
      include: ORDER_DETAIL_INCLUDE,
    });

    await this.auditLogs.log({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'GUEST_ORDER_CLAIMED',
      entityType: 'Order',
      entityId: order.id,
      details: { orderNumber: order.orderNumber },
    });

    return this.serializeOrder(updated);
  }

  async findMyOrders(userId: string, query: QueryOrdersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.OrderWhereInput = {
      userId,
      ...(query.orderStatus ? { orderStatus: query.orderStatus } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.search
        ? { orderNumber: { contains: query.search, mode: 'insensitive' } }
        : {}),
    };

    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: ORDER_DETAIL_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.order.count({ where }),
    ]);

    return {
      items: orders.map((o) => this.serializeOrder(o)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async findMyOrderById(userId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: ORDER_DETAIL_INCLUDE,
    });
    if (!order) {
      throw new NotFoundException('Order not found.');
    }
    return this.serializeOrder(order);
  }

  async getMyOrderTracking(userId: string, orderId: string) {
    const order = await this.findMyOrderById(userId, orderId);
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      trackingNumber: order.trackingNumber,
      courierName: order.courierName,
      history: order.statusHistory,
    };
  }

  async cancelMyOrder(
    user: AuthenticatedUser,
    orderId: string,
    reason?: string,
  ) {
    const existing = await this.prisma.order.findFirst({
      where: { id: orderId, userId: user.id },
      include: { items: true },
    });
    if (!existing) {
      throw new NotFoundException('Order not found.');
    }

    if (
      existing.orderStatus !== OrderStatus.PENDING &&
      existing.orderStatus !== OrderStatus.CONFIRMED
    ) {
      throw new BadRequestException({
        message: `Orders in ${existing.orderStatus} status cannot be cancelled by customer.`,
        errorCode: ERROR_CODES.INVALID_STATUS_TRANSITION,
      });
    }

    const cancelled = await this.prisma.$transaction(async (tx) => {
      for (const item of existing.items) {
        await this.inventoryService.restoreStockTx(
          tx,
          item.variantId,
          item.quantity,
          InventoryTxType.RELEASE,
          existing.orderNumber,
          `Customer cancelled order (${reason ?? 'No reason provided'})`,
          user.id,
        );
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: existing.id,
          fromStatus: existing.orderStatus,
          toStatus: OrderStatus.CANCELLED,
          note: reason ?? 'Cancelled by customer.',
          changedByUserId: user.id,
        },
      });

      return tx.order.update({
        where: { id: existing.id },
        data: {
          orderStatus: OrderStatus.CANCELLED,
          cancelledAt: new Date(),
        },
        include: ORDER_DETAIL_INCLUDE,
      });
    });

    await Promise.all([
      this.auditLogs.log({
        actorUserId: user.id,
        actorEmail: user.email,
        actorRole: user.role,
        action: 'ORDER_CANCELLED_BY_CUSTOMER',
        entityType: 'Order',
        entityId: existing.id,
        details: { orderNumber: existing.orderNumber, reason: reason ?? null },
      }),
      this.notifications.notifyAdmins(
        'ORDER_CANCELLED',
        `Order ${existing.orderNumber} Cancelled`,
        `Customer cancelled order ${existing.orderNumber}. Stock has been restored.`,
        { orderId: existing.id },
      ),
    ]);

    return this.serializeOrder(cancelled);
  }

  async adminFindAll(query: QueryOrdersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.OrderWhereInput = {
      ...(query.orderStatus ? { orderStatus: query.orderStatus } : {}),
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.paymentMethod ? { paymentMethod: query.paymentMethod } : {}),
      ...(query.customerType === 'guest'
        ? { isGuest: true }
        : query.customerType === 'registered'
          ? { isGuest: false }
          : {}),
      ...(query.fromDate || query.toDate
        ? {
          createdAt: {
            ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
            ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
          },
        }
        : {}),
      ...(query.search
        ? {
          OR: [
            { orderNumber: { contains: query.search, mode: 'insensitive' } },
            {
              user: {
                name: { contains: query.search, mode: 'insensitive' },
              },
            },
            {
              address: {
                fullName: { contains: query.search, mode: 'insensitive' },
              },
            },
            {
              address: {
                phone: { contains: query.search, mode: 'insensitive' },
              },
            },
          ],
        }
        : {}),
    };

    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: ORDER_DETAIL_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.order.count({ where }),
    ]);

    return {
      items: orders.map((o) => this.serializeOrder(o)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adminFindOne(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: ORDER_DETAIL_INCLUDE,
    });
    if (!order) throw new NotFoundException('Order not found.');
    return this.serializeOrder(order);
  }

  async adminUpdateStatus(
    admin: AuthenticatedUser,
    orderId: string,
    dto: UpdateOrderStatusDto,
  ) {
    const existing = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
    if (!existing) throw new NotFoundException('Order not found.');

    if (existing.orderStatus === dto.orderStatus) {
      throw new BadRequestException({
        message: `Order is already in ${dto.orderStatus} status.`,
        errorCode: ERROR_CODES.INVALID_STATUS_TRANSITION,
      });
    }

    const allowed = VALID_TRANSITIONS[existing.orderStatus] ?? [];
    if (!allowed.includes(dto.orderStatus)) {
      throw new BadRequestException({
        message: `Cannot transition order from ${existing.orderStatus} to ${dto.orderStatus}.`,
        errorCode: ERROR_CODES.INVALID_STATUS_TRANSITION,
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.orderStatus === OrderStatus.CANCELLED) {
        for (const item of existing.items) {
          await this.inventoryService.restoreStockTx(
            tx,
            item.variantId,
            item.quantity,
            InventoryTxType.RELEASE,
            existing.orderNumber,
            `Admin cancelled order (${dto.note ?? 'No note'})`,
            admin.id,
          );
        }
      }

      await tx.orderStatusHistory.create({
        data: {
          orderId: existing.id,
          fromStatus: existing.orderStatus,
          toStatus: dto.orderStatus,
          note: dto.note ?? `Updated to ${dto.orderStatus} by admin.`,
          changedByUserId: admin.id,
        },
      });

      return tx.order.update({
        where: { id: existing.id },
        data: {
          orderStatus: dto.orderStatus,
          ...(dto.orderStatus === OrderStatus.CANCELLED
            ? { cancelledAt: new Date() }
            : {}),
          ...(dto.trackingNumber !== undefined
            ? { trackingNumber: dto.trackingNumber }
            : {}),
          ...(dto.courierName !== undefined
            ? { courierName: dto.courierName }
            : {}),
        },
        include: ORDER_DETAIL_INCLUDE,
      });
    });

    await Promise.all([
      this.auditLogs.log({
        actorUserId: admin.id,
        actorEmail: admin.email,
        actorRole: UserRole.admin,
        action: 'ORDER_STATUS_UPDATED',
        entityType: 'Order',
        entityId: existing.id,
        details: {
          orderNumber: existing.orderNumber,
          from: existing.orderStatus,
          to: dto.orderStatus,
        },
      }),
      ...(existing.userId
        ? [
            this.notifications.notifyUser(
              existing.userId,
              'ORDER_STATUS_UPDATED',
              `Order ${existing.orderNumber} is now ${dto.orderStatus}`,
              dto.note ?? `Your order status changed to ${dto.orderStatus}.`,
              {
                orderId: existing.id,
                orderNumber: existing.orderNumber,
                orderStatus: dto.orderStatus,
              },
            ),
          ]
        : []),
    ]);

    return this.serializeOrder(updated);
  }
}
