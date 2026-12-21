import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DiscountType, Prisma, UserRole } from '@prisma/client';
import { ERROR_CODES } from '../../common/constants/error-codes.js';
import { buildPaginationMeta } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  CreateCouponDto,
  QueryCouponsDto,
  UpdateCouponDto,
} from './dto/coupons.dto.js';

export interface CouponValidationInput {
  code: string;
  subtotal: number;
  userId?: string;
  productIds?: string[];
  categoryIds?: string[];
}

export interface CouponValidationResult {
  valid: true;
  coupon: {
    id: string;
    code: string;
    discountType: DiscountType;
    discountValue: number;
    minOrderAmount: number;
    maxDiscountAmount: number | null;
    freeShipping: boolean;
  };
  discountAmount: number;
  freeShipping: boolean;
}

@Injectable()
export class CouponsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  async validateCoupon(
    input: CouponValidationInput,
    txClient?: Prisma.TransactionClient,
  ): Promise<CouponValidationResult> {
    const db = txClient ?? this.prisma;
    const normalizedCode = input.code.trim().toUpperCase();

    const coupon = await db.coupon.findFirst({
      where: {
        code: normalizedCode,
        deletedAt: null,
      },
    });

    if (!coupon || !coupon.isActive) {
      throw new BadRequestException({
        message: 'Coupon code is invalid or inactive.',
        errorCode: ERROR_CODES.COUPON_INVALID,
      });
    }

    const now = new Date();
    if (coupon.startsAt > now) {
      throw new BadRequestException({
        message: 'Coupon is not active yet.',
        errorCode: ERROR_CODES.COUPON_INVALID,
      });
    }
    if (coupon.expiresAt <= now) {
      throw new BadRequestException({
        message: 'Coupon has expired.',
        errorCode: ERROR_CODES.COUPON_INVALID,
      });
    }

    if (coupon.usedCount >= coupon.usageLimit) {
      throw new BadRequestException({
        message: 'Coupon usage limit has been reached.',
        errorCode: ERROR_CODES.COUPON_INVALID,
      });
    }

    if (input.userId) {
      const userUsages = await db.couponUsage.count({
        where: { couponId: coupon.id, userId: input.userId },
      });
      if (userUsages >= coupon.perCustomerLimit) {
        throw new BadRequestException({
          message: 'You have already reached the usage limit for this coupon.',
          errorCode: ERROR_CODES.COUPON_INVALID,
        });
      }
    }

    const minOrder = Number(coupon.minOrderAmount);
    if (input.subtotal < minOrder) {
      throw new BadRequestException({
        message: `Minimum order amount of BDT ${minOrder} is required for this coupon.`,
        errorCode: ERROR_CODES.COUPON_INVALID,
      });
    }

    if (
      coupon.productId &&
      input.productIds &&
      !input.productIds.includes(coupon.productId)
    ) {
      throw new BadRequestException({
        message: 'Coupon is not applicable to the selected products.',
        errorCode: ERROR_CODES.COUPON_INVALID,
      });
    }

    if (
      coupon.categoryId &&
      input.categoryIds &&
      !input.categoryIds.includes(coupon.categoryId)
    ) {
      throw new BadRequestException({
        message: 'Coupon is not applicable to the selected product categories.',
        errorCode: ERROR_CODES.COUPON_INVALID,
      });
    }

    const discountValue = Number(coupon.discountValue);
    const maxDiscount =
      coupon.maxDiscountAmount !== null
        ? Number(coupon.maxDiscountAmount)
        : null;

    let discountAmount = 0;
    if (coupon.discountType === DiscountType.PERCENTAGE) {
      discountAmount = (input.subtotal * discountValue) / 100;
      if (maxDiscount !== null) {
        discountAmount = Math.min(discountAmount, maxDiscount);
      }
    } else {
      discountAmount = discountValue;
    }

    discountAmount = Math.min(
      input.subtotal,
      Math.round(discountAmount * 100) / 100,
    );

    return {
      valid: true,
      coupon: {
        id: coupon.id,
        code: coupon.code,
        discountType: coupon.discountType,
        discountValue,
        minOrderAmount: minOrder,
        maxDiscountAmount: maxDiscount,
        freeShipping: coupon.freeShipping,
      },
      discountAmount,
      freeShipping: coupon.freeShipping,
    };
  }

  async adminFindAll(query: QueryCouponsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.CouponWhereInput = { deletedAt: null };
    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }
    if (query.search) {
      where.code = { contains: query.search, mode: 'insensitive' };
    }

    const [items, total] = await Promise.all([
      this.prisma.coupon.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.coupon.count({ where }),
    ]);

    return {
      items: items.map((c) => ({
        ...c,
        discountValue: Number(c.discountValue),
        minOrderAmount: Number(c.minOrderAmount),
        maxDiscountAmount:
          c.maxDiscountAmount !== null ? Number(c.maxDiscountAmount) : null,
      })),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adminCreate(admin: AuthenticatedUser, dto: CreateCouponDto) {
    const existing = await this.prisma.coupon.findUnique({
      where: { code: dto.code },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`Coupon code "${dto.code}" already exists.`);
    }

    const startsAt = dto.startsAt ? new Date(dto.startsAt) : new Date();
    const expiresAt = new Date(dto.expiresAt);
    if (expiresAt <= startsAt) {
      throw new BadRequestException('expiresAt must be after startsAt.');
    }

    if (dto.discountType === DiscountType.PERCENTAGE && dto.discountValue > 100) {
      throw new BadRequestException('Percentage discount cannot exceed 100%.');
    }

    const created = await this.prisma.coupon.create({
      data: {
        code: dto.code,
        discountType: dto.discountType,
        discountValue: new Prisma.Decimal(dto.discountValue),
        minOrderAmount: new Prisma.Decimal(dto.minOrderAmount ?? 0),
        maxDiscountAmount:
          dto.maxDiscountAmount !== undefined
            ? new Prisma.Decimal(dto.maxDiscountAmount)
            : null,
        freeShipping: dto.freeShipping ?? false,
        usageLimit: dto.usageLimit ?? 100,
        perCustomerLimit: dto.perCustomerLimit ?? 1,
        productId: dto.productId ?? null,
        categoryId: dto.categoryId ?? null,
        startsAt,
        expiresAt,
        isActive: dto.isActive ?? true,
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'COUPON_CREATED',
      entityType: 'Coupon',
      entityId: created.id,
      details: { code: created.code },
    });

    return created;
  }

  async adminUpdate(
    admin: AuthenticatedUser,
    id: string,
    dto: UpdateCouponDto,
  ) {
    const existing = await this.prisma.coupon.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Coupon not found.');

    const updated = await this.prisma.coupon.update({
      where: { id },
      data: {
        ...(dto.discountType !== undefined
          ? { discountType: dto.discountType }
          : {}),
        ...(dto.discountValue !== undefined
          ? { discountValue: new Prisma.Decimal(dto.discountValue) }
          : {}),
        ...(dto.minOrderAmount !== undefined
          ? { minOrderAmount: new Prisma.Decimal(dto.minOrderAmount) }
          : {}),
        ...(dto.maxDiscountAmount !== undefined
          ? {
              maxDiscountAmount:
                dto.maxDiscountAmount !== null
                  ? new Prisma.Decimal(dto.maxDiscountAmount)
                  : null,
            }
          : {}),
        ...(dto.freeShipping !== undefined
          ? { freeShipping: dto.freeShipping }
          : {}),
        ...(dto.usageLimit !== undefined ? { usageLimit: dto.usageLimit } : {}),
        ...(dto.perCustomerLimit !== undefined
          ? { perCustomerLimit: dto.perCustomerLimit }
          : {}),
        ...(dto.startsAt !== undefined ? { startsAt: new Date(dto.startsAt) } : {}),
        ...(dto.expiresAt !== undefined
          ? { expiresAt: new Date(dto.expiresAt) }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'COUPON_UPDATED',
      entityType: 'Coupon',
      entityId: id,
    });

    return updated;
  }

  async adminDelete(admin: AuthenticatedUser, id: string) {
    const existing = await this.prisma.coupon.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Coupon not found.');

    await this.prisma.coupon.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'COUPON_DELETED',
      entityType: 'Coupon',
      entityId: id,
    });

    return { deleted: true };
  }
}
