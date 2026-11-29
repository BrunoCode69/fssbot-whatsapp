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
import {
  DiscordMusicManager,
  buildProgressBar,
  formatMusicDuration,
  type DiscordMusicManagerDeps,
  type MusicEventPayload,
  type MusicLoopMode,
  type MusicPlayResult,
  type MusicResolvedStream,
  type MusicStatusSnapshot,
  type MusicTrackInput,
  type MusicTrackSnapshot,
} from './DiscordMusicManager';

export {
  DiscordBot,
  DiscordMusicManager,
  buildProgressBar,
  formatMusicDuration,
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
export type {
  DiscordBotOptions,
  DiscordIntentKey,
  DiscordMusicManagerDeps,
  MusicEventPayload,
  MusicLoopMode,
  MusicPlayResult,
  MusicResolvedStream,
  MusicStatusSnapshot,
  MusicTrackInput,
  MusicTrackSnapshot,
};
