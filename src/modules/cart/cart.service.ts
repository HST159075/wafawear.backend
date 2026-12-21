import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DeliveryArea, Prisma, ProductStatus } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CouponsService } from '../coupons/coupons.service.js';
import { ShippingService } from '../shipping/shipping.service.js';
import type { AddCartItemDto } from './dto/cart.dto.js';

export interface CartActor {
  userId?: string;
  guestToken?: string;
}

const CART_INCLUDE = {
  items: {
    orderBy: { createdAt: 'asc' as const },
    include: {
      variant: {
        include: {
          size: true,
          color: true,
          inventory: true,
          product: {
            include: {
              category: { select: { id: true, name: true, slug: true } },
              images: { orderBy: { displayOrder: 'asc' as const }, take: 2 },
            },
          },
        },
      },
    },
  },
} as const;

type CartWithItems = Prisma.CartGetPayload<{ include: typeof CART_INCLUDE }>;

@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly couponsService: CouponsService,
    private readonly shippingService: ShippingService,
  ) {}

  private async resolveOrCreateCart(
    actor: CartActor,
    createIfMissing = true,
  ): Promise<{ cart: CartWithItems | null; generatedGuestToken?: string }> {
    if (actor.userId) {
      let cart = await this.prisma.cart.findUnique({
        where: { userId: actor.userId },
        include: CART_INCLUDE,
      });
      if (!cart && createIfMissing) {
        cart = await this.prisma.cart.create({
          data: { userId: actor.userId },
          include: CART_INCLUDE,
        });
      }
      return { cart };
    }

    if (actor.guestToken) {
      let cart = await this.prisma.cart.findUnique({
        where: { guestToken: actor.guestToken },
        include: CART_INCLUDE,
      });
      if (!cart && createIfMissing) {
        cart = await this.prisma.cart.create({
          data: { guestToken: actor.guestToken },
          include: CART_INCLUDE,
        });
      }
      return { cart };
    }

    if (!createIfMissing) {
      return { cart: null };
    }

    const generatedGuestToken = randomUUID();
    const cart = await this.prisma.cart.create({
      data: { guestToken: generatedGuestToken },
      include: CART_INCLUDE,
    });
    return { cart, generatedGuestToken };
  }

  async getCart(
    actor: CartActor,
    deliveryArea: DeliveryArea = DeliveryArea.INSIDE_DHAKA,
  ) {
    const { cart, generatedGuestToken } = await this.resolveOrCreateCart(
      actor,
      true,
    );
    return this.buildCartSummary(cart!, deliveryArea, generatedGuestToken);
  }

  async addItem(
    actor: CartActor,
    dto: AddCartItemDto,
    deliveryArea: DeliveryArea = DeliveryArea.INSIDE_DHAKA,
  ) {
    const qty = dto.quantity ?? 1;
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: dto.variantId },
      include: {
        inventory: true,
        product: { select: { id: true, status: true, deletedAt: true } },
      },
    });

    if (
      !variant ||
      !variant.isActive ||
      variant.product.deletedAt ||
      variant.product.status !== ProductStatus.PUBLISHED
    ) {
      throw new NotFoundException('Product variant is unavailable.');
    }

    const availableQty = variant.inventory?.availableQty ?? 0;
    const { cart, generatedGuestToken } = await this.resolveOrCreateCart(
      actor,
      true,
    );

    const existingItem = cart!.items.find((i) => i.variantId === dto.variantId);
    const desiredQty = (existingItem?.quantity ?? 0) + qty;

    if (desiredQty > availableQty) {
      throw new BadRequestException({
        message: `Only ${availableQty} unit(s) available in stock for this variant.`,
        errorCode: ERROR_CODES.INSUFFICIENT_STOCK,
      });
    }

    if (existingItem) {
      await this.prisma.cartItem.update({
        where: { id: existingItem.id },
        data: { quantity: desiredQty },
      });
    } else {
      await this.prisma.cartItem.create({
        data: {
          cartId: cart!.id,
          variantId: dto.variantId,
          quantity: qty,
        },
      });
    }

    const refreshed = await this.prisma.cart.findUniqueOrThrow({
      where: { id: cart!.id },
      include: CART_INCLUDE,
    });

    return this.buildCartSummary(refreshed, deliveryArea, generatedGuestToken);
  }

  async updateItemQuantity(
    actor: CartActor,
    itemId: string,
    quantity: number,
    deliveryArea: DeliveryArea = DeliveryArea.INSIDE_DHAKA,
  ) {
    const { cart } = await this.resolveOrCreateCart(actor, false);
    if (!cart) throw new NotFoundException('Cart not found.');

    const item = cart.items.find((i) => i.id === itemId);
    if (!item) throw new NotFoundException('Cart item not found.');

    if (quantity === 0) {
      await this.prisma.cartItem.delete({ where: { id: item.id } });
    } else {
      const availableQty = item.variant.inventory?.availableQty ?? 0;
      if (quantity > availableQty) {
        throw new BadRequestException({
          message: `Only ${availableQty} unit(s) available in stock.`,
          errorCode: ERROR_CODES.INSUFFICIENT_STOCK,
        });
      }
      await this.prisma.cartItem.update({
        where: { id: item.id },
        data: { quantity },
      });
    }

    const refreshed = await this.prisma.cart.findUniqueOrThrow({
      where: { id: cart.id },
      include: CART_INCLUDE,
    });
    return this.buildCartSummary(refreshed, deliveryArea);
  }

  async removeItem(
    actor: CartActor,
    itemId: string,
    deliveryArea: DeliveryArea = DeliveryArea.INSIDE_DHAKA,
  ) {
    return this.updateItemQuantity(actor, itemId, 0, deliveryArea);
  }

  async clearCart(actor: CartActor) {
    const { cart } = await this.resolveOrCreateCart(actor, false);
    if (!cart) return { cleared: true };

    await this.prisma.$transaction([
      this.prisma.cartItem.deleteMany({ where: { cartId: cart.id } }),
      this.prisma.cart.update({
        where: { id: cart.id },
        data: { couponCode: null },
      }),
    ]);

    return { cleared: true };
  }

  async applyCoupon(
    actor: CartActor,
    code: string,
    deliveryArea: DeliveryArea = DeliveryArea.INSIDE_DHAKA,
  ) {
    const { cart } = await this.resolveOrCreateCart(actor, true);
    const summary = await this.buildCartSummary(cart!, deliveryArea);

    if (summary.items.length === 0) {
      throw new BadRequestException('Cannot apply coupon to an empty cart.');
    }

    const productIds = summary.items.map((i) => i.productId);
    const categoryIds = summary.items.map((i) => i.categoryId);

    await this.couponsService.validateCoupon({
      code,
      subtotal: summary.subtotal,
      userId: actor.userId,
      productIds,
      categoryIds,
    });

    const updated = await this.prisma.cart.update({
      where: { id: cart!.id },
      data: { couponCode: code.trim().toUpperCase() },
      include: CART_INCLUDE,
    });

    return this.buildCartSummary(updated, deliveryArea);
  }

  async removeCoupon(
    actor: CartActor,
    deliveryArea: DeliveryArea = DeliveryArea.INSIDE_DHAKA,
  ) {
    const { cart } = await this.resolveOrCreateCart(actor, false);
    if (!cart) throw new NotFoundException('Cart not found.');

    const updated = await this.prisma.cart.update({
      where: { id: cart.id },
      data: { couponCode: null },
      include: CART_INCLUDE,
    });

    return this.buildCartSummary(updated, deliveryArea);
  }

  async mergeGuestCart(
    userId: string,
    guestToken: string,
    deliveryArea: DeliveryArea = DeliveryArea.INSIDE_DHAKA,
  ) {
    const guestCart = await this.prisma.cart.findUnique({
      where: { guestToken },
      include: CART_INCLUDE,
    });
    const { cart: userCart } = await this.resolveOrCreateCart({ userId }, true);

    if (guestCart && guestCart.id !== userCart!.id) {
      await this.prisma.$transaction(async (tx) => {
        for (const guestItem of guestCart.items) {
          const maxQty = guestItem.variant.inventory?.availableQty ?? 0;
          if (maxQty <= 0) continue;

          const existing = userCart!.items.find(
            (ui) => ui.variantId === guestItem.variantId,
          );
          if (existing) {
            const nextQty = Math.min(maxQty, existing.quantity + guestItem.quantity);
            await tx.cartItem.update({
              where: { id: existing.id },
              data: { quantity: nextQty },
            });
          } else {
            await tx.cartItem.create({
              data: {
                cartId: userCart!.id,
                variantId: guestItem.variantId,
                quantity: Math.min(maxQty, guestItem.quantity),
              },
            });
          }
        }
        if (guestCart.couponCode && !userCart!.couponCode) {
          await tx.cart.update({
            where: { id: userCart!.id },
            data: { couponCode: guestCart.couponCode },
          });
        }
        await tx.cart.delete({ where: { id: guestCart.id } });
      });
    }

    const refreshed = await this.prisma.cart.findUniqueOrThrow({
      where: { id: userCart!.id },
      include: CART_INCLUDE,
    });

    return this.buildCartSummary(refreshed, deliveryArea);
  }

  async buildCartSummary(
    cart: CartWithItems,
    deliveryArea: DeliveryArea,
    generatedGuestToken?: string,
  ) {
    let subtotal = 0;
    let originalSubtotal = 0;
    let productDiscount = 0;
    let itemCount = 0;

    const serializedItems = cart.items
      .filter(
        (i) =>
          !i.variant.product.deletedAt &&
          i.variant.product.status === ProductStatus.PUBLISHED,
      )
      .map((item) => {
        const product = item.variant.product;
        const regularPrice = Number(product.regularPrice);
        const variantOverride =
          item.variant.price !== null ? Number(item.variant.price) : null;
        const salePrice =
          product.salePrice !== null ? Number(product.salePrice) : null;

        const effectiveUnit =
          variantOverride ??
          (salePrice !== null && salePrice < regularPrice
            ? salePrice
            : regularPrice);
        const origUnit = Math.max(regularPrice, effectiveUnit);
        const lineTotal = Math.round(effectiveUnit * item.quantity * 100) / 100;
        const lineOrig = Math.round(origUnit * item.quantity * 100) / 100;

        subtotal += lineTotal;
        originalSubtotal += lineOrig;
        productDiscount += Math.max(0, lineOrig - lineTotal);
        itemCount += item.quantity;

        return {
          id: item.id,
          variantId: item.variantId,
          productId: product.id,
          categoryId: product.category.id,
          productName: product.name,
          productSlug: product.slug,
          sku: item.variant.sku,
          size: item.variant.size.code,
          color: item.variant.color.name,
          colorHex: item.variant.color.hexCode,
          imageUrl:
            product.images.find((img) => img.isPrimary)?.url ??
            product.images[0]?.url ??
            '',
          quantity: item.quantity,
          availableQty: item.variant.inventory?.availableQty ?? 0,
          unitPrice: effectiveUnit,
          originalPrice: origUnit,
          lineTotal,
        };
      });

    subtotal = Math.round(subtotal * 100) / 100;
    productDiscount = Math.round(productDiscount * 100) / 100;

    let couponCode: string | null = cart.couponCode ?? null;
    let couponDiscount = 0;
    let couponFreeShipping = false;
    let couponWarning: string | undefined;

    if (couponCode && serializedItems.length > 0) {
      try {
        const couponResult = await this.couponsService.validateCoupon({
          code: couponCode,
          subtotal,
          userId: cart.userId ?? undefined,
          productIds: serializedItems.map((i) => i.productId),
          categoryIds: serializedItems.map((i) => i.categoryId),
        });
        couponDiscount = couponResult.discountAmount;
        couponFreeShipping = couponResult.freeShipping;
      } catch (err) {
        couponWarning =
          err instanceof Error ? err.message : 'Coupon no longer valid.';
        couponCode = null;
      }
    }

    const shipping =
      serializedItems.length > 0
        ? await this.shippingService.calculateShipping({
            deliveryArea,
            subtotal: Math.max(0, subtotal - couponDiscount),
            couponFreeShipping,
          })
        : {
            shippingZoneId: null,
            deliveryArea,
            zoneName:
              deliveryArea === DeliveryArea.INSIDE_DHAKA
                ? 'Inside Dhaka'
                : 'Outside Dhaka',
            baseCharge: 0,
            freeShippingThreshold: 5000,
            isFreeShipping: false,
            deliveryCharge: 0,
            estimatedDays: '',
          };

    const grandTotal =
      Math.round(
        Math.max(0, subtotal - couponDiscount + shipping.deliveryCharge) * 100,
      ) / 100;

    return {
      id: cart.id,
      guestToken: generatedGuestToken ?? cart.guestToken ?? undefined,
      items: serializedItems,
      itemCount,
      originalSubtotal: Math.round(originalSubtotal * 100) / 100,
      subtotal,
      productDiscount,
      couponCode,
      couponDiscount,
      couponWarning,
      deliveryCharge: shipping.deliveryCharge,
      shipping,
      grandTotal,
      currency: 'BDT',
    };
  }
}
