import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Pool } from 'pg';

const isDryRun = process.argv.includes('--dry-run');

function hasCloudinaryCredentials(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME?.trim() &&
      process.env.CLOUDINARY_API_KEY?.trim() &&
      process.env.CLOUDINARY_API_SECRET?.trim(),
  );
}

function resolveLocalImagePath(imageUrl: string): string | null {
  const cleanUrl = imageUrl.split('?')[0];
  let relativePath = cleanUrl;

  if (cleanUrl.startsWith('http://') || cleanUrl.startsWith('https://')) {
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
        return null;
      }
      relativePath = parsed.pathname;
    } catch {
      return null;
    }
  }

  const trimmed = relativePath.replace(/^\/+/, '');
  if (!trimmed) return null;

  const backendRoot = process.cwd();
  const candidates = [
    path.resolve(backendRoot, trimmed),
    path.resolve(backendRoot, 'uploads', trimmed.replace(/^uploads\/?/, '')),
    path.resolve(backendRoot, '..', 'frontend', 'public', trimmed),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function uploadBufferToCloudinary(
  buffer: Buffer,
  publicId: string,
): Promise<UploadApiResponse> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'treasure/products',
        public_id: publicId,
        overwrite: false,
        unique_filename: false,
        resource_type: 'image',
        transformation: [{ quality: 'auto', fetch_format: 'auto' }],
      },
      (error, result) => {
        if (error || !result) {
          reject(error ?? new Error('Empty Cloudinary response.'));
          return;
        }
        resolve(result);
      },
    );
    stream.end(buffer);
  });
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required.');
  }

  const configured = hasCloudinaryCredentials();
  if (!configured && !isDryRun) {
    console.error(
      'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are missing in .env. Skipping live migration safely.',
    );
    process.exitCode = 1;
    return;
  }

  if (configured) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME?.trim(),
      api_key: process.env.CLOUDINARY_API_KEY?.trim(),
      api_secret: process.env.CLOUDINARY_API_SECRET?.trim(),
      secure: true,
    });
  }

  const pool = new Pool({ connectionString });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  let scanned = 0;
  let migrated = 0;
  let skipped = 0;
  let failed = 0;

  try {
    const pendingImages = await prisma.productImage.findMany({
      where: { publicId: null },
      include: {
        product: { select: { id: true, name: true, slug: true, deletedAt: true } },
      },
      orderBy: [{ createdAt: 'asc' }],
    });

    scanned = pendingImages.length;
    console.log(
      `Found ${scanned} product image(s) without Cloudinary publicId${isDryRun ? ' [DRY RUN]' : ''}.`,
    );

    for (const image of pendingImages) {
      if (image.url.includes('res.cloudinary.com')) {
        skipped++;
        continue;
      }

      const localPath = resolveLocalImagePath(image.url);
      if (!localPath) {
        console.log(
          `[SKIP] Image ${image.id} (${image.product.name}): remote or missing local file "${image.url}"`,
        );
        skipped++;
        continue;
      }

      const deterministicPublicId = `migrated-${image.product.slug}-${image.id.slice(0, 8)}`;

      if (isDryRun) {
        console.log(
          `[DRY-RUN] Would migrate "${localPath}" -> treasure/products/${deterministicPublicId}`,
        );
        skipped++;
        continue;
      }

      try {
        const buffer = await readFile(localPath);
        const uploaded = await uploadBufferToCloudinary(
          buffer,
          deterministicPublicId,
        );

        await prisma.productImage.update({
          where: { id: image.id },
          data: {
            url: uploaded.secure_url,
            publicId: uploaded.public_id,
            assetId: uploaded.asset_id ?? null,
            width: uploaded.width ?? null,
            height: uploaded.height ?? null,
            format: uploaded.format ?? null,
            bytes: uploaded.bytes ?? null,
          },
        });

        migrated++;
        console.log(
          `[OK] Migrated image ${image.id} (${image.product.name}) -> ${uploaded.secure_url}`,
        );
      } catch (err) {
        failed++;
        console.error(
          `[ERROR] Failed to migrate image ${image.id} (${image.url}):`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    console.log(
      `Migration summary: scanned=${scanned}, migrated=${migrated}, skipped=${skipped}, failed=${failed}`,
    );
    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
