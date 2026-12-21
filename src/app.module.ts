import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor.js';
import { ResponseTransformInterceptor } from './common/interceptors/response-transform.interceptor.js';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware.js';
import { configuration } from './config/configuration.js';
import { validateEnv } from './config/env.validation.js';
import { AddressesModule } from './modules/addresses/addresses.module.js';
import { AnalyticsModule } from './modules/analytics/analytics.module.js';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { SessionAuthGuard } from './modules/auth/guards/session-auth.guard.js';
import { BannersModule } from './modules/banners/banners.module.js';
import { BetterAuthModule } from './modules/better-auth/better-auth.module.js';
import { CartModule } from './modules/cart/cart.module.js';
import { CategoriesModule } from './modules/categories/categories.module.js';
import { CheckoutModule } from './modules/checkout/checkout.module.js';
import { CloudinaryModule } from './modules/cloudinary/cloudinary.module.js';
import { CollectionsModule } from './modules/collections/collections.module.js';
import { ContentModule } from './modules/content/content.module.js';
import { CouponsModule } from './modules/coupons/coupons.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { NewsletterModule } from './modules/newsletter/newsletter.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { ProductsModule } from './modules/products/products.module.js';
import { RefundsModule } from './modules/refunds/refunds.module.js';
import { ReturnsModule } from './modules/returns/returns.module.js';
import { ReviewsModule } from './modules/reviews/reviews.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { ShippingModule } from './modules/shipping/shipping.module.js';
import { SupportModule } from './modules/support/support.module.js';
import { UploadsModule } from './modules/uploads/uploads.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { WishlistModule } from './modules/wishlist/wishlist.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validate: validateEnv,
      envFilePath: ['.env', '.env.local'],
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => [
        {
          ttl: config.get<number>('security.throttleTtlMs') ?? 60000,
          limit: config.get<number>('security.throttleLimit') ?? 100,
        },
      ],
    }),
    PrismaModule,
    AuditLogsModule,
    NotificationsModule,
    BetterAuthModule,
    AuthModule,
    UsersModule,
    AddressesModule,
    CategoriesModule,
    CollectionsModule,
    InventoryModule,
    ProductsModule,
    CouponsModule,
    ShippingModule,
    CartModule,
    WishlistModule,
    OrdersModule,
    CheckoutModule,
    PaymentsModule,
    ReviewsModule,
    ReturnsModule,
    RefundsModule,
    SupportModule,
    NewsletterModule,
    DashboardModule,
    AnalyticsModule,
    UploadsModule,
    CloudinaryModule,
    BannersModule,
    ContentModule,
    SettingsModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: SessionAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseTransformInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware).forRoutes('{*path}');
  }
}
