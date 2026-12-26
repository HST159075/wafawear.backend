import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';
import { BetterAuthService } from '../better-auth/better-auth.service.js';
import { TrackGuestOrderDto } from '../orders/dto/orders.dto.js';
import { OrdersService } from '../orders/orders.service.js';

class RecordSecurityEventDto {
  @IsString()
  @IsIn([
    'ADMIN_LOGIN_SUCCESS',
    'ADMIN_2FA_ENABLED',
    'ADMIN_2FA_DISABLED',
    'SOCIAL_ACCOUNT_LINKED',
  ])
  action!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  details?: string;
}

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly betterAuthService: BetterAuthService,
    private readonly ordersService: OrdersService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  @Public()
  @Get('providers')
  @ApiOperation({
    summary: 'List enabled OAuth providers and security requirements',
  })
  providers() {
    const enabled = this.betterAuthService.getEnabledSocialProviders();
    return {
      google: enabled.google,
      facebook: enabled.facebook,
      requireAdmin2fa: process.env.REQUIRE_ADMIN_2FA === 'true',
      requireEmailVerification:
        process.env.REQUIRE_EMAIL_VERIFICATION === 'true',
    };
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({
    summary: 'Get current Better Auth user profile and linked accounts',
  })
  async me(@CurrentUser() user: AuthenticatedUser) {
    const fullUser = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        avatarUrl: true,
        role: true,
        isActive: true,
        emailVerified: true,
        twoFactorEnabled: true,
        createdAt: true,
        accounts: {
          select: {
            id: true,
            providerId: true,
            accountId: true,
            createdAt: true,
          },
        },
      },
    });
    if (!fullUser) {
      throw new NotFoundException('Account not found.');
    }
    return fullUser;
  }

  @ApiBearerAuth()
  @Get('sessions')
  @ApiOperation({
    summary: 'List active Better Auth database sessions for current user',
  })
  async sessions(@CurrentUser() user: AuthenticatedUser) {
    return this.prisma.session.findMany({
      where: {
        userId: user.id,
        expiresAt: { gt: new Date() },
      },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        expiresAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  @ApiBearerAuth()
  @Delete('sessions/:id')
  @ApiOperation({
    summary: 'Revoke a specific Better Auth session for current user',
  })
  async revokeSession(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    const existing = await this.prisma.session.findFirst({
      where: { id, userId: user.id },
    });
    if (!existing) {
      throw new NotFoundException('Session not found.');
    }
    await this.prisma.session.delete({ where: { id } });
    return { revoked: true };
  }

  @ApiBearerAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @Post('link-guest-order')
  @ApiOperation({
    summary:
      'Claim a guest order into the authenticated customer account after order + phone/token verification',
  })
  linkGuestOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TrackGuestOrderDto,
  ) {
    return this.ordersService.linkVerifiedGuestOrder(user, dto);
  }

  @ApiBearerAuth()
  @HttpCode(HttpStatus.OK)
  @Post('security-event')
  @ApiOperation({ summary: 'Record authenticated security audit event' })
  async recordSecurityEvent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RecordSecurityEventDto,
    @Req() req: Request,
  ) {
    await this.auditLogs.log({
      actorUserId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: dto.action,
      entityType: 'User',
      entityId: user.id,
      ipAddress: req.ip ?? req.socket?.remoteAddress,
      details: {
        userAgent: req.headers['user-agent'] ?? null,
        ...(dto.details ? { note: dto.details } : {}),
      },
    });
    return { recorded: true };
  }
}
