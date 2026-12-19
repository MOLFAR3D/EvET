// Command line entry of NEXORA Neural Link.
//   node nexora-mcp.mjs --snapshot ~/nexora-snapshot.json           stdio, for Claude Desktop and other local clients
//   NEXORA_MCP_TOKEN=... node nexora-mcp.mjs --http 8765 --snapshot …  Streamable HTTP on 127.0.0.1 only
// Optional: --log <file> appends tool names and timings (never arguments or results).

import { appendFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import sdeFile from '../public/sde.json';
import industryFile from '../public/industry.json';
import pilotFile from '../public/capsuleer.json';
import missionsFile from '../public/missions.json';
import agentsFile from '../public/agents.json';
import type { SdeFile } from '../src/core/sde';
import { EsiClient } from '../src/data/esi';
import { Market } from './market';
import { createNexoraServer, type AccessEvent } from './nexora';

const args = process.argv.slice(2);
const arg = (name: string): string | null => {
  const i = args.indexOf(name);
  return i >= 0 ? (args[i + 1] ?? null) : null;
};
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write('NEXORA Neural Link (read-only MCP server)\n  --snapshot <file>  snapshot exported from NEXORA\n  --http <port>      Streamable HTTP on 127.0.0.1, needs NEXORA_MCP_TOKEN\n  --log <file>       access log: tool names and timings only\n');
  process.exit(0);
}

const logFile = arg('--log');
const onAccess = (e: AccessEvent) => {
  if (logFile) appendFileSync(logFile, `${e.at}\t${e.kind}\t${e.name}\t${e.ok ? 'ok' : 'error'}\t${e.ms}ms\n`);
};
// History shares the 100 per minute limit of the player's address with the game client: stay well below it.
const esi = new EsiClient({ historyPerMinute: 30, concurrency: 6 });
const market = new Market(esi);
const make = () => createNexoraServer({ sde: sdeFile as unknown as SdeFile, market, industry: industryFile, pilot: pilotFile, missions: missionsFile, agents: agentsFile, snapshotPath: arg('--snapshot'), onAccess });

const port = arg('--http');
if (!port) {
  await make().connect(new StdioServerTransport());
} else {
  const token = process.env.NEXORA_MCP_TOKEN ?? '';
  if (token.length < 24) {
    process.stderr.write('Для режиму HTTP задайте NEXORA_MCP_TOKEN: випадковий рядок, щонайменше 24 символи.\n');
    process.exit(1);
  }
  const allowed = (req: IncomingMessage) => {
    const got = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    const want = Buffer.from(token);
    return got.length === want.length && timingSafeEqual(got, want);
  };
  createServer(async (req, res) => {
    // Browsers on other sites must not reach the server through the player's machine (DNS rebinding).
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return void res.writeHead(403).end();
    if (req.url !== '/mcp') return void res.writeHead(404).end();
    if (!allowed(req)) return void res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end();
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > 1_000_000) return void res.writeHead(413).end();
      chunks.push(c as Buffer);
    }
    let body: unknown;
    try {
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
    } catch {
      return void res.writeHead(400).end();
    }
    // Stateless: a fresh server per request, nothing kept between calls.
    const server = make();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => void transport.close().then(() => server.close()));
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }).listen(Number(port), '127.0.0.1', () => process.stderr.write(`NEXORA Neural Link: http://127.0.0.1:${port}/mcp\n`));
}
