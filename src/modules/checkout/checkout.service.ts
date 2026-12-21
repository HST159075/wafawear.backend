import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ProductStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CouponsService } from '../coupons/coupons.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { ShippingService } from '../shipping/shipping.service.js';
import type { CheckoutSummaryDto, ConfirmCheckoutDto } from './dto/checkout.dto.js';

@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly couponsService: CouponsService,
    private readonly shippingService: ShippingService,
    private readonly ordersService: OrdersService,
  ) {}

  async getSummary(
    dto: CheckoutSummaryDto,
    user?: AuthenticatedUser,
    guestToken?: string,
  ) {
    let itemsInput = dto.items ?? [];
    let effectiveCouponCode = dto.couponCode;

    if (itemsInput.length === 0) {
      const cart = user
        ? await this.prisma.cart.findUnique({
            where: { userId: user.id },
            include: { items: true },
          })
        : guestToken
          ? await this.prisma.cart.findUnique({
              where: { guestToken },
              include: { items: true },
            })
          : null;

      if (!cart || cart.items.length === 0) {
        throw new BadRequestException('No checkout items available.');
      }

      itemsInput = cart.items.map((i) => ({
        variantId: i.variantId,
        quantity: i.quantity,
      }));
      effectiveCouponCode = effectiveCouponCode ?? cart.couponCode ?? undefined;
    }

    const variantIds = [...new Set(itemsInput.map((i) => i.variantId))];
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds }, isActive: true },
      include: {
        size: true,
        color: true,
        inventory: true,
        product: {
          include: { images: { orderBy: { displayOrder: 'asc' }, take: 1 } },
        },
      },
    });

    if (variants.length !== variantIds.length) {
      throw new NotFoundException('One or more variants are unavailable.');
    }

    const variantMap = new Map(variants.map((v) => [v.id, v]));
    let subtotal = 0;
    let productDiscount = 0;
    const productIds: string[] = [];
    const categoryIds: string[] = [];

    const summaryItems = itemsInput.map((reqItem) => {
      const v = variantMap.get(reqItem.variantId)!;
      if (v.product.deletedAt || v.product.status !== ProductStatus.PUBLISHED) {
        throw new BadRequestException(
          `Product "${v.product.name}" is unavailable.`,
        );
      }

      const availableQty = v.inventory?.availableQty ?? 0;
      if (reqItem.quantity > availableQty) {
        throw new BadRequestException(
          `Insufficient stock for ${v.product.name} (${v.size.code} / ${v.color.name}). Available: ${availableQty}.`,
        );
      }

      const regularPrice = Number(v.product.regularPrice);
      const variantPrice = v.price !== null ? Number(v.price) : null;
      const salePrice =
        v.product.salePrice !== null ? Number(v.product.salePrice) : null;
      const unitPrice =
        variantPrice ??
        (salePrice !== null && salePrice < regularPrice ? salePrice : regularPrice);
      const originalPrice = Math.max(regularPrice, unitPrice);
      const lineTotal = Math.round(unitPrice * reqItem.quantity * 100) / 100;

      subtotal += lineTotal;
      productDiscount += Math.max(0, (originalPrice - unitPrice) * reqItem.quantity);
      productIds.push(v.productId);
      categoryIds.push(v.product.categoryId);

      return {
        variantId: v.id,
        productId: v.productId,
        productName: v.product.name,
        sku: v.sku,
        size: v.size.code,
        color: v.color.name,
        imageUrl: v.product.images[0]?.url ?? '',
        quantity: reqItem.quantity,
        unitPrice,
        originalPrice,
        lineTotal,
        availableQty,
      };
    });

    subtotal = Math.round(subtotal * 100) / 100;
    productDiscount = Math.round(productDiscount * 100) / 100;

    let couponDiscount = 0;
    let couponFreeShipping = false;
    let appliedCoupon: string | null = null;
    let couponError: string | undefined;

    if (effectiveCouponCode) {
      try {
        const res = await this.couponsService.validateCoupon({
          code: effectiveCouponCode,
          subtotal,
          userId: user?.id,
          productIds,
          categoryIds,
        });
        couponDiscount = res.discountAmount;
        couponFreeShipping = res.freeShipping;
        appliedCoupon = res.coupon.code;
      } catch (err) {
        couponError = err instanceof Error ? err.message : 'Coupon invalid.';
      }
    }

    const shipping = await this.shippingService.calculateShipping({
      deliveryArea: dto.deliveryArea,
      district: dto.district,
      subtotal: Math.max(0, subtotal - couponDiscount),
      couponFreeShipping,
    });

    const grandTotal =
      Math.round(
        Math.max(0, subtotal - couponDiscount + shipping.deliveryCharge) * 100,
      ) / 100;

    return {
      items: summaryItems,
      subtotal,
      productDiscount,
      couponCode: appliedCoupon,
      couponDiscount,
      couponError,
      deliveryCharge: shipping.deliveryCharge,
      shipping,
      grandTotal,
      currency: 'BDT',
    };
  }

  confirmCheckout(
    dto: ConfirmCheckoutDto,
    user?: AuthenticatedUser,
    guestToken?: string,
    headerIdempotencyKey?: string,
  ) {
    return this.ordersService.createOrderFromCheckout({
      user,
      guestToken,
      items: dto.items,
      useCart: dto.useCart,
      deliveryInfo: dto.deliveryInfo,
      saveAddress: dto.saveAddress,
      addressLabel: dto.addressLabel,
      paymentMethod: dto.paymentMethod,
      mobileBanking: dto.mobileBanking,
      couponCode: dto.couponCode,
      orderNotes: dto.orderNotes,
      idempotencyKey: dto.idempotencyKey ?? headerIdempotencyKey,
    });
  }
}
