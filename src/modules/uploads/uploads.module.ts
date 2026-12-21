import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import {
  BadRequestException,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';
import type {
  CloudinaryFolder,
  UploadedMediaFile,
} from '../cloudinary/interfaces/cloudinary.interface.js';
import {
  resolveCloudinaryFolder,
  validateImageFile,
} from '../cloudinary/utils/image-validation.util.js';

const SAFE_FILENAME_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|avif)$/;

@Injectable()
export class UploadsService {
  private readonly localDir: string;
  private readonly maxBytes: number;

  constructor(
    private readonly configService: ConfigService,
    private readonly auditLogs: AuditLogsService,
    private readonly cloudinaryService: CloudinaryService,
  ) {
    const dir = this.configService.get<string>('storage.localDir') ?? 'uploads';
    this.localDir = resolve(process.cwd(), dir);
    if (!existsSync(this.localDir)) {
      mkdirSync(this.localDir, { recursive: true });
    }
    this.maxBytes =
      this.configService.get<number>('storage.maxFileSizeBytes') ?? 5_242_880;
  }

  async saveImage(
    admin: AuthenticatedUser,
    file?: UploadedMediaFile,
    folder: CloudinaryFolder = 'products',
  ) {
    if (this.cloudinaryService.isConfigured()) {
      const uploaded = await this.cloudinaryService.uploadImage(file, folder);
      await this.auditLogs.log({
        actorUserId: admin.id,
        actorEmail: admin.email,
        actorRole: UserRole.admin,
        action: 'CLOUDINARY_IMAGE_UPLOADED',
        entityType: 'Upload',
        entityId: uploaded.publicId,
        details: {
          mime: uploaded.format,
          size: uploaded.bytes,
          folder: uploaded.folder,
        },
      });

      return {
        filename: uploaded.publicId,
        mimeType: `image/${uploaded.format}`,
        size: uploaded.bytes,
        url: uploaded.url,
        publicId: uploaded.publicId,
        assetId: uploaded.assetId,
        width: uploaded.width,
        height: uploaded.height,
        format: uploaded.format,
        bytes: uploaded.bytes,
        storage: 'cloudinary' as const,
      };
    }

    // Local disk fallback when Cloudinary credentials are not configured
    const detected = validateImageFile(file, this.maxBytes);
    const filename = `${randomUUID()}${detected.ext}`;
    const targetPath = join(this.localDir, filename);
    await writeFile(targetPath, file!.buffer);

    const url = `/api/v1/uploads/${filename}`;
    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'FILE_UPLOADED',
      entityType: 'Upload',
      entityId: filename,
      details: {
        mime: detected.mime,
        size: file!.size,
        folder: resolveCloudinaryFolder(folder),
      },
    });

    return {
      filename,
      mimeType: detected.mime,
      size: file!.size,
      url,
      publicId: null,
      assetId: null,
      width: null,
      height: null,
      format: detected.format,
      bytes: file!.size,
      storage: 'local' as const,
    };
  }

  async saveMultipleImages(
    admin: AuthenticatedUser,
    files: UploadedMediaFile[],
    folder: CloudinaryFolder = 'products',
  ) {
    if (!files || files.length === 0) {
      throw new BadRequestException('At least one image file is required.');
    }

    const results = [];
    for (const file of files) {
      results.push(await this.saveImage(admin, file, folder));
    }
    return results;
  }

  getFileStream(filename: string): { stream: StreamableFile; mimeType: string } {
    if (!SAFE_FILENAME_REGEX.test(filename)) {
      throw new NotFoundException('File not found.');
    }
    const targetPath = join(this.localDir, filename);
    if (!existsSync(targetPath)) {
      throw new NotFoundException('File not found.');
    }
    const ext = extname(filename).toLowerCase();
    const mimeType =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : ext === '.avif'
            ? 'image/avif'
            : 'image/jpeg';

    return {
      stream: new StreamableFile(createReadStream(targetPath), {
        type: mimeType,
      }),
      mimeType,
    };
  }
}

@ApiTags('Uploads')
@Controller('uploads')
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Public()
  @Get(':filename')
  @ApiOperation({ summary: 'Serve local uploaded media image safely' })
  serve(@Param('filename') filename: string): StreamableFile {
    const { stream } = this.uploadsService.getFileStream(filename);
    return stream;
  }
}

@ApiTags('Admin Uploads')
@ApiBearerAuth()
@Roles('admin')
@Throttle({ default: { limit: 30, ttl: 60000 } })
@Controller('admin/uploads')
export class AdminUploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Post('image')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  @ApiOperation({ summary: 'Upload single image (Cloudinary or local fallback)' })
  uploadImage(
    @CurrentUser() admin: AuthenticatedUser,
    @UploadedFile() file: UploadedMediaFile,
    @Query('folder') folder: CloudinaryFolder = 'products',
  ) {
    return this.uploadsService.saveImage(admin, file, folder);
  }

  @Post('images')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('files', 10, {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  @ApiOperation({ summary: 'Upload multiple images (up to 10)' })
  uploadMultipleImages(
    @CurrentUser() admin: AuthenticatedUser,
    @UploadedFiles() files: UploadedMediaFile[],
    @Query('folder') folder: CloudinaryFolder = 'products',
  ) {
    return this.uploadsService.saveMultipleImages(admin, files, folder);
  }
}

@Module({
  controllers: [UploadsController, AdminUploadsController],
  providers: [UploadsService],
  exports: [UploadsService],
})
export class UploadsModule {}
