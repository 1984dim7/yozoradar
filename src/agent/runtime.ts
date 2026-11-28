export interface AgentNodeSpec {
  name: string;
  function?: { description?: string };
  instructions: string;
  tools?: Array<string | { url: string; tools?: string[] }>;
}

export interface AgentNetworkSpec {
  metadata?: { description?: string; version?: string };
  tools: AgentNodeSpec[];
}

export interface AgentManifest {
  brand: string;
  networks: Array<{
    name: string;
    front_man: string;
    hocon: string;
    description: string;
    tags?: string[];
    sample_queries?: string[];
  }>;
  llm_router?: {
    base_url: string;
    mock?: boolean;
    byok_router?: string;
  };
  peer_policy?: {
    mode: string;
    deny_origins?: string[];
    note?: string;
  };
  linking?: {
    imports?: PeerLink[];
    [key: string]: unknown;
  };
  deployment?: Record<string, unknown>;
  actions?: {
    version: number;
    agentTools: string[];
  };
}

/** Cross-site peer network declared in links.json / manifest.linking.imports (WWAW MVP 0.3 §3.2). */
export interface PeerLink {
  alias: string;
  /** Peer agent-manifest.json URL — absolute (cross-origin, HTTPS) or relative to this site */
  url: string;
  network?: string;
  front_man?: string;
  description?: string;
}

export interface LinksFile {
  version: number;
  networks: Record<string, { peers?: PeerLink[] }>;
}

export interface PeerConsentRequest {
  alias: string;
  origin: string;
  manifestUrl: string;
  description?: string;
  request: string;
}

export type PeerConsentFn = (req: PeerConsentRequest) => Promise<boolean>;

export interface ByokProfile {
  providerId: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface AgentTraceStep {
  id: string;
  agent: string;
  kind: 'agent' | 'tool' | 'error';
  label: string;
  detail?: string;
}

export interface SiteActionHandlers {
  get_sky_report: () => Promise<Record<string, unknown>>;
  set_location: (args: {
    lat: number;
    lon: number;
    name?: string;
    region?: string;
  }) => Promise<Record<string, unknown>>;
  set_time: (args: { isoTime?: string; offsetHours?: number }) => Promise<Record<string, unknown>>;
  set_camera_view: (args: {
    azimuthDeg: number;
    altitudeDeg: number;
    fovDeg?: number;
  }) => Promise<Record<string, unknown>>;
  find_best_window: (args: { mode?: 'stargazing' | 'sunset' | 'both' }) => Promise<Record<string, unknown>>;
  scan_nearby_clear_skies: () => Promise<Record<string, unknown>>;
  aim_at_target: (args: {
    target: string;
    when?: 'auto' | 'now' | 'next_rise' | 'next_dark';
  }) => Promise<Record<string, unknown>>;
  set_display_options: (args: {
    constellations?: boolean;
    labels?: boolean;
    buildings?: boolean;
    viewMode?: 'eye' | 'photo';
    cinema?: boolean;
    autoPan?: boolean;
  }) => Promise<Record<string, unknown>>;
  get_live_cloud_crosscheck: () => Promise<Record<string, unknown>>;
}

export const BYOK_PROVIDERS = [
  {
    id: 'otari',
    label: 'Mozilla Otari (Default)',
    baseUrl: 'https://api.otari.ai/api/v1',
    defaultModel: 'alibaba/qwen3.8-flash'
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini'
  },
  {
    id: 'gemini',
    label: 'Google Gemini (OpenAI Compat)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash'
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash'
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-Compatible',
    baseUrl: '',
    defaultModel: ''
  }
];

const STORAGE_KEY = 'prestar.byok.profile.v1';

export function loadByokProfile(): ByokProfile {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ByokProfile>;
      if (parsed.baseUrl) {
        return {
          providerId: parsed.providerId || 'otari',
          baseUrl: parsed.baseUrl,
          model: parsed.model || 'alibaba/qwen3.8-flash',
          apiKey: parsed.apiKey || ''
        };
      }
    }
  } catch {
    // ignore storage read errors
  }
  return {
    providerId: 'otari',
    baseUrl: 'https://api.otari.ai/api/v1',
    model: 'alibaba/qwen3.8-flash',
    apiKey: ''
  };
}

export function saveByokProfile(profile: ByokProfile): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
}

