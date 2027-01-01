import {
  createAgentProvider,
  createAnthropicProvider,
  createOpenAiCompatibleProvider,
  type SaKitConfig,
  type SemanticProvider,
} from '../core/index.js';

/**
 * Общий резолвер семантического провайдера для CLI (`lint`, `semantic-calibrate`).
 * Ранее жил внутри `registerLintCommand`; вынесен без изменения поведения.
 */
export async function resolveSemanticProvider(
  mode: string,
  config: SaKitConfig,
  opts: { model?: string; baseUrl?: string; command?: string; agentArgs?: string[] },
): Promise<SemanticProvider | null> {
  if (mode === 'off') return null;
  if (mode === 'host') {
    throw new Error(
      'Семантика хоста (host) в CLI недоступна: используйте MCP-инструменты sa_semantic_start/submit в Cursor/OpenCode/вашем клиенте',
    );
  }
  if (mode === 'agent') {
    const command = opts.command ?? config.semantic.command;
    if (!command)
      throw new Error('Для --semantic agent укажите --agent-command <команда>, например opencode');
    return createAgentProvider({
      command,
      args: opts.agentArgs ?? config.semantic.args,
      timeoutMs: config.semantic.timeoutMs,
    });
  }
  if (mode === 'direct') {
    const model = opts.model ?? config.semantic.model ?? process.env.SA_KIT_LLM_MODEL;
    if (!model)
      throw new Error('Для --semantic direct укажите --model <модель> или env SA_KIT_LLM_MODEL');
    const apiKey = process.env[config.semantic.apiKeyEnv];
    const direct = {
      provider: config.semantic.provider,
      baseUrl: opts.baseUrl ?? config.semantic.baseUrl ?? process.env.SA_KIT_LLM_BASE_URL,
      model,
      apiKey,
      timeoutMs: config.semantic.timeoutMs,
      privacy: config.privacy,
    };
    return config.semantic.provider === 'anthropic'
      ? createAnthropicProvider(direct)
      : createOpenAiCompatibleProvider(direct);
  }
  throw new Error(
    `Неизвестный режим семантики "${mode}": ожидается off|direct|agent (host — только через MCP)`,
  );
}
