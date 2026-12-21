import { randomBytes } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TicketStatus, UserRole } from '@prisma/client';
import { buildPaginationMeta, PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type {
  CreateSupportTicketDto,
  QuerySupportTicketsDto,
} from './dto/support.dto.js';

@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async createTicket(user: AuthenticatedUser, dto: CreateSupportTicketDto) {
    if (dto.orderId) {
      const order = await this.prisma.order.findFirst({
        where: { id: dto.orderId, userId: user.id },
        select: { id: true },
      });
      if (!order) throw new NotFoundException('Referenced order not found.');
    }

    const ticketNumber = `TKT-${randomBytes(3).toString('hex').toUpperCase()}`;
    const ticket = await this.prisma.supportTicket.create({
      data: {
        ticketNumber,
        userId: user.id,
        orderId: dto.orderId ?? null,
        category: dto.category,
        subject: dto.subject,
        status: TicketStatus.OPEN,
        messages: {
          create: {
            senderUserId: user.id,
            senderRole: user.role,
            message: dto.message,
          },
        },
      },
      include: { messages: true },
    });

    await this.notifications.notifyAdmins(
      'SUPPORT_TICKET',
      `New Support Ticket ${ticketNumber}`,
      `${user.name}: ${dto.subject}`,
      { ticketId: ticket.id },
    );

    return ticket;
  }

  async findMyTickets(userId: string, query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where: { userId },
        include: {
          messages: { orderBy: { createdAt: 'asc' } },
          order: { select: { id: true, orderNumber: true } },
        },
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.supportTicket.count({ where: { userId } }),
    ]);

    return { items, meta: buildPaginationMeta(page, limit, total) };
  }

  async findMyTicketById(userId: string, ticketId: string) {
    const ticket = await this.prisma.supportTicket.findFirst({
      where: { id: ticketId, userId },
      include: {
        messages: {
          include: { sender: { select: { id: true, name: true, role: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found.');
    return ticket;
  }

  async customerReply(
    user: AuthenticatedUser,
    ticketId: string,
    message: string,
  ) {
    const ticket = await this.prisma.supportTicket.findFirst({
      where: { id: ticketId, userId: user.id },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found.');

    const msg = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supportMessage.create({
        data: {
          ticketId,
          senderUserId: user.id,
          senderRole: UserRole.customer,
          message,
        },
      });
      await tx.supportTicket.update({
        where: { id: ticketId },
        data: {
          status:
            ticket.status === TicketStatus.CLOSED
              ? TicketStatus.OPEN
              : ticket.status,
        },
      });
      return created;
    });

    await this.notifications.notifyAdmins(
      'SUPPORT_REPLY',
      `Reply on ${ticket.ticketNumber}`,
      `${user.name} replied to ticket ${ticket.ticketNumber}.`,
      { ticketId },
    );

    return msg;
  }

  async adminFindAll(query: QuerySupportTicketsDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Prisma.SupportTicketWhereInput = query.status
      ? { status: query.status }
      : {};

    const [items, total] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        include: {
          user: { select: { id: true, name: true, email: true } },
          order: { select: { id: true, orderNumber: true } },
          messages: { orderBy: { createdAt: 'asc' } },
        },
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.supportTicket.count({ where }),
    ]);

    return { items, meta: buildPaginationMeta(page, limit, total) };
  }

  async adminReply(
    admin: AuthenticatedUser,
    ticketId: string,
    message: string,
  ) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id: ticketId },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found.');

    const msg = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supportMessage.create({
        data: {
          ticketId,
          senderUserId: admin.id,
          senderRole: UserRole.admin,
          message,
        },
      });
      if (ticket.status === TicketStatus.OPEN) {
        await tx.supportTicket.update({
          where: { id: ticketId },
          data: { status: TicketStatus.IN_PROGRESS },
        });
      }
      return created;
    });

    await this.notifications.notifyUser(
      ticket.userId,
      'SUPPORT_REPLY',
      `Support reply on ${ticket.ticketNumber}`,
      message.slice(0, 140),
      { ticketId },
    );

    return msg;
  }

  async adminUpdateStatus(ticketId: string, status: TicketStatus) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id: ticketId },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found.');
    return this.prisma.supportTicket.update({
      where: { id: ticketId },
      data: { status },
    });
  }
}
