import { Module } from '@nestjs/common';
import {
  AdminCollectionsController,
  CollectionsController,
} from './collections.controller.js';
import { CollectionsService } from './collections.service.js';

@Module({
  controllers: [CollectionsController, AdminCollectionsController],
  providers: [CollectionsService],
  exports: [CollectionsService],
})
export class CollectionsModule {}
