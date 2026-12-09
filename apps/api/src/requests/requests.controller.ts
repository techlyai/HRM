import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { Admin, AdminAccess, AdminSession, ReqCtx, RequestContext } from '../common/auth';
import { RequestsService } from './requests.service';

@Controller('admin/requests')
export class RequestsAdminController {
	constructor(private readonly requests: RequestsService) {}

	@AdminAccess('requests.view')
	@Get()
	list(@Admin() a: AdminSession, @Query() q: Record<string, string>) {
		return this.requests.adminList(a, q);
	}

	/** Permission checks for the specific request type happen inside decide() (per type and per approval step). */
	@AdminAccess('requests.view')
	@HttpCode(200)
	@Post(':id/decision')
	decide(@Admin() a: AdminSession, @ReqCtx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
		return this.requests.decide(a, ctx, id, body);
	}
}
