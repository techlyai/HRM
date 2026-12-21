import { BadRequestException, Controller, ForbiddenException, Get, Param, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuditService } from '../common/audit.service';
import { Admin, AdminAccess, AdminSession, ReqCtx, RequestContext } from '../common/auth';
import { REPORT_TYPES, ReportsService, ReportType } from './reports.service';

@Controller('admin/reports')
export class ReportsController {
	constructor(
		private readonly reports: ReportsService,
		private readonly audit: AuditService,
	) {}

	@AdminAccess('reports.view')
	@Get(':type')
	async get(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('type') type: string, @Query() q: Record<string, string>, @Res() res: Response) {
		if (!(REPORT_TYPES as readonly string[]).includes(type)) throw new BadRequestException('Unknown report');
		const format = q.format ?? 'json';
		if (format !== 'json' && !a.permissions.has('reports.export')) throw new ForbiddenException('Missing permission: reports.export');
		const report = await this.reports.build(a.tenantId, type as ReportType, q);
		if (format === 'json') return res.json(report);
		const base = (report.fileName ?? `${type}-report-${q.date ?? q.month ?? q.from ?? 'today'}`).replace(/[^\w-]/g, '');
		await this.audit.admin(a, ctx, { action: 'report.export', entity: 'Report', entityId: type, after: { format, ...q } });
		if (format === 'csv') {
			res.setHeader('Content-Type', 'text/csv; charset=utf-8');
			res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
			return res.send(this.reports.toCsv(report));
		}
		if (format === 'xlsx') {
			res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
			res.setHeader('Content-Disposition', `attachment; filename="${base}.xlsx"`);
			return res.send(await this.reports.toXlsx(report));
		}
		if (format === 'pdf') {
			res.setHeader('Content-Type', 'application/pdf');
			res.setHeader('Content-Disposition', `attachment; filename="${base}.pdf"`);
			return res.send(await this.reports.toPdf(report));
		}
		throw new BadRequestException('Unknown format');
	}
}
