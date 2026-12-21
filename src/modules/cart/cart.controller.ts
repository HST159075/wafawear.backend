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
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { OptionalAuth } from '../../common/decorators/optional-auth.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { CartService, type CartActor } from './cart.service.js';
import {
  AddCartItemDto,
  ApplyCartCouponDto,
  MergeCartDto,
  QueryCartDto,
  UpdateCartItemDto,
} from './dto/cart.dto.js';

function resolveActor(
  req: Request,
  user?: AuthenticatedUser,
): CartActor {
  const cookies = req.cookies as Record<string, string | undefined> | undefined;
  const headerToken = req.headers['x-guest-token'];
  const guestToken =
    typeof headerToken === 'string' && headerToken.trim().length > 0
      ? headerToken.trim()
      : cookies?.tcc_guest_cart;
  return {
    userId: user?.id,
    guestToken: user?.id ? undefined : guestToken,
  };
}

function attachGuestCookieIfNeeded(res: Response, guestToken?: string) {
  if (guestToken) {
    res.cookie('tcc_guest_cart', guestToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 86_400_000,
    });
  }
}

@ApiTags('Cart')
@ApiHeader({
  name: 'x-guest-token',
  required: false,
  description: 'Optional guest cart identifier when unauthenticated',
})
@Controller('cart')
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @OptionalAuth()
  @Get()
  @ApiOperation({ summary: 'Get active customer or guest cart with server totals' })
  async getCart(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query() query: QueryCartDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    const result = await this.cartService.getCart(
      resolveActor(req, user),
      query.deliveryArea,
    );
    attachGuestCookieIfNeeded(res, result.guestToken);
    return result;
  }

  @OptionalAuth()
  @Post('items')
  @ApiOperation({ summary: 'Add variant item to cart (stock validated)' })
  async addItem(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() dto: AddCartItemDto,
    @Query() query: QueryCartDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    const result = await this.cartService.addItem(
      resolveActor(req, user),
      dto,
      query.deliveryArea,
    );
    attachGuestCookieIfNeeded(res, result.guestToken);
    return result;
  }

  @OptionalAuth()
  @Patch('items/:itemId')
  @ApiOperation({ summary: 'Update cart item quantity (0 removes item)' })
  updateItem(
    @Req() req: Request,
    @Param('itemId', new ParseUUIDPipe()) itemId: string,
    @Body() dto: UpdateCartItemDto,
    @Query() query: QueryCartDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.cartService.updateItemQuantity(
      resolveActor(req, user),
      itemId,
      dto.quantity,
      query.deliveryArea,
    );
  }

  @OptionalAuth()
  @Delete('items/:itemId')
  @ApiOperation({ summary: 'Remove item from cart' })
  removeItem(
    @Req() req: Request,
    @Param('itemId', new ParseUUIDPipe()) itemId: string,
    @Query() query: QueryCartDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.cartService.removeItem(
      resolveActor(req, user),
      itemId,
      query.deliveryArea,
    );
  }

  @OptionalAuth()
  @Delete()
  @ApiOperation({ summary: 'Clear entire cart' })
  clearCart(
    @Req() req: Request,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.cartService.clearCart(resolveActor(req, user));
  }

  @OptionalAuth()
  @HttpCode(HttpStatus.OK)
  @Post('coupon')
  @ApiOperation({ summary: 'Validate and apply a coupon to the cart' })
  applyCoupon(
    @Req() req: Request,
    @Body() dto: ApplyCartCouponDto,
    @Query() query: QueryCartDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.cartService.applyCoupon(
      resolveActor(req, user),
      dto.code,
      query.deliveryArea,
    );
  }

  @OptionalAuth()
  @Delete('coupon')
  @ApiOperation({ summary: 'Remove applied coupon from cart' })
  removeCoupon(
    @Req() req: Request,
    @Query() query: QueryCartDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return this.cartService.removeCoupon(
      resolveActor(req, user),
      query.deliveryArea,
    );
  }

  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Post('merge')
  @ApiOperation({ summary: 'Merge guest cart into authenticated customer cart' })
  mergeGuestCart(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: MergeCartDto,
    @Query() query: QueryCartDto,
  ) {
    return this.cartService.mergeGuestCart(
      user.id,
      dto.guestToken,
      query.deliveryArea,
    );
  }
}
