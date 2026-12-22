import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { chromium, firefox } from 'playwright';

// Resolve both export conditions from the packed SDK in the external consumer.
const entry = '@dtelecom/livekit-client/e2ee-worker';
const scripts = new Map([
  ['/classic.js', readFileSync(createRequire(import.meta.url).resolve(entry))],
  ['/module.js', readFileSync(new URL(import.meta.resolve(entry)))],
]);

// A blank page has an opaque origin. Use the same HTTP origin for the page and its workers.
const server = createServer((request, response) => {
  if (request.url === '/') {
    response.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html>');
  } else if (scripts.has(request.url)) {
    response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(scripts.get(request.url));
  } else {
    response.writeHead(404).end();
  }
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      for (const type of ['classic', 'module']) {
        const replies = await page.evaluate(async (type) => {
          const worker = new Worker(`/${type}.js`, { type });
          const init = {
            kind: 'init',
            data: {
              keyProviderOptions: {
                sharedKey: false,
                ratchetSalt: 'LKFrameEncryptionKey',
                ratchetWindowSize: 8,
              },
            },
          };
          const enable = (enabled) => ({ kind: 'enable', data: { enabled } });
          try {
            return await new Promise((resolve, reject) => {
              const messages = [init, enable(true), init, enable(false), init];
              const received = [];
              const timer = setTimeout(() => reject(new Error(`${type} worker timed out`)), 8000);
              worker.onerror = (error) => {
                clearTimeout(timer);
                reject(new Error(error.message || `${type} worker failed to load`));
              };
              worker.onmessage = ({ data }) => {
                received.push(data);
                if (received.length === messages.length) {
                  clearTimeout(timer);
                  resolve(received);
                }
              };
              for (const message of messages) worker.postMessage(message);
            });
          } finally {
            worker.terminate();
          }
        }, type);
        assert.deepEqual(
          replies,
          [false, true, true, false, false].map((enabled) => ({ kind: 'enable', data: { enabled } })),
        );
        console.log(`${engine.name()} verified the ${type} encryption worker.`);
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.close();
}
