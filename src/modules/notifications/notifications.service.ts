import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, UserRole } from '@prisma/client';
import nodemailer from 'nodemailer';
import { buildPaginationMeta } from '../../common/dto/pagination.dto.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
}

function parseSender(rawFrom: string): { name: string; email: string } {
  const unquoted = rawFrom.trim().replace(/^["']|["']$/g, '');
  const match = unquoted.match(/^(.*)<([^>]+)>$/);
  if (match) {
    return {
      name: match[1].trim().replace(/^["']|["']$/g, '') || 'WAFAA Wear',
      email: match[2].trim(),
    };
  }
  return { name: 'WAFAA Wear', email: unquoted };
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private transporter: ReturnType<typeof nodemailer.createTransport> | null =
    null;
  private readonly resendApiKey: string;
  private readonly brevoApiKey: string;
  private readonly webhookUrl: string;
  private readonly webhookSecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {
    this.resendApiKey =
      this.configService.get<string>('smtp.resendApiKey')?.trim() ?? '';
    this.brevoApiKey =
      this.configService.get<string>('smtp.brevoApiKey')?.trim() ?? '';
    this.webhookUrl =
      this.configService.get<string>('smtp.webhookUrl')?.trim() ?? '';
    this.webhookSecret =
      this.configService.get<string>('smtp.webhookSecret')?.trim() ?? '';

    const host = this.configService.get<string>('smtp.host')?.trim();
    const port = this.configService.get<number>('smtp.port') ?? 587;
    const user = this.configService.get<string>('smtp.user')?.trim();
    const pass = this.configService.get<string>('smtp.password')?.trim();

    if (host && user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
      });
    }
  }

  private async dispatchHttpsJson(params: {
    providerLabel: string;
    url: string;
    headers: Record<string, string>;
    payload: Record<string, unknown>;
    recipient: string;
  }): Promise<boolean> {
    try {
      const response = await fetch(params.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...params.headers,
        },
        body: JSON.stringify(params.payload),
        signal: AbortSignal.timeout(12000),
      });
      const bodyText = await response.text();
      if (!response.ok) {
        this.logger.error(
          `${params.providerLabel} failed for ${params.recipient} (${response.status}): ${bodyText}`,
        );
        return false;
      }
      try {
        const parsed = JSON.parse(bodyText) as { ok?: boolean; error?: string };
        if (parsed.ok === false) {
          this.logger.error(
            `${params.providerLabel} rejected delivery for ${params.recipient}: ${parsed.error ?? bodyText}`,
          );
          return false;
        }
      } catch {
        // Non-JSON 2xx response is accepted
      }
      return true;
    } catch (error) {
      this.logger.error(
        `${params.providerLabel} error for ${params.recipient}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  async sendEmail(input: SendEmailInput): Promise<{ dispatched: boolean }> {
    const rawFrom =
      this.configService.get<string>('smtp.from') ?? 'noreply@wafaawear.com';
    const sender = parseSender(rawFrom);
    const normalizedFrom = `${sender.name} <${sender.email}>`;

    if (
      this.resendApiKey &&
      (await this.dispatchHttpsJson({
        providerLabel: 'Resend API',
        url: 'https://api.resend.com/emails',
        headers: { Authorization: `Bearer ${this.resendApiKey}` },
        payload: {
          from: normalizedFrom,
          to: [input.to],
          subject: input.subject,
          html: input.html,
          text: input.text,
        },
        recipient: input.to,
      }))
    ) {
      return { dispatched: true };
    }

    if (
      this.brevoApiKey &&
      (await this.dispatchHttpsJson({
        providerLabel: 'Brevo API',
        url: 'https://api.brevo.com/v3/smtp/email',
        headers: { 'api-key': this.brevoApiKey, Accept: 'application/json' },
        payload: {
          sender,
          to: [{ email: input.to }],
          subject: input.subject,
          htmlContent: input.html,
          textContent: input.text,
        },
        recipient: input.to,
      }))
    ) {
      return { dispatched: true };
    }

    if (
      this.webhookUrl &&
      (await this.dispatchHttpsJson({
        providerLabel: 'Mail webhook',
        url: this.webhookUrl,
        headers: this.webhookSecret
          ? { 'X-Mail-Secret': this.webhookSecret }
          : {},
        payload: {
          ...(this.webhookSecret ? { secret: this.webhookSecret } : {}),
          to: input.to,
          subject: input.subject,
          html: input.html,
          text: input.text,
          senderName: sender.name,
        },
        recipient: input.to,
      }))
    ) {
      return { dispatched: true };
    }

    if (!this.transporter) {
      const env = this.configService.get<string>('app.env') ?? 'development';
      if (env !== 'test') {
        this.logger.log(
          `[Mail Dev Fallback] Email prepared for ${input.to} | Subject: ${input.subject}`,
        );
      }
      return { dispatched: false };
    }

    try {
      await this.transporter.sendMail({
        from: normalizedFrom,
        to: input.to,
        subject: input.subject,
        html: input.html,
        text: input.text,
      });
      return { dispatched: true };
    } catch (error) {
      this.logger.error(
        `Failed to send email to ${input.to}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { dispatched: false };
    }
  }

  async sendVerificationUrlEmail(
    email: string,
    name: string,
    verifyUrl: string,
  ) {
    return this.sendEmail({
      to: email,
      subject: 'WAFAA Wear — Verify Your Email Address',
      text: `Hello ${name},\n\nWelcome to WAFAA Wear (Faith. Trust. Elegance.). Verify your email address:\n${verifyUrl}\n\nThis link expires soon.`,
      html: `<div style="font-family:Calibri,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#000;background:#fff;border:1px solid #e5e5e5"><h2 style="letter-spacing:0.16em;text-transform:uppercase;margin:0 0 12px">WAFAA Wear</h2><p>Hello ${name},</p><p>Thank you for joining <strong>WAFAA Wear</strong>. Please verify your email address to activate your account security features:</p><p style="margin:24px 0"><a href="${verifyUrl}" style="background:#000;color:#fff;padding:12px 24px;text-decoration:none;text-transform:uppercase;letter-spacing:0.12em;font-size:12px">Verify Email Address</a></p><p style="color:#666;font-size:12px">If you did not create a WAFAA Wear account, you can safely ignore this message.</p></div>`,
    });
  }

  async sendResetPasswordUrlEmail(
    email: string,
    name: string,
    resetUrl: string,
  ) {
    return this.sendEmail({
      to: email,
      subject: 'WAFAA Wear — Reset Your Password',
      text: `Hello ${name},\n\nReset your WAFAA Wear password using this single-use link:\n${resetUrl}\n\nIf you did not request this, please ignore this email.`,
      html: `<div style="font-family:Calibri,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#000;background:#fff;border:1px solid #e5e5e5"><h2 style="letter-spacing:0.16em;text-transform:uppercase;margin:0 0 12px">WAFAA Wear</h2><p>Hello ${name},</p><p>We received a request to reset your WAFAA Wear password. Click below to choose a new password:</p><p style="margin:24px 0"><a href="${resetUrl}" style="background:#000;color:#fff;padding:12px 24px;text-decoration:none;text-transform:uppercase;letter-spacing:0.12em;font-size:12px">Reset Password</a></p><p style="color:#666;font-size:12px">This link is single-use and expires shortly. Existing sessions are revoked once your password is updated.</p></div>`,
    });
  }

  async sendTwoFactorOtpEmail(email: string, name: string, otp: string) {
    return this.sendEmail({
      to: email,
      subject: 'WAFAA ADMIN SUITE — Two-Factor Verification Code',
      text: `Hello ${name},\n\nYour WAFAA Wear verification code is: ${otp}\nDo not share this code with anyone.`,
      html: `<div style="font-family:Calibri,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#000;background:#fff;border:1px solid #e5e5e5"><h2 style="letter-spacing:0.16em;text-transform:uppercase;margin:0 0 12px">WAFAA ADMIN SUITE</h2><p>Hello ${name},</p><p>Use the verification code below to complete your sign-in:</p><p style="font-size:28px;font-weight:bold;letter-spacing:0.25em;margin:20px 0">${otp}</p><p style="color:#666;font-size:12px">Never share this code. If you did not attempt to sign in, rotate your password immediately.</p></div>`,
    });
  }

  async sendOrderConfirmationEmail(params: {
    email: string;
    customerName: string;
    orderNumber: string;
    grandTotal: number;
    paymentMethod: string;
    trackingToken?: string | null;
  }) {
    const frontendUrl =
      this.configService.get<string>('app.frontendUrl') ??
      'http://localhost:3000';
    const trackUrl = `${frontendUrl}/track-order?orderNumber=${encodeURIComponent(params.orderNumber)}${
      params.trackingToken
        ? `&token=${encodeURIComponent(params.trackingToken)}`
        : ''
    }`;
    return this.sendEmail({
      to: params.email,
      subject: `WAFAA Wear — Order Confirmation (${params.orderNumber})`,
      text: `Hello ${params.customerName},\n\nYour WAFAA Wear order ${params.orderNumber} (BDT ${params.grandTotal}, ${params.paymentMethod}) has been received.\nTrack your order: ${trackUrl}`,
      html: `<div style="font-family:Calibri,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#000;background:#fff;border:1px solid #e5e5e5"><h2 style="letter-spacing:0.16em;text-transform:uppercase;margin:0 0 12px">WAFAA Wear</h2><p>Hello ${params.customerName},</p><p>Thank you for your order <strong>${params.orderNumber}</strong>.</p><p><strong>Total:</strong> BDT ${params.grandTotal} &middot; <strong>Payment:</strong> ${params.paymentMethod}</p><p style="margin:24px 0"><a href="${trackUrl}" style="background:#000;color:#fff;padding:12px 24px;text-decoration:none;text-transform:uppercase;letter-spacing:0.12em;font-size:12px">Track Order</a></p></div>`,
    });
  }

  async notifyUser(
    userId: string,
    type: string,
    title: string,
    message: string,
    metadata?: Record<string, unknown>,
  ) {
    return this.prisma.notification.create({
      data: {
        userId,
        type,
        title,
        message,
        metadata: metadata
          ? (metadata as Prisma.InputJsonValue)
          : Prisma.JsonNull,
      },
    });
  }

  async notifyAdmins(
    type: string,
    title: string,
    message: string,
    metadata?: Record<string, unknown>,
  ) {
    const admins = await this.prisma.user.findMany({
      where: { role: UserRole.admin, isActive: true, deletedAt: null },
      select: { id: true },
    });
    if (admins.length === 0) return;

    await this.prisma.notification.createMany({
      data: admins.map((admin) => ({
        userId: admin.id,
        type,
        title,
        message,
        metadata: metadata
          ? (metadata as Prisma.InputJsonValue)
          : Prisma.JsonNull,
      })),
    });
  }

  async findMyNotifications(userId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where: Prisma.NotificationWhereInput = { userId };

    const [items, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId, isRead: false } }),
    ]);

    return {
      items,
      meta: {
        ...buildPaginationMeta(page, limit, total),
        unreadCount,
      },
    };
  }

  async markAsRead(userId: string, notificationId: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });
    if (!existing) {
      throw new NotFoundException('Notification not found.');
    }
    return this.prisma.notification.update({
      where: { id: notificationId },
      data: { isRead: true },
    });
  }

  async markAllAsRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
    return { updatedCount: result.count };
  }
}
