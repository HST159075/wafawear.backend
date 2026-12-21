import { Injectable, NotFoundException } from '@nestjs/common';
import { ProductStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { CartService } from '../cart/cart.service.js';

@Injectable()
export class WishlistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cartService: CartService,
  ) {}

  private async ensureWishlist(userId: string) {
    return this.prisma.wishlist.upsert({
      where: { userId },
      update: {},
      create: { userId },
    });
  }

  async getWishlist(userId: string) {
    const wishlist = await this.ensureWishlist(userId);
    const items = await this.prisma.wishlistItem.findMany({
      where: {
        wishlistId: wishlist.id,
        product: { deletedAt: null, status: ProductStatus.PUBLISHED },
      },
      include: {
        product: {
          include: {
            category: { select: { id: true, name: true, slug: true } },
            images: { orderBy: { displayOrder: 'asc' }, take: 2 },
            variants: {
              where: { isActive: true },
              include: { size: true, color: true, inventory: true },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return items.map((entry) => ({
      id: entry.id,
      productId: entry.productId,
      createdAt: entry.createdAt,
      product: {
        ...entry.product,
        regularPrice: Number(entry.product.regularPrice),
        salePrice:
          entry.product.salePrice !== null
            ? Number(entry.product.salePrice)
            : null,
        averageRating: Number(entry.product.averageRating),
        variants: entry.product.variants.map((v) => ({
          ...v,
          price: v.price !== null ? Number(v.price) : null,
          availableQty: v.inventory?.availableQty ?? 0,
        })),
      },
    }));
  }

  async addItem(userId: string, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null, status: ProductStatus.PUBLISHED },
      select: { id: true },
    });
    if (!product) {
      throw new NotFoundException('Product not found.');
    }

    const wishlist = await this.ensureWishlist(userId);
    await this.prisma.wishlistItem.upsert({
      where: {
        wishlistId_productId: { wishlistId: wishlist.id, productId },
      },
      update: {},
      create: { wishlistId: wishlist.id, productId },
    });

    return this.getWishlist(userId);
  }

  async removeItem(userId: string, productId: string) {
    const wishlist = await this.prisma.wishlist.findUnique({ where: { userId } });
    if (!wishlist) return [];

    await this.prisma.wishlistItem.deleteMany({
      where: { wishlistId: wishlist.id, productId },
    });

    return this.getWishlist(userId);
  }

  async clearWishlist(userId: string) {
    const wishlist = await this.prisma.wishlist.findUnique({ where: { userId } });
    if (wishlist) {
      await this.prisma.wishlistItem.deleteMany({
        where: { wishlistId: wishlist.id },
      });
    }
    return { cleared: true };
  }

  async moveToCart(
    userId: string,
    productId: string,
    variantId: string,
    quantity = 1,
  ) {
    const variant = await this.prisma.productVariant.findFirst({
      where: { id: variantId, productId, isActive: true },
      select: { id: true },
    });
    if (!variant) {
      throw new NotFoundException('Selected variant does not belong to product.');
    }

    const cart = await this.cartService.addItem(
      { userId },
      { variantId, quantity },
    );

    await this.removeItem(userId, productId);
    return { cart };
  }
}
