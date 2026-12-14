// In-memory S3 stand-in used by cloud-minio.mjs (and by hand: node test/fake-s3.mjs).
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { listen, readAll } from './cloud-helpers.mjs';

export async function startFakeS3({ accessKey }) {
	const objects = new Map();
	const ctl = { failPut: false };
	const etagOf = (b) => '"' + crypto.createHash('md5').update(b).digest('hex') + '"';
	const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const s3 = await listen(async (req, res) => {
	const auth = String(req.headers.authorization || '');
	if (!auth.startsWith('AWS4-HMAC-SHA256 Credential=' + accessKey + '/')) {
		res.writeHead(403);
		return res.end('<Error><Code>InvalidAccessKeyId</Code><Message>bad key</Message></Error>');
	}
	if (req.url.includes('+')) {
		// A real server may decode "+" differently from the signed "%20"; the client must never send it.
		res.writeHead(400);
		return res.end('<Error><Code>SignatureDoesNotMatch</Code><Message>plus sign on the wire</Message></Error>');
	}
	const u = new URL(req.url, 'http://x');
	const parts = u.pathname.split('/').slice(1);
	const bucket = decodeURIComponent(parts[0] || '');
	const key = parts.slice(1).map(decodeURIComponent).join('/');
	const body = await readAll(req);
	if (!bucket) return res.end('<ListAllMyBucketsResult><Buckets><Bucket><Name>docs</Name></Bucket><Bucket><Name>other</Name></Bucket></Buckets></ListAllMyBucketsResult>');
	if (bucket !== 'docs') {
		res.writeHead(404);
		return res.end('<Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message></Error>');
	}
	if (!key && req.method === 'GET') {
		const prefix = u.searchParams.get('prefix') || '';
		const folders = new Set();
		let contents = '';
		for (const [k, v] of objects) {
			if (!k.startsWith(prefix)) continue;
			const rest = k.slice(prefix.length);
			const i = rest.indexOf('/');
			if (i >= 0) folders.add(prefix + rest.slice(0, i + 1));
			else contents += '<Contents><Key>' + esc(k) + '</Key><Size>' + v.length + '</Size><ETag>' + esc(etagOf(v)) + '</ETag><LastModified>2026-12-10T00:00:00.000Z</LastModified></Contents>';
		}
		const cp = [...folders].map((f) => '<CommonPrefixes><Prefix>' + esc(f) + '</Prefix></CommonPrefixes>').join('');
		return res.end('<ListBucketResult><IsTruncated>false</IsTruncated>' + contents + cp + '</ListBucketResult>');
	}
	if (req.method === 'PUT') {
		if (ctl.failPut) {
			res.writeHead(503);
			return res.end('<Error><Code>ServiceUnavailable</Code><Message>down</Message></Error>');
		}
		objects.set(key, body);
		res.writeHead(200, { etag: etagOf(body) });
		return res.end();
	}
	const obj = objects.get(key);
	if (!obj) {
		res.writeHead(404);
		return res.end(req.method === 'HEAD' ? undefined : '<Error><Code>NoSuchKey</Code><Message>missing</Message></Error>');
	}
	res.writeHead(200, { etag: etagOf(obj), 'content-length': obj.length });
	res.end(req.method === 'HEAD' ? undefined : obj);
});
	return { ...s3, objects, ctl };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const s = await startFakeS3({ accessKey: process.env.FAKE_S3_KEY || 'TESTACCESSKEY' });
	console.log('fake S3 on ' + s.url);
}
