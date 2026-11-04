import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const url = 'https://get.enterprisedb.com/postgresql/postgresql-17.6-1-windows-x64-binaries.zip';
const dest = process.argv[2] ?? 'D:/tools/postgresql-17.6.zip';

const response = await fetch(url);
if (!response.ok || !response.body) {
  throw new Error(`download failed: HTTP ${response.status}`);
}

const total = Number(response.headers.get('content-length') ?? 0);
let received = 0;
let lastReport = 0;

const source = Readable.fromWeb(response.body);
source.on('data', (chunk) => {
  received += chunk.length;
  if (received - lastReport >= 20 * 1024 * 1024) {
    lastReport = received;
    const pct = total ? ((received / total) * 100).toFixed(1) : '?';
    console.log(`progress ${pct}% (${(received / 1048576).toFixed(1)} MiB)`);
  }
});

await pipeline(source, fs.createWriteStream(dest));
console.log(`done: ${dest} ${fs.statSync(dest).size} bytes`);
