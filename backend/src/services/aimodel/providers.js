/**
 * The AI providers a person can connect with their own key.
 *
 * All but Anthropic speak the same language (OpenAI's chat completions), so a
 * provider is an address and a few quirks. Addresses and answers to a wrong key
 * were checked one by one in January 2027.
 *
 *   free        said only where the provider publishes a free plan
 *   checkKey    an address that accepts only a valid key. Needed where the list
 *               of models is public and proves nothing about the key
 *   openList    the list is public and there is no such address either, so a
 *               first small question has to prove the key
 *   tokensField what this provider calls the longest allowed answer
 */
export const PROVIDERS = [
  { id: "gemini", name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", keys: "https://aistudio.google.com/apikey", free: "Has a free plan" },
  { id: "groq", name: "Groq", url: "https://api.groq.com/openai/v1", keys: "https://console.groq.com/keys", free: "Has a free plan", tokensField: "max_completion_tokens" },
  { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1", keys: "https://openrouter.ai/settings/keys", free: "Has free models", checkKey: "https://openrouter.ai/api/v1/key" },
  { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1", keys: "https://platform.openai.com/api-keys", tokensField: "max_completion_tokens" },
  { id: "anthropic", name: "Anthropic Claude", url: "https://api.anthropic.com/v1", keys: "https://platform.claude.com/settings/keys" },
  { id: "mistral", name: "Mistral", url: "https://api.mistral.ai/v1", keys: "https://console.mistral.ai/api-keys" },
  { id: "deepseek", name: "DeepSeek", url: "https://api.deepseek.com/v1", keys: "https://platform.deepseek.com/api_keys" },
  { id: "xai", name: "xAI Grok", url: "https://api.x.ai/v1", keys: "https://console.x.ai" },
  { id: "cerebras", name: "Cerebras", url: "https://api.cerebras.ai/v1", keys: "https://cloud.cerebras.ai", tokensField: "max_completion_tokens" },
  { id: "ollama", name: "Ollama Cloud", url: "https://ollama.com/v1", keys: "https://ollama.com/settings/keys", openList: true },
  { id: "nvidia", name: "NVIDIA", url: "https://integrate.api.nvidia.com/v1", keys: "https://build.nvidia.com", openList: true },
  { id: "huggingface", name: "Hugging Face", url: "https://router.huggingface.co/v1", keys: "https://huggingface.co/settings/tokens", checkKey: "https://huggingface.co/api/whoami-v2" },
  { id: "together", name: "Together AI", url: "https://api.together.ai/v1", keys: "https://api.together.ai/settings/api-keys" },
  { id: "fireworks", name: "Fireworks", url: "https://api.fireworks.ai/inference/v1", keys: "https://app.fireworks.ai/settings/users/api-keys" },
  { id: "cohere", name: "Cohere", url: "https://api.cohere.ai/compatibility/v1", keys: "https://dashboard.cohere.com/api-keys" },
  { id: "moonshot", name: "Moonshot Kimi", url: "https://api.moonshot.ai/v1", keys: "https://platform.moonshot.ai/console/api-keys" },
  { id: "qwen", name: "Alibaba Qwen", url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", keys: "https://modelstudio.console.alibabacloud.com" },
  { id: "zai", name: "Z.ai GLM", url: "https://api.z.ai/api/paas/v4", keys: "https://z.ai/manage-apikey/apikey-list" },
  { id: "sambanova", name: "SambaNova", url: "https://api.sambanova.ai/v1", keys: "https://cloud.sambanova.ai/apis", openList: true },
  { id: "deepinfra", name: "DeepInfra", url: "https://api.deepinfra.com/v1/openai", keys: "https://deepinfra.com/dash/api_keys" },
  { id: "vercel", name: "Vercel AI Gateway", url: "https://ai-gateway.vercel.sh/v1", keys: "https://vercel.com/ai-gateway" },
  { id: "custom", name: "My own Ollama or another address", url: null, keys: null, openList: true },
];
export const providerOf = (id) => PROVIDERS.find((p) => p.id === id);
