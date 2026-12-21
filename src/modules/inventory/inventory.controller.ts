import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { AdjustInventoryDto, QueryInventoryDto } from './dto/inventory.dto.js';
import { InventoryService } from './inventory.service.js';

@ApiTags('Admin Inventory')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/inventory')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get()
  @ApiOperation({ summary: 'List paginated variant inventory levels' })
  list(@Query() query: QueryInventoryDto) {
    return this.inventoryService.listInventory(query);
  }

  @Get('low-stock')
  @ApiOperation({ summary: 'List low-stock and out-of-stock variants' })
  lowStock() {
    return this.inventoryService.getLowStockAlerts();
  }

  @Get(':variantId/transactions')
  @ApiOperation({ summary: 'Get stock ledger history for a variant' })
  transactions(
    @Param('variantId', new ParseUUIDPipe()) variantId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.inventoryService.getTransactions(variantId, query);
  }

  @Post('adjust')
  @ApiOperation({ summary: 'Restock or adjust variant inventory atomically' })
  adjust(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: AdjustInventoryDto,
  ) {
    return this.inventoryService.adjustStock(admin, dto);
  }
}
