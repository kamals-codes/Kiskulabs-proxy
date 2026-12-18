const http = require('http');

const MASTER_PASSWORD = process.env.MASTER_PASSWORD || 'sk-kiskulabs-secret';

const PROVIDERS = [
  {
    name: 'Groq',
    url: 'https://groq.com',
    key: process.env.GROQ_KEY,
    model: 'llama-3.3-70b-versatile',
    cooldownUntil: 0
  },
  {
    name: 'Google AI Studio',
    url: 'https://googleapis.com',
    key: process.env.GOOGLE_KEY,
    model: 'gemini-2.5-flash',
    cooldownUntil: 0
  },
  {
    name: 'Xkiro',
    url: 'https://xkiro.com',
    key: process.env.XKIRO_KEY,
    model: 'openai/gpt-4o-mini',
    cooldownUntil: 0
  }
].filter(p => p.key);

let currentIndex = 0;

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(200); return res.end(); }

  // Health check for UptimeRobot (keeps Render awake 24/7)
  if (req.url === '/' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('KiskuLabs AI Proxy Online');
  }

  // Password protection
  const authHeader = req.headers['authorization'] || '';
  if (!authHeader.includes(MASTER_PASSWORD)) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'Unauthorized: Invalid Master Password' } }));
  }

  if (req.url.endsWith('/models') && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({
      object: 'list',
      data: [{ id: 'kiskulabs-stack', object: 'model', owned_by: 'kiskulabs' }]
    }));
  }

  if (req.url.endsWith('/chat/completions') && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body || '{}');
    const now = Date.now();

    for (let i = 0; i < PROVIDERS.length; i++) {
      const idx = (currentIndex + i) % PROVIDERS.length;
      const p = PROVIDERS[idx];

      // Skip if this provider recently hit a rate limit
      if (p.cooldownUntil > now) continue;

      try {
        const upstream = await fetch(p.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${p.key}`
          },
          body: JSON.stringify({ ...payload, model: p.model })
        });

        if (upstream.ok) {
          currentIndex = (idx + 1) % PROVIDERS.length;
          res.writeHead(upstream.status, {
            'Content-Type': upstream.headers.get('content-type') || 'application/json'
          });
          const reader = upstream.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(value);
          }
          return res.end();
        }

        // Put provider on 60-second cooldown if rate-limited (429) or quota exceeded
        if (upstream.status === 429 || upstream.status === 402) {
          p.cooldownUntil = Date.now() + 60000;
        }
        console.error(`[Auto-Switch] ${p.name} returned ${upstream.status}`);
      } catch (err) {
        console.error(`[Auto-Switch] ${p.name} error: ${err.message}`);
      }
    }

    res.writeHead(502, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'All providers are temporarily rate-limited or failed.' } }));
  }

  res.writeHead(404);
  res.end('Not found');
});

const PORT = process.env.PORT || 8000;
server.listen(PORT, () => console.log(`✅ KiskuLabs Proxy live on port ${PORT}`));
