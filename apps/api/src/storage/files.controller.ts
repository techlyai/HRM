import { Controller, ForbiddenException, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../common/auth';
import { StorageService } from './storage.service';

@Controller('public/files')
export class FilesController {
	constructor(private readonly storage: StorageService) {}

	/** Serves a private file only with a valid, unexpired HMAC signature. */
	@Public()
	@Get()
	async download(@Query() q: Record<string, string>, @Res() res: Response) {
		const exp = Number(q.exp);
		if (!q.key || !q.sig || !q.name || !this.storage.verifySignature(q.key, exp, q.name, q.sig)) {
			throw new ForbiddenException('This download link is invalid or has expired');
		}
		const buf = await this.storage.read(q.key);
		const ext = q.key.split('.').pop();
		res.setHeader('Content-Type', ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg');
		res.setHeader('Content-Disposition', `attachment; filename="${q.name.replace(/[^\w.\- ]/g, '_')}"`);
		res.setHeader('X-Content-Type-Options', 'nosniff');
		res.setHeader('Cache-Control', 'private, no-store');
		res.send(buf);
	}
}
