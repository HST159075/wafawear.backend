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

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private transporter: ReturnType<typeof nodemailer.createTransport> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {
    const host = this.configService.get<string>('smtp.host');
    const port = this.configService.get<number>('smtp.port') ?? 587;
    const user = this.configService.get<string>('smtp.user');
    const pass = this.configService.get<string>('smtp.password');

    if (host && user && pass) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      });
    }
  }

  async sendEmail(input: SendEmailInput): Promise<{ dispatched: boolean }> {
    const from =
      this.configService.get<string>('smtp.from') ??
      'noreply@wafaawear.com';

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
        from,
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

  async sendVerificationEmail(email: string, name: string, rawToken: string) {
    const frontendUrl =
      this.configService.get<string>('app.frontendUrl') ??
      'http://localhost:3000';
    const verifyUrl = `${frontendUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
    return this.sendVerificationUrlEmail(email, name, verifyUrl);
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

  async sendPasswordResetEmail(email: string, name: string, rawToken: string) {
    const frontendUrl =
      this.configService.get<string>('app.frontendUrl') ??
      'http://localhost:3000';
    const resetUrl = `${frontendUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
    return this.sendResetPasswordUrlEmail(email, name, resetUrl);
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
      params.trackingToken ? `&token=${encodeURIComponent(params.trackingToken)}` : ''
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
