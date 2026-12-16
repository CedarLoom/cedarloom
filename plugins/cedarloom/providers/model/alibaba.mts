// The Alibaba Cloud model provider: Model Studio's OpenAI-compatible API, international region
// (https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope).
import { hosted } from './hosted.mts';

export const alibaba = hosted('alibaba', 'DASHSCOPE_API_KEY', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', {
  'Qwen/Qwen4-35B-A3B': 'qwen4-35b-a3b',
});
