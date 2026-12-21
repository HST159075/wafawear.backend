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
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import {
  CreateProductDto,
  QueryProductsDto,
  UpdateProductDto,
  UpdateProductStatusDto,
} from './dto/products.dto.js';
import { ProductsService } from './products.service.js';

@ApiTags('Products')
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List paginated storefront products with filters & sorting' })
  findAll(@Query() query: QueryProductsDto) {
    return this.productsService.findAllPublic(query);
  }

  @Public()
  @Get('featured')
  @ApiOperation({ summary: 'List featured products' })
  featured(@Query('limit') limit?: number) {
    return this.productsService.findFeatured(limit ? Number(limit) : 8);
  }

  @Public()
  @Get('new-arrivals')
  @ApiOperation({ summary: 'List new arrival products' })
  newArrivals(@Query('limit') limit?: number) {
    return this.productsService.findNewArrivals(limit ? Number(limit) : 8);
  }

  @Public()
  @Get('best-sellers')
  @ApiOperation({ summary: 'List best selling products' })
  bestSellers(@Query('limit') limit?: number) {
    return this.productsService.findBestSellers(limit ? Number(limit) : 8);
  }

  @Public()
  @Get('filters')
  @ApiOperation({ summary: 'Get filter metadata (categories, collections, sizes, colors, priceRange)' })
  filters() {
    return this.productsService.getFilterMetadata();
  }

  @Public()
  @Get(':slugOrId/related')
  @ApiOperation({ summary: 'Get related published products' })
  related(
    @Param('slugOrId') slugOrId: string,
    @Query('limit') limit?: number,
  ) {
    return this.productsService.findRelated(
      slugOrId,
      limit ? Number(limit) : 4,
    );
  }

  @Public()
  @Get(':slugOrId')
  @ApiOperation({ summary: 'Get single published product by slug or UUID' })
  findOne(@Param('slugOrId') slugOrId: string) {
    return this.productsService.findOnePublic(slugOrId);
  }
}

@ApiTags('Admin Products')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/products')
export class AdminProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @ApiOperation({ summary: 'List all non-deleted products for admin' })
  findAll(@Query() query: QueryProductsDto) {
    return this.productsService.adminFindAll(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get product details by ID (admin)' })
  findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.productsService.adminFindOne(id);
  }

  @Post()
  @ApiOperation({ summary: 'Create product with images, variants, and stock' })
  create(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: CreateProductDto,
  ) {
    return this.productsService.adminCreate(admin, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update product, images, collections, or variants' })
  update(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.productsService.adminUpdate(admin, id, dto);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Publish, draft, or archive a product' })
  updateStatus(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateProductStatusDto,
  ) {
    return this.productsService.adminUpdateStatus(admin, id, dto.status);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Soft delete a product' })
  remove(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.productsService.adminDelete(admin, id);
  }
}
