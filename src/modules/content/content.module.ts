import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Prisma, UserRole } from '@prisma/client';
import { IsArray, IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../../common/interfaces/api-response.interface.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditLogsService } from '../audit-logs/audit-logs.service.js';

export class UpsertPolicyPageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(150)
  slug?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  title!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(400)
  subtitle!: string;

  @ApiProperty({ type: [Object] })
  @IsArray()
  sections!: Array<{ heading: string; body: string }>;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;
}

@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogs: AuditLogsService,
  ) {}

  listPublicPolicies() {
    return this.prisma.policyPage.findMany({
      where: { isPublished: true },
      orderBy: { key: 'asc' },
    });
  }

  async getPublicPolicy(slugOrKey: string) {
    const page = await this.prisma.policyPage.findFirst({
      where: {
        isPublished: true,
        OR: [{ slug: slugOrKey }, { key: slugOrKey }],
      },
    });
    if (!page) throw new NotFoundException('Policy page not found.');
    return page;
  }

  adminListPolicies() {
    return this.prisma.policyPage.findMany({ orderBy: { key: 'asc' } });
  }

  async adminUpsertPolicy(
    admin: AuthenticatedUser,
    key: string,
    dto: UpsertPolicyPageDto,
  ) {
    const slug = dto.slug ?? key;
    const saved = await this.prisma.policyPage.upsert({
      where: { key },
      update: {
        slug,
        title: dto.title,
        subtitle: dto.subtitle,
        sections: dto.sections as unknown as Prisma.InputJsonValue,
        ...(dto.isPublished !== undefined
          ? { isPublished: dto.isPublished }
          : {}),
      },
      create: {
        key,
        slug,
        title: dto.title,
        subtitle: dto.subtitle,
        sections: dto.sections as unknown as Prisma.InputJsonValue,
        isPublished: dto.isPublished ?? true,
      },
    });

    await this.auditLogs.log({
      actorUserId: admin.id,
      actorEmail: admin.email,
      actorRole: UserRole.admin,
      action: 'POLICY_PAGE_UPDATED',
      entityType: 'PolicyPage',
      entityId: saved.id,
      details: { key },
    });

    return saved;
  }
}

@ApiTags('Content & Policies')
@Controller('content')
export class ContentController {
  constructor(private readonly contentService: ContentService) {}

  @Public()
  @Get('policies')
  @ApiOperation({ summary: 'List published storefront policy pages' })
  listPolicies() {
    return this.contentService.listPublicPolicies();
  }

  @Public()
  @Get('policies/:slugOrKey')
  @ApiOperation({ summary: 'Get a single published policy page by slug or key' })
  getPolicy(@Param('slugOrKey') slugOrKey: string) {
    return this.contentService.getPublicPolicy(slugOrKey);
  }
}

@ApiTags('Admin Content & Policies')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/content')
export class AdminContentController {
  constructor(private readonly contentService: ContentService) {}

  @Get('policies')
  @ApiOperation({ summary: 'List all policy pages (admin)' })
  listPolicies() {
    return this.contentService.adminListPolicies();
  }

  @Put('policies/:key')
  @ApiOperation({ summary: 'Create or update a policy page' })
  upsertPolicy(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('key') key: string,
    @Body() dto: UpsertPolicyPageDto,
  ) {
    return this.contentService.adminUpsertPolicy(admin, key, dto);
  }
}

@Module({
  controllers: [ContentController, AdminContentController],
  providers: [ContentService],
  exports: [ContentService],
})
export class ContentModule {}
