// The Alibaba Cloud model provider: Model Studio's OpenAI-compatible API, international region
// (https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope).
import { MODEL_ENV } from '@cedarloom/contracts/model';
import { hosted } from './hosted.mts';

export const alibaba = hosted('alibaba', MODEL_ENV.alibaba.key, 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', {
  'Qwen/Qwen4-35B-A3B': 'qwen4-35b-a3b',
});
