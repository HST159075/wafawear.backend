import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import {
  CreateReturnRequestDto,
  QueryReturnsDto,
  UpdateReturnStatusDto,
} from './dto/returns.dto.js';
import { ReturnsService } from './returns.service.js';

@ApiTags('Returns')
@ApiBearerAuth()
@Controller('returns')
export class ReturnsController {
  constructor(private readonly returnsService: ReturnsService) {}

  @Get()
  @ApiOperation({ summary: 'List customer return, refund, and exchange requests' })
  findMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ) {
    return this.returnsService.findMyReturns(user.id, query);
  }

  @Post()
  @ApiOperation({ summary: 'Submit a return, refund, or exchange request' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateReturnRequestDto,
  ) {
    return this.returnsService.createReturnRequest(user, dto);
  }
}

@ApiTags('Admin Returns')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/returns')
export class AdminReturnsController {
  constructor(private readonly returnsService: ReturnsService) {}

  @Get()
  @ApiOperation({ summary: 'List all return requests (admin)' })
  findAll(@Query() query: QueryReturnsDto) {
    return this.returnsService.adminFindAll(query);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Approve, reject, receive, or complete a return request' })
  updateStatus(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateReturnStatusDto,
  ) {
    return this.returnsService.adminUpdateStatus(admin, id, dto);
  }
}
