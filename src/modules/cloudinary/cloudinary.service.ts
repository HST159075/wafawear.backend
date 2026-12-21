import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { UploadApiResponse, v2 as CloudinaryV2 } from 'cloudinary';
import { getCloudinaryConfig } from './cloudinary.config.js';
import { CLOUDINARY_CLIENT } from './cloudinary.provider.js';
import type {
  CloudinaryFolder,
  CloudinaryImageMetadata,
  CloudinaryUploadResult,
  UploadedMediaFile,
} from './interfaces/cloudinary.interface.js';
import {
  resolveCloudinaryFolder,
  validateImageFile,
} from './utils/image-validation.util.js';

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);

  constructor(
    @Inject(CLOUDINARY_CLIENT)
    private readonly cloudinary: typeof CloudinaryV2,
    private readonly configService: ConfigService,
  ) {}

  isConfigured(): boolean {
    return getCloudinaryConfig(this.configService).isConfigured;
  }

  getMaxFileSizeBytes(): number {
    return getCloudinaryConfig(this.configService).maxFileSizeBytes;
  }

  async uploadImage(
    file: UploadedMediaFile | undefined,
    folder: CloudinaryFolder = 'products',
  ): Promise<CloudinaryUploadResult> {
    const cfg = getCloudinaryConfig(this.configService);
    validateImageFile(file, cfg.maxFileSizeBytes);

    if (!cfg.isConfigured) {
      throw new ServiceUnavailableException(
        'Cloudinary credentials are not configured on the backend server (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).',
      );
    }

    const targetFolder = resolveCloudinaryFolder(folder);
    const uniqueId = randomUUID();

    try {
      const result = await new Promise<UploadApiResponse>((resolve, reject) => {
        const stream = this.cloudinary.uploader.upload_stream(
          {
            folder: targetFolder,
            public_id: uniqueId,
            resource_type: 'image',
            overwrite: false,
            unique_filename: true,
            transformation: [{ quality: 'auto', fetch_format: 'auto' }],
          },
          (err, res) => {
            if (err || !res) {
              reject(err ?? new Error('Cloudinary returned an empty response.'));
              return;
            }
            resolve(res);
          },
        );
        stream.end(file!.buffer);
      });

      return {
        url: result.secure_url,
        publicId: result.public_id,
        assetId: result.asset_id ?? '',
        width: result.width,
        height: result.height,
        format: result.format,
        bytes: result.bytes,
        folder: targetFolder,
        storage: 'cloudinary',
      };
    } catch (error) {
      this.logger.error(
        `Cloudinary upload failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw new InternalServerErrorException(
        'Failed to upload image to Cloudinary.',
      );
    }
  }

  async uploadMultipleImages(
    files: UploadedMediaFile[],
    folder: CloudinaryFolder = 'products',
  ): Promise<CloudinaryUploadResult[]> {
    if (!files || files.length === 0) {
      throw new BadRequestException('At least one image file is required.');
    }

    const uploaded: CloudinaryUploadResult[] = [];
    try {
      for (const file of files) {
        const res = await this.uploadImage(file, folder);
        uploaded.push(res);
      }
      return uploaded;
    } catch (error) {
      // Roll back already uploaded assets so no orphaned files remain on partial batch failure
      if (uploaded.length > 0) {
        await this.deleteAssetsBestEffort(uploaded.map((u) => u.publicId));
      }
      throw error;
    }
  }

  async replaceImage(
    file: UploadedMediaFile | undefined,
    oldPublicId?: string,
    folder: CloudinaryFolder = 'products',
  ): Promise<CloudinaryUploadResult> {
    const uploaded = await this.uploadImage(file, folder);
    if (oldPublicId && oldPublicId !== uploaded.publicId) {
      await this.deleteAssetsBestEffort([oldPublicId]);
    }
    return uploaded;
  }

  async deleteImage(publicId: string, maxRetries = 3): Promise<{ deleted: boolean }> {
    if (!publicId || !publicId.trim()) {
      throw new BadRequestException('publicId is required.');
    }

    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Cloudinary credentials are not configured.',
      );
    }

    let lastError: unknown;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const res = (await this.cloudinary.uploader.destroy(publicId, {
          resource_type: 'image',
          invalidate: true,
        })) as { result?: string };
        if (res.result === 'ok' || res.result === 'not found') {
          return { deleted: true };
        }
        lastError = new Error(`Unexpected Cloudinary destroy result: ${res.result}`);
      } catch (err) {
        lastError = err;
      }

      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 250 * attempt));
      }
    }

    this.logger.error(
      `Failed to delete Cloudinary asset "${publicId}" after ${maxRetries} retries: ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`,
    );
    throw new InternalServerErrorException(
      `Failed to delete Cloudinary asset "${publicId}".`,
    );
  }

  async deleteAssetsBestEffort(publicIds: string[]): Promise<void> {
    if (!this.isConfigured()) return;
    const uniqueIds = [...new Set(publicIds.filter(Boolean))];
    for (const publicId of uniqueIds) {
      try {
        await this.deleteImage(publicId, 3);
      } catch (err) {
        this.logger.warn(
          `Best-effort Cloudinary cleanup failed for "${publicId}": ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }

  async getImageMetadata(publicId: string): Promise<CloudinaryImageMetadata> {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException(
        'Cloudinary credentials are not configured.',
      );
    }

    try {
      const resource = (await this.cloudinary.api.resource(publicId, {
        resource_type: 'image',
      })) as {
        public_id: string;
        asset_id?: string;
        secure_url: string;
        width?: number;
        height?: number;
        format?: string;
        bytes?: number;
        created_at?: string;
      };

      return {
        publicId: resource.public_id,
        assetId: resource.asset_id,
        url: resource.secure_url,
        width: resource.width,
        height: resource.height,
        format: resource.format,
        bytes: resource.bytes,
        createdAt: resource.created_at,
      };
    } catch {
      throw new NotFoundException(`Cloudinary image "${publicId}" not found.`);
    }
  }

  buildOptimizedUrl(
    publicId: string,
    options?: { width?: number; height?: number; crop?: 'fill' | 'limit' | 'thumb' },
  ): string {
    return this.cloudinary.url(publicId, {
      secure: true,
      fetch_format: 'auto',
      quality: 'auto',
      ...(options?.width ? { width: options.width } : {}),
      ...(options?.height ? { height: options.height } : {}),
      ...(options?.crop ? { crop: options.crop } : {}),
    });
  }
}
