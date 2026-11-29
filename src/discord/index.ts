import DiscordBot, { buildDiscordPayload, toDiscordEmbed, type DiscordBotOptions } from './DiscordBot';
import {
  buildDiscordComponentsV2,
  isComponentsV2Payload,
  normalizeV2RootNodes,
  parseDiscordColor,
} from './DiscordComponentsV2';
import {
  DEFAULT_DISCORD_INTENTS,
  DISCORD_INTENT_MAP,
  PRIVILEGED_DISCORD_INTENTS,
  resolveDiscordIntents,
  type DiscordIntentKey,
} from './DiscordIntents';

export {
  DiscordBot,
  buildDiscordComponentsV2,
  buildDiscordPayload,
  isComponentsV2Payload,
  normalizeV2RootNodes,
  parseDiscordColor,
  toDiscordEmbed,
  DEFAULT_DISCORD_INTENTS,
  DISCORD_INTENT_MAP,
  PRIVILEGED_DISCORD_INTENTS,
  resolveDiscordIntents,
};
export type { DiscordBotOptions, DiscordIntentKey };