export function clearByokProfile(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export const SITE_TOOL_SCHEMAS: Record<
  keyof SiteActionHandlers,
  { description: string; parameters: Record<string, unknown> }
> = {
  get_sky_report: {
    description:
      'Returns live telemetry for the active location and timestamp: coordinates, elevation, cloud cover (low/mid/high %), humidity, Bortle class, stargazing score, sunset glow score, Sun/Moon/Galactic Core positions, and visible planets.',
    parameters: { type: 'object', properties: {}, additionalProperties: false }
  },
  set_location: {
    description:
      'Moves the 3D observatory and map to a specific latitude and longitude worldwide and refreshes weather and terrain horizon data.',
    parameters: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: 'Latitude in decimal degrees (-90 to 90)' },
        lon: { type: 'number', description: 'Longitude in decimal degrees (-180 to 180)' },
        name: { type: 'string', description: 'Human-readable place name' },
        region: { type: 'string', description: 'Country or region label' }
      },
      required: ['lat', 'lon']
    }
  },
  set_time: {
    description:
      'Sets the 3D sky simulation clock either to an exact ISO-8601 timestamp or an offset in hours from now (0 to 72).',
    parameters: {
      type: 'object',
      properties: {
        isoTime: { type: 'string', description: 'Target ISO-8601 UTC timestamp' },
        offsetHours: { type: 'number', description: 'Hours from now (e.g. 5.5)' }
      }
    }
  },
  set_camera_view: {
    description:
      'Pans the 3D sky viewport toward a given azimuth (0=N, 90=E, 180=S, 270=W) and altitude (-5 to 85 degrees).',
    parameters: {
      type: 'object',
      properties: {
        azimuthDeg: { type: 'number', description: 'Azimuth angle in degrees (0-360)' },
        altitudeDeg: { type: 'number', description: 'Altitude angle in degrees (-5 to 85)' },
        fovDeg: { type: 'number', description: 'Optional field of view in degrees (35-100)' }
      },
      required: ['azimuthDeg', 'altitudeDeg']
    }
  },
  find_best_window: {
    description:
      'Scans the 72-hour forecast at the active location to find the optimal stargazing window and optimal sunset/sunrise glow window.',
    parameters: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['stargazing', 'sunset', 'both'],
          description: 'Which viewing windows to prioritize'
        }
      }
    }
  },
  scan_nearby_clear_skies: {
    description:
      'Scans 12 surrounding directions (55km and 110km) around the active location in a single batch weather + light-pollution query to recommend the clearest dark-sky destinations tonight.',
    parameters: { type: 'object', properties: {}, additionalProperties: false }
  },
  aim_at_target: {
    description:
      'Finds a celestial target by name (e.g. "Orion", "Saturn", "Milky Way Core", "Moon", "Vega", "Pleiades", "sunset", "sunrise", Japanese names also work), then aims the 3D sky at it. when="now" aims immediately; "next_rise" jumps the clock to the next time it clears the real terrain + building skyline; "next_dark" additionally requires astronomical darkness; "auto" (default) picks the sensible option. Sunset/sunrise are computed against the local mountain skyline. Returns the time, azimuth, altitude and skyline angle.',
    parameters: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description:
            'Target name: constellation, planet, bright star, Moon, Sun, Milky Way Core, sunset or sunrise'
        },
        when: {
          type: 'string',
          enum: ['auto', 'now', 'next_rise', 'next_dark'],
          description: 'When to view the target'
        }
      },
      required: ['target']
    }
  },
  set_display_options: {
    description:
      'Toggles 3D sky display layers: constellation stick figures, labels, 3D buildings, Eye vs Photo (long-exposure) mode, Cinema mode (hides all HUD for clean recording) and slow auto-pan.',
    parameters: {
      type: 'object',
      properties: {
        constellations: { type: 'boolean' },
        labels: { type: 'boolean' },
        buildings: { type: 'boolean' },
        viewMode: { type: 'string', enum: ['eye', 'photo'] },
        cinema: { type: 'boolean' },
        autoPan: { type: 'boolean' }
      },
      additionalProperties: false
    }
  },
  get_live_cloud_crosscheck: {
    description:
      'Returns which live geostationary satellite infrared layer (NASA GIBS GOES-East / GOES-West / Himawari) covers the active location, the latest radar frame time, and public webcam / satellite viewer links, and opens the map drawer with the live IR cloud overlay so the user can compare real clouds with the simulated sky.',
    parameters: { type: 'object', properties: {}, additionalProperties: false }
  }
};

