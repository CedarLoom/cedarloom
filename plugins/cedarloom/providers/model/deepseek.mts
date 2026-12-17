// The DeepSeek model provider: DeepSeek's API (https://api-docs.deepseek.com/quick_start/pricing), whose deepseek-flash serves V4.1 Flash.
import { hosted } from './hosted.mts';

export const deepseek = hosted('deepseek', 'DEEPSEEK_API_KEY', 'https://api.deepseek.com', {
  'deepseek-ai/DeepSeek-V4-Pro-0813': 'deepseek-v4-pro',
  'deepseek-ai/DeepSeek-V4.1-Flash-1214': 'deepseek-flash',
});
