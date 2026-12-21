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
import type { CreateCategoryDto, UpdateCategoryDto } from './dto/categories.dto.js';

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  async findAllPublic() {
    const categories = await this.prisma.category.findMany({
      where: { isActive: true, deletedAt: null },
      include: {
        children: {
          where: { isActive: true, deletedAt: null },
          orderBy: { displayOrder: 'asc' },
        },
        _count: {
          select: {
            products: {
              where: { status: ProductStatus.PUBLISHED, deletedAt: null },
            },
          },
        },
      },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });

    return categories.map((cat) => ({
      ...cat,
      productCount: cat._count.products,
    }));
  }

  async findBySlugPublic(slug: string) {
    const category = await this.prisma.category.findFirst({
      where: { slug, isActive: true, deletedAt: null },
      include: {
        parent: {
          select: { id: true, name: true, slug: true },
        },
        children: {
          where: { isActive: true, deletedAt: null },
          orderBy: { displayOrder: 'asc' },
        },
        _count: {
          select: {
            products: {
              where: { status: ProductStatus.PUBLISHED, deletedAt: null },
            },
          },
        },
      },
    });
    if (!category) {
      throw new NotFoundException('Category not found.');
    }
    return {
      ...category,
      productCount: category._count.products,
    };
  }

  adminFindAll() {
    return this.prisma.category.findMany({
      where: { deletedAt: null },
      include: {
        parent: { select: { id: true, name: true, slug: true } },
        _count: {
          select: { products: { where: { deletedAt: null } } },
        },
      },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async adminCreate(admin: AuthenticatedUser, dto: CreateCategoryDto) {
    const slug = slugify(dto.slug ?? dto.name);
    if (!slug) {
      throw new BadRequestException('Invalid category name or slug.');
    }

    const existing = await this.prisma.category.findUnique({ where: { slug } });
    if (existing) {
      throw new ConflictException(`Category slug "${slug}" already exists.`);
    }

    if (dto.parentId) {
      const parent = await this.prisma.category.findFirst({
        where: { id: dto.parentId, deletedAt: null },
      });
      if (!parent) {
        throw new NotFoundException('Parent category not found.');
      }
    }

    const created = await this.prisma.category.create({
      data: {
        name: dto.name,
        slug,
        description: dto.description ?? null,
        imageUrl: dto.imageUrl ?? null,
        parentId: dto.parentId ?? null,
        isActive: dto.isActive ?? true,
        displayOrder: dto.displayOrder ?? 0,
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'CATEGORY_CREATED',
      entityType: 'Category',
      entityId: created.id,
      details: { name: created.name, slug: created.slug },
    });

    return created;
  }

  async adminUpdate(
    admin: AuthenticatedUser,
    id: string,
    dto: UpdateCategoryDto,
  ) {
    const existing = await this.prisma.category.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('Category not found.');
    }

    if (dto.parentId !== undefined && dto.parentId !== null) {
      if (dto.parentId === id) {
        throw new BadRequestException('A category cannot be its own parent.');
      }
      const parent = await this.prisma.category.findFirst({
        where: { id: dto.parentId, deletedAt: null },
      });
      if (!parent) {
        throw new NotFoundException('Parent category not found.');
      }
      if (parent.parentId === id) {
        throw new BadRequestException('Cyclic parent relationship detected.');
      }
    }

    let nextSlug = existing.slug;
    if (dto.slug !== undefined) {
      nextSlug = slugify(dto.slug);
      if (!nextSlug) throw new BadRequestException('Invalid slug.');
      const collision = await this.prisma.category.findFirst({
        where: { slug: nextSlug, id: { not: id } },
      });
      if (collision) {
        throw new ConflictException(`Slug "${nextSlug}" is already taken.`);
      }
    }

    const updated = await this.prisma.category.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.slug !== undefined ? { slug: nextSlug } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(dto.imageUrl !== undefined ? { imageUrl: dto.imageUrl } : {}),
        ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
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
      action: 'CATEGORY_UPDATED',
      entityType: 'Category',
      entityId: updated.id,
    });

    return updated;
  }

  async adminDelete(admin: AuthenticatedUser, id: string) {
    const existing = await this.prisma.category.findFirst({
      where: { id, deletedAt: null },
      include: {
        _count: { select: { products: { where: { deletedAt: null } } } },
      },
    });
    if (!existing) {
      throw new NotFoundException('Category not found.');
    }
    if (existing._count.products > 0) {
      throw new ConflictException(
        'Cannot delete a category that still has active products.',
      );
    }

    await this.prisma.category.update({
      where: { id },
      data: { deletedAt: new Date(), isActive: false },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'CATEGORY_DELETED',
      entityType: 'Category',
      entityId: id,
    });

    return { deleted: true };
  }
}
