import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, Prisma, ReviewStatus, UserRole } from '@prisma/client';
import { buildPaginationMeta, PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type { CreateReviewDto, QueryReviewsDto } from './dto/reviews.dto.js';

@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  private async recalculateProductRatingTx(
    tx: Prisma.TransactionClient,
    productId: string,
  ) {
    const agg = await tx.review.aggregate({
      where: { productId, status: ReviewStatus.APPROVED },
      _avg: { rating: true },
      _count: true,
    });

    await tx.product.update({
      where: { id: productId },
      data: {
        averageRating: new Prisma.Decimal(
          agg._avg.rating ? Number(agg._avg.rating.toFixed(2)) : 0,
        ),
        reviewCount: agg._count,
      },
    });
  }

  async findProductReviews(productId: string, query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const skip = (page - 1) * limit;

    const where: Prisma.ReviewWhereInput = {
      productId,
      status: ReviewStatus.APPROVED,
    };

    const [items, total, distRows, product] = await Promise.all([
      this.prisma.review.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, avatarUrl: true } },
          images: true,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.review.count({ where }),
      this.prisma.review.groupBy({
        by: ['rating'],
        where,
        _count: true,
      }),
      this.prisma.product.findUnique({
        where: { id: productId },
        select: { averageRating: true, reviewCount: true },
      }),
    ]);

    const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const row of distRows) {
      distribution[row.rating] = row._count;
    }

    return {
      items,
      summary: {
        averageRating: Number(product?.averageRating ?? 0),
        reviewCount: product?.reviewCount ?? 0,
        distribution,
      },
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async findMyReviews(userId: string) {
    return this.prisma.review.findMany({
      where: { userId },
      include: {
        product: { select: { id: true, name: true, slug: true } },
        images: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createReview(user: AuthenticatedUser, dto: CreateReviewDto) {
    const product = await this.prisma.product.findFirst({
      where: { id: dto.productId, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product not found.');

    const duplicate = await this.prisma.review.findUnique({
      where: {
        productId_userId: { productId: dto.productId, userId: user.id },
      },
    });
    if (duplicate) {
      throw new ConflictException('You have already reviewed this product.');
    }

    const deliveredOrder = await this.prisma.order.findFirst({
      where: {
        userId: user.id,
        orderStatus: OrderStatus.DELIVERED,
        ...(dto.orderId ? { id: dto.orderId } : {}),
        items: { some: { productId: dto.productId } },
      },
      select: { id: true },
    });

    return this.prisma.review.create({
      data: {
        productId: dto.productId,
        userId: user.id,
        orderId: deliveredOrder?.id ?? dto.orderId ?? null,
        rating: dto.rating,
        title: dto.title ?? null,
        comment: dto.comment,
        isVerifiedPurchase: Boolean(deliveredOrder),
        status: ReviewStatus.PENDING,
        ...(dto.imageUrls?.length
          ? {
              images: {
                create: dto.imageUrls.slice(0, 5).map((url) => ({ url })),
              },
            }
          : {}),
      },
      include: { images: true },
    });
  }

  async deleteMyReview(userId: string, reviewId: string) {
    const review = await this.prisma.review.findFirst({
      where: { id: reviewId, userId },
    });
    if (!review) throw new NotFoundException('Review not found.');

    await this.prisma.$transaction(async (tx) => {
      await tx.review.delete({ where: { id: reviewId } });
      await this.recalculateProductRatingTx(tx, review.productId);
    });

    return { deleted: true };
  }

  async adminFindAll(query: QueryReviewsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.ReviewWhereInput = query.status
      ? { status: query.status }
      : {};

    const [items, total] = await Promise.all([
      this.prisma.review.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, email: true } },
          product: { select: { id: true, name: true, slug: true } },
          images: true,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.review.count({ where }),
    ]);

    return {
      items,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adminModerate(
    admin: AuthenticatedUser,
    reviewId: string,
    status: ReviewStatus,
  ) {
    const existing = await this.prisma.review.findUnique({
      where: { id: reviewId },
    });
    if (!existing) throw new NotFoundException('Review not found.');

    const updated = await this.prisma.$transaction(async (tx) => {
      const rev = await tx.review.update({
        where: { id: reviewId },
        data: { status },
      });
      await this.recalculateProductRatingTx(tx, existing.productId);
      return rev;
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'REVIEW_MODERATED',
      entityType: 'Review',
      entityId: reviewId,
      details: { status },
    });

    return updated;
  }
}
