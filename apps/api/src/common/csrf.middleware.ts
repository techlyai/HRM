import { ForbiddenException, Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

/**
 * Session cookies are SameSite=Lax. In addition, every state-changing request must carry the
 * X-HRM-Client header: browsers will not send custom headers cross-site without a CORS preflight,
 * which this API never grants, so forged form posts are rejected.
 */
@Injectable()
export class CsrfMiddleware implements NestMiddleware {
	use(req: Request, _res: Response, next: NextFunction) {
		const safe = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
		const exempt = req.originalUrl.startsWith('/api/public/webhooks/');
		if (!safe && !exempt && req.headers['x-hrm-client'] !== '1') {
			throw new ForbiddenException('Missing client header');
		}
		next();
	}
}
