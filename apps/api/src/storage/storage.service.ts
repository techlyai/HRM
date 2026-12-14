import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { BadRequestException, Injectable } from '@nestjs/common';
import { createHmac, randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { safeEqual } from '../common/crypto';
import { config } from '../config';

export const ALLOWED_DOCUMENT_TYPES: Record<string, { ext: string; magic: (b: Buffer) => boolean }> = {
	'application/pdf': { ext: 'pdf', magic: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
	'image/png': { ext: 'png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
	'image/jpeg': { ext: 'jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
};
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/** Detect the real type from the file's leading bytes; the client-supplied MIME type is not trusted. */
export function sniffDocumentType(buf: Buffer): string | null {
	for (const [mime, def] of Object.entries(ALLOWED_DOCUMENT_TYPES)) if (def.magic(buf)) return mime;
	return null;
}

/**
 * Private document storage. Nothing is publicly addressable: downloads go through short-lived signed URLs
 * (HMAC-signed API URL for local disk, presigned GET for S3).
 */
@Injectable()
export class StorageService {
	private s3: S3Client | null = null;

	private get driver() {
		return config().STORAGE_DRIVER;
	}

	private client() {
		const c = config();
		if (!this.s3) {
			this.s3 = new S3Client({
				region: c.S3_REGION,
				credentials: c.S3_ACCESS_KEY_ID ? { accessKeyId: c.S3_ACCESS_KEY_ID, secretAccessKey: c.S3_SECRET_ACCESS_KEY ?? '' } : undefined,
			});
		}
		return this.s3;
	}

	private localPath(key: string) {
		if (!/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(pdf|png|jpg)$/.test(key) && !/^[a-f0-9-]{36}\/punch\/[a-f0-9-]{36}\.jpg$/.test(key)) throw new BadRequestException('Invalid storage key');
		return path.resolve(config().STORAGE_LOCAL_DIR, key);
	}

	async put(tenantId: string, buf: Buffer, mime: string): Promise<string> {
		const ext = ALLOWED_DOCUMENT_TYPES[mime].ext;
		const key = `${tenantId}/${randomUUID()}.${ext}`;
		if (this.driver === 's3') {
			await this.client().send(
				new PutObjectCommand({ Bucket: config().S3_BUCKET, Key: key, Body: buf, ContentType: mime, ServerSideEncryption: 'AES256' }),
			);
		} else {
			const p = this.localPath(key);
			await fs.mkdir(path.dirname(p), { recursive: true });
			await fs.writeFile(p, buf, { mode: 0o600 });
		}
		return key;
	}

	/** Store a punch selfie (JPEG only, checked by its leading bytes). */
	async putPunchPhoto(tenantId: string, buf: Buffer): Promise<string> {
		if (!ALLOWED_DOCUMENT_TYPES['image/jpeg'].magic(buf)) throw new BadRequestException('The photo must be a JPEG image');
		const key = `${tenantId}/punch/${randomUUID()}.jpg`;
		if (this.driver === 's3') {
			await this.client().send(new PutObjectCommand({ Bucket: config().S3_BUCKET, Key: key, Body: buf, ContentType: 'image/jpeg', ServerSideEncryption: 'AES256' }));
		} else {
			const p = this.localPath(key);
			await fs.mkdir(path.dirname(p), { recursive: true });
			await fs.writeFile(p, buf, { mode: 0o600 });
		}
		return key;
	}

	async read(key: string): Promise<Buffer> {
		if (this.driver === 's3') {
			const out = await this.client().send(new GetObjectCommand({ Bucket: config().S3_BUCKET, Key: key }));
			return Buffer.from(await out.Body!.transformToByteArray());
		}
		return fs.readFile(this.localPath(key));
	}

	private sign(key: string, exp: number, name: string) {
		return createHmac('sha256', config().JWT_SECRET).update(`file:${key}:${exp}:${name}`).digest('base64url');
	}

	/** Short-lived download URL (default 5 minutes). */
	async signedUrl(key: string, downloadName: string, ttlSeconds = 300): Promise<string> {
		if (this.driver === 's3') {
			return getSignedUrl(
				this.client(),
				new GetObjectCommand({
					Bucket: config().S3_BUCKET,
					Key: key,
					ResponseContentDisposition: `attachment; filename="${downloadName.replace(/"/g, '')}"`,
				}),
				{ expiresIn: ttlSeconds },
			);
		}
		const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
		const q = new URLSearchParams({ key, exp: String(exp), name: downloadName, sig: this.sign(key, exp, downloadName) });
		return `/api/public/files?${q.toString()}`;
	}

	verifySignature(key: string, exp: number, name: string, sig: string): boolean {
		if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
		return safeEqual(this.sign(key, exp, name), sig);
	}
}
