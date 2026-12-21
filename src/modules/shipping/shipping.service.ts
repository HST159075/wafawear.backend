import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DeliveryArea, Prisma, UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  CreateShippingRateDto,
  CreateShippingZoneDto,
  UpdateShippingRateDto,
  UpdateShippingZoneDto,
} from './dto/shipping.dto.js';

export interface ShippingQuoteInput {
  deliveryArea: DeliveryArea;
  district?: string;
  subtotal: number;
  couponFreeShipping?: boolean;
}

export interface ShippingQuoteResult {
  shippingZoneId: string | null;
  deliveryArea: DeliveryArea;
  zoneName: string;
  baseCharge: number;
  freeShippingThreshold: number;
  isFreeShipping: boolean;
  deliveryCharge: number;
  estimatedDays: string;
}

@Injectable()
export class ShippingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  async getPublicZones() {
    const [zones, settings] = await Promise.all([
      this.prisma.shippingZone.findMany({
        where: { isActive: true },
        include: {
          rates: {
            where: { isActive: true },
            orderBy: { charge: 'asc' },
          },
        },
        orderBy: { deliveryArea: 'asc' },
      }),
      this.prisma.websiteSettings.findUnique({ where: { id: 'default' } }),
    ]);

    return {
      zones: zones.map((z) => ({
        ...z,
        rates: z.rates.map((r) => ({
          ...r,
          charge: Number(r.charge),
          freeShippingThreshold:
            r.freeShippingThreshold !== null
              ? Number(r.freeShippingThreshold)
              : null,
        })),
      })),
      defaults: {
        insideDhakaCharge: settings ? Number(settings.insideDhakaCharge) : 80,
        outsideDhakaCharge: settings ? Number(settings.outsideDhakaCharge) : 150,
        freeShippingThreshold: settings
          ? Number(settings.freeShippingThreshold)
          : 5000,
      },
    };
  }

  async calculateShipping(
    input: ShippingQuoteInput,
    txClient?: Prisma.TransactionClient,
  ): Promise<ShippingQuoteResult> {
    const db = txClient ?? this.prisma;
    const zone = await db.shippingZone.findFirst({
      where: { deliveryArea: input.deliveryArea, isActive: true },
      include: {
        rates: {
          where: { isActive: true },
          orderBy: { charge: 'asc' },
        },
      },
    });
    const settings = await db.websiteSettings.findUnique({
      where: { id: 'default' },
    });

    const districtLower = input.district?.trim().toLowerCase();
    const matchedRate =
      (districtLower
        ? zone?.rates.find(
            (r) => r.district && r.district.toLowerCase() === districtLower,
          )
        : undefined) ??
      zone?.rates.find((r) => !r.district) ??
      zone?.rates[0];

    const fallbackCharge =
      input.deliveryArea === DeliveryArea.INSIDE_DHAKA
        ? settings
          ? Number(settings.insideDhakaCharge)
          : 80
        : settings
          ? Number(settings.outsideDhakaCharge)
          : 150;

    const baseCharge = matchedRate ? Number(matchedRate.charge) : fallbackCharge;
    const freeThreshold =
      matchedRate?.freeShippingThreshold !== null &&
      matchedRate?.freeShippingThreshold !== undefined
        ? Number(matchedRate.freeShippingThreshold)
        : settings
          ? Number(settings.freeShippingThreshold)
          : 5000;

    const qualifiesFree =
      Boolean(input.couponFreeShipping) ||
      (freeThreshold > 0 && input.subtotal >= freeThreshold && input.subtotal > 0);

    return {
      shippingZoneId: zone?.id ?? null,
      deliveryArea: input.deliveryArea,
      zoneName:
        zone?.name ??
        (input.deliveryArea === DeliveryArea.INSIDE_DHAKA
          ? 'Inside Dhaka'
          : 'Outside Dhaka'),
      baseCharge,
      freeShippingThreshold: freeThreshold,
      isFreeShipping: qualifiesFree,
      deliveryCharge: qualifiesFree ? 0 : baseCharge,
      estimatedDays:
        matchedRate?.estimatedDays ??
        (input.deliveryArea === DeliveryArea.INSIDE_DHAKA
          ? '24-48 hours'
          : '3-5 business days'),
    };
  }

  adminListZones() {
    return this.prisma.shippingZone.findMany({
      include: { rates: { orderBy: { charge: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async adminCreateZone(admin: AuthenticatedUser, dto: CreateShippingZoneDto) {
    const code = dto.code.trim().toUpperCase();
    const exists = await this.prisma.shippingZone.findUnique({ where: { code } });
    if (exists) throw new ConflictException(`Zone code "${code}" already exists.`);

    const zone = await this.prisma.shippingZone.create({
      data: {
        name: dto.name,
        code,
        deliveryArea: dto.deliveryArea,
        isActive: dto.isActive ?? true,
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'SHIPPING_ZONE_CREATED',
      entityType: 'ShippingZone',
      entityId: zone.id,
    });
    return zone;
  }

  async adminUpdateZone(
    admin: AuthenticatedUser,
    id: string,
    dto: UpdateShippingZoneDto,
  ) {
    const exists = await this.prisma.shippingZone.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Shipping zone not found.');

    const updated = await this.prisma.shippingZone.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.deliveryArea !== undefined
          ? { deliveryArea: dto.deliveryArea }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'SHIPPING_ZONE_UPDATED',
      entityType: 'ShippingZone',
      entityId: id,
    });
    return updated;
  }

  async adminCreateRate(admin: AuthenticatedUser, dto: CreateShippingRateDto) {
    const zone = await this.prisma.shippingZone.findUnique({
      where: { id: dto.zoneId },
    });
    if (!zone) throw new NotFoundException('Shipping zone not found.');

    const rate = await this.prisma.shippingRate.create({
      data: {
        zoneId: dto.zoneId,
        name: dto.name,
        district: dto.district ?? null,
        charge: new Prisma.Decimal(dto.charge),
        freeShippingThreshold:
          dto.freeShippingThreshold !== undefined
            ? new Prisma.Decimal(dto.freeShippingThreshold)
            : null,
        estimatedDays: dto.estimatedDays,
        isActive: dto.isActive ?? true,
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'SHIPPING_RATE_CREATED',
      entityType: 'ShippingRate',
      entityId: rate.id,
    });
    return rate;
  }

  async adminUpdateRate(
    admin: AuthenticatedUser,
    id: string,
    dto: UpdateShippingRateDto,
  ) {
    const existing = await this.prisma.shippingRate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Shipping rate not found.');

    const updated = await this.prisma.shippingRate.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.district !== undefined ? { district: dto.district } : {}),
        ...(dto.charge !== undefined
          ? { charge: new Prisma.Decimal(dto.charge) }
          : {}),
        ...(dto.freeShippingThreshold !== undefined
          ? {
              freeShippingThreshold:
                dto.freeShippingThreshold !== null
                  ? new Prisma.Decimal(dto.freeShippingThreshold)
                  : null,
            }
          : {}),
        ...(dto.estimatedDays !== undefined
          ? { estimatedDays: dto.estimatedDays }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'SHIPPING_RATE_UPDATED',
      entityType: 'ShippingRate',
      entityId: id,
    });
    return updated;
  }

  async adminDeleteRate(admin: AuthenticatedUser, id: string) {
    const existing = await this.prisma.shippingRate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Shipping rate not found.');
    await this.prisma.shippingRate.delete({ where: { id } });
    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'SHIPPING_RATE_DELETED',
      entityType: 'ShippingRate',
      entityId: id,
    });
    return { deleted: true };
  }
}
