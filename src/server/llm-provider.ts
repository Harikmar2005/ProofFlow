import { GoogleGenAI } from '@google/genai';

export type AgentProviderId = 'gemini' | 'mock';

export interface AgentLlmRequest {
  agentName: string;
  systemInstruction: string;
  prompt: string;
  signal?: AbortSignal;
}

export interface AgentLlmResponse {
  text: string;
  provider: AgentProviderId;
  model: string;
  isMock: boolean;
  latencyMs: number;
  interactionId?: string;
}

export interface AgentLlmProvider {
  readonly providerId: AgentProviderId;
  readonly model: string;
  readonly isMock: boolean;
  generate(request: AgentLlmRequest): Promise<AgentLlmResponse>;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';
export const MOCK_PROVIDER_MODEL = 'deterministic-mock-v1';

export class MissingProviderCredentialsError extends Error {
  constructor(provider: AgentProviderId, envVarName: string) {
    super(`Provider '${provider}' is not configured: missing server environment variable ${envVarName}.`);
    this.name = 'MissingProviderCredentialsError';
  }
}

export function isGeminiConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const key = env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

/**
 * Real server-side Gemini provider using @google/genai Interactions API.
 * Fails explicitly when credentials are missing or upstream errors occur;
 * never silently falls back to mock output.
 */
export function createGeminiProvider(options?: {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
}): AgentLlmProvider {
  const apiKey = (options?.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new MissingProviderCredentialsError('gemini', 'GEMINI_API_KEY');
  }

  const model = options?.model?.trim() || DEFAULT_GEMINI_MODEL;
  const timeoutMs = options?.timeoutMs ?? 25_000;
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: timeoutMs,
    },
  });

  return {
    providerId: 'gemini',
    model,
    isMock: false,
    async generate(request: AgentLlmRequest): Promise<AgentLlmResponse> {
      if (request.signal?.aborted) {
        const err = new Error(`Execution aborted before ${request.agentName} call.`);
        err.name = 'AbortError';
        throw err;
      }

      const started = Date.now();
      const maxAttempts = 2;
      let lastError: unknown;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const interaction = await ai.interactions.create({
            model,
            input: request.prompt,
            system_instruction: request.systemInstruction,
            store: false,
          });
          const text = (interaction.output_text ?? '').trim();
          if (!text) {
            throw new Error(`Gemini returned an empty response for ${request.agentName}.`);
          }
          return {
            text,
            provider: 'gemini',
            model,
            isMock: false,
            latencyMs: Math.max(1, Date.now() - started),
            interactionId: interaction.id,
          };
        } catch (err) {
          lastError = err;
          if (request.signal?.aborted) {
            const abortErr = new Error(`Execution aborted during ${request.agentName} call.`);
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          const status = (err as { status?: number })?.status;
          const retryable = status === 429 || (typeof status === 'number' && status >= 500);
          if (!retryable || attempt === maxAttempts - 1) {
            break;
          }
          await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
      }

      const message = lastError instanceof Error ? lastError.message : 'Upstream Gemini request failed.';
      throw new Error(`Gemini provider error (${request.agentName}): ${message}`);
    },
  };
}

/**
 * Deterministic offline mock provider for development, CI, and repeatable demos.
 * Responses are explicitly tagged with isMock: true and provider: 'mock'.
 */
export function createMockProvider(): AgentLlmProvider {
  return {
    providerId: 'mock',
    model: MOCK_PROVIDER_MODEL,
    isMock: true,
    async generate(request: AgentLlmRequest): Promise<AgentLlmResponse> {
      if (request.signal?.aborted) {
        const err = new Error(`Execution aborted before ${request.agentName} mock step.`);
        err.name = 'AbortError';
        throw err;
      }

      const started = Date.now();
      const snippet = request.prompt.replace(/\s+/g, ' ').trim().slice(0, 140);
      let text = '';

      switch (request.agentName) {
        case 'Planner Agent':
          text = `[MOCK] Plan generated for task: "${snippet}". Steps: (1) Query local knowledge index, (2) Analyze prompt coverage and structure, (3) Review findings against provenance rubric, (4) Synthesize concise final response.`;
          break;
        case 'Research Agent':
          text = `[MOCK] Research summary: Extracted architecture facts on RFC 8785 canonical JSON, SHA-256 hash chaining, domain-separated Merkle trees, and Ed25519 commitments relevant to "${snippet}".`;
          break;
        case 'Analysis Agent':
          text = `[MOCK] Analysis findings: Multi-agent causal ordering requires explicit parent_event_id references, canonical digest hashing (pf-ev-v2), and transactionally serialized sequence indices.`;
          break;
        case 'Reviewer Agent':
          text = `[MOCK] Review PASS: All findings reference tool-verified provenance artifacts. No policy violations or ungrounded claims detected. (Offline deterministic mock review.)`;
          break;
        case 'Final Response Agent':
          text = `[MOCK] Final Brief for "${snippet}": ProofFlow records every agent lifecycle event, tool invocation, and handoff into an RFC 8785 SHA-256 hash chain sealed by a domain-separated Merkle root and Ed25519 commitment. Note: Generated by deterministic mock provider (not a live LLM).`;
          break;
        default:
          text = `[MOCK] Completed ${request.agentName} task for "${snippet}".`;
          break;
      }

      return {
        text,
        provider: 'mock',
        model: MOCK_PROVIDER_MODEL,
        isMock: true,
        latencyMs: Math.max(1, Date.now() - started),
      };
    },
  };
}

export function resolveAgentProvider(providerId: AgentProviderId): AgentLlmProvider {
  if (providerId === 'gemini') {
    return createGeminiProvider();
  }
  if (providerId === 'mock') {
    return createMockProvider();
  }
  throw new Error(`Unsupported agent provider: ${String(providerId)}`);
}
