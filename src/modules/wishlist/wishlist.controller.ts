import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import {
  AddWishlistItemDto,
  MoveWishlistToCartDto,
} from './dto/wishlist.dto.js';
import { WishlistService } from './wishlist.service.js';

@ApiTags('Wishlist')
@ApiBearerAuth()
@Controller('wishlist')
export class WishlistController {
  constructor(private readonly wishlistService: WishlistService) {}

  @Get()
  @ApiOperation({ summary: 'Get authenticated customer wishlist' })
  getWishlist(@CurrentUser() user: AuthenticatedUser) {
    return this.wishlistService.getWishlist(user.id);
  }

  @Post('items')
  @ApiOperation({ summary: 'Add a product to wishlist' })
  addItem(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: AddWishlistItemDto,
  ) {
    return this.wishlistService.addItem(user.id, dto.productId);
  }

  @Delete('items/:productId')
  @ApiOperation({ summary: 'Remove a product from wishlist' })
  removeItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('productId', new ParseUUIDPipe()) productId: string,
  ) {
    return this.wishlistService.removeItem(user.id, productId);
  }

  @Delete()
  @ApiOperation({ summary: 'Clear entire wishlist' })
  clear(@CurrentUser() user: AuthenticatedUser) {
    return this.wishlistService.clearWishlist(user.id);
  }

  @HttpCode(HttpStatus.OK)
  @Post('items/:productId/move-to-cart')
  @ApiOperation({ summary: 'Move a wishlist product variant into customer cart' })
  moveToCart(
    @CurrentUser() user: AuthenticatedUser,
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Body() dto: MoveWishlistToCartDto,
  ) {
    return this.wishlistService.moveToCart(
      user.id,
      productId,
      dto.variantId,
      dto.quantity ?? 1,
    );
  }
}
