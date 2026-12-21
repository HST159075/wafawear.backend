import {
  Controller,
  Get,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Combined API and database health check' })
  @ApiResponse({ status: 200, description: 'Service and database healthy' })
  async check() {
    const dbHealthy = await this.prisma.ping();
    if (!dbHealthy) {
      throw new ServiceUnavailableException('Database connection unavailable');
    }
    return {
      status: 'ok',
      service: 'wafaa-wear-api',
      database: 'connected',
      timestamp: new Date().toISOString(),
    };
  }

  @Public()
  @Get('live')
  @ApiOperation({ summary: 'Liveness probe' })
  live() {
    return {
      status: 'live',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }

  @Public()
  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe (verifies PostgreSQL)' })
  async ready() {
    const dbHealthy = await this.prisma.ping();
    if (!dbHealthy) {
      throw new ServiceUnavailableException('Database not ready');
    }
    return {
      status: 'ready',
      database: 'ready',
      timestamp: new Date().toISOString(),
    };
  }
}
