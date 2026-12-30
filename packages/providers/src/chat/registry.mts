// The chat services by the name the user config's chat gives each.
import type { ChatName, ChatService } from '@cedarloom/contracts/chat';
import { discord } from './discord.mts';
import { slack } from './slack.mts';
import { telegram } from './telegram.mts';

export const CHAT_SERVICES: Record<ChatName, ChatService> = { telegram, discord, slack };
