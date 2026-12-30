// The chat services by the name the user config's chat gives each.
import type { ChatService } from '@cedarloom/contracts/chat';
import { telegram } from './telegram.mts';

export const CHAT_SERVICES: Record<string, ChatService> = { telegram };
