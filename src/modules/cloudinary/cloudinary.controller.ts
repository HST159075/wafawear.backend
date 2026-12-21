import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UploadedFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CloudinaryService } from './cloudinary.service.js';
import type {
  CloudinaryFolder,
  UploadedMediaFile,
} from './interfaces/cloudinary.interface.js';

@ApiTags('Admin Cloudinary')
@ApiBearerAuth()
@Roles('admin')
@Throttle({ default: { limit: 30, ttl: 60000 } })
@Controller('admin/cloudinary')
export class CloudinaryController {
  constructor(private readonly cloudinaryService: CloudinaryService) {}

  @Get('status')
  @ApiOperation({ summary: 'Check whether Cloudinary server credentials are configured' })
  status() {
    return {
      configured: this.cloudinaryService.isConfigured(),
      maxFileSizeBytes: this.cloudinaryService.getMaxFileSizeBytes(),
    };
  }

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  @ApiOperation({ summary: 'Upload single image to Cloudinary' })
  uploadSingle(
    @UploadedFile() file: UploadedMediaFile,
    @Query('folder') folder: CloudinaryFolder = 'products',
  ) {
    return this.cloudinaryService.uploadImage(file, folder);
  }

  @Post('upload-multiple')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('files', 10, { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  @ApiOperation({ summary: 'Upload multiple images to Cloudinary (up to 10)' })
  uploadMultiple(
    @UploadedFiles() files: UploadedMediaFile[],
    @Query('folder') folder: CloudinaryFolder = 'products',
  ) {
    return this.cloudinaryService.uploadMultipleImages(files, folder);
  }

  @Put('replace')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }),
  )
  @ApiOperation({ summary: 'Upload replacement image and remove old Cloudinary asset' })
  replace(
    @UploadedFile() file: UploadedMediaFile,
    @Body('oldPublicId') oldPublicId?: string,
    @Query('folder') folder: CloudinaryFolder = 'products',
  ) {
    return this.cloudinaryService.replaceImage(file, oldPublicId, folder);
  }

  @Get('metadata/*publicId')
  @ApiOperation({ summary: 'Retrieve Cloudinary asset metadata by public ID' })
  metadata(@Param('publicId') publicId: string) {
    return this.cloudinaryService.getImageMetadata(publicId);
  }

  @Delete('*publicId')
  @ApiOperation({ summary: 'Delete Cloudinary asset by public ID with retry' })
  remove(@Param('publicId') publicId: string) {
    return this.cloudinaryService.deleteImage(publicId);
  }
}
