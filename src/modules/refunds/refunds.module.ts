import { Module } from '@nestjs/common';
import {
  AdminRefundsController,
  RefundsController,
} from './refunds.controller.js';
import { RefundsService } from './refunds.service.js';

@Module({
  controllers: [RefundsController, AdminRefundsController],
  providers: [RefundsService],
  exports: [RefundsService],
})
export class RefundsModule {}
