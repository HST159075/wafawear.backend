import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { buildPaginationMeta, PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { normalizeBdPhone } from '../../common/utils/phone.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  QueryAdminCustomersDto,
  UpdateCustomerStatusDto,
  UpdateProfileDto,
} from './dto/users.dto.js';

const SAFE_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  avatarUrl: true,
  role: true,
  isActive: true,
  emailVerified: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  async getMyProfile(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: SAFE_USER_SELECT,
    });
    if (!user) throw new NotFoundException('User not found.');
    return user;
  }

  async updateMyProfile(userId: string, dto: UpdateProfileDto) {
    if (dto.avatarUrl && !/^(\/|https?:\/\/)/i.test(dto.avatarUrl)) {
      throw new BadRequestException(
        'avatarUrl must be a relative path or http(s) URL.',
      );
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.phone !== undefined ? { phone: normalizeBdPhone(dto.phone) } : {}),
        ...(dto.avatarUrl !== undefined ? { avatarUrl: dto.avatarUrl } : {}),
      },
      select: SAFE_USER_SELECT,
    });

    await this.auditLogs.log({
      actorUserId: updated.id,
      actorEmail: updated.email,
      actorRole: updated.role,
      action: 'PROFILE_UPDATED',
      entityType: 'User',
      entityId: updated.id,
    });

    return updated;
  }

  async deleteMyAccount(userId: string, currentPassword?: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: {
        accounts: {
          where: { providerId: 'credential' },
          select: { password: true },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (user.role === UserRole.admin) {
      throw new BadRequestException(
        'Admin accounts cannot self-delete via storefront API.',
      );
    }

    const storedHash = user.accounts[0]?.password ?? user.passwordHash;
    if (storedHash) {
      if (!currentPassword) {
        throw new UnauthorizedException('Current password is required.');
      }
      const valid = await argon2.verify(storedHash, currentPassword);
      if (!valid) {
        throw new UnauthorizedException('Current password is incorrect.');
      }
    } else if (currentPassword !== 'DELETE') {
      throw new UnauthorizedException(
        'Type DELETE to confirm deletion of your social account.',
      );
    }

    // Preserve historical orders (Order.userId onDelete: SetNull) while deactivating the user
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: {
          isActive: false,
          deletedAt: new Date(),
        },
      }),
      this.prisma.session.deleteMany({
        where: { userId },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await this.auditLogs.log({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'ACCOUNT_DELETION_REQUESTED',
      entityType: 'User',
      entityId: user.id,
    });

    return { deleted: true };
  }

  async adminListCustomers(query: QueryAdminCustomersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.UserWhereInput = {
      role: UserRole.customer,
      deletedAt: null,
    };

    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          ...SAFE_USER_SELECT,
          _count: { select: { orders: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    const userIds = users.map((u) => u.id);
    const spendRows =
      userIds.length > 0
        ? await this.prisma.order.groupBy({
            by: ['userId'],
            where: {
              userId: { in: userIds },
              orderStatus: { not: 'CANCELLED' },
            },
            _sum: { grandTotal: true },
          })
        : [];

    const spendMap = new Map(
      spendRows.map((row) => [row.userId, Number(row._sum.grandTotal ?? 0)]),
    );

    const items = users.map((u) => ({
      ...u,
      ordersCount: u._count.orders,
      totalSpent: spendMap.get(u.id) ?? 0,
    }));

    return {
      items,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adminGetCustomer(customerId: string) {
    const customer = await this.prisma.user.findFirst({
      where: { id: customerId, role: UserRole.customer, deletedAt: null },
      select: {
        ...SAFE_USER_SELECT,
        addresses: {
          where: { deletedAt: null },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
        },
        orders: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            orderNumber: true,
            orderStatus: true,
            paymentStatus: true,
            paymentMethod: true,
            grandTotal: true,
            createdAt: true,
          },
        },
      },
    });

    if (!customer) {
      throw new NotFoundException('Customer not found.');
    }

    const stats = await this.prisma.order.aggregate({
      where: { userId: customer.id, orderStatus: { not: 'CANCELLED' } },
      _count: true,
      _sum: { grandTotal: true },
    });

    return {
      ...customer,
      ordersCount: stats._count,
      totalSpent: Number(stats._sum.grandTotal ?? 0),
    };
  }

  async adminGetCustomerOrders(customerId: string, query: PaginationQueryDto) {
    const exists = await this.prisma.user.findFirst({
      where: { id: customerId, role: UserRole.customer, deletedAt: null },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Customer not found.');
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.order.findMany({
        where: { userId: customerId },
        include: { items: true, address: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.order.count({ where: { userId: customerId } }),
    ]);

    return {
      items,
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adminUpdateCustomerStatus(
    admin: AuthenticatedUser,
    customerId: string,
    dto: UpdateCustomerStatusDto,
  ) {
    const existing = await this.prisma.user.findFirst({
      where: { id: customerId, role: UserRole.customer, deletedAt: null },
      select: { id: true, email: true, isActive: true },
    });
    if (!existing) {
      throw new NotFoundException('Customer not found.');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: customerId },
        data: { isActive: dto.isActive },
        select: SAFE_USER_SELECT,
      });

      if (!dto.isActive) {
        await tx.refreshToken.updateMany({
          where: { userId: customerId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      return user;
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: dto.isActive ? 'CUSTOMER_ACTIVATED' : 'CUSTOMER_DEACTIVATED',
      entityType: 'User',
      entityId: customerId,
      details: { reason: dto.reason ?? null },
    });

    return updated;
  }
}
