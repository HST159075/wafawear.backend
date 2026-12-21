import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { OptionalAuth } from '../../common/decorators/optional-auth.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { CheckoutService } from './checkout.service.js';
import { CheckoutSummaryDto, ConfirmCheckoutDto } from './dto/checkout.dto.js';

@ApiTags('Checkout')
@Controller('checkout')
export class CheckoutController {
  constructor(private readonly checkoutService: CheckoutService) {}

  @OptionalAuth()
  @HttpCode(HttpStatus.OK)
  @Post('summary')
  @ApiOperation({
    summary: 'Compute authoritative server-side checkout summary',
  })
  summary(
    @Body() dto: CheckoutSummaryDto,
    @Req() req: Request,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const headerToken = req.headers['x-guest-token'];
    const guestToken =
      typeof headerToken === 'string' && headerToken.trim()
        ? headerToken.trim()
        : cookies?.tcc_guest_cart;
    return this.checkoutService.getSummary(dto, user, guestToken);
  }

  @OptionalAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiBearerAuth()
  @ApiHeader({
    name: 'idempotency-key',
    required: false,
    description: 'Idempotency key preventing duplicate checkout orders',
  })
  @Post('confirm')
  @ApiOperation({
    summary:
      'Confirm checkout (guest or authenticated), deduct inventory atomically, and place order',
  })
  confirm(
    @Body() dto: ConfirmCheckoutDto,
    @Req() req: Request,
    @CurrentUser() user?: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    const headerToken = req.headers['x-guest-token'];
    const guestToken =
      typeof headerToken === 'string' && headerToken.trim()
        ? headerToken.trim()
        : cookies?.tcc_guest_cart;
    return this.checkoutService.confirmCheckout(
      dto,
      user,
      guestToken,
      idempotencyKey,
    );
  }
}
