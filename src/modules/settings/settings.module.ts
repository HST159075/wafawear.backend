import { Body, Controller, Get, Injectable, Module, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Prisma, UserRole } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEmail,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RequireRecentAuth } from '../../common/decorators/recent-auth.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';

export class UpdateSettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  storeName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tagline?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  logoUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  supportEmail?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  supportPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(50)
  taxRate?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  freeShippingThreshold?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  insideDhakaCharge?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  outsideDhakaCharge?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  socialLinks?: Record<string, string>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  seoDefaults?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  aboutContent?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [Object] })
  @IsOptional()
  @IsArray()
  faqContent?: Array<Record<string, unknown>>;
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) { }

  async getSettings() {
    const settings = await this.prisma.websiteSettings.upsert({
      where: { id: 'default' },
      update: {},
      create: {
        id: 'default',
        storeName: 'WAFAA Wear',
        tagline: 'Quiet Luxury Tailoring & Timeless Wardrobe Essentials',
        supportEmail: 'treasurepoint@gmail.com',
        supportPhone: '+8801887238025',
        address: 'Road 11, Banani, Dhaka 1213, Bangladesh',
        currency: 'BDT',
        taxRate: new Prisma.Decimal(0),
        freeShippingThreshold: new Prisma.Decimal(5000),
        insideDhakaCharge: new Prisma.Decimal(80),
        outsideDhakaCharge: new Prisma.Decimal(150),
        socialLinks: {},
        seoDefaults: {},
        aboutContent: {},
        faqContent: [],
      },
    });

    return {
      ...settings,
      taxRate: Number(settings.taxRate),
      freeShippingThreshold: Number(settings.freeShippingThreshold),
      insideDhakaCharge: Number(settings.insideDhakaCharge),
      outsideDhakaCharge: Number(settings.outsideDhakaCharge),
    };
  }

  async updateSettings(admin: AuthenticatedUser, dto: UpdateSettingsDto) {
    await this.getSettings();
    const updated = await this.prisma.websiteSettings.update({
      where: { id: 'default' },
      data: {
        ...(dto.storeName !== undefined ? { storeName: dto.storeName } : {}),
        ...(dto.tagline !== undefined ? { tagline: dto.tagline } : {}),
        ...(dto.logoUrl !== undefined ? { logoUrl: dto.logoUrl } : {}),
        ...(dto.supportEmail !== undefined
          ? { supportEmail: dto.supportEmail }
          : {}),
        ...(dto.supportPhone !== undefined
          ? { supportPhone: dto.supportPhone }
          : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
        ...(dto.taxRate !== undefined
          ? { taxRate: new Prisma.Decimal(dto.taxRate) }
          : {}),
        ...(dto.freeShippingThreshold !== undefined
          ? {
            freeShippingThreshold: new Prisma.Decimal(
              dto.freeShippingThreshold,
            ),
          }
          : {}),
        ...(dto.insideDhakaCharge !== undefined
          ? { insideDhakaCharge: new Prisma.Decimal(dto.insideDhakaCharge) }
          : {}),
        ...(dto.outsideDhakaCharge !== undefined
          ? { outsideDhakaCharge: new Prisma.Decimal(dto.outsideDhakaCharge) }
          : {}),
        ...(dto.socialLinks !== undefined
          ? { socialLinks: dto.socialLinks as Prisma.InputJsonValue }
          : {}),
        ...(dto.seoDefaults !== undefined
          ? { seoDefaults: dto.seoDefaults as Prisma.InputJsonValue }
          : {}),
        ...(dto.aboutContent !== undefined
          ? { aboutContent: dto.aboutContent as Prisma.InputJsonValue }
          : {}),
        ...(dto.faqContent !== undefined
          ? { faqContent: dto.faqContent as Prisma.InputJsonValue }
          : {}),
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'SETTINGS_UPDATED',
      entityType: 'WebsiteSettings',
      entityId: 'default',
    });

    return {
      ...updated,
      taxRate: Number(updated.taxRate),
      freeShippingThreshold: Number(updated.freeShippingThreshold),
      insideDhakaCharge: Number(updated.insideDhakaCharge),
      outsideDhakaCharge: Number(updated.outsideDhakaCharge),
    };
  }
}

@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) { }

  @Public()
  @Get('public')
  @ApiOperation({ summary: 'Get public storefront settings & shipping defaults' })
  getPublic() {
    return this.settingsService.getSettings();
  }
}

@ApiTags('Admin Settings')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/settings')
export class AdminSettingsController {
  constructor(private readonly settingsService: SettingsService) { }

  @Get()
  @ApiOperation({ summary: 'Get website settings (admin)' })
  getAdmin() {
    return this.settingsService.getSettings();
  }

  @Patch()
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Update website settings (admin)' })
  updateAdmin(
    @CurrentUser() admin: AuthenticatedUser,
    @Body() dto: UpdateSettingsDto,
  ) {
    return this.settingsService.updateSettings(admin, dto);
  }
}

@Module({
  controllers: [SettingsController, AdminSettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule { }
