import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { CollectionsService } from './collections.service.js';
import {
  AssignCollectionProductsDto,
  CreateCollectionDto,
  UpdateCollectionDto,
} from './dto/collections.dto.js';

@ApiTags('Collections')
@Controller('collections')
export class CollectionsController {
  constructor(private readonly collectionsService: CollectionsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List active collections' })
  findAll() {
    return this.collectionsService.findAllPublic();
  }

  @Public()
  @Get(':slug')
  @ApiOperation({ summary: 'Get collection and products by slug' })
  findOne(@Param('slug') slug: string) {
    return this.collectionsService.findBySlugPublic(slug);
  }
}

@ApiTags('Admin Collections')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/collections')
export class AdminCollectionsController {
  constructor(private readonly collectionsService: CollectionsService) {}

  @Get()
  @ApiOperation({ summary: 'List all collections (admin)' })
  findAll() {
    return this.collectionsService.adminFindAll();
  }

  @Post()
  @ApiOperation({ summary: 'Create a collection' })
  create(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: CreateCollectionDto,
  ) {
    return this.collectionsService.adminCreate(admin, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a collection' })
  update(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCollectionDto,
  ) {
    return this.collectionsService.adminUpdate(admin, id, dto);
  }

  @Put(':id/products')
  @ApiOperation({ summary: 'Assign products to a collection' })
  assignProducts(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: AssignCollectionProductsDto,
  ) {
    return this.collectionsService.adminAssignProducts(
      admin,
      id,
      dto.productIds,
    );
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Soft delete a collection' })
  remove(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.collectionsService.adminDelete(admin, id);
  }
}
