import {
  Body,
  Controller,
  Delete,
  Get,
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
import { CategoriesService } from './categories.service.js';
import { CreateCategoryDto, UpdateCategoryDto } from './dto/categories.dto.js';

@ApiTags('Categories')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List active storefront categories' })
  findAll() {
    return this.categoriesService.findAllPublic();
  }

  @Public()
  @Get(':slug')
  @ApiOperation({ summary: 'Get active category by slug' })
  findOne(@Param('slug') slug: string) {
    return this.categoriesService.findBySlugPublic(slug);
  }
}

@ApiTags('Admin Categories')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/categories')
export class AdminCategoriesController {
  constructor(private readonly categoriesService: CategoriesService) {}

  @Get()
  @ApiOperation({ summary: 'List all non-deleted categories (admin)' })
  findAll() {
    return this.categoriesService.adminFindAll();
  }

  @Post()
  @ApiOperation({ summary: 'Create a category' })
  create(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: CreateCategoryDto,
  ) {
    return this.categoriesService.adminCreate(admin, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a category' })
  update(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.categoriesService.adminUpdate(admin, id, dto);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Soft delete an empty category' })
  remove(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.categoriesService.adminDelete(admin, id);
  }
}
