import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Gender,
  InventoryTxType,
  Prisma,
  ProductStatus,
  UserRole,
} from '@prisma/client';
import { buildPaginationMeta } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { slugify } from '../../common/utils/slug.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';
import type {
  CreateProductDto,
  ProductVariantInputDto,
  QueryProductsDto,
  UpdateProductDto,
} from './dto/products.dto.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PRODUCT_DETAIL_INCLUDE = {
  category: { select: { id: true, name: true, slug: true } },
  images: { orderBy: { displayOrder: 'asc' as const } },
  collections: {
    include: {
      collection: { select: { id: true, name: true, slug: true } },
    },
  },
  variants: {
    where: { isActive: true },
    include: {
      size: true,
      color: true,
      inventory: {
        select: { availableQty: true, reservedQty: true, lowStockThreshold: true },
      },
    },
    orderBy: { sku: 'asc' as const },
  },
} as const;

type ProductWithDetails = Prisma.ProductGetPayload<{
  include: typeof PRODUCT_DETAIL_INCLUDE;
}>;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
    private readonly cloudinary: CloudinaryService,
  ) {}

  private serializeProduct(product: ProductWithDetails) {
    const regularPrice = Number(product.regularPrice);
    const salePrice =
      product.salePrice !== null ? Number(product.salePrice) : null;
    const effectivePrice =
      salePrice !== null && salePrice < regularPrice ? salePrice : regularPrice;
    const totalStock = product.variants.reduce(
      (sum, v) => sum + (v.inventory?.availableQty ?? 0),
      0,
    );
    const sizeMap = new Map<string, { code: string; name: string; order: number }>();
    const colorMap = new Map<string, { name: string; hexCode: string }>();

    for (const v of product.variants) {
      sizeMap.set(v.size.code, {
        code: v.size.code,
        name: v.size.name,
        order: v.size.displayOrder,
      });
      colorMap.set(v.color.name, {
        name: v.color.name,
        hexCode: v.color.hexCode,
      });
    }

    return {
      ...product,
      regularPrice,
      salePrice,
      effectivePrice,
      averageRating: Number(product.averageRating),
      totalStock,
      inStock: totalStock > 0,
      sizes: [...sizeMap.values()]
        .sort((a, b) => a.order - b.order)
        .map((s) => s.code),
      colors: [...colorMap.values()],
      variants: product.variants.map((v) => ({
        ...v,
        price: v.price !== null ? Number(v.price) : null,
        availableQty: v.inventory?.availableQty ?? 0,
      })),
    };
  }

  private buildWhereClause(
    query: QueryProductsDto,
    includeDrafts = false,
  ): Prisma.ProductWhereInput {
    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      ...(includeDrafts
        ? query.status
          ? { status: query.status }
          : {}
        : { status: ProductStatus.PUBLISHED }),
    };

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { shortDescription: { contains: query.search, mode: 'insensitive' } },
        { sku: { contains: query.search, mode: 'insensitive' } },
        { material: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    if (query.category) {
      if (UUID_REGEX.test(query.category)) {
        where.categoryId = query.category;
      } else {
        where.category = { slug: query.category, deletedAt: null };
      }
    }

    if (query.collection) {
      where.collections = UUID_REGEX.test(query.collection)
        ? { some: { collectionId: query.collection } }
        : { some: { collection: { slug: query.collection, deletedAt: null } } };
    }

    if (query.gender) where.gender = query.gender;
    if (query.featured !== undefined) where.isFeatured = query.featured;
    if (query.newArrival !== undefined) where.isNewArrival = query.newArrival;
    if (query.bestSeller !== undefined) where.isBestSeller = query.bestSeller;
    if (query.sale) {
      where.salePrice = { not: null };
    }

    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      where.regularPrice = {
        ...(query.minPrice !== undefined ? { gte: query.minPrice } : {}),
        ...(query.maxPrice !== undefined ? { lte: query.maxPrice } : {}),
      };
    }

    const variantFilter: Prisma.ProductVariantWhereInput = { isActive: true };
    let hasVariantFilter = false;

    if (query.size) {
      variantFilter.size = { code: { equals: query.size, mode: 'insensitive' } };
      hasVariantFilter = true;
    }
    if (query.color) {
      variantFilter.color = {
        name: { equals: query.color, mode: 'insensitive' },
      };
      hasVariantFilter = true;
    }
    if (query.inStock) {
      variantFilter.inventory = { availableQty: { gt: 0 } };
      hasVariantFilter = true;
    }

    if (hasVariantFilter) {
      where.variants = { some: variantFilter };
    }

    return where;
  }

  private buildOrderBy(
    sort?: QueryProductsDto['sort'],
  ): Prisma.ProductOrderByWithRelationInput[] {
    switch (sort) {
      case 'price-asc':
        return [{ regularPrice: 'asc' }];
      case 'price-desc':
        return [{ regularPrice: 'desc' }];
      case 'rating':
        return [{ averageRating: 'desc' }, { reviewCount: 'desc' }];
      case 'popular':
        return [{ isBestSeller: 'desc' }, { reviewCount: 'desc' }];
      case 'newest':
      default:
        return [{ createdAt: 'desc' }];
    }
  }

  async findAllPublic(query: QueryProductsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 12;
    const skip = (page - 1) * limit;
    const where = this.buildWhereClause(query, false);

    const [products, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: PRODUCT_DETAIL_INCLUDE,
        orderBy: this.buildOrderBy(query.sort),
        skip,
        take: limit,
      }),
      this.prisma.product.count({ where }),
    ]);

    return {
      items: products.map((p) => this.serializeProduct(p)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async findFeatured(limit = 8) {
    const products = await this.prisma.product.findMany({
      where: {
        status: ProductStatus.PUBLISHED,
        isFeatured: true,
        deletedAt: null,
      },
      include: PRODUCT_DETAIL_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 24),
    });
    return products.map((p) => this.serializeProduct(p));
  }

  async findNewArrivals(limit = 8) {
    const products = await this.prisma.product.findMany({
      where: {
        status: ProductStatus.PUBLISHED,
        isNewArrival: true,
        deletedAt: null,
      },
      include: PRODUCT_DETAIL_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 24),
    });
    return products.map((p) => this.serializeProduct(p));
  }

  async findBestSellers(limit = 8) {
    const products = await this.prisma.product.findMany({
      where: {
        status: ProductStatus.PUBLISHED,
        isBestSeller: true,
        deletedAt: null,
      },
      include: PRODUCT_DETAIL_INCLUDE,
      orderBy: [{ reviewCount: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(limit, 24),
    });
    return products.map((p) => this.serializeProduct(p));
  }

  async getFilterMetadata() {
    const [categories, collections, sizes, colors, priceAgg] = await Promise.all([
      this.prisma.category.findMany({
        where: { isActive: true, deletedAt: null },
        select: { id: true, name: true, slug: true },
        orderBy: { displayOrder: 'asc' },
      }),
      this.prisma.collection.findMany({
        where: { isActive: true, deletedAt: null },
        select: { id: true, name: true, slug: true },
        orderBy: { displayOrder: 'asc' },
      }),
      this.prisma.size.findMany({
        select: { id: true, name: true, code: true },
        orderBy: { displayOrder: 'asc' },
      }),
      this.prisma.color.findMany({
        select: { id: true, name: true, hexCode: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.product.aggregate({
        where: { status: ProductStatus.PUBLISHED, deletedAt: null },
        _min: { regularPrice: true },
        _max: { regularPrice: true },
      }),
    ]);

    return {
      categories,
      collections,
      sizes,
      colors,
      priceRange: {
        min: Number(priceAgg._min.regularPrice ?? 0),
        max: Number(priceAgg._max.regularPrice ?? 0),
      },
    };
  }

  async findOnePublic(slugOrId: string) {
    const where: Prisma.ProductWhereInput = UUID_REGEX.test(slugOrId)
      ? { id: slugOrId, status: ProductStatus.PUBLISHED, deletedAt: null }
      : { slug: slugOrId, status: ProductStatus.PUBLISHED, deletedAt: null };

    const product = await this.prisma.product.findFirst({
      where,
      include: PRODUCT_DETAIL_INCLUDE,
    });

    if (!product) {
      throw new NotFoundException('Product not found.');
    }

    return this.serializeProduct(product);
  }

  async findRelated(slugOrId: string, limit = 4) {
    const base = await this.findOnePublic(slugOrId);
    const related = await this.prisma.product.findMany({
      where: {
        id: { not: base.id },
        status: ProductStatus.PUBLISHED,
        deletedAt: null,
        OR: [{ categoryId: base.categoryId }, { gender: base.gender }],
      },
      include: PRODUCT_DETAIL_INCLUDE,
      orderBy: [{ isBestSeller: 'desc' }, { createdAt: 'desc' }],
      take: Math.min(limit, 12),
    });
    return related.map((p) => this.serializeProduct(p));
  }

  async adminFindAll(query: QueryProductsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;
    const where = this.buildWhereClause(query, true);

    const [products, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: PRODUCT_DETAIL_INCLUDE,
        orderBy: this.buildOrderBy(query.sort),
        skip,
        take: limit,
      }),
      this.prisma.product.count({ where }),
    ]);

    return {
      items: products.map((p) => this.serializeProduct(p)),
      meta: buildPaginationMeta(page, limit, total),
    };
  }

  async adminFindOne(id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: PRODUCT_DETAIL_INCLUDE,
    });
    if (!product) {
      throw new NotFoundException('Product not found.');
    }
    return this.serializeProduct(product);
  }

  async adminCreate(admin: AuthenticatedUser, dto: CreateProductDto) {
    let slug = slugify(dto.slug ?? dto.name);
    if (!slug) throw new BadRequestException('Invalid product name or slug.');

    if (dto.salePrice !== undefined && dto.salePrice >= dto.regularPrice) {
      throw new BadRequestException(
        'salePrice must be strictly less than regularPrice.',
      );
    }

    const [existingSlug, existingSku, category] = await Promise.all([
      this.prisma.product.findUnique({ where: { slug }, select: { id: true } }),
      this.prisma.product.findUnique({
        where: { sku: dto.sku },
        select: { id: true },
      }),
      this.prisma.category.findFirst({
        where: { id: dto.categoryId, deletedAt: null },
        select: { id: true },
      }),
    ]);

    if (existingSlug) {
      if (dto.slug) {
        throw new ConflictException(`Product slug "${slug}" already exists.`);
      }
      slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
    }
    if (existingSku) {
      throw new ConflictException(`Product SKU "${dto.sku}" already exists.`);
    }
    if (!category) {
      throw new NotFoundException('Selected category not found.');
    }

    const discountPercent =
      dto.salePrice !== undefined
        ? Math.round(((dto.regularPrice - dto.salePrice) / dto.regularPrice) * 100)
        : null;

    const uploadedPublicIds = dto.images
      .map((img) => img.publicId)
      .filter((pid): pid is string => Boolean(pid));

    let created: ProductWithDetails;
    try {
      created = await this.prisma.$transaction(
        async (tx) => {
          const product = await tx.product.create({
            data: {
              name: dto.name,
              slug,
              sku: dto.sku,
              shortDescription: dto.shortDescription ?? null,
              description: dto.description,
              categoryId: dto.categoryId,
              gender: dto.gender ?? Gender.UNISEX,
              regularPrice: new Prisma.Decimal(dto.regularPrice),
              salePrice:
                dto.salePrice !== undefined
                  ? new Prisma.Decimal(dto.salePrice)
                  : null,
              discountPercent,
              material: dto.material ?? null,
              careInstructions: dto.careInstructions ?? null,
              isFeatured: dto.isFeatured ?? false,
              isNewArrival: dto.isNewArrival ?? false,
              isBestSeller: dto.isBestSeller ?? false,
              status: dto.status ?? ProductStatus.PUBLISHED,
              seoTitle: dto.seoTitle ?? dto.name,
              seoDescription: dto.seoDescription ?? dto.shortDescription ?? null,
            },
          });

          await tx.productImage.createMany({
            data: dto.images.map((img, idx) => ({
              productId: product.id,
              url: img.url,
              publicId: img.publicId ?? null,
              assetId: img.assetId ?? null,
              width: img.width ?? null,
              height: img.height ?? null,
              format: img.format ?? null,
              bytes: img.bytes ?? null,
              altText: img.altText ?? dto.name,
              displayOrder: img.displayOrder ?? idx,
              isPrimary: img.isPrimary ?? idx === 0,
            })),
          });

          if (dto.collectionIds?.length) {
            await tx.productCollection.createMany({
              data: [...new Set(dto.collectionIds)].map((collectionId, idx) => ({
                productId: product.id,
                collectionId,
                displayOrder: idx,
              })),
            });
          }

          await this.upsertVariantsTx(tx, product.id, dto.sku, dto.variants, admin.id);

          return tx.product.findUniqueOrThrow({
            where: { id: product.id },
            include: PRODUCT_DETAIL_INCLUDE,
          });
        },
        { timeout: 25000, maxWait: 10000 },
      );
    } catch (error) {
      if (uploadedPublicIds.length > 0) {
        const unreferenced = await this.filterUnreferencedPublicIds(uploadedPublicIds);
        await this.cloudinary.deleteAssetsBestEffort(unreferenced);
      }
      throw error;
    }

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'PRODUCT_CREATED',
      entityType: 'Product',
      entityId: created.id,
      details: { sku: created.sku, name: created.name },
    });

    return this.serializeProduct(created);
  }

  async adminUpdate(
    admin: AuthenticatedUser,
    id: string,
    dto: UpdateProductDto,
  ) {
    const existing = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
    });
    if (!existing) throw new NotFoundException('Product not found.');

    const nextRegular = dto.regularPrice ?? Number(existing.regularPrice);
    const nextSale =
      dto.salePrice === null
        ? null
        : dto.salePrice !== undefined
          ? dto.salePrice
          : existing.salePrice !== null
            ? Number(existing.salePrice)
            : null;

    if (nextSale !== null && nextSale >= nextRegular) {
      throw new BadRequestException(
        'salePrice must be strictly less than regularPrice.',
      );
    }

    let nextSlug = existing.slug;
    if (dto.slug !== undefined) {
      nextSlug = slugify(dto.slug);
      const collision = await this.prisma.product.findFirst({
        where: { slug: nextSlug, id: { not: id } },
      });
      if (collision) {
        throw new ConflictException(`Slug "${nextSlug}" is already taken.`);
      }
    }

    if (dto.categoryId) {
      const cat = await this.prisma.category.findFirst({
        where: { id: dto.categoryId, deletedAt: null },
      });
      if (!cat) throw new NotFoundException('Selected category not found.');
    }

    const discountPercent =
      nextSale !== null
        ? Math.round(((nextRegular - nextSale) / nextRegular) * 100)
        : null;

    const existingImages = dto.images
      ? await this.prisma.productImage.findMany({
          where: { productId: id, publicId: { not: null } },
          select: { publicId: true },
        })
      : [];
    const oldPublicIds = existingImages
      .map((img) => img.publicId)
      .filter((pid): pid is string => Boolean(pid));
    const incomingPublicIds = (dto.images ?? [])
      .map((img) => img.publicId)
      .filter((pid): pid is string => Boolean(pid));
    const newlyAddedPublicIds = incomingPublicIds.filter(
      (pid) => !oldPublicIds.includes(pid),
    );

    let updated: ProductWithDetails;
    try {
      updated = await this.prisma.$transaction(
        async (tx) => {
          await tx.product.update({
            where: { id },
            data: {
              ...(dto.name !== undefined ? { name: dto.name } : {}),
              ...(dto.slug !== undefined ? { slug: nextSlug } : {}),
              ...(dto.shortDescription !== undefined
                ? { shortDescription: dto.shortDescription }
                : {}),
              ...(dto.description !== undefined
                ? { description: dto.description }
                : {}),
              ...(dto.categoryId !== undefined
                ? { categoryId: dto.categoryId }
                : {}),
              ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
              ...(dto.regularPrice !== undefined
                ? { regularPrice: new Prisma.Decimal(dto.regularPrice) }
                : {}),
              ...(dto.salePrice !== undefined
                ? {
                    salePrice:
                      dto.salePrice !== null
                        ? new Prisma.Decimal(dto.salePrice)
                        : null,
                  }
                : {}),
              discountPercent,
              ...(dto.material !== undefined ? { material: dto.material } : {}),
              ...(dto.careInstructions !== undefined
                ? { careInstructions: dto.careInstructions }
                : {}),
              ...(dto.isFeatured !== undefined
                ? { isFeatured: dto.isFeatured }
                : {}),
              ...(dto.isNewArrival !== undefined
                ? { isNewArrival: dto.isNewArrival }
                : {}),
              ...(dto.isBestSeller !== undefined
                ? { isBestSeller: dto.isBestSeller }
                : {}),
              ...(dto.status !== undefined ? { status: dto.status } : {}),
              ...(dto.seoTitle !== undefined ? { seoTitle: dto.seoTitle } : {}),
              ...(dto.seoDescription !== undefined
                ? { seoDescription: dto.seoDescription }
                : {}),
            },
          });

          if (dto.images) {
            await tx.productImage.deleteMany({ where: { productId: id } });
            if (dto.images.length > 0) {
              await tx.productImage.createMany({
                data: dto.images.map((img, idx) => ({
                  productId: id,
                  url: img.url,
                  publicId: img.publicId ?? null,
                  assetId: img.assetId ?? null,
                  width: img.width ?? null,
                  height: img.height ?? null,
                  format: img.format ?? null,
                  bytes: img.bytes ?? null,
                  altText: img.altText ?? dto.name ?? existing.name,
                  displayOrder: img.displayOrder ?? idx,
                  isPrimary: img.isPrimary ?? idx === 0,
                })),
              });
            }
          }

          if (dto.collectionIds !== undefined) {
            await tx.productCollection.deleteMany({ where: { productId: id } });
            if (dto.collectionIds.length > 0) {
              await tx.productCollection.createMany({
                data: [...new Set(dto.collectionIds)].map(
                  (collectionId, idx) => ({
                    productId: id,
                    collectionId,
                    displayOrder: idx,
                  }),
                ),
              });
            }
          }

          if (dto.variants?.length) {
            await this.upsertVariantsTx(
              tx,
              id,
              existing.sku,
              dto.variants,
              admin.id,
            );
          }

          return tx.product.findUniqueOrThrow({
            where: { id },
            include: PRODUCT_DETAIL_INCLUDE,
          });
        },
        { timeout: 25000, maxWait: 10000 },
      );
    } catch (error) {
      if (newlyAddedPublicIds.length > 0) {
        const unreferenced =
          await this.filterUnreferencedPublicIds(newlyAddedPublicIds);
        await this.cloudinary.deleteAssetsBestEffort(unreferenced);
      }
      throw error;
    }

    if (dto.images && oldPublicIds.length > 0) {
      const removedPublicIds = oldPublicIds.filter(
        (pid) => !incomingPublicIds.includes(pid),
      );
      if (removedPublicIds.length > 0) {
        const unreferenced =
          await this.filterUnreferencedPublicIds(removedPublicIds);
        await this.cloudinary.deleteAssetsBestEffort(unreferenced);
      }
    }

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'PRODUCT_UPDATED',
      entityType: 'Product',
      entityId: id,
    });

    return this.serializeProduct(updated);
  }

  async adminUpdateStatus(
    admin: AuthenticatedUser,
    id: string,
    status: ProductStatus,
  ) {
    const existing = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!existing) throw new NotFoundException('Product not found.');

    const updated = await this.prisma.product.update({
      where: { id },
      data: { status },
      include: PRODUCT_DETAIL_INCLUDE,
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'PRODUCT_STATUS_CHANGED',
      entityType: 'Product',
      entityId: id,
      details: { from: existing.status, to: status },
    });

    return this.serializeProduct(updated);
  }

  async adminDelete(admin: AuthenticatedUser, id: string) {
    const existing = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, sku: true },
    });
    if (!existing) throw new NotFoundException('Product not found.');

    await this.prisma.product.update({
      where: { id },
      data: { deletedAt: new Date(), status: ProductStatus.ARCHIVED },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'PRODUCT_DELETED',
      entityType: 'Product',
      entityId: id,
      details: { sku: existing.sku },
    });

    return { deleted: true };
  }

  private async filterUnreferencedPublicIds(
    publicIds: string[],
  ): Promise<string[]> {
    const unique = [...new Set(publicIds.filter(Boolean))];
    if (unique.length === 0) return [];
    const stillReferenced = await this.prisma.productImage.findMany({
      where: { publicId: { in: unique } },
      select: { publicId: true },
    });
    const referencedSet = new Set(
      stillReferenced
        .map((row) => row.publicId)
        .filter((pid): pid is string => Boolean(pid)),
    );
    return unique.filter((pid) => !referencedSet.has(pid));
  }

  private async upsertVariantsTx(
    tx: Prisma.TransactionClient,
    productId: string,
    productSku: string,
    variants: ProductVariantInputDto[],
    adminUserId: string,
  ) {
    for (const v of variants) {
      const sizeCode = v.sizeCode.trim().toUpperCase();
      const size = await tx.size.upsert({
        where: { code: sizeCode },
        update: {},
        create: { code: sizeCode, name: sizeCode, displayOrder: 99 },
      });

      const colorName = v.colorName.trim();
      const color = await tx.color.upsert({
        where: { name: colorName },
        update: {},
        create: { name: colorName, hexCode: v.colorHex ?? '#111111' },
      });

      const variantSku =
        v.sku ??
        `${productSku}-${sizeCode}-${slugify(colorName).toUpperCase().slice(0, 6)}`;

      const existingVariant = await tx.productVariant.findUnique({
        where: {
          productId_sizeId_colorId: {
            productId,
            sizeId: size.id,
            colorId: color.id,
          },
        },
        include: { inventory: true },
      });

      if (!existingVariant) {
        const createdVariant = await tx.productVariant.create({
          data: {
            productId,
            sizeId: size.id,
            colorId: color.id,
            sku: variantSku,
            price: v.price !== undefined ? new Prisma.Decimal(v.price) : null,
            isActive: true,
          },
        });
        const initialStock = v.stockQty ?? 0;
        const inventory = await tx.inventory.create({
          data: {
            variantId: createdVariant.id,
            availableQty: initialStock,
            lowStockThreshold: v.lowStockThreshold ?? 10,
          },
        });
        if (initialStock > 0) {
          await tx.inventoryTransaction.create({
            data: {
              inventoryId: inventory.id,
              type: InventoryTxType.RESTOCK,
              quantityDelta: initialStock,
              note: 'Initial variant stock',
              createdByUserId: adminUserId,
            },
          });
        }
      } else {
        await tx.productVariant.update({
          where: { id: existingVariant.id },
          data: {
            ...(v.price !== undefined
              ? { price: new Prisma.Decimal(v.price) }
              : {}),
            isActive: true,
          },
        });
        if (v.stockQty !== undefined && existingVariant.inventory) {
          const delta = v.stockQty - existingVariant.inventory.availableQty;
          await tx.inventory.update({
            where: { id: existingVariant.inventory.id },
            data: {
              availableQty: v.stockQty,
              ...(v.lowStockThreshold !== undefined
                ? { lowStockThreshold: v.lowStockThreshold }
                : {}),
            },
          });
          if (delta !== 0) {
            await tx.inventoryTransaction.create({
              data: {
                inventoryId: existingVariant.inventory.id,
                type: InventoryTxType.ADJUSTMENT,
                quantityDelta: delta,
                note: 'Updated via product variant save',
                createdByUserId: adminUserId,
              },
            });
          }
        }
      }
    }
  }
}
