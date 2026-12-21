import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequireRecentAuth } from '../../common/decorators/recent-auth.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { CreateRefundDto } from './dto/refunds.dto.js';
import { RefundsService } from './refunds.service.js';

@ApiTags('Refunds')
@ApiBearerAuth()
@Controller('refunds')
export class RefundsController {
  constructor(private readonly refundsService: RefundsService) {}

  @Get('my')
  @ApiOperation({ summary: 'List refunds for own orders' })
  findMine(@CurrentUser() user: AuthenticatedUser) {
    return this.refundsService.findMyRefunds(user.id);
  }
}

@ApiTags('Admin Refunds')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/refunds')
export class AdminRefundsController {
  constructor(private readonly refundsService: RefundsService) {}

  @Get()
  @ApiOperation({ summary: 'List all processed/pending refunds (admin)' })
  findAll(@Query() query: PaginationQueryDto) {
    return this.refundsService.adminFindAll(query);
  }

  @Post()
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Issue full or partial refund capped at paid amount' })
  create(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: CreateRefundDto,
  ) {
    return this.refundsService.createRefund(admin, dto);
  }
}
