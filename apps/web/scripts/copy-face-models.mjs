// Copies the face-api model weights the portal needs into public/models (served same-origin, no CDN).
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const src = join(dirname(require.resolve('@vladmandic/face-api/package.json')), 'model');
const dest = join(process.cwd(), 'public', 'models');
mkdirSync(dest, { recursive: true });
const wanted = ['tiny_face_detector_model', 'face_landmark_68_model', 'face_recognition_model'];
for (const f of readdirSync(src)) {
	if (!wanted.some((w) => f.startsWith(w + '.') || f.startsWith(w + '-'))) continue;
	if (!existsSync(join(dest, f))) copyFileSync(join(src, f), join(dest, f));
}
console.log('face models ready in public/models');
