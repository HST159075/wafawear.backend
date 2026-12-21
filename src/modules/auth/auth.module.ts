import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { AuthController } from './auth.controller.js';
import { SessionAuthGuard } from './guards/session-auth.guard.js';

@Module({
  imports: [OrdersModule],
  controllers: [AuthController],
  providers: [SessionAuthGuard],
  exports: [SessionAuthGuard],
})
export class AuthModule {}
