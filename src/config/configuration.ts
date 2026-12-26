export const configuration = () => ({
  app: {
    env: process.env.NODE_ENV ?? 'development',
    port: Number(process.env.PORT ?? 5000),
    name: process.env.APP_NAME ?? 'WAFAA Wear API',
    apiPrefix: process.env.API_PREFIX ?? 'api',
    frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:3000',
    backendUrl: process.env.BACKEND_URL ?? 'http://localhost:5000',
    swaggerEnabled: process.env.SWAGGER_ENABLED !== 'false',
  },
  betterAuth: {
    secret:
      process.env.BETTER_AUTH_SECRET ?? process.env.JWT_ACCESS_SECRET ?? '',
    url:
      process.env.BETTER_AUTH_URL ??
      process.env.FRONTEND_URL ??
      'http://localhost:3000',
    trustedOrigins: (
      process.env.TRUSTED_ORIGINS ??
      `${process.env.FRONTEND_URL ?? 'http://localhost:3000'},http://localhost:3000,http://127.0.0.1:3000`
    )
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    requireAdmin2fa: process.env.REQUIRE_ADMIN_2FA === 'true',
    requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === 'true',
  },
  oauth: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    },
    facebook: {
      clientId: process.env.FACEBOOK_CLIENT_ID ?? '',
      clientSecret: process.env.FACEBOOK_CLIENT_SECRET ?? '',
    },
  },
  database: {
    url: process.env.DATABASE_URL ?? '',
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET ?? '',
    refreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  },
  security: {
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    cookieSameSite: (process.env.COOKIE_SAME_SITE ?? 'lax') as
      'lax' | 'strict' | 'none',
    csrfCookieName: process.env.CSRF_COOKIE_NAME ?? 'tcc_csrf_token',
    throttleTtlMs: Number(process.env.THROTTLE_TTL_MS ?? 60000),
    throttleLimit: Number(process.env.THROTTLE_LIMIT ?? 100),
    loginMaxAttempts: Number(process.env.LOGIN_MAX_ATTEMPTS ?? 5),
    loginLockoutMinutes: Number(process.env.LOGIN_LOCKOUT_MINUTES ?? 15),
  },
  smtp: {
    host: process.env.SMTP_HOST ?? '',
    port: Number(process.env.SMTP_PORT ?? 587),
    user: process.env.SMTP_USER ?? '',
    password: process.env.SMTP_PASSWORD ?? '',
    resendApiKey: process.env.RESEND_API_KEY ?? '',
    brevoApiKey: process.env.BREVO_API_KEY ?? '',
    webhookUrl: process.env.MAIL_WEBHOOK_URL ?? '',
    webhookSecret: process.env.MAIL_WEBHOOK_SECRET ?? '',
    from:
      process.env.EMAIL_FROM ??
      process.env.SMTP_FROM ??
      'noreply@wafaawear.com',
  },
  storage: {
    provider: process.env.STORAGE_PROVIDER ?? 'local',
    localDir: process.env.STORAGE_LOCAL_DIR ?? 'uploads',
    bucket: process.env.STORAGE_BUCKET ?? '',
    region: process.env.STORAGE_REGION ?? '',
    endpoint: process.env.STORAGE_ENDPOINT ?? '',
    accessKey: process.env.STORAGE_ACCESS_KEY ?? '',
    secretKey: process.env.STORAGE_SECRET_KEY ?? '',
    maxFileSizeBytes: Number(process.env.MAX_FILE_SIZE_BYTES ?? 5242880),
  },
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME ?? '',
    apiKey: process.env.CLOUDINARY_API_KEY ?? '',
    apiSecret: process.env.CLOUDINARY_API_SECRET ?? '',
  },
  payments: {
    bkash: {
      baseUrl:
        process.env.BKASH_BASE_URL ??
        'https://tokenized.sandbox.bka.sh/v1.2.0-beta',
      appKey: process.env.BKASH_APP_KEY ?? '',
      appSecret: process.env.BKASH_APP_SECRET ?? '',
      username: process.env.BKASH_USERNAME ?? '',
      password: process.env.BKASH_PASSWORD ?? '',
    },
    nagad: {
      baseUrl: process.env.NAGAD_BASE_URL ?? '',
      merchantId: process.env.NAGAD_MERCHANT_ID ?? '',
      merchantNumber: process.env.NAGAD_MERCHANT_NUMBER ?? '',
      publicKey: process.env.NAGAD_PUBLIC_KEY ?? '',
      privateKey: process.env.NAGAD_PRIVATE_KEY ?? '',
    },
    rocket: {
      baseUrl: process.env.ROCKET_BASE_URL ?? '',
      merchantId: process.env.ROCKET_MERCHANT_ID ?? '',
      apiKey: process.env.ROCKET_API_KEY ?? '',
    },
  },
});

export type AppConfiguration = ReturnType<typeof configuration>;
