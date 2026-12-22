// The Z.ai model provider: Z.ai's API (https://docs.z.ai/api-reference/introduction).
import { hosted } from './hosted.mts';

export const zai = hosted('zai', 'ZHIPU_API_KEY', 'https://api.z.ai/api/paas/v4', {
  'zai-org/GLM-5.3': 'glm-5.3',
  'zai-org/GLM-5.3-Flash': 'glm-5.3-flash',
});
