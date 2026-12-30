// The OpenRouter model provider: the default route to the hosted open models (https://openrouter.ai/docs/quickstart). Its /models
// answers without a key, so the probe asks /key too, which refuses a bad one.
import { MODEL_ENV } from '@cedarloom/contracts/model';
import { hosted } from './hosted.mts';

export const openrouter = hosted('openrouter', MODEL_ENV.openrouter.key, 'https://openrouter.ai/api/v1', {
  'moonshotai/Kimi-K3.1-Pro': 'moonshotai/kimi-k3.1-pro',
  'deepseek-ai/DeepSeek-V4-Pro-0813': 'deepseek/deepseek-v4-pro-0813',
  'zai-org/GLM-5.3': 'z-ai/glm-5.3',
  'Qwen/Qwen3.8-2.4T-A95B': 'qwen/qwen3.8-2.4t-a95b',
  'mistralai/Mistral-Large-4-1T-A52B': 'mistralai/mistral-large-4-0',
  'deepseek-ai/DeepSeek-V4.1-Flash-1214': 'deepseek/deepseek-v4.1-flash-1214',
  'zai-org/GLM-5.3-Flash': 'z-ai/glm-5.3-flash',
  'MiniMaxAI/MiniMax-M3.1-Flash': 'minimax/minimax-m3.1-flash',
  'Qwen/Qwen3-Coder-480B-A35B-Instruct': 'qwen/qwen3-coder',
  'Qwen/Qwen3.8-27B': 'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b': 'openai/gpt-oss-120b',
  'Qwen/Qwen3-Coder-Next': 'qwen/qwen3-coder-next',
  'Qwen/Qwen4-35B-A3B': 'qwen/qwen4-35b-a3b',
  'openai/gpt-oss-20b': 'openai/gpt-oss-20b',
}, '/key');
