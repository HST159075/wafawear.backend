import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Injectable,
  Module,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail } from 'class-validator';
import { Public } from '../../common/decorators/public.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { buildPaginationMeta, PaginationQueryDto } from '../../common/dto/pagination.dto.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export class NewsletterEmailDto {
  @ApiProperty({ example: 'subscriber@example.com' })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email!: string;
}

@Injectable()
export class NewsletterService {
  constructor(private readonly prisma: PrismaService) {}

  async subscribe(email: string) {
    const sub = await this.prisma.newsletterSubscriber.upsert({
      where: { email },
      update: { isSubscribed: true, unsubscribedAt: null },
      create: { email, isSubscribed: true },
    });
    return { subscribed: true, email: sub.email };
  }

  async unsubscribe(email: string) {
    const existing = await this.prisma.newsletterSubscriber.findUnique({
      where: { email },
    });
    if (existing) {
      await this.prisma.newsletterSubscriber.update({
        where: { email },
        data: { isSubscribed: false, unsubscribedAt: new Date() },
      });
    }
    return { subscribed: false, email };
  }

  async adminList(query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.newsletterSubscriber.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.newsletterSubscriber.count(),
    ]);

    return { items, meta: buildPaginationMeta(page, limit, total) };
  }

  async exportCsv(): Promise<string> {
    const rows = await this.prisma.newsletterSubscriber.findMany({
      where: { isSubscribed: true },
      orderBy: { createdAt: 'desc' },
    });
    const lines = ['email,subscribedAt'];
    for (const r of rows) {
      lines.push(`"${r.email.replace(/"/g, '""')}",${r.createdAt.toISOString()}`);
    }
    return lines.join('\n');
  }
}

@ApiTags('Newsletter')
@Controller('newsletter')
export class NewsletterController {
  constructor(private readonly newsletterService: NewsletterService) {}

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('subscribe')
  @ApiOperation({ summary: 'Subscribe to editorial newsletter' })
  subscribe(@Body() dto: NewsletterEmailDto) {
    return this.newsletterService.subscribe(dto.email);
  }

  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('unsubscribe')
  @ApiOperation({ summary: 'Unsubscribe from editorial newsletter' })
  unsubscribe(@Body() dto: NewsletterEmailDto) {
    return this.newsletterService.unsubscribe(dto.email);
  }
}

@ApiTags('Admin Newsletter')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/newsletter')
export class AdminNewsletterController {
  constructor(private readonly newsletterService: NewsletterService) {}

  @Get('subscribers')
  @ApiOperation({ summary: 'List paginated newsletter subscribers' })
  list(@Query() query: PaginationQueryDto) {
    return this.newsletterService.adminList(query);
  }

  @Get('subscribers/export')
  @Header('Content-Type', 'text/csv')
  @Header(
    'Content-Disposition',
    'attachment; filename="newsletter-subscribers.csv"',
  )
  @ApiOperation({ summary: 'Export active newsletter subscribers as CSV' })
  exportCsv() {
    return this.newsletterService.exportCsv();
  }
}

@Module({
  controllers: [NewsletterController, AdminNewsletterController],
  providers: [NewsletterService],
  exports: [NewsletterService],
})
export class NewsletterModule {}
