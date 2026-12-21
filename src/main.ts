import { Logger, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { toNodeHandler } from 'better-auth/node';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { SanitizeInputPipe } from './common/pipes/sanitize-input.pipe.js';
import { BetterAuthService } from './modules/better-auth/better-auth.service.js';

async function bootstrap() {
  // Disable built-in body parser so Better Auth receives intact raw request streams on /api/auth/*
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
  });
  const configService = app.get(ConfigService);
  const betterAuthService = app.get(BetterAuthService);

  const port = configService.get<number>('app.port') ?? 5000;
  const frontendUrl =
    configService.get<string>('app.frontendUrl') ?? 'http://localhost:3000';
  const swaggerEnabled =
    configService.get<boolean>('app.swaggerEnabled') ?? true;

  app.set('trust proxy', 1);
  app.enableShutdownHooks();

  // Security headers
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  const isProd = configService.get<string>('app.env') === 'production';
  const trustedOrigins =
    configService.get<string[]>('betterAuth.trustedOrigins') ?? [frontendUrl];
  const corsOrigins = isProd
    ? [...new Set([frontendUrl, ...trustedOrigins])]
    : [
        ...new Set([
          frontendUrl,
          ...trustedOrigins,
          'http://localhost:3000',
          'http://127.0.0.1:3000',
        ]),
      ];

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'X-Request-Id',
      'X-Guest-Token',
      'Idempotency-Key',
    ],
  });

  // Mount single centralized Better Auth handler before JSON/URL-encoded body parsers
  const authHandler = toNodeHandler(betterAuthService.auth);
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.originalUrl === '/api/auth' || req.originalUrl.startsWith('/api/auth/')) {
      void authHandler(req, res);
      return;
    }
    next();
  });

  app.use(cookieParser());
  app.use(compression());
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.setGlobalPrefix('api');
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: '1',
  });

  app.useGlobalPipes(
    new SanitizeInputPipe(),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('WAFAA Wear API')
      .setDescription(
        'Production REST API for WAFAA Wear E-Commerce Storefront & Admin Dashboard (Better Auth session-backed).',
      )
      .setVersion('1.0')
      .addCookieAuth('better-auth.session_token')
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
  }

  await app.listen(port);
  const logger = new Logger('Bootstrap');
  logger.log(`WAFAA Wear API listening on http://localhost:${port}/api/v1`);
}

await bootstrap();
