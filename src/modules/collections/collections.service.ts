import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ProductStatus, UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { slugify } from '../../common/utils/slug.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import type {
  CreateCollectionDto,
  UpdateCollectionDto,
} from './dto/collections.dto.js';

@Injectable()
export class CollectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  async findAllPublic() {
    const collections = await this.prisma.collection.findMany({
      where: { isActive: true, deletedAt: null },
      include: {
        _count: {
          select: {
            products: {
              where: {
                product: { status: ProductStatus.PUBLISHED, deletedAt: null },
              },
            },
          },
        },
      },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });

    return collections.map((c) => ({
      ...c,
      productCount: c._count.products,
    }));
  }

  async findBySlugPublic(slug: string) {
    const collection = await this.prisma.collection.findFirst({
      where: { slug, isActive: true, deletedAt: null },
      include: {
        products: {
          where: {
            product: { status: ProductStatus.PUBLISHED, deletedAt: null },
          },
          orderBy: { displayOrder: 'asc' },
          include: {
            product: {
              include: {
                category: { select: { id: true, name: true, slug: true } },
                images: { orderBy: { displayOrder: 'asc' } },
                variants: {
                  where: { isActive: true },
                  include: { size: true, color: true, inventory: true },
                },
              },
            },
          },
        },
      },
    });
    if (!collection) {
      throw new NotFoundException('Collection not found.');
    }
    return {
      ...collection,
      items: collection.products.map((pc) => pc.product),
    };
  }

  adminFindAll() {
    return this.prisma.collection.findMany({
      where: { deletedAt: null },
      include: {
        _count: { select: { products: true } },
      },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async adminCreate(admin: AuthenticatedUser, dto: CreateCollectionDto) {
    const slug = slugify(dto.slug ?? dto.name);
    if (!slug) throw new BadRequestException('Invalid collection slug.');

    const existing = await this.prisma.collection.findUnique({ where: { slug } });
    if (existing) {
      throw new ConflictException(`Collection slug "${slug}" already exists.`);
    }

    const created = await this.prisma.collection.create({
      data: {
        name: dto.name,
        slug,
        subtitle: dto.subtitle ?? null,
        description: dto.description ?? null,
        imageUrl: dto.imageUrl ?? null,
        badge: dto.badge ?? null,
        isActive: dto.isActive ?? true,
        displayOrder: dto.displayOrder ?? 0,
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'COLLECTION_CREATED',
      entityType: 'Collection',
      entityId: created.id,
    });

    return created;
  }

  async adminUpdate(
    admin: AuthenticatedUser,
    id: string,
    dto: UpdateCollectionDto,
  ) {
    const existing = await this.prisma.collection.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Collection not found.');

    let nextSlug = existing.slug;
    if (dto.slug !== undefined) {
      nextSlug = slugify(dto.slug);
      if (!nextSlug) throw new BadRequestException('Invalid slug.');
      const collision = await this.prisma.collection.findFirst({
        where: { slug: nextSlug, id: { not: id } },
      });
      if (collision) {
        throw new ConflictException(`Slug "${nextSlug}" is already taken.`);
      }
    }

    const updated = await this.prisma.collection.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.slug !== undefined ? { slug: nextSlug } : {}),
        ...(dto.subtitle !== undefined ? { subtitle: dto.subtitle } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(dto.imageUrl !== undefined ? { imageUrl: dto.imageUrl } : {}),
        ...(dto.badge !== undefined ? { badge: dto.badge } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.displayOrder !== undefined
          ? { displayOrder: dto.displayOrder }
          : {}),
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'COLLECTION_UPDATED',
      entityType: 'Collection',
      entityId: updated.id,
    });

    return updated;
  }

  async adminAssignProducts(
    admin: AuthenticatedUser,
    collectionId: string,
    productIds: string[],
  ) {
    const existing = await this.prisma.collection.findFirst({
      where: { id: collectionId, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Collection not found.');

    const uniqueProductIds = [...new Set(productIds)];
    if (uniqueProductIds.length > 0) {
      const found = await this.prisma.product.count({
        where: { id: { in: uniqueProductIds }, deletedAt: null },
      });
      if (found !== uniqueProductIds.length) {
        throw new BadRequestException('One or more product IDs do not exist.');
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.productCollection.deleteMany({ where: { collectionId } });
      if (uniqueProductIds.length > 0) {
        await tx.productCollection.createMany({
          data: uniqueProductIds.map((productId, index) => ({
            collectionId,
            productId,
            displayOrder: index,
          })),
        });
      }
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'COLLECTION_PRODUCTS_ASSIGNED',
      entityType: 'Collection',
      entityId: collectionId,
      details: { count: uniqueProductIds.length },
    });

    return { collectionId, productCount: uniqueProductIds.length };
  }

  async adminDelete(admin: AuthenticatedUser, id: string) {
    const existing = await this.prisma.collection.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Collection not found.');

    await this.prisma.collection.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'COLLECTION_DELETED',
      entityType: 'Collection',
      entityId: id,
    });

    return { deleted: true };
  }
}
