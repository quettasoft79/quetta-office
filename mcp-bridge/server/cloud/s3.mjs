// Minimal S3 client for MinIO: AWS Signature V4, path-style addressing, no dependencies.
import crypto from 'node:crypto';

const EMPTY_SHA256 = crypto.createHash('sha256').update('').digest('hex');

export class S3Error extends Error {
	constructor(status, code, message) {
		super(message || code || 'HTTP ' + status);
		this.status = status;
		this.code = code || 'HTTP' + status;
	}
}

// RFC 3986 unreserved characters stay as they are; everything else is percent-encoded.
function uriEncode(s, keepSlash) {
	let out = encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
	if (keepSlash) out = out.replace(/%2F/g, '/');
	return out;
}

function hmac(key, data) {
	return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data) {
	return crypto.createHash('sha256').update(data).digest('hex');
}

function xmlUnescape(s) {
	return s
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-fA-F]+);/g, (m, n) => String.fromCodePoint(parseInt(n, 16)))
		.replace(/&amp;/g, '&');
}

function tagValues(xml, tag) {
	const re = new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>', 'g');
	const out = [];
	let m;
	while ((m = re.exec(xml))) out.push(xmlUnescape(m[1]));
	return out;
}

function blocks(xml, tag) {
	const re = new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>', 'g');
	const out = [];
	let m;
	while ((m = re.exec(xml))) out.push(m[1]);
	return out;
}

export function normalizeEndpoint(raw) {
	let u;
	try {
		u = new URL(String(raw || '').trim());
	} catch (e) {
		throw new S3Error(0, 'InvalidEndpoint', '엔드포인트 주소가 올바르지 않습니다 (예: https://minio.example.com:9000)');
	}
	if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new S3Error(0, 'InvalidEndpoint', '엔드포인트는 http:// 또는 https:// 로 시작해야 합니다');
	if (u.username || u.password) throw new S3Error(0, 'InvalidEndpoint', '엔드포인트 주소에 계정 정보를 넣지 마세요');
	return u.origin + u.pathname.replace(/\/+$/, '');
}

export class S3Client {
	constructor({ endpoint, region, accessKey, secretKey, sessionToken }) {
		if (!accessKey || !secretKey) throw new S3Error(0, 'MissingCredentials', '액세스 키와 시크릿 키가 필요합니다');
		this.endpoint = normalizeEndpoint(endpoint);
		this.region = region || 'us-east-1';
		this.accessKey = accessKey;
		this.secretKey = secretKey;
		this.sessionToken = sessionToken || '';
	}

	sign(method, url, payloadHash, extraHeaders, now = new Date()) {
		const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
		const day = amzDate.slice(0, 8);
		const headers = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
		if (this.sessionToken) headers['x-amz-security-token'] = this.sessionToken;
		for (const [k, v] of Object.entries(extraHeaders || {})) headers[k.toLowerCase()] = String(v);
		const names = Object.keys(headers).sort();
		const canonicalHeaders = names.map((n) => n + ':' + headers[n].trim() + '\n').join('');
		const signedHeaders = names.join(';');
		const query = [...url.searchParams.entries()]
			.map(([k, v]) => [uriEncode(k), uriEncode(v)])
			.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
			.map(([k, v]) => k + '=' + v)
			.join('&');
		const canonical = [method, url.pathname, query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
		const scope = day + '/' + this.region + '/s3/aws4_request';
		const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n');
		const key = hmac(hmac(hmac(hmac('AWS4' + this.secretKey, day), this.region), 's3'), 'aws4_request');
		const signature = crypto.createHmac('sha256', key).update(toSign).digest('hex');
		delete headers.host;
		headers.authorization = 'AWS4-HMAC-SHA256 Credential=' + this.accessKey + '/' + scope + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;
		return headers;
	}

	url(bucket, key, query) {
		let p = this.endpoint;
		if (bucket) p += '/' + uriEncode(bucket, false);
		if (key) p += '/' + uriEncode(key, true);
		else if (bucket) p += '/';
		const u = new URL(p);
		// The query goes on the wire exactly as it is signed: URLSearchParams would send a
		// space as "+" while SigV4 signs "%20", and servers differ in how they decode "+".
		u.search = Object.entries(query || {})
			.filter(([, v]) => v !== undefined && v !== '')
			.map(([k, v]) => uriEncode(k) + '=' + uriEncode(v))
			.join('&');
		return u;
	}

	async request(method, bucket, key, { query, body, headers } = {}) {
		const url = this.url(bucket, key, query);
		const payload = body ? Buffer.from(body) : null;
		const signed = this.sign(method, url, payload ? sha256Hex(payload) : EMPTY_SHA256, headers);
		let res;
		try {
			res = await fetch(url, { method, headers: signed, body: payload, redirect: 'manual' });
		} catch (e) {
			throw new S3Error(0, 'NetworkError', 'MinIO 에 연결하지 못했습니다: ' + (e.cause && e.cause.code ? e.cause.code : e.message));
		}
		if (res.status >= 300) {
			const text = method === 'HEAD' ? '' : await res.text();
			const code = tagValues(text, 'Code')[0];
			const message = tagValues(text, 'Message')[0];
			throw new S3Error(res.status, code || (res.status === 404 ? 'NoSuchKey' : res.status === 403 ? 'AccessDenied' : undefined), message);
		}
		return res;
	}

	async listBuckets() {
		const xml = await (await this.request('GET', '', '')).text();
		return tagValues(xml, 'Name');
	}

	async list(bucket, prefix, continuationToken, maxKeys) {
		const res = await this.request('GET', bucket, '', {
			query: { 'list-type': '2', delimiter: '/', prefix: prefix || '', 'continuation-token': continuationToken, 'max-keys': maxKeys ? String(maxKeys) : undefined }
		});
		const xml = await res.text();
		const folders = blocks(xml, 'CommonPrefixes').map((b) => tagValues(b, 'Prefix')[0]);
		const files = blocks(xml, 'Contents')
			.map((b) => ({
				key: tagValues(b, 'Key')[0],
				size: Number(tagValues(b, 'Size')[0] || 0),
				modified: tagValues(b, 'LastModified')[0] || '',
				etag: tagValues(b, 'ETag')[0] || ''
			}))
			.filter((f) => f.key !== prefix && !f.key.endsWith('/'));
		const truncated = tagValues(xml, 'IsTruncated')[0] === 'true';
		return { folders, files, next: truncated ? tagValues(xml, 'NextContinuationToken')[0] || '' : '' };
	}

	async head(bucket, key) {
		const res = await this.request('HEAD', bucket, key);
		return { etag: res.headers.get('etag') || '', size: Number(res.headers.get('content-length') || 0) };
	}

	async get(bucket, key) {
		const res = await this.request('GET', bucket, key);
		return { body: Buffer.from(await res.arrayBuffer()), etag: res.headers.get('etag') || '' };
	}

	async put(bucket, key, body, contentType) {
		const res = await this.request('PUT', bucket, key, { body, headers: { 'content-type': contentType || 'application/octet-stream' } });
		return { etag: res.headers.get('etag') || '' };
	}
}
