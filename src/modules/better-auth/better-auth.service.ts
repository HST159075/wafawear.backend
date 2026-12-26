import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError } from 'better-auth/api';
import { fromNodeHeaders } from 'better-auth/node';
import { twoFactor } from 'better-auth/plugins';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

@Injectable()
export class BetterAuthService {
  private readonly logger = new Logger(BetterAuthService.name);
  public readonly auth;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly notifications: NotificationsService,
  ) {
    const secret =
      this.configService.get<string>('betterAuth.secret') ||
      this.configService.get<string>('jwt.accessSecret') ||
      '';
    if (!secret || secret.length < 32) {
      throw new Error(
        'BETTER_AUTH_SECRET must be configured with at least 32 characters.',
      );
    }

    const baseURL =
      this.configService.get<string>('betterAuth.url') ||
      this.configService.get<string>('app.frontendUrl') ||
      'http://localhost:3000';

    const trustedOrigins = this.configService.get<string[]>(
      'betterAuth.trustedOrigins',
    ) ?? [baseURL];

    const isProd = this.configService.get<string>('app.env') === 'production';
    const requireEmailVerification = Boolean(
      this.configService.get<boolean>('betterAuth.requireEmailVerification'),
    );

    const googleClientId =
      this.configService.get<string>('oauth.google.clientId') ?? '';
    const googleClientSecret =
      this.configService.get<string>('oauth.google.clientSecret') ?? '';
    const facebookClientId =
      this.configService.get<string>('oauth.facebook.clientId') ?? '';
    const facebookClientSecret =
      this.configService.get<string>('oauth.facebook.clientSecret') ?? '';

    const socialProviders: Record<string, unknown> = {};
    if (googleClientId && googleClientSecret) {
      socialProviders.google = {
        clientId: googleClientId,
        clientSecret: googleClientSecret,
        mapProfileToUser: (profile: {
          name?: string;
          picture?: string;
          email_verified?: boolean;
        }) => ({
          name: profile.name || 'WAFAA Customer',
          image: profile.picture ?? undefined,
          emailVerified: Boolean(profile.email_verified),
        }),
      };
    }

    if (facebookClientId && facebookClientSecret) {
      socialProviders.facebook = {
        clientId: facebookClientId,
        clientSecret: facebookClientSecret,
        scope: ['email', 'public_profile'],
        mapProfileToUser: (profile: {
          name?: string;
          picture?: { data?: { url?: string } };
        }) => ({
          name: profile.name || 'WAFAA Customer',
          image: profile.picture?.data?.url ?? undefined,
        }),
      };
    }

    this.auth = betterAuth({
      appName: 'WAFAA Wear',
      baseURL,
      basePath: '/api/auth',
      secret,
      trustedOrigins,
      database: prismaAdapter(this.prisma, {
        provider: 'postgresql',
      }),
      advanced: {
        ipAddress: {
          ipAddressHeaders: ['x-forwarded-for', 'x-real-ip'],
        },
        useSecureCookies:
          isProd ||
          Boolean(this.configService.get<boolean>('security.cookieSecure')) ||
          baseURL.startsWith('https://'),
        database: {
          generateId: () => randomUUID(),
        },
        defaultCookieAttributes: {
          httpOnly: true,
          sameSite: 'lax',
          path: '/',
        },
      },
      user: {
        fields: {
          image: 'avatarUrl',
        },
        additionalFields: {
          role: {
            type: 'string',
            required: false,
            defaultValue: 'customer',
            input: false,
          },
          isActive: {
            type: 'boolean',
            required: false,
            defaultValue: true,
            input: false,
          },
          phone: {
            type: 'string',
            required: false,
            input: true,
          },
        },
      },
      emailAndPassword: {
        enabled: true,
        requireEmailVerification,
        minPasswordLength: 8,
        maxPasswordLength: 128,
        revokeSessionsOnPasswordReset: true,
        password: {
          hash: async (password: string) => argon2.hash(password),
          verify: async ({
            hash,
            password,
          }: {
            hash: string;
            password: string;
          }) => {
            try {
              return await argon2.verify(hash, password);
            } catch {
              return false;
            }
          },
        },
        sendResetPassword: async ({ user, url }) => {
          await this.notifications.sendResetPasswordUrlEmail(
            user.email,
            user.name,
            url,
          );
        },
      },
      emailVerification: {
        sendOnSignUp: requireEmailVerification,
        sendOnSignIn: requireEmailVerification,
        autoSignInAfterVerification: true,
        expiresIn: 60 * 60 * 24,
        sendVerificationEmail: async ({ user, url }) => {
          await this.notifications.sendVerificationUrlEmail(
            user.email,
            user.name,
            url,
          );
        },
      },
      ...(Object.keys(socialProviders).length > 0
        ? { socialProviders: socialProviders as never }
        : {}),
      account: {
        accountLinking: {
          enabled: true,
          trustedProviders: ['google'],
          allowDifferentEmails: false,
          allowUnlinkingAll: false,
        },
      },
      session: {
        expiresIn: 60 * 60 * 24 * 7,
        updateAge: 60 * 60 * 24,
        freshAge: 60 * 15,
        cookieCache: {
          enabled: false,
        },
      },
      rateLimit: {
        enabled: true,
        window: 60,
        max: 60,
      },
      plugins: [
        twoFactor({
          issuer: 'WAFAA Wear',
          otpOptions: {
            sendOTP: async ({ user, otp }) => {
              await this.notifications.sendTwoFactorOtpEmail(
                user.email,
                user.name,
                otp,
              );
            },
          },
        }),
      ],
      databaseHooks: {
        user: {
          create: {
            before: async (user) => {
              const normalizedEmail = (user.email ?? '').trim().toLowerCase();
              if (
                !normalizedEmail ||
                normalizedEmail.endsWith('@missing.local')
              ) {
                throw new APIError('BAD_REQUEST', {
                  message:
                    'A valid email address is required from your authentication provider.',
                });
              }

              return {
                data: {
                  ...user,
                  email: normalizedEmail,
                  // Public registration or OAuth ALWAYS creates a customer account
                  role: UserRole.customer,
                  isActive: true,
                },
              };
            },
          },
          update: {
            before: async (user) => {
              // Strip any external attempt to escalate roles via auth payloads
              const sanitized = { ...user } as Record<string, unknown>;
              delete sanitized.role;
              delete sanitized.isActive;
              return { data: sanitized };
            },
          },
        },
        session: {
          create: {
            before: async (session) => {
              const dbUser = await this.prisma.user.findUnique({
                where: { id: session.userId },
                select: {
                  id: true,
                  isActive: true,
                  deletedAt: true,
                  role: true,
                  emailVerified: true,
                },
              });

              if (!dbUser || dbUser.deletedAt || !dbUser.isActive) {
                throw new APIError('FORBIDDEN', {
                  message: 'Account is deactivated or unavailable.',
                });
              }

              if (dbUser.role === UserRole.admin && !dbUser.emailVerified) {
                throw new APIError('FORBIDDEN', {
                  message:
                    'Administrator email must be verified before signing in.',
                });
              }

              return { data: session };
            },
          },
        },
        account: {
          create: {
            before: async (account) => {
              if (account.providerId !== 'credential') {
                const dbUser = await this.prisma.user.findUnique({
                  where: { id: account.userId },
                  select: { role: true },
                });
                if (dbUser?.role === UserRole.admin) {
                  throw new APIError('FORBIDDEN', {
                    message:
                      'Social providers cannot be linked to administrator accounts.',
                  });
                }
              }
              return { data: account };
            },
          },
        },
      },
    });

    this.logger.log(
      `Better Auth initialized (baseURL=${baseURL}, google=${Boolean(
        socialProviders.google,
      )}, facebook=${Boolean(socialProviders.facebook)})`,
    );
  }

  getEnabledSocialProviders(): { google: boolean; facebook: boolean } {
    return {
      google: Boolean(
        this.configService.get<string>('oauth.google.clientId') &&
        this.configService.get<string>('oauth.google.clientSecret'),
      ),
      facebook: Boolean(
        this.configService.get<string>('oauth.facebook.clientId') &&
        this.configService.get<string>('oauth.facebook.clientSecret'),
      ),
    };
  }

  async resolveSessionUser(headers: IncomingHttpHeaders): Promise<{
    user: AuthenticatedUser;
    sessionId: string;
    sessionCreatedAt: Date;
    twoFactorEnabled: boolean;
  } | null> {
    const result = await this.auth.api.getSession({
      headers: fromNodeHeaders(headers),
    });

    if (!result?.user?.id || !result?.session?.id) {
      return null;
    }

    const dbUser = await this.prisma.user.findFirst({
      where: {
        id: result.user.id,
        deletedAt: null,
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        emailVerified: true,
        twoFactorEnabled: true,
      },
    });

    if (!dbUser || !dbUser.isActive) {
      return null;
    }

    return {
      user: {
        id: dbUser.id,
        email: dbUser.email,
        name: dbUser.name,
        role: dbUser.role,
        isActive: dbUser.isActive,
        emailVerified: dbUser.emailVerified,
      },
      sessionId: result.session.id,
      sessionCreatedAt: new Date(result.session.createdAt),
      twoFactorEnabled: dbUser.twoFactorEnabled,
    };
  }
}
