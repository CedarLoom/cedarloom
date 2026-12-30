// The chat services by the name the user config's chat gives each.
import type { ChatService } from '@cedarloom/contracts/chat';
import { slack } from './slack.mts';
import { telegram } from './telegram.mts';

export const CHAT_SERVICES: Record<string, ChatService> = { telegram, slack };
