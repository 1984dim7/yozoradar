#!/usr/bin/env node
/**
 * Open Agentic Web artifact check (run after `npm run build`):
 *  1. every artifact in dist/ parses as JSON
 *  2. manifest actions.agentTools === runtime SITE_TOOL_SCHEMAS keys
 *  3. every network tool reference resolves to a site action, a network agent, or a declared peer
 *  4. no API-key-looking strings leak into published artifacts
 */
import { readFileSync } from 'node:fs';
import { importTsGroup } from './ts-import.mjs';

const FILES = [
  'dist/agent-manifest.json',
  'dist/networks/prestar_sky.network.json',
  'dist/links.json',
  'dist/.well-known/agent-card.json',
  'dist/peers/aurora-desk/agent-manifest.json',
  'dist/peers/aurora-desk/networks/aurora_desk.network.json'
];
const docs = {};
for (const f of FILES) {
  const raw = readFileSync(f, 'utf8');
  docs[f] = JSON.parse(raw);
  if (/(sk-[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|Bearer\s+[A-Za-z0-9._-]{12,})/.test(raw)) {
    console.error(`FAIL: possible secret in ${f}`);
    process.exit(1);
  }
  console.log('VALID:', f);
}

const { rt } = await importTsGroup({ rt: 'src/agent/runtime.ts' });
const schemaKeys = Object.keys(rt.SITE_TOOL_SCHEMAS).sort();
const manifest = docs['dist/agent-manifest.json'];
const network = docs['dist/networks/prestar_sky.network.json'];
const links = docs['dist/links.json'];
const declared = [...manifest.actions.agentTools].sort();
const errors = [];
if (JSON.stringify(schemaKeys) !== JSON.stringify(declared)) {
  errors.push(`manifest agentTools ${JSON.stringify(declared)} != runtime schemas ${JSON.stringify(schemaKeys)}`);
}
const agentNames = new Set(network.tools.map((t) => t.name));
const peers = links.networks?.[manifest.networks[0].name]?.peers ?? [];
const peerAliases = new Set(peers.map((p) => p.alias));
for (const node of network.tools) {
  for (const ref of node.tools ?? []) {
    const name = typeof ref === 'string' ? ref : ref.url;
    if (!schemaKeys.includes(name) && !agentNames.has(name) && !peerAliases.has(name)) {
      errors.push(`${node.name} references unknown tool "${name}"`);
    }
  }
}
if (!agentNames.has(manifest.networks[0].front_man)) errors.push('front_man missing from network');
const imports = (manifest.linking?.imports ?? []).map((p) => p.alias).sort();
if (JSON.stringify(imports) !== JSON.stringify([...peerAliases].sort())) errors.push('manifest.linking.imports != links.json peers');

if (errors.length) {
  for (const e of errors) console.error('FAIL:', e);
  process.exit(1);
}
console.log(`SYNC OK: ${schemaKeys.length} site actions, ${agentNames.size} agents, ${peerAliases.size} peer(s)`);
