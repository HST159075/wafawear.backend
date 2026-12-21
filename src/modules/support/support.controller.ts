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
  CreateSupportTicketDto,
  QuerySupportTicketsDto,
  ReplySupportTicketDto,
  UpdateTicketStatusDto,
} from './dto/support.dto.js';
import { SupportService } from './support.service.js';

@ApiTags('Support')
@ApiBearerAuth()
@Controller('support')
export class SupportController {
  constructor(private readonly supportService: SupportService) {}

  @Get('tickets')
  @ApiOperation({ summary: 'List current customer support tickets' })
  findMine(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ) {
    return this.supportService.findMyTickets(user.id, query);
  }

  @Post('tickets')
  @ApiOperation({ summary: 'Create a customer support ticket' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateSupportTicketDto,
  ) {
    return this.supportService.createTicket(user, dto);
  }

  @Get('tickets/:id')
  @ApiOperation({ summary: 'View a single owned support ticket & messages' })
  findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.supportService.findMyTicketById(user.id, id);
  }

  @Post('tickets/:id/messages')
  @ApiOperation({ summary: 'Post a reply to own support ticket' })
  reply(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReplySupportTicketDto,
  ) {
    return this.supportService.customerReply(user, id, dto.message);
  }
}

@ApiTags('Admin Support')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/support')
export class AdminSupportController {
  constructor(private readonly supportService: SupportService) {}

  @Get('tickets')
  @ApiOperation({ summary: 'List all support tickets (admin)' })
  findAll(@Query() query: QuerySupportTicketsDto) {
    return this.supportService.adminFindAll(query);
  }

  @Post('tickets/:id/messages')
  @ApiOperation({ summary: 'Admin reply to a support ticket' })
  reply(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReplySupportTicketDto,
  ) {
    return this.supportService.adminReply(admin, id, dto.message);
  }

  @Patch('tickets/:id/status')
  @ApiOperation({ summary: 'Update support ticket status' })
  updateStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateTicketStatusDto,
  ) {
    return this.supportService.adminUpdateStatus(id, dto.status);
  }
}
