// The Moonshot AI model provider: the Kimi API (https://platform.kimi.ai/docs/guide/kimi-k3-quickstart).
import { hosted } from './hosted.mts';

export const moonshotai = hosted('moonshotai', 'MOONSHOT_API_KEY', 'https://api.moonshot.ai/v1', {
  'moonshotai/Kimi-K3.1-Pro': 'kimi-k3.1-pro',
});
