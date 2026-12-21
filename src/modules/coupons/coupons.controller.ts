import {
  Body,
  Controller,
  Delete,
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
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { OptionalAuth } from '../../common/decorators/optional-auth.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { CouponsService } from './coupons.service.js';
import {
  CreateCouponDto,
  QueryCouponsDto,
  UpdateCouponDto,
  ValidateCouponDto,
} from './dto/coupons.dto.js';

@ApiTags('Coupons')
@Controller('coupons')
export class CouponsController {
  constructor(private readonly couponsService: CouponsService) {}

  @OptionalAuth()
  @HttpCode(HttpStatus.OK)
  @Post('validate')
  @ApiOperation({ summary: 'Validate a coupon code and calculate discount' })
  validate(
    @Body() dto: ValidateCouponDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.couponsService.validateCoupon({
      code: dto.code,
      subtotal: dto.subtotal,
      userId: user?.id,
      productIds: dto.productIds,
      categoryIds: dto.categoryIds,
    });
  }
}

@ApiTags('Admin Coupons')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/coupons')
export class AdminCouponsController {
  constructor(private readonly couponsService: CouponsService) {}

  @Get()
  @ApiOperation({ summary: 'List all coupons (admin)' })
  findAll(@Query() query: QueryCouponsDto) {
    return this.couponsService.adminFindAll(query);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new coupon' })
  create(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: CreateCouponDto,
  ) {
    return this.couponsService.adminCreate(admin, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update or toggle coupon status' })
  update(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCouponDto,
  ) {
    return this.couponsService.adminUpdate(admin, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Soft delete a coupon' })
  remove(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.couponsService.adminDelete(admin, id);
  }
}
