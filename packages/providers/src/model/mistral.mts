// The Mistral model provider: Mistral's API (https://docs.mistral.ai/api).
import { MODEL_ENV } from '@cedarloom/contracts/model';
import { hosted } from './hosted.mts';

export const mistral = hosted('mistral', MODEL_ENV.mistral.key, 'https://api.mistral.ai/v1', {
  'mistralai/Mistral-Large-4-1T-A52B': 'mistral-large-4',
});
