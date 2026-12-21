import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module.js';
import {
  AdminReturnsController,
  ReturnsController,
} from './returns.controller.js';
import { ReturnsService } from './returns.service.js';

@Module({
  imports: [InventoryModule],
  controllers: [ReturnsController, AdminReturnsController],
  providers: [ReturnsService],
  exports: [ReturnsService],
})
export class ReturnsModule {}
