import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequireRecentAuth } from '../../common/decorators/recent-auth.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import {
  QueryAdminCustomersDto,
  UpdateCustomerStatusDto,
} from './dto/users.dto.js';
import { UsersService } from './users.service.js';

@ApiTags('Admin Customers')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/customers')
export class AdminCustomersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List paginated customers with order metrics' })
  list(@Query() query: QueryAdminCustomersDto) {
    return this.usersService.adminListCustomers(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get customer details, addresses, and recent orders' })
  detail(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.usersService.adminGetCustomer(id);
  }

  @Get(':id/orders')
  @ApiOperation({ summary: 'Get paginated order history for a customer' })
  orders(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.usersService.adminGetCustomerOrders(id, query);
  }

  @Patch(':id/status')
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Activate or deactivate a customer account' })
  updateStatus(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCustomerStatusDto,
  ) {
    return this.usersService.adminUpdateCustomerStatus(admin, id, dto);
  }
}
