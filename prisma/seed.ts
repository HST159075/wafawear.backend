import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  DeliveryArea,
  DiscountType,
  Gender,
  InventoryTxType,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  PrismaClient,
  ProductStatus,
  ReviewStatus,
  UserRole,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { Pool } from 'pg';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL must be set to run seed.');
}

if (process.env.NODE_ENV === 'production') {
  throw new Error(
    'Refusing to run development seed script in NODE_ENV=production. Use scripts/provision-admin.js instead.',
  );
}

const pool = new Pool({ connectionString });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

async function main() {
  console.log('Seeding Treasure Cloth Center PostgreSQL database...');

  const devAdminEmail =
    process.env.DEV_ADMIN_EMAIL ?? 'admin@treasureclothcenter.com';
  const devAdminPassword = process.env.DEV_ADMIN_PASSWORD ?? 'Admin@1234';
  const devCustomerPassword =
    process.env.DEV_CUSTOMER_PASSWORD ?? 'Customer@1234';

  const adminHash = await argon2.hash(devAdminPassword);
  const customerHash = await argon2.hash(devCustomerPassword);

  const upsertCredAccount = async (userId: string, passwordHash: string) => {
    await prisma.account.upsert({
      where: {
        providerId_accountId: { providerId: 'credential', accountId: userId },
      },
      update: { password: passwordHash },
      create: {
        accountId: userId,
        providerId: 'credential',
        userId,
        password: passwordHash,
      },
    });
  };

  const adminUser = await prisma.user.upsert({
    where: { email: devAdminEmail },
    update: {},
    create: {
      name: 'Claire Vance',
      email: devAdminEmail,
      phone: '01700000001',
      passwordHash: adminHash,
      role: UserRole.admin,
      isActive: true,
      emailVerified: true,
      avatarUrl: '/images/editorial/womens-collection.jpg',
    },
  });
  await upsertCredAccount(adminUser.id, adminHash);

  const elena = await prisma.user.upsert({
    where: { email: 'elena@example.com' },
    update: {},
    create: {
      name: 'Elena Rostova',
      email: 'elena@example.com',
      phone: '01712345678',
      passwordHash: customerHash,
      role: UserRole.customer,
      isActive: true,
      emailVerified: true,
      avatarUrl: '/images/products/beige-cashmere-trench.jpg',
    },
  });
  await upsertCredAccount(elena.id, customerHash);

  const marcus = await prisma.user.upsert({
    where: { email: 'marcus.vance@studio.co' },
    update: {},
    create: {
      name: 'Marcus Vance',
      email: 'marcus.vance@studio.co',
      phone: '01812345678',
      passwordHash: customerHash,
      role: UserRole.customer,
      isActive: true,
      emailVerified: true,
    },
  });
  await upsertCredAccount(marcus.id, customerHash);

  // Addresses
  const existingAddr = await prisma.address.count({ where: { userId: elena.id } });
  if (existingAddr === 0) {
    await prisma.address.createMany({
      data: [
        {
          userId: elena.id,
          label: 'Home',
          recipientName: 'Elena Rostova',
          phone: '01712345678',
          division: 'Dhaka',
          district: 'Dhaka',
          upazila: 'Banani',
          postalCode: '1213',
          fullAddress: 'House 24, Road 11, Block F, Banani',
          deliveryArea: DeliveryArea.INSIDE_DHAKA,
          isDefault: true,
        },
        {
          userId: marcus.id,
          label: 'Studio',
          recipientName: 'Marcus Vance',
          phone: '01812345678',
          division: 'Chattogram',
          district: 'Chattogram',
          upazila: 'Nasirabad',
          postalCode: '4000',
          fullAddress: '18 CDA Avenue, Nasirabad',
          deliveryArea: DeliveryArea.OUTSIDE_DHAKA,
          isDefault: true,
        },
      ],
    });
  }

  // Sizes & Colors
  const sizeDefs = [
    { name: 'S', code: 'S', displayOrder: 1 },
    { name: 'M', code: 'M', displayOrder: 2 },
    { name: 'L', code: 'L', displayOrder: 3 },
    { name: 'XL', code: 'XL', displayOrder: 4 },
    { name: 'XXL', code: 'XXL', displayOrder: 5 },
  ];
  const sizes: Record<string, string> = {};
  for (const s of sizeDefs) {
    const rec = await prisma.size.upsert({
      where: { code: s.code },
      update: {},
      create: s,
    });
    sizes[s.code] = rec.id;
  }

  const colorDefs = [
    { name: 'Obsidian Black', hexCode: '#000000' },
    { name: 'Sand Beige', hexCode: '#D8C3A5' },
    { name: 'Ivory Cream', hexCode: '#F5F2EB' },
    { name: 'Charcoal', hexCode: '#2F2F2F' },
    { name: 'Midnight Navy', hexCode: '#1B2A4A' },
    { name: 'Optic White', hexCode: '#FFFFFF' },
  ];
  const colors: Record<string, string> = {};
  for (const c of colorDefs) {
    const rec = await prisma.color.upsert({
      where: { name: c.name },
      update: {},
      create: c,
    });
    colors[c.name] = rec.id;
  }

  // Categories
  const categoryDefs = [
    {
      name: 'Outerwear',
      slug: 'outerwear',
      description: 'Double-faced cashmere trenches and virgin wool overcoats.',
      imageUrl: '/images/products/black-wool-overcoat.jpg',
      displayOrder: 1,
    },
    {
      name: 'Tops & Shirts',
      slug: 'tops-shirts',
      description: 'Organic cotton poplin shirts and heavyweight Supima tees.',
      imageUrl: '/images/products/white-poplin-shirt.jpg',
      displayOrder: 2,
    },
    {
      name: 'Trousers',
      slug: 'trousers',
      description: 'Double-pleated wide-leg tailored wool trousers.',
      imageUrl: '/images/products/black-pleated-trousers.jpg',
      displayOrder: 3,
    },
    {
      name: 'Knitwear',
      slug: 'knitwear',
      description: '12-gauge extra-fine merino and cashmere knitwear.',
      imageUrl: '/images/products/ivory-turtleneck.jpg',
      displayOrder: 4,
    },
    {
      name: 'Dresses',
      slug: 'dresses',
      description: 'Minimalist silk-cotton shirtdresses and occasion silhouettes.',
      imageUrl: '/images/products/womens-dress-summer.jpg',
      displayOrder: 5,
    },
    {
      name: 'Tailoring',
      slug: 'tailoring',
      description: 'Unstructured worsted wool blazers and evening suiting.',
      imageUrl: '/images/editorial/mens-collection.jpg',
      displayOrder: 6,
    },
  ];

  const categoryMap: Record<string, string> = {};
  for (const cat of categoryDefs) {
    const rec = await prisma.category.upsert({
      where: { slug: cat.slug },
      update: {},
      create: cat,
    });
    categoryMap[cat.slug] = rec.id;
  }

  // Collections
  const collectionDefs = [
    {
      name: 'Architectural Outerwear',
      slug: 'architectural-outerwear',
      subtitle: 'Autumn / Winter Capsule',
      badge: 'Capsule 01',
      description: 'Sculpted wool coats and cashmere trenches.',
      imageUrl: '/images/products/black-wool-overcoat.jpg',
      displayOrder: 1,
    },
    {
      name: 'Tactile Knitwear',
      slug: 'tactile-knitwear',
      subtitle: 'Merino & Cashmere',
      badge: 'Capsule 02',
      description: 'Weightless warmth in alabaster and sand tones.',
      imageUrl: '/images/products/ivory-turtleneck.jpg',
      displayOrder: 2,
    },
    {
      name: 'Modern Tailoring',
      slug: 'modern-tailoring',
      subtitle: 'Studio & Evening',
      badge: 'Capsule 03',
      description: 'Unstructured blazers and fluid wide-leg trousers.',
      imageUrl: '/images/products/black-pleated-trousers.jpg',
      displayOrder: 3,
    },
  ];
  const collectionMap: Record<string, string> = {};
  for (const col of collectionDefs) {
    const rec = await prisma.collection.upsert({
      where: { slug: col.slug },
      update: {},
      create: col,
    });
    collectionMap[col.slug] = rec.id;
  }

  // Products (BDT realistic pricing matching clothing catalog)
  const productSeedList = [
    {
      sku: 'TCC-01',
      slug: 'tcc-01-atelier-double-breasted-wool-overcoat',
      name: 'Atelier Double-Breasted Wool Overcoat',
      shortDescription: 'Brushed Italian virgin wool overcoat with peak lapels.',
      description:
        'Architectural double-breasted overcoat crafted from brushed Italian virgin wool with horn buttons and cupro lining.',
      categorySlug: 'outerwear',
      collectionSlug: 'architectural-outerwear',
      gender: Gender.WOMEN,
      regularPrice: '12500.00',
      salePrice: '10500.00',
      discountPercent: 16,
      material: '80% Virgin Wool, 20% Polyamide',
      careInstructions: 'Dry clean only.',
      isFeatured: true,
      isNewArrival: true,
      isBestSeller: true,
      image: '/images/products/black-wool-overcoat.jpg',
      colors: ['Obsidian Black', 'Sand Beige'],
      stockPerVariant: 14,
    },
    {
      sku: 'TCC-02',
      slug: 'tcc-02-cashmere-blend-belted-trench-coat',
      name: 'Cashmere-Blend Belted Trench Coat',
      shortDescription: 'Double-faced sand cashmere-wool belted trench.',
      description:
        'Fluid belted trench cut from double-faced cashmere and merino wool in warm sand beige.',
      categorySlug: 'outerwear',
      collectionSlug: 'architectural-outerwear',
      gender: Gender.WOMEN,
      regularPrice: '14200.00',
      salePrice: '11900.00',
      discountPercent: 16,
      material: '70% Merino Wool, 30% Cashmere',
      careInstructions: 'Specialist dry clean only.',
      isFeatured: true,
      isNewArrival: true,
      isBestSeller: true,
      image: '/images/products/beige-cashmere-trench.jpg',
      colors: ['Sand Beige', 'Obsidian Black'],
      stockPerVariant: 9,
    },
    {
      sku: 'TCC-03',
      slug: 'tcc-03-crisp-organic-poplin-studio-shirt',
      name: 'Crisp Organic Poplin Studio Shirt',
      shortDescription: '100% organic cotton poplin oversized shirt.',
      description:
        'Oversized button-down shirt tailored from high-density organic cotton poplin with mother-of-pearl buttons.',
      categorySlug: 'tops-shirts',
      collectionSlug: 'modern-tailoring',
      gender: Gender.UNISEX,
      regularPrice: '3200.00',
      salePrice: null,
      discountPercent: null,
      material: '100% Organic Cotton Poplin',
      careInstructions: 'Machine wash cold gentle cycle.',
      isFeatured: true,
      isNewArrival: true,
      isBestSeller: false,
      image: '/images/products/white-poplin-shirt.jpg',
      colors: ['Optic White', 'Obsidian Black'],
      stockPerVariant: 28,
    },
    {
      sku: 'TCC-04',
      slug: 'tcc-04-fine-knit-merino-turtleneck',
      name: 'Fine-Knit Merino Turtleneck',
      shortDescription: '12-gauge extra-fine merino wool turtleneck.',
      description:
        'Weightless extra-fine merino turtleneck with delicate ribbed cuffs and collar.',
      categorySlug: 'knitwear',
      collectionSlug: 'tactile-knitwear',
      gender: Gender.WOMEN,
      regularPrice: '4500.00',
      salePrice: '3800.00',
      discountPercent: 16,
      material: '100% Extra-Fine Merino Wool',
      careInstructions: 'Hand wash cold. Dry flat.',
      isFeatured: true,
      isNewArrival: true,
      isBestSeller: true,
      image: '/images/products/ivory-turtleneck.jpg',
      colors: ['Ivory Cream', 'Sand Beige'],
      stockPerVariant: 18,
    },
    {
      sku: 'TCC-05',
      slug: 'tcc-05-pleated-wide-leg-tailored-trousers',
      name: 'Pleated Wide-Leg Tailored Trousers',
      shortDescription: 'High-waisted double-pleated virgin wool trousers.',
      description:
        'Fluid virgin wool twill trousers with elongated wide leg and pressed front creases.',
      categorySlug: 'trousers',
      collectionSlug: 'modern-tailoring',
      gender: Gender.UNISEX,
      regularPrice: '5200.00',
      salePrice: null,
      discountPercent: null,
      material: '96% Virgin Wool, 4% Elastane',
      careInstructions: 'Dry clean only.',
      isFeatured: true,
      isNewArrival: true,
      isBestSeller: true,
      image: '/images/products/black-pleated-trousers.jpg',
      colors: ['Obsidian Black', 'Charcoal'],
      stockPerVariant: 22,
    },
    {
      sku: 'TCC-06',
      slug: 'tcc-06-unstructured-single-breasted-wool-blazer',
      name: 'Unstructured Single-Breasted Wool Blazer',
      shortDescription: 'Italian Super 120s worsted wool menswear blazer.',
      description:
        'Modern minimalist menswear blazer with soft natural shoulders and two-button front.',
      categorySlug: 'tailoring',
      collectionSlug: 'modern-tailoring',
      gender: Gender.MEN,
      regularPrice: '9800.00',
      salePrice: '8400.00',
      discountPercent: 14,
      material: '100% Italian Super 120s Worsted Wool',
      careInstructions: 'Dry clean only.',
      isFeatured: true,
      isNewArrival: true,
      isBestSeller: true,
      image: '/images/editorial/mens-collection.jpg',
      colors: ['Obsidian Black', 'Midnight Navy'],
      stockPerVariant: 11,
    },
    {
      sku: 'TCC-07',
      slug: 'tcc-07-full-grain-matte-leather-moto-jacket',
      name: 'Full-Grain Matte Leather Moto Jacket',
      shortDescription: 'Supple full-grain lambskin moto jacket.',
      description:
        'Streamlined boxy lambskin leather jacket with brushed steel asymmetrical hardware.',
      categorySlug: 'outerwear',
      collectionSlug: 'architectural-outerwear',
      gender: Gender.UNISEX,
      regularPrice: '16500.00',
      salePrice: '13900.00',
      discountPercent: 16,
      material: '100% Full-Grain Lambskin Leather',
      careInstructions: 'Leather specialist clean only.',
      isFeatured: true,
      isNewArrival: false,
      isBestSeller: true,
      image: '/images/products/jacket-dark.jpg',
      colors: ['Obsidian Black'],
      stockPerVariant: 6,
    },
    {
      sku: 'TCC-08',
      slug: 'tcc-08-heavyweight-supima-essential-tee',
      name: 'Heavyweight Supima Essential Tee',
      shortDescription: '260gsm combed Supima cotton crewneck tee.',
      description:
        'Structured everyday crewneck t-shirt engineered for a crisp collar line.',
      categorySlug: 'tops-shirts',
      collectionSlug: 'tactile-knitwear',
      gender: Gender.MEN,
      regularPrice: '1650.00',
      salePrice: null,
      discountPercent: null,
      material: '100% Supima Cotton (260gsm)',
      careInstructions: 'Machine wash cold.',
      isFeatured: false,
      isNewArrival: false,
      isBestSeller: true,
      image: '/images/products/tee-essential.jpg',
      colors: ['Optic White', 'Obsidian Black'],
      stockPerVariant: 40,
    },
  ];

  const createdVariants: Array<{
    id: string;
    productId: string;
    productName: string;
    sku: string;
    unitPrice: string;
    imageUrl: string;
  }> = [];

  for (const item of productSeedList) {
    const prod = await prisma.product.upsert({
      where: { sku: item.sku },
      update: {},
      create: {
        name: item.name,
        slug: item.slug,
        sku: item.sku,
        shortDescription: item.shortDescription,
        description: item.description,
        categoryId: categoryMap[item.categorySlug],
        gender: item.gender,
        regularPrice: item.regularPrice,
        salePrice: item.salePrice,
        discountPercent: item.discountPercent,
        material: item.material,
        careInstructions: item.careInstructions,
        isFeatured: item.isFeatured,
        isNewArrival: item.isNewArrival,
        isBestSeller: item.isBestSeller,
        status: ProductStatus.PUBLISHED,
        seoTitle: `${item.name} | Treasure Cloth Center`,
        seoDescription: item.shortDescription,
      },
    });

    const imgCount = await prisma.productImage.count({
      where: { productId: prod.id },
    });
    if (imgCount === 0) {
      await prisma.productImage.create({
        data: {
          productId: prod.id,
          url: item.image,
          altText: item.name,
          displayOrder: 1,
          isPrimary: true,
        },
      });
    }

    await prisma.productCollection.upsert({
      where: {
        productId_collectionId: {
          productId: prod.id,
          collectionId: collectionMap[item.collectionSlug],
        },
      },
      update: {},
      create: {
        productId: prod.id,
        collectionId: collectionMap[item.collectionSlug],
        displayOrder: 1,
      },
    });

    for (const sizeCode of ['S', 'M', 'L', 'XL']) {
      for (const colorName of item.colors) {
        const variantSku = `${item.sku}-${sizeCode}-${colorName
          .slice(0, 3)
          .toUpperCase()}`;
        const variant = await prisma.productVariant.upsert({
          where: { sku: variantSku },
          update: {},
          create: {
            productId: prod.id,
            sizeId: sizes[sizeCode],
            colorId: colors[colorName],
            sku: variantSku,
            price: item.salePrice ?? item.regularPrice,
          },
        });

        const inv = await prisma.inventory.upsert({
          where: { variantId: variant.id },
          update: {},
          create: {
            variantId: variant.id,
            availableQty: item.stockPerVariant,
            reservedQty: 0,
            lowStockThreshold: 10,
          },
        });

        const txCount = await prisma.inventoryTransaction.count({
          where: { inventoryId: inv.id },
        });
        if (txCount === 0) {
          await prisma.inventoryTransaction.create({
            data: {
              inventoryId: inv.id,
              type: InventoryTxType.RESTOCK,
              quantityDelta: item.stockPerVariant,
              note: 'Initial development stock seed',
              createdByUserId: adminUser.id,
            },
          });
        }

        if (sizeCode === 'M' && colorName === item.colors[0]) {
          createdVariants.push({
            id: variant.id,
            productId: prod.id,
            productName: prod.name,
            sku: variantSku,
            unitPrice: item.salePrice ?? item.regularPrice,
            imageUrl: item.image,
          });
        }
      }
    }
  }

  // Shipping Zones & Rates (Inside Dhaka 80 BDT / Outside Dhaka 150 BDT)
  const dhakaZone = await prisma.shippingZone.upsert({
    where: { code: 'INSIDE_DHAKA' },
    update: {},
    create: {
      name: 'Inside Dhaka Metropolitan',
      code: 'INSIDE_DHAKA',
      deliveryArea: DeliveryArea.INSIDE_DHAKA,
      isActive: true,
    },
  });
  const outsideZone = await prisma.shippingZone.upsert({
    where: { code: 'OUTSIDE_DHAKA' },
    update: {},
    create: {
      name: 'Outside Dhaka Nationwide',
      code: 'OUTSIDE_DHAKA',
      deliveryArea: DeliveryArea.OUTSIDE_DHAKA,
      isActive: true,
    },
  });

  if ((await prisma.shippingRate.count()) === 0) {
    await prisma.shippingRate.createMany({
      data: [
        {
          zoneId: dhakaZone.id,
          name: 'Dhaka Express Courier',
          charge: '80.00',
          freeShippingThreshold: '5000.00',
          estimatedDays: '1-2 business days',
        },
        {
          zoneId: outsideZone.id,
          name: 'Nationwide Standard Parcel',
          charge: '150.00',
          freeShippingThreshold: '5000.00',
          estimatedDays: '3-5 business days',
        },
      ],
    });
  }

  // Coupons
  const futureDate = new Date('2027-06-30T23:59:59Z');
  await prisma.coupon.upsert({
    where: { code: 'TREASURE10' },
    update: {},
    create: {
      code: 'TREASURE10',
      discountType: DiscountType.PERCENTAGE,
      discountValue: '10.00',
      minOrderAmount: '1500.00',
      maxDiscountAmount: '2500.00',
      usageLimit: 500,
      perCustomerLimit: 2,
      expiresAt: futureDate,
    },
  });
  await prisma.coupon.upsert({
    where: { code: 'WINTER500' },
    update: {},
    create: {
      code: 'WINTER500',
      discountType: DiscountType.FIXED,
      discountValue: '500.00',
      minOrderAmount: '4000.00',
      usageLimit: 200,
      perCustomerLimit: 1,
      expiresAt: futureDate,
    },
  });

  // Sample Order
  if ((await prisma.order.count()) === 0 && createdVariants.length > 0) {
    const firstVar = createdVariants[0];
    const order = await prisma.order.create({
      data: {
        orderNumber: 'ORD-10001',
        userId: elena.id,
        shippingZoneId: dhakaZone.id,
        subtotal: firstVar.unitPrice,
        productDiscount: '0.00',
        couponDiscount: '0.00',
        deliveryCharge: '80.00',
        grandTotal: (Number(firstVar.unitPrice) + 80).toFixed(2),
        currency: 'BDT',
        orderStatus: OrderStatus.DELIVERED,
        paymentStatus: PaymentStatus.PAID,
        paymentMethod: PaymentMethod.COD,
        items: {
          create: {
            productId: firstVar.productId,
            variantId: firstVar.id,
            productName: firstVar.productName,
            variantSku: firstVar.sku,
            sizeName: 'M',
            colorName: 'Obsidian Black',
            imageUrl: firstVar.imageUrl,
            quantity: 1,
            unitPrice: firstVar.unitPrice,
            originalPrice: firstVar.unitPrice,
            lineTotal: firstVar.unitPrice,
          },
        },
        address: {
          create: {
            fullName: 'Elena Rostova',
            phone: '01712345678',
            email: 'elena@example.com',
            division: 'Dhaka',
            district: 'Dhaka',
            upazila: 'Banani',
            postalCode: '1213',
            fullAddress: 'House 24, Road 11, Block F, Banani',
            deliveryArea: DeliveryArea.INSIDE_DHAKA,
          },
        },
        statusHistory: {
          create: [
            {
              toStatus: OrderStatus.PENDING,
              note: 'Order placed via Cash on Delivery',
              changedByUserId: elena.id,
            },
            {
              fromStatus: OrderStatus.PENDING,
              toStatus: OrderStatus.DELIVERED,
              note: 'Delivered and payment collected',
              changedByUserId: adminUser.id,
            },
          ],
        },
        payments: {
          create: {
            method: PaymentMethod.COD,
            status: PaymentStatus.PAID,
            amount: (Number(firstVar.unitPrice) + 80).toFixed(2),
            currency: 'BDT',
            isSandbox: true,
            verifiedAt: new Date(),
          },
        },
      },
    });

    await prisma.review.create({
      data: {
        productId: firstVar.productId,
        userId: elena.id,
        orderId: order.id,
        rating: 5,
        title: 'Immaculate tailoring and fabric',
        comment:
          'The brushed wool drape and horn buttons feel timeless. Fits true to size.',
        isVerifiedPurchase: true,
        status: ReviewStatus.APPROVED,
      },
    });
  }

  // Website Settings
  await prisma.websiteSettings.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      storeName: 'Treasure Cloth Center',
      tagline: 'Minimalist Luxury Apparel · Crafted to Endure',
      supportEmail: 'tresurepoint@gmail.com',
      supportPhone: '+8801887238025',
      address: 'House 24, Road 11, Banani, Dhaka 1213',
      currency: 'BDT',
      taxRate: '0.00',
      freeShippingThreshold: '5000.00',
      insideDhakaCharge: '80.00',
      outsideDhakaCharge: '150.00',
      socialLinks: {
        instagram: 'https://instagram.com',
        pinterest: 'https://pinterest.com',
        linkedin: 'https://linkedin.com',
      },
      seoDefaults: {
        title: 'Treasure Cloth Center | Minimalist Luxury Apparel',
        description:
          'Architectural wool outerwear, cashmere trenches, and modern wardrobe essentials.',
      },
      aboutContent: {
        headline: 'Dressing with Quiet Certainty.',
        story:
          'Treasure Cloth Center translates fine natural textiles into cohesive ready-to-wear silhouettes.',
      },
      faqContent: [
        {
          q: 'How fast is Inside Dhaka delivery?',
          a: 'Express courier delivery inside Dhaka completes within 1–2 business days.',
        },
      ],
    },
  });

  // Policy Pages
  const policySeeds = [
    {
      key: 'privacy',
      slug: '/privacy-policy',
      title: 'Privacy Policy',
      subtitle: 'How Treasure Cloth Center collects and protects your personal data.',
      sections: [
        {
          heading: '1. Data Collection',
          body: 'We collect only the details needed to fulfill orders and provide client support.',
        },
      ],
    },
    {
      key: 'terms',
      slug: '/terms',
      title: 'Terms & Conditions',
      subtitle: 'Terms governing orders, pricing, and account usage.',
      sections: [
        {
          heading: '1. Orders & Cancellations',
          body: 'Orders may be cancelled while Pending or Confirmed before processing.',
        },
      ],
    },
    {
      key: 'return',
      slug: '/return-policy',
      title: 'Return & Refund Policy',
      subtitle: '30-day unworn garment return and exchange eligibility.',
      sections: [
        {
          heading: '1. Return Eligibility',
          body: 'Items with tags intact may be returned or exchanged within 30 days.',
        },
      ],
    },
    {
      key: 'shipping',
      slug: '/shipping-policy',
      title: 'Shipping & Delivery Policy',
      subtitle: 'Inside Dhaka and nationwide delivery zones and charges.',
      sections: [
        {
          heading: '1. Delivery Zones',
          body: 'Inside Dhaka 80 BDT (1-2 days); Outside Dhaka 150 BDT (3-5 days).',
        },
      ],
    },
    {
      key: 'cookie',
      slug: '/cookie-policy',
      title: 'Cookie Policy',
      subtitle: 'Essential cookies for authentication and shopping bag continuity.',
      sections: [
        {
          heading: '1. HTTP-Only Session Cookies',
          body: 'Authentication sessions are secured with HTTP-only cookies.',
        },
      ],
    },
    {
      key: 'support',
      slug: '/support-policy',
      title: 'Contact & Support Policy',
      subtitle: 'Client concierge hours and escalation channels.',
      sections: [
        {
          heading: '1. Client Services SLA',
          body: 'Support tickets receive responses within one business day.',
        },
      ],
    },
  ];
  for (const p of policySeeds) {
    await prisma.policyPage.upsert({
      where: { key: p.key },
      update: {},
      create: p,
    });
  }

  // Banners
  if ((await prisma.banner.count()) === 0) {
    await prisma.banner.createMany({
      data: [
        {
          title: 'Quiet Luxury, Sculpted for Today.',
          subtitle:
            'Discover architectural wool coats, double-faced cashmere trenches, and refined tailoring.',
          badge: 'Autumn / Winter 2026',
          imageUrl: '/images/editorial/hero-banner.jpg',
          ctaLabel: 'Shop Now',
          ctaHref: '/shop',
          placement: 'hero',
          displayOrder: 1,
        },
        {
          title: 'Up to 25% Off Core Knitwear & Outerwear',
          subtitle: 'Seasonal archive pricing with code TREASURE10.',
          badge: 'Private Seasonal Archive',
          imageUrl: '/images/editorial/promo-banner.jpg',
          ctaLabel: 'Shop Special Offers',
          ctaHref: '/shop?sale=true',
          placement: 'promo',
          displayOrder: 1,
        },
      ],
    });
  }

  // Newsletter
  await prisma.newsletterSubscriber.upsert({
    where: { email: 'elena@example.com' },
    update: {},
    create: { email: 'elena@example.com', isSubscribed: true },
  });

  // Audit Log
  if ((await prisma.auditLog.count()) === 0) {
    await prisma.auditLog.create({
      data: {
        actorUserId: adminUser.id,
        actorEmail: adminUser.email,
        actorRole: UserRole.admin,
        action: 'SEED_DATABASE',
        entityType: 'System',
        details: { environment: process.env.NODE_ENV ?? 'development' },
      },
    });
  }

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
