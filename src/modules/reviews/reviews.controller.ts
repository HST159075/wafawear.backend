import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import {
  CreateReviewDto,
  ModerateReviewDto,
  QueryReviewsDto,
} from './dto/reviews.dto.js';
import { ReviewsService } from './reviews.service.js';

@ApiTags('Reviews')
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Public()
  @Get('product/:productId')
  @ApiOperation({ summary: 'List approved reviews and rating breakdown for product' })
  findForProduct(
    @Param('productId', new ParseUUIDPipe()) productId: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.reviewsService.findProductReviews(productId, query);
  }

  @ApiBearerAuth()
  @Get('my')
  @ApiOperation({ summary: 'List current customer reviews' })
  findMine(@CurrentUser() user: AuthenticatedUser) {
    return this.reviewsService.findMyReviews(user.id);
  }

  @ApiBearerAuth()
  @Post()
  @ApiOperation({ summary: 'Submit a product review' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviewsService.createReview(user, dto);
  }

  @ApiBearerAuth()
  @Delete(':id')
  @ApiOperation({ summary: 'Delete own product review' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.reviewsService.deleteMyReview(user.id, id);
  }
}

@ApiTags('Admin Reviews')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/reviews')
export class AdminReviewsController {
  constructor(private readonly reviewsService: ReviewsService) {}

  @Get()
  @ApiOperation({ summary: 'List all reviews for moderation' })
  findAll(@Query() query: QueryReviewsDto) {
    return this.reviewsService.adminFindAll(query);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Approve or reject a product review' })
  moderate(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ModerateReviewDto,
  ) {
    return this.reviewsService.adminModerate(admin, id, dto.status);
  }
}
