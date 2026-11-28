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
    note?: string;
  };
  deployment?: Record<string, unknown>;
  actions?: {
    version: number;
    agentTools: string[];
  };
}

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
  set_location: (args: { lat: number; lon: number; name?: string; region?: string }) => Promise<Record<string, unknown>>;
  set_time: (args: { isoTime?: string; offsetHours?: number }) => Promise<Record<string, unknown>>;
  set_camera_view: (args: { azimuthDeg: number; altitudeDeg: number; fovDeg?: number }) => Promise<Record<string, unknown>>;
  find_best_window: (args: { mode?: 'stargazing' | 'sunset' | 'both' }) => Promise<Record<string, unknown>>;
  scan_nearby_clear_skies: () => Promise<Record<string, unknown>>;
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

const SITE_TOOL_SCHEMAS: Record<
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
  }
};

export async function loadAgentArtifacts(): Promise<{
  manifest: AgentManifest;
  network: AgentNetworkSpec;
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

  return { manifest, network };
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

export class BrowserAgentRuntime {
  private network: AgentNetworkSpec;
  private frontAgentName: string;
  private actions: SiteActionHandlers;

  constructor(network: AgentNetworkSpec, frontAgentName: string, actions: SiteActionHandlers) {
    this.network = network;
    this.frontAgentName = frontAgentName;
    this.actions = actions;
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

    for (const ref of declaredTools) {
      if (typeof ref !== 'string') continue;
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
                  request: { type: 'string', description: 'Specific question or task for this specialist agent.' }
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
