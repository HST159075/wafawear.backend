import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

describe('HealthController', () => {
  it('returns live status', () => {
    const controller = new HealthController({} as PrismaService);
    const result = controller.live();
    expect(result.status).toBe('live');
    expect(typeof result.uptimeSeconds).toBe('number');
  });

  it('returns ok when database ping succeeds', async () => {
    const controller = new HealthController({
      ping: async () => true,
    } as unknown as PrismaService);
    const result = await controller.check();
    expect(result.status).toBe('ok');
    expect(result.database).toBe('connected');
  });

  it('throws 503 when database ping fails', async () => {
    const controller = new HealthController({
      ping: async () => false,
    } as unknown as PrismaService);
    await expect(controller.ready()).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
