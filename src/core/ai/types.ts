/** The one shape of a conversation that every provider adapter translates to and from (S19). */
export interface ToolDef { name: string; description: string; /** JSON Schema of the arguments (type object). */ schema: Record<string, unknown> }
export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export type Msg =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; calls: ToolCall[] }
  | { role: 'tool'; results: { id: string; name: string; content: string; isError?: boolean }[] };

export interface Request { system: string; messages: Msg[]; tools: ToolDef[]; maxTokens: number }
export interface Reply { text: string; calls: ToolCall[]; usage: { input: number; output: number }; stop: string }

export interface Conn { baseUrl: string; key: string; model: string; timeoutMs: number; anthropicVersion: string }
export type Fetcher = typeof fetch;

export class ProviderError extends Error {
  constructor(public code: 'NETWORK' | 'HTTP' | 'BAD_ANSWER', message: string, public status?: number) { super(message); }
}
