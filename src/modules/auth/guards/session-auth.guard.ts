import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ERROR_CODES } from '../../../common/constants/error-codes.js';
import { OPTIONAL_AUTH_KEY } from '../../../common/decorators/optional-auth.decorator.js';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator.js';
import { RECENT_AUTH_MAX_AGE_KEY } from '../../../common/decorators/recent-auth.decorator.js';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator.js';
import type {
  AuthenticatedUser,
  UserRole,
} from '../../../common/interfaces/api-response.interface.js';
import { BetterAuthService } from '../../better-auth/better-auth.service.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface RequestWithAuthSession extends Request {
  user?: AuthenticatedUser;
  authSession?: {
    sessionId: string;
    sessionCreatedAt: Date;
    twoFactorEnabled: boolean;
  };
}

@Injectable()
export class SessionAuthGuard {
  constructor(
    private readonly reflector: Reflector,
    private readonly configService: ConfigService,
    private readonly betterAuthService: BetterAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const isOptionalAuth = this.reflector.getAllAndOverride<boolean>(
      OPTIONAL_AUTH_KEY,
      [context.getHandler(), context.getClass()],
    );

    const request = context
      .switchToHttp()
      .getRequest<RequestWithAuthSession>();

    if (isPublic && !isOptionalAuth) {
      return true;
    }

    let resolved: Awaited<
      ReturnType<BetterAuthService['resolveSessionUser']>
    > = null;
    try {
      resolved = await this.betterAuthService.resolveSessionUser(
        request.headers,
      );
    } catch {
      resolved = null;
    }

    if (resolved) {
      request.user = resolved.user;
      request.authSession = {
        sessionId: resolved.sessionId,
        sessionCreatedAt: resolved.sessionCreatedAt,
        twoFactorEnabled: resolved.twoFactorEnabled,
      };
    }

    if (isOptionalAuth) {
      return true;
    }

    if (!resolved) {
      throw new UnauthorizedException({
        message: 'Authentication required. Please sign in.',
        errorCode: ERROR_CODES.UNAUTHORIZED,
      });
    }

    this.validateOriginIfCookieAuth(request);

    // Enforce mandatory 2FA for admin business routes when configured
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    const requireAdmin2fa = Boolean(
      this.configService.get<boolean>('betterAuth.requireAdmin2fa'),
    );
    if (
      requireAdmin2fa &&
      requiredRoles?.includes('admin') &&
      resolved.user.role === 'admin' &&
      !resolved.twoFactorEnabled
    ) {
      throw new ForbiddenException(
        'Two-factor authentication must be enabled on your administrator account before accessing admin operations.',
      );
    }

    const recentAuthSeconds = this.reflector.getAllAndOverride<number>(
      RECENT_AUTH_MAX_AGE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (recentAuthSeconds && recentAuthSeconds > 0) {
      const ageSeconds =
        (Date.now() - resolved.sessionCreatedAt.getTime()) / 1000;
      if (ageSeconds > recentAuthSeconds) {
        throw new ForbiddenException(
          'Recent authentication required for this sensitive action. Please sign in again.',
        );
      }
    }

    return true;
  }

  private validateOriginIfCookieAuth(request: RequestWithAuthSession): void {
    if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
      return;
    }

    // Non-browser Bearer clients or test harnesses without Origin/Referer header
    const authHeader = request.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      return;
    }

    const origin = request.headers.origin;
    const referer = request.headers.referer;
    if (!origin && !referer) {
      return;
    }

    const trustedOrigins = this.configService.get<string[]>(
      'betterAuth.trustedOrigins',
    ) ?? ['http://localhost:3000'];

    let requestOrigin = '';
    if (typeof origin === 'string' && origin.trim()) {
      requestOrigin = origin.trim();
    } else if (typeof referer === 'string' && referer.trim()) {
      try {
        requestOrigin = new URL(referer).origin;
      } catch {
        requestOrigin = '';
      }
    }

    if (
      requestOrigin &&
      !trustedOrigins.some((allowed) => requestOrigin === allowed)
    ) {
      throw new ForbiddenException('Untrusted request origin.');
    }
  }
}
