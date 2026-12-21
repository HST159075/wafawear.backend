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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import {
  CalculateShippingDto,
  CreateShippingRateDto,
  CreateShippingZoneDto,
  UpdateShippingRateDto,
  UpdateShippingZoneDto,
} from './dto/shipping.dto.js';
import { ShippingService } from './shipping.service.js';

@ApiTags('Shipping')
@Controller('shipping')
export class ShippingController {
  constructor(private readonly shippingService: ShippingService) {}

  @Public()
  @Get('zones')
  @ApiOperation({ summary: 'List active shipping zones, rates, and thresholds' })
  getZones() {
    return this.shippingService.getPublicZones();
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('calculate')
  @ApiOperation({ summary: 'Calculate server-side delivery charge for cart/checkout' })
  calculate(@Body() dto: CalculateShippingDto) {
    return this.shippingService.calculateShipping(dto);
  }
}

@ApiTags('Admin Shipping')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/shipping')
export class AdminShippingController {
  constructor(private readonly shippingService: ShippingService) {}

  @Get('zones')
  @ApiOperation({ summary: 'List all shipping zones and rates (admin)' })
  listZones() {
    return this.shippingService.adminListZones();
  }

  @Post('zones')
  @ApiOperation({ summary: 'Create shipping zone' })
  createZone(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: CreateShippingZoneDto,
  ) {
    return this.shippingService.adminCreateZone(admin, dto);
  }

  @Patch('zones/:id')
  @ApiOperation({ summary: 'Update shipping zone' })
  updateZone(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateShippingZoneDto,
  ) {
    return this.shippingService.adminUpdateZone(admin, id, dto);
  }

  @Post('rates')
  @ApiOperation({ summary: 'Create shipping rate for a zone' })
  createRate(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: CreateShippingRateDto,
  ) {
    return this.shippingService.adminCreateRate(admin, dto);
  }

  @Patch('rates/:id')
  @ApiOperation({ summary: 'Update shipping rate' })
  updateRate(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateShippingRateDto,
  ) {
    return this.shippingService.adminUpdateRate(admin, id, dto);
  }

  @Delete('rates/:id')
  @ApiOperation({ summary: 'Delete shipping rate' })
  deleteRate(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.shippingService.adminDeleteRate(admin, id);
  }
}
