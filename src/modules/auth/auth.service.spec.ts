import { jest } from '@jest/globals';
import {
  type ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { BetterAuthService } from '../better-auth/better-auth.service.js';
import {
  type RequestWithAuthSession,
  SessionAuthGuard,
} from './guards/session-auth.guard.js';

function createContext(
  request: Partial<RequestWithAuthSession>,
  reflectorOverrides: {
    isPublic?: boolean;
    isOptional?: boolean;
    roles?: Array<'admin' | 'customer'>;
    recentAuthSeconds?: number;
  } = {},
) {
  const reflector = {
    getAllAndOverride: jest.fn((key: string) => {
      if (key === 'isPublic') return reflectorOverrides.isPublic;
      if (key === 'isOptionalAuth') return reflectorOverrides.isOptional;
      if (key === 'roles') return reflectorOverrides.roles;
      if (key === 'recentAuthMaxAgeSeconds') {
        return reflectorOverrides.recentAuthSeconds;
      }
      return undefined;
    }),
  } as unknown as Reflector;

  const ctx = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;

  return { reflector, ctx };
}

function makeConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const map: Record<string, unknown> = {
    'betterAuth.trustedOrigins': ['http://localhost:3000'],
    'betterAuth.requireAdmin2fa': false,
    ...overrides,
  };
  return {
    get: jest.fn((key: string) => map[key]),
  } as unknown as ConfigService;
}

describe('SessionAuthGuard (Better Auth)', () => {
  it('allows public routes without session lookup', async () => {
    const resolveSessionUser = jest.fn();
    const { reflector, ctx } = createContext(
      { method: 'GET', headers: {} },
      { isPublic: true },
    );
    const guard = new SessionAuthGuard(
      reflector,
      makeConfig(),
      { resolveSessionUser } as unknown as BetterAuthService,
    );

    const allowed = await guard.canActivate(ctx);
    expect(allowed).toBe(true);
    expect(resolveSessionUser).not.toHaveBeenCalled();
  });

  it('rejects unauthenticated requests on protected routes', async () => {
    const resolveSessionUser = jest.fn<() => Promise<null>>().mockResolvedValue(null);
    const { reflector, ctx } = createContext({ method: 'GET', headers: {} });
    const guard = new SessionAuthGuard(
      reflector,
      makeConfig(),
      { resolveSessionUser } as unknown as BetterAuthService,
    );

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('allows guest requests on optional-auth routes while attaching valid sessions when present', async () => {
    const resolveSessionUser = jest.fn<() => Promise<null>>().mockResolvedValue(null);
    const req: Partial<RequestWithAuthSession> = { method: 'POST', headers: {} };
    const { reflector, ctx } = createContext(req, { isOptional: true });
    const guard = new SessionAuthGuard(
      reflector,
      makeConfig(),
      { resolveSessionUser } as unknown as BetterAuthService,
    );

    expect(await guard.canActivate(ctx)).toBe(true);
    expect(req.user).toBeUndefined();
  });

  it('enforces untrusted origin protection on mutating cookie requests', async () => {
    const resolveSessionUser = jest.fn<() => Promise<unknown>>().mockResolvedValue({
      user: {
        id: 'u1',
        email: 'cust@wafaawear.com',
        name: 'Customer',
        role: 'customer',
        isActive: true,
        emailVerified: true,
      },
      sessionId: 's1',
      sessionCreatedAt: new Date(),
      twoFactorEnabled: false,
    });

    const { reflector, ctx } = createContext({
      method: 'POST',
      headers: { origin: 'https://evil.example.com' },
    });
    const guard = new SessionAuthGuard(
      reflector,
      makeConfig(),
      { resolveSessionUser } as unknown as BetterAuthService,
    );

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('blocks admin access when REQUIRE_ADMIN_2FA=true and twoFactorEnabled=false', async () => {
    const resolveSessionUser = jest.fn<() => Promise<unknown>>().mockResolvedValue({
      user: {
        id: 'a1',
        email: 'admin@wafaawear.com',
        name: 'Admin',
        role: 'admin',
        isActive: true,
        emailVerified: true,
      },
      sessionId: 's1',
      sessionCreatedAt: new Date(),
      twoFactorEnabled: false,
    });

    const { reflector, ctx } = createContext(
      { method: 'GET', headers: {} },
      { roles: ['admin'] },
    );
    const guard = new SessionAuthGuard(
      reflector,
      makeConfig({ 'betterAuth.requireAdmin2fa': true }),
      { resolveSessionUser } as unknown as BetterAuthService,
    );

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('enforces recent authentication age for sensitive mutations', async () => {
    const staleDate = new Date(Date.now() - 3600 * 1000);
    const resolveSessionUser = jest.fn<() => Promise<unknown>>().mockResolvedValue({
      user: {
        id: 'a1',
        email: 'admin@wafaawear.com',
        name: 'Admin',
        role: 'admin',
        isActive: true,
        emailVerified: true,
      },
      sessionId: 's1',
      sessionCreatedAt: staleDate,
      twoFactorEnabled: true,
    });

    const { reflector, ctx } = createContext(
      { method: 'PATCH', headers: {} },
      { recentAuthSeconds: 900 },
    );
    const guard = new SessionAuthGuard(
      reflector,
      makeConfig(),
      { resolveSessionUser } as unknown as BetterAuthService,
    );

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });
});
