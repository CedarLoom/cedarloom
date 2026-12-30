// The MiniMax model provider: MiniMax's API, probed at its OpenAI-compatible base URL
// (https://platform.minimax.io/docs/api-reference/text-openai-api).
import { MODEL_ENV } from '@cedarloom/contracts/model';
import { hosted } from './hosted.mts';

export const minimax = hosted('minimax', MODEL_ENV.minimax.key, 'https://api.minimax.io/v1', {
  'MiniMaxAI/MiniMax-M3.1-Flash': 'MiniMax-M3.1-Flash',
});
