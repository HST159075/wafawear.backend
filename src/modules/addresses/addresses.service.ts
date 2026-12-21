import { Injectable, NotFoundException } from '@nestjs/common';
import { DeliveryArea } from '@prisma/client';
import { normalizeBdPhone } from '../../common/utils/phone.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { CreateAddressDto, UpdateAddressDto } from './dto/addresses.dto.js';

@Injectable()
export class AddressesService {
  constructor(private readonly prisma: PrismaService) {}

  findAllForUser(userId: string) {
    return this.prisma.address.findMany({
      where: { userId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async findOneForUser(userId: string, addressId: string) {
    const address = await this.prisma.address.findFirst({
      where: { id: addressId, userId, deletedAt: null },
    });
    if (!address) {
      throw new NotFoundException('Address not found.');
    }
    return address;
  }

  async create(userId: string, dto: CreateAddressDto) {
    const count = await this.prisma.address.count({
      where: { userId, deletedAt: null },
    });
    const shouldBeDefault = dto.isDefault === true || count === 0;

    return this.prisma.$transaction(async (tx) => {
      if (shouldBeDefault) {
        await tx.address.updateMany({
          where: { userId, deletedAt: null, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.address.create({
        data: {
          userId,
          label: dto.label,
          recipientName: dto.recipientName,
          phone: normalizeBdPhone(dto.phone),
          altPhone: dto.altPhone ? normalizeBdPhone(dto.altPhone) : null,
          division: dto.division,
          district: dto.district,
          upazila: dto.upazila,
          postalCode: dto.postalCode ?? null,
          fullAddress: dto.fullAddress,
          deliveryArea:
            dto.deliveryArea ??
            (dto.district.toLowerCase() === 'dhaka'
              ? DeliveryArea.INSIDE_DHAKA
              : DeliveryArea.OUTSIDE_DHAKA),
          isDefault: shouldBeDefault,
        },
      });
    });
  }

  async update(userId: string, addressId: string, dto: UpdateAddressDto) {
    const existing = await this.findOneForUser(userId, addressId);

    return this.prisma.$transaction(async (tx) => {
      if (dto.isDefault === true) {
        await tx.address.updateMany({
          where: { userId, deletedAt: null, id: { not: addressId } },
          data: { isDefault: false },
        });
      }

      return tx.address.update({
        where: { id: existing.id },
        data: {
          ...(dto.label !== undefined ? { label: dto.label } : {}),
          ...(dto.recipientName !== undefined
            ? { recipientName: dto.recipientName }
            : {}),
          ...(dto.phone !== undefined
            ? { phone: normalizeBdPhone(dto.phone) }
            : {}),
          ...(dto.altPhone !== undefined
            ? { altPhone: dto.altPhone ? normalizeBdPhone(dto.altPhone) : null }
            : {}),
          ...(dto.division !== undefined ? { division: dto.division } : {}),
          ...(dto.district !== undefined ? { district: dto.district } : {}),
          ...(dto.upazila !== undefined ? { upazila: dto.upazila } : {}),
          ...(dto.postalCode !== undefined
            ? { postalCode: dto.postalCode ?? null }
            : {}),
          ...(dto.fullAddress !== undefined
            ? { fullAddress: dto.fullAddress }
            : {}),
          ...(dto.deliveryArea !== undefined
            ? { deliveryArea: dto.deliveryArea }
            : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        },
      });
    });
  }

  async setDefault(userId: string, addressId: string) {
    await this.findOneForUser(userId, addressId);

    return this.prisma.$transaction(async (tx) => {
      await tx.address.updateMany({
        where: { userId, deletedAt: null },
        data: { isDefault: false },
      });
      return tx.address.update({
        where: { id: addressId },
        data: { isDefault: true },
      });
    });
  }

  async remove(userId: string, addressId: string) {
    const existing = await this.findOneForUser(userId, addressId);

    await this.prisma.$transaction(async (tx) => {
      await tx.address.update({
        where: { id: existing.id },
        data: { deletedAt: new Date(), isDefault: false },
      });

      if (existing.isDefault) {
        const nextAddress = await tx.address.findFirst({
          where: { userId, deletedAt: null },
          orderBy: { createdAt: 'desc' },
        });
        if (nextAddress) {
          await tx.address.update({
            where: { id: nextAddress.id },
            data: { isDefault: true },
          });
        }
      }
    });

    return { deleted: true };
  }
}
