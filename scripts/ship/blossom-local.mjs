import http from 'node:http';
import crypto from 'node:crypto';

export const startBlossom = (port, { publicBase = 'http://127.0.0.1:' + port } = {}) => {
  const blobs = new Map();
  const log = [];
  const state = { refuseDeletes: false, stallGets: false };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,PUT,DELETE,OPTIONS' };
  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    if (req.method === 'PUT' && req.url === '/upload') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        const sha = crypto.createHash('sha256').update(body).digest('hex');
        let auth = null;
        try { auth = JSON.parse(Buffer.from(String(req.headers.authorization || '').replace(/^Nostr /, ''), 'base64').toString()); } catch {}
        const claimed = auth && (auth.tags.find((t) => t[0] === 'x') || [])[1];
        if (!auth || auth.kind !== 24242 || claimed !== sha) { res.writeHead(401, cors); res.end('bad auth'); log.push({ rejected: sha }); return; }
        blobs.set(sha, { body, type: req.headers['content-type'] || 'application/octet-stream' });
        log.push({ stored: sha, bytes: body.length });
        res.writeHead(200, { ...cors, 'content-type': 'application/json' });
        res.end(JSON.stringify({ url: publicBase + '/' + sha, sha256: sha, size: body.length }));
      });
      return;
    }
    const sha = req.url.slice(1);
    if (req.method === 'DELETE') {
      let auth = null;
      try { auth = JSON.parse(Buffer.from(String(req.headers.authorization || '').replace(/^Nostr /, ''), 'base64').toString()); } catch {}
      const ok = auth && auth.kind === 24242 && (auth.tags.find((t) => t[0] === 't') || [])[1] === 'delete' && (auth.tags.find((t) => t[0] === 'x') || [])[1] === sha;
      if (state.refuseDeletes) { res.writeHead(403, cors); res.end('deletes are refused'); log.push({ refusedDelete: sha }); return; }
      if (!ok) { res.writeHead(401, cors); res.end('bad auth'); return; }
      blobs.delete(sha); log.push({ deleted: sha });
      res.writeHead(200, cors); res.end('');
      return;
    }
    const blob = blobs.get(sha);
    if (req.method === 'GET' && state.stallGets) return;
    if (req.method === 'GET' && blob) { res.writeHead(200, { ...cors, 'content-type': blob.type }); res.end(blob.body); return; }
    res.writeHead(404, cors); res.end('not found');
  });
  server.listen(port, '127.0.0.1');
  const local = (url) => url.replace(publicBase, 'http://127.0.0.1:' + port);
  const attach = async (page) => {
    await page.context().route(publicBase + '/**', async (route) => { const blob = blobs.get(new URL(route.request().url()).pathname.slice(1)); await route.fulfill(blob ? { status: 200, headers: { ...cors, 'content-type': blob.type }, body: blob.body } : { status: 404, headers: cors, body: 'not found' }); });
    await page.waitForFunction(() => window.appReady === true, null, { timeout: 40000 });
    await page.evaluate((server) => { window.__zellous.wireweave.media.servers = [server]; }, 'http://127.0.0.1:' + port);
  };
  return { server, blobs, log, state, local, attach, close: () => server.close() };
};
