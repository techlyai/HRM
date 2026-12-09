import { Controller, Get } from '@nestjs/common';
import { Public } from './common/auth';
import { PrismaService } from './prisma/prisma.service';

@Controller('public/health')
export class HealthController {
	constructor(private readonly prisma: PrismaService) {}

	@Public()
	@Get()
	async health() {
		await this.prisma.$queryRaw`SELECT 1`;
		return { status: 'ok', time: new Date().toISOString() };
	}
}
