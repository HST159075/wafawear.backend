import { Writable } from 'node:stream';
import { jest } from '@jest/globals';
import {
  BadRequestException,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { v2 as CloudinaryV2 } from 'cloudinary';
import { CloudinaryService } from './cloudinary.service.js';
import type { UploadedMediaFile } from './interfaces/cloudinary.interface.js';

function makeConfigService(configured = true, maxSize = 5 * 1024 * 1024) {
  const values: Record<string, string | number | undefined> = {
    'cloudinary.cloudName': configured ? 'demo-cloud' : '',
    'cloudinary.apiKey': configured ? '123456' : '',
    'cloudinary.apiSecret': configured ? 'secret-key' : '',
    'storage.maxFileSizeBytes': maxSize,
  };
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

function createValidJpegFile(name = 'photo.jpg'): UploadedMediaFile {
  const buffer = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  ]);
  return {
    originalname: name,
    mimetype: 'image/jpeg',
    size: buffer.length,
    buffer,
  };
}

function createValidPngFile(name = 'photo.png'): UploadedMediaFile {
  const buffer = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]);
  return {
    originalname: name,
    mimetype: 'image/png',
    size: buffer.length,
    buffer,
  };
}

describe('CloudinaryService', () => {
  it('rejects files with spoofed MIME types that fail magic-byte inspection', async () => {
    const mockCloudinary = { uploader: {} } as unknown as typeof CloudinaryV2;
    const service = new CloudinaryService(mockCloudinary, makeConfigService(true));

    const fakeJpg: UploadedMediaFile = {
      originalname: 'evil.jpg',
      mimetype: 'image/jpeg',
      size: 16,
      buffer: Buffer.from('<script>alert(1)</script>'),
    };

    await expect(service.uploadImage(fakeJpg, 'products')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('rejects files exceeding configured maximum upload size', async () => {
    const mockCloudinary = { uploader: {} } as unknown as typeof CloudinaryV2;
    const service = new CloudinaryService(
      mockCloudinary,
      makeConfigService(true, 4),
    );

    await expect(
      service.uploadImage(createValidJpegFile(), 'products'),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws ServiceUnavailableException when Cloudinary credentials are missing', async () => {
    const mockCloudinary = { uploader: {} } as unknown as typeof CloudinaryV2;
    const service = new CloudinaryService(
      mockCloudinary,
      makeConfigService(false),
    );

    expect(service.isConfigured()).toBe(false);
    await expect(
      service.uploadImage(createValidJpegFile(), 'products'),
    ).rejects.toThrow(ServiceUnavailableException);
    await expect(service.deleteImage('treasure/products/abc')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('uploads a valid image and rolls back uploaded assets on batch failure', async () => {
    let callCount = 0;
    const destroyMock = jest
      .fn<() => Promise<{ result: string }>>()
      .mockResolvedValue({ result: 'ok' });

    const uploadStreamMock = jest.fn(
      (
        _options: Record<string, unknown>,
        cb: (err: Error | null, res?: Record<string, unknown>) => void,
      ) => {
        callCount += 1;
        return new Writable({
          write(_chunk, _enc, done) {
            done();
          },
          final(done) {
            if (callCount === 1) {
              cb(null, {
                secure_url:
                  'https://res.cloudinary.com/demo-cloud/image/upload/v1/treasure/products/img1.jpg',
                public_id: 'treasure/products/img1',
                asset_id: 'asset-1',
                width: 800,
                height: 1000,
                format: 'jpg',
                bytes: 2048,
              });
            } else {
              cb(new Error('Simulated network timeout'));
            }
            done();
          },
        });
      },
    );

    const mockCloudinary = {
      uploader: {
        upload_stream: uploadStreamMock,
        destroy: destroyMock,
      },
    } as unknown as typeof CloudinaryV2;

    const service = new CloudinaryService(mockCloudinary, makeConfigService(true));

    await expect(
      service.uploadMultipleImages(
        [createValidJpegFile(), createValidPngFile()],
        'products',
      ),
    ).rejects.toThrow(InternalServerErrorException);

    expect(destroyMock).toHaveBeenCalledWith('treasure/products/img1', {
      resource_type: 'image',
      invalidate: true,
    });
  });

  it('uploads replacement before deleting the previous Cloudinary asset', async () => {
    const events: string[] = [];
    const uploadStreamMock = jest.fn(
      (
        _options: Record<string, unknown>,
        cb: (err: Error | null, res?: Record<string, unknown>) => void,
      ) =>
        new Writable({
          write(_chunk, _enc, done) {
            done();
          },
          final(done) {
            events.push('upload');
            cb(null, {
              secure_url:
                'https://res.cloudinary.com/demo-cloud/image/upload/v2/treasure/products/new.png',
              public_id: 'treasure/products/new',
              asset_id: 'asset-new',
              width: 1000,
              height: 1200,
              format: 'png',
              bytes: 4096,
            });
            done();
          },
        }),
    );
    const destroyMock = jest.fn(async () => {
      events.push('destroy');
      return { result: 'ok' };
    });

    const mockCloudinary = {
      uploader: {
        upload_stream: uploadStreamMock,
        destroy: destroyMock,
      },
    } as unknown as typeof CloudinaryV2;

    const service = new CloudinaryService(mockCloudinary, makeConfigService(true));
    const result = await service.replaceImage(
      createValidPngFile(),
      'treasure/products/old',
      'products',
    );

    expect(result.publicId).toBe('treasure/products/new');
    expect(events).toEqual(['upload', 'destroy']);
  });

  it('retries failed deletions and succeeds when a retry returns ok', async () => {
    const destroyMock = jest
      .fn<() => Promise<{ result: string }>>()
      .mockRejectedValueOnce(new Error('Temporary 503'))
      .mockResolvedValueOnce({ result: 'ok' });

    const mockCloudinary = {
      uploader: { destroy: destroyMock },
    } as unknown as typeof CloudinaryV2;

    const service = new CloudinaryService(mockCloudinary, makeConfigService(true));
    const res = await service.deleteImage('treasure/products/retry-asset', 2);

    expect(res).toEqual({ deleted: true });
    expect(destroyMock).toHaveBeenCalledTimes(2);
  });
});