/** Origins the user approved for peer contact in this browser session. */
const consentedPeerOrigins = new Set<string>();

function resolvePeerUrl(url: string): URL {
  const base = typeof document !== 'undefined' ? document.baseURI : 'http://localhost/';
  return new URL(url, base);
}

export function peerToolName(alias: string): string {
  return `peer__${alias.replace(/[^a-zA-Z0-9_]/g, '_')}`;
}

export async function loadAgentArtifacts(): Promise<{
  manifest: AgentManifest;
  network: AgentNetworkSpec;
  peers: PeerLink[];
}> {
  const manifestRes = await fetch('./agent-manifest.json');
  if (!manifestRes.ok) throw new Error('Failed to load agent-manifest.json');
  const manifest = (await manifestRes.json()) as AgentManifest;

  const primaryNet = manifest.networks[0];
  if (!primaryNet?.hocon) throw new Error('Manifest missing primary network definition');

  const netRes = await fetch(primaryNet.hocon);
  if (!netRes.ok) throw new Error(`Failed to load network definition (${primaryNet.hocon})`);
  const network = (await netRes.json()) as AgentNetworkSpec;

  // Validate front_man exists
  const frontExists = network.tools.some((t) => t.name === primaryNet.front_man);
  if (!frontExists) {
    throw new Error(`Invalid network: front_man "${primaryNet.front_man}" not found`);
  }

  // Optional cross-site peers (links.json is authoritative; manifest.linking.imports is the fallback)
  let peers: PeerLink[] = [];
  try {
    const linksRes = await fetch('./links.json');
    if (linksRes.ok) {
      const links = (await linksRes.json()) as LinksFile;
      peers = links.networks?.[primaryNet.name]?.peers ?? [];
    }
  } catch {
    // links.json optional
  }
  if (peers.length === 0) peers = manifest.linking?.imports ?? [];

  return { manifest, network, peers };
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface RuntimeOptions {
  peers?: PeerLink[];
  requestPeerConsent?: PeerConsentFn;
  denyOrigins?: string[];
}

export class BrowserAgentRuntime {
  private network: AgentNetworkSpec;
  private frontAgentName: string;
  private actions: SiteActionHandlers;
  private peers: PeerLink[];
  private requestPeerConsent?: PeerConsentFn;
  private denyOrigins: string[];

  constructor(
    network: AgentNetworkSpec,
    frontAgentName: string,
    actions: SiteActionHandlers,
    options: RuntimeOptions = {}
  ) {
    this.network = network;
    this.frontAgentName = frontAgentName;
    this.actions = actions;
    this.peers = options.peers ?? [];
    this.requestPeerConsent = options.requestPeerConsent;
    this.denyOrigins = options.denyOrigins ?? [];
  }

  private findPeer(ref: string): PeerLink | undefined {
    return this.peers.find((p) => p.alias === ref || peerToolName(p.alias) === ref);
  }

  /**
   * WWAW MVP 0.3 §3.2 cross-origin peer call: explicit per-origin user consent, CORS fetch of the
   * peer manifest + network, then the peer's front agent runs SANDBOXED (its instructions only, no
   * access to this site's actions or the user's location unless the concierge includes it in the request).
   */
  private async callPeer(
    peer: PeerLink,
    request: string,
    profile: ByokProfile,
    onTrace: (step: AgentTraceStep) => void,
    callerAgent: string
  ): Promise<Record<string, unknown>> {
    let manifestUrl: URL;
    try {
      manifestUrl = resolvePeerUrl(peer.url);
    } catch {
      return { error: `Invalid peer URL for ${peer.alias}` };
    }
    const isLocal = typeof location !== 'undefined' && manifestUrl.origin === location.origin;
    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(manifestUrl.hostname);
    if (!isLocal && manifestUrl.protocol !== 'https:' && !isLoopback) {
      return { error: 'Peer rejected: cross-origin peers must use HTTPS.' };
    }
    if (this.denyOrigins.includes(manifestUrl.origin)) {
      return { error: `Peer origin ${manifestUrl.origin} is on the deny list.` };
    }

    if (!consentedPeerOrigins.has(manifestUrl.origin)) {
      onTrace({
        id: `${Date.now()}-${Math.random()}`,
        agent: callerAgent,
        kind: 'agent',
        label: `Consent requested: ${peer.alias}`,
        detail: manifestUrl.origin
      });
      const allowed = this.requestPeerConsent
        ? await this.requestPeerConsent({
            alias: peer.alias,
            origin: manifestUrl.origin,
            manifestUrl: manifestUrl.href,
            description: peer.description,
            request
          })
        : false;
      if (!allowed) {
        onTrace({
          id: `${Date.now()}-${Math.random()}`,
          agent: callerAgent,
          kind: 'error',
          label: `Peer declined: ${peer.alias}`
        });
        return { error: 'The user declined contact with this peer network. Answer without it.' };
      }
      consentedPeerOrigins.add(manifestUrl.origin);
    }

    try {
      const mRes = await fetch(manifestUrl.href, { mode: 'cors', credentials: 'omit' });
      if (!mRes.ok) throw new Error(`manifest HTTP ${mRes.status}`);
      const peerManifest = (await mRes.json()) as AgentManifest;
      const netEntry = peerManifest.networks.find((n) => n.name === peer.network) ?? peerManifest.networks[0];
      if (!netEntry?.hocon) throw new Error('peer manifest has no network');
      const netUrl = new URL(netEntry.hocon, manifestUrl);
      if (netUrl.origin !== manifestUrl.origin)
        throw new Error('peer network must be served from the peer origin');
      const nRes = await fetch(netUrl.href, { mode: 'cors', credentials: 'omit' });
      if (!nRes.ok) throw new Error(`network HTTP ${nRes.status}`);
      const peerNet = (await nRes.json()) as AgentNetworkSpec;
      const frontName = peer.front_man ?? netEntry.front_man;
      const front = peerNet.tools.find((t) => t.name === frontName);
      if (!front) throw new Error(`peer front_man "${frontName}" not found`);

      onTrace({
        id: `${Date.now()}-${Math.random()}`,
        agent: callerAgent,
        kind: 'agent',
        label: `Peer: ${peerManifest.brand || peer.alias}`,
        detail: manifestUrl.origin
      });

      const sandboxPrompt = [
        `You are "${front.name}", a peer agent from ${manifestUrl.origin}, answering a request relayed by the Prestar sky concierge (another website) with the user's consent.`,
        'You have no tools. Answer only the request below, concisely, as plain text.',
        '--- Peer instructions ---',
        String(front.instructions).slice(0, 4000)
      ].join('\n');

      const endpoint = `${profile.baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${profile.apiKey.trim()}` },
        body: JSON.stringify({
          model: profile.model,
          temperature: 0.3,
          messages: [
            { role: 'system', content: sandboxPrompt },
            { role: 'user', content: request }
          ]
        })
      });
      if (!res.ok) throw new Error(`LLM router HTTP ${res.status}`);
      const json = await res.json();
      const answer = String(json.choices?.[0]?.message?.content ?? '').slice(0, 6000);
      return { peer: peer.alias, origin: manifestUrl.origin, response: answer || 'No response.' };
    } catch (e) {
      return { error: `Peer ${peer.alias} unavailable: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  private getNode(name: string): AgentNodeSpec | undefined {
    return this.network.tools.find((t) => t.name === name);
  }

  async run(
    userPrompt: string,
    profile: ByokProfile,
    onTrace: (step: AgentTraceStep) => void
  ): Promise<string> {
    if (!profile.apiKey.trim()) {
      throw new Error(
        'No LLM API key configured. Open AI Settings to enter your own key (BYOK), or use Instant Keyless Brief.'
      );
    }
    if (!profile.baseUrl.trim()) {
      throw new Error('Router base URL is required.');
    }

    return this.executeAgent(this.frontAgentName, userPrompt, profile, onTrace, 0, { count: 0 });
  }

  private async executeAgent(
    agentName: string,
    prompt: string,
    profile: ByokProfile,
    onTrace: (step: AgentTraceStep) => void,
    depth: number,
    budget: { count: number }
  ): Promise<string> {
    // Bounded execution per Open Agentic Web MVP Spec section 3.1
    if (depth > 3 || budget.count >= 14) {
      return 'Execution limit reached. Returning partial analysis.';
    }
    budget.count += 1;

    const node = this.getNode(agentName);
    if (!node) throw new Error(`Agent "${agentName}" not found in network.`);

    onTrace({
      id: `${Date.now()}-${Math.random()}`,
      agent: agentName,
      kind: 'agent',
      label: `Running ${agentName}`,
      detail: depth === 0 ? 'Front agent orchestration' : 'Delegated specialist'
    });

    // Build OpenAI function tool list from declared node.tools
    const openAiTools: Array<Record<string, unknown>> = [];
    const declaredTools = node.tools ?? [];

    for (const rawRef of declaredTools) {
      // {"url": "<peer alias>"} references a cross-site peer network (WWAW linking)
      const peerRef = typeof rawRef === 'string' ? this.findPeer(rawRef) : this.findPeer(rawRef.url);
      if (peerRef) {
        openAiTools.push({
          type: 'function',
          function: {
            name: peerToolName(peerRef.alias),
            description:
              `Cross-site peer agent network (${peerRef.alias}). ${peerRef.description ?? ''} Requires the user's consent; it cannot see this site's data, so include all needed context in the request.`.trim(),
            parameters: {
              type: 'object',
              properties: {
                request: { type: 'string', description: 'Self-contained question for the peer network.' }
              },
              required: ['request']
            }
          }
        });
        continue;
      }
      if (typeof rawRef !== 'string') continue;
      const ref = rawRef;
      if (ref in SITE_TOOL_SCHEMAS) {
        const schema = SITE_TOOL_SCHEMAS[ref as keyof SiteActionHandlers];
        openAiTools.push({
          type: 'function',
          function: {
            name: ref,
            description: schema.description,
            parameters: schema.parameters
          }
        });
      } else {
        const subAgent = this.getNode(ref);
        if (subAgent) {
          openAiTools.push({
            type: 'function',
            function: {
              name: subAgent.name,
              description: subAgent.function?.description || `Delegate task to ${subAgent.name}`,
              parameters: {
                type: 'object',
                properties: {
                  request: {
                    type: 'string',
                    description: 'Specific question or task for this specialist agent.'
                  }
                },
                required: ['request']
              }
            }
          });
        }
      }
    }

    const messages: ChatMessage[] = [
      { role: 'system', content: node.instructions },
      { role: 'user', content: prompt }
    ];

    const endpoint = `${profile.baseUrl.replace(/\/+$/, '')}/chat/completions`;

    for (let turn = 0; turn < 6; turn++) {
      const payload: Record<string, unknown> = {
        model: profile.model,
        messages,
        temperature: 0.3
      };
      if (openAiTools.length > 0) {
        payload.tools = openAiTools;
        payload.tool_choice = 'auto';
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${profile.apiKey.trim()}`
        },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`LLM router HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`);
      }

      const json = await res.json();
      const choice = json.choices?.[0]?.message;
      if (!choice) throw new Error('Empty response from LLM router.');

      const toolCalls = choice.tool_calls as ChatMessage['tool_calls'] | undefined;
      if (!toolCalls || toolCalls.length === 0) {
        return String(choice.content || 'No response.');
      }

      messages.push({
        role: 'assistant',
        content: choice.content ?? null,
        tool_calls: toolCalls
      });

      for (const tc of toolCalls) {
        const fnName = tc.function.name;
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }

        let resultObj: unknown;
        if (fnName in this.actions) {
          onTrace({
            id: `${Date.now()}-${Math.random()}`,
            agent: agentName,
            kind: 'tool',
            label: `Site action: ${fnName}`,
            detail: Object.keys(parsedArgs).length ? JSON.stringify(parsedArgs) : undefined
          });
          try {
            const handler = this.actions[fnName as keyof SiteActionHandlers] as (
              a: Record<string, unknown>
            ) => Promise<Record<string, unknown>>;
            resultObj = await handler(parsedArgs);
          } catch (e) {
            resultObj = { error: e instanceof Error ? e.message : String(e) };
          }
        } else if (this.findPeer(fnName)) {
          const peer = this.findPeer(fnName) as PeerLink;
          resultObj = await this.callPeer(
            peer,
            String(parsedArgs.request || prompt),
            profile,
            onTrace,
            agentName
          );
        } else if (this.getNode(fnName)) {
          const subPrompt = String(parsedArgs.request || prompt);
          const subAnswer = await this.executeAgent(fnName, subPrompt, profile, onTrace, depth + 1, budget);
          resultObj = { agent: fnName, response: subAnswer };
        } else {
          resultObj = { error: `Tool "${fnName}" is not registered.` };
        }

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(resultObj)
        });
      }
    }

    return 'Completed multi-agent reasoning steps.';
  }
}
