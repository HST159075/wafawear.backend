import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { getCloudinaryConfig } from './cloudinary.config.js';

export const CLOUDINARY_CLIENT = 'CLOUDINARY_CLIENT';

export const CloudinaryProvider = {
  provide: CLOUDINARY_CLIENT,
  inject: [ConfigService],
  useFactory: (configService: ConfigService) => {
    const cfg = getCloudinaryConfig(configService);
    if (cfg.isConfigured) {
      cloudinary.config({
        cloud_name: cfg.cloudName,
        api_key: cfg.apiKey,
        api_secret: cfg.apiSecret,
        secure: true,
      });
    }
    return cloudinary;
  },
};
