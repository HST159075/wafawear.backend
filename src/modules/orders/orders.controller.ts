import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import {
  CancelOrderDto,
  QueryOrdersDto,
  TrackGuestOrderDto,
  UpdateOrderStatusDto,
} from './dto/orders.dto.js';
import { OrdersService } from './orders.service.js';

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('track')
  @ApiOperation({
    summary:
      'Publicly track an order using order number plus phone verification or secure tracking token',
  })
  trackPublic(@Body() dto: TrackGuestOrderDto) {
    return this.ordersService.trackGuestOrder(dto);
  }

  @Get()
  @ApiOperation({ summary: 'List own order history (customer-scoped)' })
  findMyOrders(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: QueryOrdersDto,
  ) {
    return this.ordersService.findMyOrders(user.id, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get details of a single own order' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.ordersService.findMyOrderById(user.id, id);
  }

  @Get(':id/tracking')
  @ApiOperation({ summary: 'Get tracking timeline for own order' })
  tracking(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.ordersService.getMyOrderTracking(user.id, id);
  }

  @HttpCode(HttpStatus.OK)
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel own PENDING or CONFIRMED order and restore stock' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: CancelOrderDto,
  ) {
    return this.ordersService.cancelMyOrder(user, id, dto.reason);
  }
}

@ApiTags('Admin Orders')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  @ApiOperation({ summary: 'List all orders with search, filters, and pagination' })
  findAll(@Query() query: QueryOrdersDto) {
    return this.ordersService.adminFindAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get full order details and invoice data (admin)' })
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.ordersService.adminFindOne(id);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update order status with transition validation' })
  updateStatus(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.ordersService.adminUpdateStatus(admin, id, dto);
  }
}
