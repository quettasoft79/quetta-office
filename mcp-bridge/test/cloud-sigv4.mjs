// SigV4 against the worked examples in the AWS S3 documentation
// ("Signature Calculations for the Authorization Header: Transferring Payload in a Single Chunk").
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { S3Client } from '../server/cloud/s3.mjs';

const c = new S3Client({ endpoint: 'https://examplebucket.s3.amazonaws.com', region: 'us-east-1', accessKey: 'AKIAIOSFODNN7EXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' });
const when = new Date(Date.UTC(2013, 4, 24, 0, 0, 0));
const EMPTY = crypto.createHash('sha256').update('').digest('hex');
let passed = 0;
function sig(h) {
	return /Signature=([0-9a-f]+)/.exec(h.authorization)[1];
}

{
	const h = c.sign('GET', new URL('https://examplebucket.s3.amazonaws.com/test.txt'), EMPTY, { range: 'bytes=0-9' }, when);
	assert.equal(sig(h), 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
	passed++;
}
{
	const h = c.sign('GET', new URL('https://examplebucket.s3.amazonaws.com/?lifecycle'), EMPTY, {}, when);
	assert.equal(sig(h), 'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543');
	passed++;
}
{
	const h = c.sign('GET', new URL('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'), EMPTY, {}, when);
	assert.equal(sig(h), '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
	passed++;
}
{
	const body = Buffer.from('Welcome to Amazon S3.');
	const h = c.sign('PUT', new URL('https://examplebucket.s3.amazonaws.com/test%24file.text'), crypto.createHash('sha256').update(body).digest('hex'),
		{ date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, when);
	assert.equal(sig(h), '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
	passed++;
}
console.log('cloud-sigv4: ' + passed + ' passed');
