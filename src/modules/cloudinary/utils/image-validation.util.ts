import { extname } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import type {
  CloudinaryFolder,
  UploadedMediaFile,
} from '../interfaces/cloudinary.interface.js';

export const ALLOWED_IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
]);

export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
]);

export const CLOUDINARY_FOLDER_MAP: Record<CloudinaryFolder, string> = {
  products: 'treasure/products',
  categories: 'treasure/categories',
  collections: 'treasure/collections',
  banners: 'treasure/banners',
  profiles: 'treasure/profiles',
  reviews: 'treasure/reviews',
};

export function detectImageSignature(
  buffer: Buffer,
): { mime: string; ext: string; format: string } | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg', format: 'jpg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: '.png', format: 'png' };
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp', format: 'webp' };
  }

  // AVIF (ISO Base Media File Format: ....ftypavif or ....ftypavis)
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return { mime: 'image/avif', ext: '.avif', format: 'avif' };
    }
  }

  return null;
}

export function validateImageFile(
  file: UploadedMediaFile | undefined,
  maxBytes: number,
): { mime: string; ext: string; format: string } {
  if (!file || !file.buffer) {
    throw new BadRequestException('Image file is required.');
  }

  if (file.size <= 0) {
    throw new BadRequestException('Uploaded file is empty.');
  }

  if (file.size > maxBytes) {
    throw new BadRequestException(
      `File exceeds maximum allowed size (${Math.round(maxBytes / 1024 / 1024)} MB).`,
    );
  }

  const originalExt = extname(file.originalname).toLowerCase();
  if (!ALLOWED_IMAGE_EXTENSIONS.has(originalExt)) {
    throw new BadRequestException(
      'Unsupported image extension. Allowed: jpg, jpeg, png, webp, avif.',
    );
  }

  if (file.mimetype && !ALLOWED_IMAGE_MIMES.has(file.mimetype.toLowerCase())) {
    throw new BadRequestException(
      'Unsupported MIME type. Allowed: image/jpeg, image/png, image/webp, image/avif.',
    );
  }

  const detected = detectImageSignature(file.buffer);
  if (!detected) {
    throw new BadRequestException(
      'Invalid or corrupted image content (magic-byte verification failed).',
    );
  }

  return detected;
}

export function resolveCloudinaryFolder(folder?: string): string {
  const key = (folder ?? 'products').toLowerCase() as CloudinaryFolder;
  return CLOUDINARY_FOLDER_MAP[key] ?? CLOUDINARY_FOLDER_MAP.products;
}
