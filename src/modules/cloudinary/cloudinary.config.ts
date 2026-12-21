import type { ConfigService } from '@nestjs/config';

export interface CloudinaryEnvConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  maxFileSizeBytes: number;
  isConfigured: boolean;
}

export function getCloudinaryConfig(
  configService: ConfigService,
): CloudinaryEnvConfig {
  const cloudName = configService.get<string>('cloudinary.cloudName') ?? '';
  const apiKey = configService.get<string>('cloudinary.apiKey') ?? '';
  const apiSecret = configService.get<string>('cloudinary.apiSecret') ?? '';
  const maxFileSizeBytes =
    configService.get<number>('storage.maxFileSizeBytes') ?? 5_242_880;

  return {
    cloudName: cloudName.trim(),
    apiKey: apiKey.trim(),
    apiSecret: apiSecret.trim(),
    maxFileSizeBytes,
    isConfigured: Boolean(
      cloudName.trim() && apiKey.trim() && apiSecret.trim(),
    ),
  };
}
