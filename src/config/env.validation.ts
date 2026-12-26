import { plainToInstance } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

enum NodeEnvironment {
  Development = 'development',
  Test = 'test',
  Staging = 'staging',
  Production = 'production',
}

export class EnvironmentVariables {
  @IsEnum(NodeEnvironment)
  @IsOptional()
  NODE_ENV: NodeEnvironment = NodeEnvironment.Development;

  @IsInt()
  @Min(1)
  @IsOptional()
  PORT: number = 5000;

  @IsString()
  @MinLength(10)
  DATABASE_URL!: string;

  @IsString()
  @IsOptional()
  FRONTEND_URL: string = 'http://localhost:3000';

  @IsString()
  @IsOptional()
  BACKEND_URL: string = 'http://localhost:5000';

  @IsString()
  @MinLength(32)
  @IsOptional()
  BETTER_AUTH_SECRET?: string;

  @IsString()
  @IsOptional()
  BETTER_AUTH_URL: string = 'http://localhost:3000';

  @IsString()
  @IsOptional()
  TRUSTED_ORIGINS: string = 'http://localhost:3000';

  @IsString()
  @IsOptional()
  GOOGLE_CLIENT_ID: string = '';

  @IsString()
  @IsOptional()
  GOOGLE_CLIENT_SECRET: string = '';

  @IsString()
  @IsOptional()
  FACEBOOK_CLIENT_ID: string = '';

  @IsString()
  @IsOptional()
  FACEBOOK_CLIENT_SECRET: string = '';

  @IsString()
  @IsOptional()
  EMAIL_FROM: string = '';

  @IsString()
  @IsOptional()
  RESEND_API_KEY: string = '';

  @IsString()
  @IsOptional()
  BREVO_API_KEY: string = '';

  @IsString()
  @IsOptional()
  MAIL_WEBHOOK_URL: string = '';

  @IsString()
  @IsOptional()
  MAIL_WEBHOOK_SECRET: string = '';

  @IsString()
  @MinLength(16)
  @IsOptional()
  JWT_ACCESS_SECRET?: string;

  @IsString()
  @MinLength(16)
  @IsOptional()
  JWT_REFRESH_SECRET?: string;

  @IsString()
  @IsOptional()
  JWT_ACCESS_EXPIRES_IN: string = '15m';

  @IsString()
  @IsOptional()
  JWT_REFRESH_EXPIRES_IN: string = '7d';

  @IsBoolean()
  @IsOptional()
  COOKIE_SECURE: boolean = false;

  @IsString()
  @IsOptional()
  COOKIE_SAME_SITE: string = 'lax';

  @IsInt()
  @Min(1000)
  @IsOptional()
  THROTTLE_TTL_MS: number = 60000;

  @IsInt()
  @Min(5)
  @IsOptional()
  THROTTLE_LIMIT: number = 100;

  @IsInt()
  @Min(3)
  @IsOptional()
  LOGIN_MAX_ATTEMPTS: number = 5;

  @IsInt()
  @Min(1)
  @IsOptional()
  LOGIN_LOCKOUT_MINUTES: number = 15;

  @IsString()
  @IsOptional()
  STORAGE_PROVIDER: string = 'local';

  @IsString()
  @IsOptional()
  STORAGE_LOCAL_DIR: string = 'uploads';

  @IsInt()
  @Min(1024)
  @IsOptional()
  MAX_FILE_SIZE_BYTES: number = 5242880;

  @IsString()
  @IsOptional()
  CLOUDINARY_CLOUD_NAME: string = '';

  @IsString()
  @IsOptional()
  CLOUDINARY_API_KEY: string = '';

  @IsString()
  @IsOptional()
  CLOUDINARY_API_SECRET: string = '';

  @IsBoolean()
  @IsOptional()
  SWAGGER_ENABLED: boolean = true;
}

export function validateEnv(config: Record<string, unknown>) {
  const normalized: Record<string, unknown> = { ...config };

  if (typeof normalized.PORT === 'string') {
    normalized.PORT = Number(normalized.PORT);
  }
  if (typeof normalized.THROTTLE_TTL_MS === 'string') {
    normalized.THROTTLE_TTL_MS = Number(normalized.THROTTLE_TTL_MS);
  }
  if (typeof normalized.THROTTLE_LIMIT === 'string') {
    normalized.THROTTLE_LIMIT = Number(normalized.THROTTLE_LIMIT);
  }
  if (typeof normalized.LOGIN_MAX_ATTEMPTS === 'string') {
    normalized.LOGIN_MAX_ATTEMPTS = Number(normalized.LOGIN_MAX_ATTEMPTS);
  }
  if (typeof normalized.LOGIN_LOCKOUT_MINUTES === 'string') {
    normalized.LOGIN_LOCKOUT_MINUTES = Number(normalized.LOGIN_LOCKOUT_MINUTES);
  }
  if (typeof normalized.MAX_FILE_SIZE_BYTES === 'string') {
    normalized.MAX_FILE_SIZE_BYTES = Number(normalized.MAX_FILE_SIZE_BYTES);
  }
  if (typeof normalized.COOKIE_SECURE === 'string') {
    normalized.COOKIE_SECURE = normalized.COOKIE_SECURE === 'true';
  }
  if (typeof normalized.SWAGGER_ENABLED === 'string') {
    normalized.SWAGGER_ENABLED = normalized.SWAGGER_ENABLED === 'true';
  }

  const validatedConfig = plainToInstance(EnvironmentVariables, normalized, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validatedConfig, {
    skipMissingProperties: false,
  });

  if (errors.length > 0) {
    const details = errors
      .map((err) => Object.values(err.constraints ?? {}).join(', '))
      .join('; ');
    throw new Error(`Environment validation failed: ${details}`);
  }
  return validatedConfig;
}
