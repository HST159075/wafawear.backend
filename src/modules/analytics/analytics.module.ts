import {
  Controller,
  Get,
  Header,
  Injectable,
  Module,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { OrderStatus, PaymentStatus, RefundStatus } from '@prisma/client';
import { IsDateString, IsEnum, IsOptional } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export enum AnalyticsPeriod {
  DAILY = 'daily',
  WEEKLY = 'weekly',
  MONTHLY = 'monthly',
  YEARLY = 'yearly',
}

export class QueryAnalyticsDto {
  @ApiPropertyOptional({ enum: AnalyticsPeriod, default: AnalyticsPeriod.DAILY })
  @IsOptional()
  @IsEnum(AnalyticsPeriod)
  period?: AnalyticsPeriod = AnalyticsPeriod.DAILY;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  toDate?: string;
}

function getBucketKey(date: Date, period: AnalyticsPeriod): string {
  const iso = date.toISOString();
  if (period === AnalyticsPeriod.YEARLY) return iso.slice(0, 4);
  if (period === AnalyticsPeriod.MONTHLY) return iso.slice(0, 7);
  if (period === AnalyticsPeriod.WEEKLY) {
    const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }
  return iso.slice(0, 10);
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getSalesReport(query: QueryAnalyticsDto) {
    const period = query.period ?? AnalyticsPeriod.DAILY;
    const fromDate = query.fromDate
      ? new Date(query.fromDate)
      : new Date(Date.now() - 30 * 86_400_000);
    const toDate = query.toDate ? new Date(query.toDate) : new Date();

    const [orders, refunds] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          createdAt: { gte: fromDate, lte: toDate },
          orderStatus: { not: OrderStatus.CANCELLED },
        },
        select: {
          createdAt: true,
          grandTotal: true,
          couponDiscount: true,
          productDiscount: true,
          paymentStatus: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.refund.findMany({
        where: {
          createdAt: { gte: fromDate, lte: toDate },
          status: RefundStatus.PROCESSED,
        },
        select: {
          createdAt: true,
          amount: true,
        },
      }),
    ]);

    const buckets = new Map<
      string,
      {
        period: string;
        ordersCount: number;
        grossBookedRevenue: number;
        collectedPaidRevenue: number;
        discounts: number;
        refunds: number;
        netRevenue: number;
      }
    >();

    for (const o of orders) {
      const key = getBucketKey(o.createdAt, period);
      const entry = buckets.get(key) ?? {
        period: key,
        ordersCount: 0,
        grossBookedRevenue: 0,
        collectedPaidRevenue: 0,
        discounts: 0,
        refunds: 0,
        netRevenue: 0,
      };
      const total = Number(o.grandTotal);
      entry.ordersCount += 1;
      entry.grossBookedRevenue += total;
      if (o.paymentStatus === PaymentStatus.PAID) {
        entry.collectedPaidRevenue += total;
      }
      entry.discounts += Number(o.couponDiscount) + Number(o.productDiscount);
      buckets.set(key, entry);
    }

    for (const r of refunds) {
      const key = getBucketKey(r.createdAt, period);
      const entry = buckets.get(key) ?? {
        period: key,
        ordersCount: 0,
        grossBookedRevenue: 0,
        collectedPaidRevenue: 0,
        discounts: 0,
        refunds: 0,
        netRevenue: 0,
      };
      entry.refunds += Number(r.amount);
      buckets.set(key, entry);
    }

    const series = [...buckets.values()]
      .sort((a, b) => a.period.localeCompare(b.period))
      .map((b) => ({
        ...b,
        grossBookedRevenue: Math.round(b.grossBookedRevenue * 100) / 100,
        collectedPaidRevenue: Math.round(b.collectedPaidRevenue * 100) / 100,
        discounts: Math.round(b.discounts * 100) / 100,
        refunds: Math.round(b.refunds * 100) / 100,
        netRevenue:
          Math.round(Math.max(0, b.grossBookedRevenue - b.refunds) * 100) / 100,
      }));

    return {
      period,
      fromDate: fromDate.toISOString(),
      toDate: toDate.toISOString(),
      series,
    };
  }

  async getBestSellers(limit = 10) {
    const grouped = await this.prisma.orderItem.groupBy({
      by: ['productId', 'productName'],
      where: {
        order: { orderStatus: { not: OrderStatus.CANCELLED } },
      },
      _sum: { quantity: true, lineTotal: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: Math.min(limit, 50),
    });

    return grouped.map((g) => ({
      productId: g.productId,
      productName: g.productName,
      unitsSold: g._sum.quantity ?? 0,
      revenue: Number(g._sum.lineTotal ?? 0),
    }));
  }

  async getDistributions() {
    const [orderStatus, paymentMethods, paymentStatuses] = await Promise.all([
      this.prisma.order.groupBy({ by: ['orderStatus'], _count: true }),
      this.prisma.order.groupBy({
        by: ['paymentMethod'],
        _count: true,
        _sum: { grandTotal: true },
      }),
      this.prisma.order.groupBy({ by: ['paymentStatus'], _count: true }),
    ]);

    return {
      orderStatus: orderStatus.map((x) => ({
        status: x.orderStatus,
        count: x._count,
      })),
      paymentMethods: paymentMethods.map((x) => ({
        method: x.paymentMethod,
        count: x._count,
        volume: Number(x._sum.grandTotal ?? 0),
      })),
      paymentStatuses: paymentStatuses.map((x) => ({
        status: x.paymentStatus,
        count: x._count,
      })),
    };
  }

  async exportSalesCsv(query: QueryAnalyticsDto): Promise<string> {
    const report = await this.getSalesReport(query);
    const lines = [
      'period,ordersCount,grossBookedRevenue,collectedPaidRevenue,discounts,refunds,netRevenue',
    ];
    for (const row of report.series) {
      lines.push(
        `${row.period},${row.ordersCount},${row.grossBookedRevenue},${row.collectedPaidRevenue},${row.discounts},${row.refunds},${row.netRevenue}`,
      );
    }
    return lines.join('\n');
  }
}

@ApiTags('Admin Analytics')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('sales')
  @ApiOperation({ summary: 'Get revenue & sales breakdown over time' })
  sales(@Query() query: QueryAnalyticsDto) {
    return this.analyticsService.getSalesReport(query);
  }

  @Get('best-sellers')
  @ApiOperation({ summary: 'Get best-selling products by units and revenue' })
  bestSellers(@Query('limit') limit?: number) {
    return this.analyticsService.getBestSellers(limit ? Number(limit) : 10);
  }

  @Get('distributions')
  @ApiOperation({ summary: 'Get order status and payment method distributions' })
  distributions() {
    return this.analyticsService.getDistributions();
  }

  @Get('export')
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="sales-analytics.csv"')
  @ApiOperation({ summary: 'Export sales analytics report as CSV' })
  exportCsv(@Query() query: QueryAnalyticsDto) {
    return this.analyticsService.exportSalesCsv(query);
  }
}

@Module({
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
