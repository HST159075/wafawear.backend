import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  OrderStatus,
  PaymentStatus,
  ProductStatus,
  RefundStatus,
  ReturnStatus,
  ReviewStatus,
  TicketStatus,
  UserRole,
} from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview() {
    const [
      grossAgg,
      collectedAgg,
      refundsAgg,
      orderStatusGroups,
      customersCount,
      publishedProductsCount,
      inventories,
      pendingReviewsCount,
      pendingReturnsCount,
      openTicketsCount,
      recentOrders,
      recentAuditLogs,
    ] = await Promise.all([
      this.prisma.order.aggregate({
        where: { orderStatus: { not: OrderStatus.CANCELLED } },
        _sum: { grandTotal: true, couponDiscount: true, productDiscount: true },
        _count: true,
      }),
      this.prisma.order.aggregate({
        where: {
          orderStatus: { not: OrderStatus.CANCELLED },
          paymentStatus: PaymentStatus.PAID,
        },
        _sum: { grandTotal: true },
        _count: true,
      }),
      this.prisma.refund.aggregate({
        where: { status: RefundStatus.PROCESSED },
        _sum: { amount: true },
        _count: true,
      }),
      this.prisma.order.groupBy({
        by: ['orderStatus'],
        _count: true,
      }),
      this.prisma.user.count({
        where: { role: UserRole.customer, deletedAt: null },
      }),
      this.prisma.product.count({
        where: { status: ProductStatus.PUBLISHED, deletedAt: null },
      }),
      this.prisma.inventory.findMany({
        where: { variant: { isActive: true, product: { deletedAt: null } } },
        select: { availableQty: true, lowStockThreshold: true },
      }),
      this.prisma.review.count({ where: { status: ReviewStatus.PENDING } }),
      this.prisma.returnRequest.count({
        where: { status: { in: [ReturnStatus.REQUESTED, ReturnStatus.APPROVED] } },
      }),
      this.prisma.supportTicket.count({
        where: { status: { in: [TicketStatus.OPEN, TicketStatus.IN_PROGRESS] } },
      }),
      this.prisma.order.findMany({
        take: 8,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          orderNumber: true,
          orderStatus: true,
          paymentStatus: true,
          paymentMethod: true,
          grandTotal: true,
          createdAt: true,
          user: { select: { name: true, email: true } },
        },
      }),
      this.prisma.auditLog.findMany({
        take: 10,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const statusCounts: Record<string, number> = {};
    for (const g of orderStatusGroups) {
      statusCounts[g.orderStatus] = g._count;
    }

    const totalOrders = Object.values(statusCounts).reduce((a, b) => a + b, 0);
    const grossRevenue = Number(grossAgg._sum.grandTotal ?? 0);
    const collectedRevenue = Number(collectedAgg._sum.grandTotal ?? 0);
    const totalRefunds = Number(refundsAgg._sum.amount ?? 0);

    const lowStockCount = inventories.filter(
      (i) => i.availableQty > 0 && i.availableQty <= i.lowStockThreshold,
    ).length;
    const outOfStockCount = inventories.filter((i) => i.availableQty <= 0).length;

    return {
      kpis: {
        grossRevenue,
        collectedRevenue,
        totalRefunds,
        netRevenue: Math.max(0, Math.round((grossRevenue - totalRefunds) * 100) / 100),
        totalDiscounts:
          Number(grossAgg._sum.couponDiscount ?? 0) +
          Number(grossAgg._sum.productDiscount ?? 0),
        totalOrders,
        paidOrdersCount: collectedAgg._count,
        customersCount,
        publishedProductsCount,
        lowStockCount,
        outOfStockCount,
        pendingReviewsCount,
        pendingReturnsCount,
        openTicketsCount,
      },
      orderStatusCounts: statusCounts,
      recentOrders: recentOrders.map((o) => ({
        ...o,
        grandTotal: Number(o.grandTotal),
      })),
      recentAuditLogs,
    };
  }
}

@ApiTags('Admin Dashboard')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/dashboard')
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Get admin KPI overview, revenue metrics, and recent activity' })
  overview() {
    return this.dashboardService.getOverview();
  }
}

@Module({
  controllers: [DashboardController],
  providers: [DashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
