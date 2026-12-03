import {
  ActionRowBuilder,
  ActivityType,
  AttachmentBuilder,
  ChannelType,
  Client as DiscordJSClient,
  EmbedBuilder,
  Events,
  ForumChannel,
  GatewayIntentBits,
  MessageFlags,
  ModalBuilder,
  NewsChannel,
  Partials,
  PermissionFlagsBits,
  StageChannel,
  TextChannel,
  TextInputBuilder,
  TextInputStyle,
  ThreadChannel,
  VoiceChannel,
  WebhookClient,
  type Interaction,
  type Message as DiscordJSMessage,
} from 'discord.js';
import BotEvents from '../bot/BotEvents';
import { BotStatus } from '../bot/BotStatus';
import type IBot from '../bot/IBot';
import type IAuth from '../client/IAuth';
import AudioMessage from '../messages/AudioMessage';
import ButtonMessage from '../messages/ButtonMessage';
import ContactMessage from '../messages/ContactMessage';
import FileMessage from '../messages/FileMessage';
import ImageMessage from '../messages/ImageMessage';
import ListMessage from '../messages/ListMessage';
import LocationMessage from '../messages/LocationMessage';
import MediaMessage, { type Media } from '../messages/MediaMessage';
import Message, { MessageType } from '../messages/Message';
import PollMessage, { PollAction } from '../messages/PollMessage';
import PollUpdateMessage from '../messages/PollUpdateMessage';
import ReactionMessage from '../messages/ReactionMessage';
import StickerMessage from '../messages/StickerMessage';
import TextMessage from '../messages/TextMessage';
import VideoMessage from '../messages/VideoMessage';
import Call from '../models/Call';
import Chat from '../modules/chat/Chat';
import ChatStatus from '../modules/chat/ChatStatus';
import ChatType from '../modules/chat/ChatType';
import User from '../modules/user/User';
import type UserAction from '../modules/user/UserAction';
import type UserEvent from '../modules/user/UserEvent';
import {
  type MediaDownloadOptions,
  createMediaTooLargeError,
  downloadMediaFromURL,
  downloadMediaFromURLToFile,
  getMediaMaxBytes,
  isHttpUrl,
  toMediaNumber,
} from '../utils/MediaUtils';
import {
  buildDiscordButtonRows,
  buildDiscordComponentsV2,
  buildDiscordSelectRow,
  isComponentsV2Payload,
  mergeMessageFlags,
  parseDiscordColor,
} from './DiscordComponentsV2';
import { resolveDiscordIntents } from './DiscordIntents';
import {
  DiscordMusicManager,
  type MusicEventPayload,
  type MusicPlayResult,
  type MusicStatusSnapshot,
  type MusicTrackInput,
  type MusicTrackSnapshot,
} from './DiscordMusicManager';

const SLASH_OPTION_TYPES: Record<string, number> = {
  subcommand: 1, sub_command: 1, subcommand_group: 2, sub_command_group: 2,
  string: 3, text: 3, integer: 4, int: 4, boolean: 5, bool: 5,
  user: 6, channel: 7, role: 8, mentionable: 9, number: 10, float: 10, attachment: 11, file: 11,
};

function normalizeSlashOption(opt: any): any {
  if (!opt || typeof opt !== 'object') return opt;
  const numericType = typeof opt.type === 'number'
    ? opt.type
    : SLASH_OPTION_TYPES[String(opt.type ?? 'string').trim().toLowerCase()] ?? 3;
  return {
    ...opt,
    type: numericType,
    ...(Array.isArray(opt.options) ? { options: opt.options.map(normalizeSlashOption) } : {}),
  };
}

export interface DiscordBotOptions {
  intents?: string[] | number | null;
}

const ACTIVITY_TYPES: Record<string, ActivityType> = {
  playing: ActivityType.Playing,
  jogando: ActivityType.Playing,
  streaming: ActivityType.Streaming,
  listening: ActivityType.Listening,
  ouvindo: ActivityType.Listening,
  watching: ActivityType.Watching,
  assistindo: ActivityType.Watching,
  competing: ActivityType.Competing,
  competindo: ActivityType.Competing,
};

export function toDiscordEmbed(spec: any): EmbedBuilder {
  const embed = new EmbedBuilder();
  if (!spec || typeof spec !== 'object') return embed;
  if (spec.title) embed.setTitle(String(spec.title).slice(0, 256));
  if (spec.description) embed.setDescription(String(spec.description).slice(0, 4096));
  if (spec.url) embed.setURL(String(spec.url));
  const parsedColor = parseDiscordColor(spec.color);
  if (parsedColor !== null) {
    embed.setColor(parsedColor);
  }
  if (spec.thumbnail) embed.setThumbnail(String(spec.thumbnail));
  if (spec.image) embed.setImage(String(spec.image));
  if (spec.author) {
    if (typeof spec.author === 'string') {
      embed.setAuthor({ name: spec.author.slice(0, 256) });
    } else if (spec.author?.name) {
      embed.setAuthor({
        name: String(spec.author.name).slice(0, 256),
        ...(spec.author.iconUrl ? { iconURL: String(spec.author.iconUrl) } : {}),
        ...(spec.author.url ? { url: String(spec.author.url) } : {}),
      });
    }
  }
  if (Array.isArray(spec.fields) && spec.fields.length > 0) {
    embed.addFields(
      spec.fields.slice(0, 25).map((f: any) => ({
        name: String(f?.name || '\u200b').slice(0, 256),
        value: String(f?.value || '\u200b').slice(0, 1024),
        inline: Boolean(f?.inline),
      })),
    );
  }
  if (spec.footer) {
    if (typeof spec.footer === 'string') {
      embed.setFooter({ text: spec.footer.slice(0, 2048) });
    } else if (spec.footer?.text) {
      embed.setFooter({
        text: String(spec.footer.text).slice(0, 2048),
        ...(spec.footer.iconUrl ? { iconURL: String(spec.footer.iconUrl) } : {}),
      });
    }
  }
  if (spec.timestamp === true) embed.setTimestamp();
  else if (spec.timestamp) embed.setTimestamp(new Date(spec.timestamp));
  return embed;
}

export function buildDiscordPayload(message: Message): Record<string, any> {
  const payload: Record<string, any> = {};
  const embeds: EmbedBuilder[] = [];
  const components: any[] = [];
  const files: AttachmentBuilder[] = [];

  if (message.extra?.discordComponentsV2) {
    const v2 = buildDiscordComponentsV2(message.extra.discordComponentsV2, files);
    payload.components = v2.components;
    if (v2.files.length > 0) payload.files = v2.files;
    const flags = mergeMessageFlags(message.extra?.flags, MessageFlags.IsComponentsV2);
    if (flags !== undefined) payload.flags = flags;
    return payload;
  }

  if (Array.isArray(message.extra?.discordEmbeds)) {
    for (const spec of message.extra.discordEmbeds.slice(0, 10)) {
      embeds.push(toDiscordEmbed(spec));
    }
  } else if (message.extra?.discordEmbed) {
    embeds.push(toDiscordEmbed(message.extra.discordEmbed));
  }

  if (message instanceof LocationMessage || message.type === MessageType.Location) {
    const loc = message as LocationMessage;
    const mapsUrl = `https://www.google.com/maps?q=${loc.latitude},${loc.longitude}`;
    embeds.push(
      new EmbedBuilder()
        .setTitle(loc.name || 'Localização')
        .setDescription(loc.address || `Coordenadas: ${loc.latitude}, ${loc.longitude}`)
        .setURL(loc.url || mapsUrl)
        .setColor(0x5865f2),
    );
  } else if (message instanceof ContactMessage || message.type === MessageType.Contact) {
    const contactMsg = message as ContactMessage;
    const listText = (contactMsg.contacts || [])
      .map((c: any) => `• **${c.name || 'Contato'}**: ${c.phone || ''}`)
      .join('\n');
    embeds.push(new EmbedBuilder().setTitle('Contatos').setDescription(listText || 'Sem contatos').setColor(0x57f287));
  } else if (message instanceof PollMessage || message.type === MessageType.Poll) {
    const poll = message as PollMessage;
    payload.poll = {
      question: { text: (poll.text || 'Enquete').slice(0, 300) },
      answers: (poll.options || []).slice(0, 10).map((o) => ({ text: String(o.name || o.id).slice(0, 55) })),
      allowMultiselect: Number((poll as any).selectableCount ?? 1) > 1,
      duration: 24,
    };
  }

  if (message instanceof ButtonMessage || message.type === MessageType.Button) {
    components.push(...buildDiscordButtonRows(message as ButtonMessage, 5));
  }

  if (message instanceof ListMessage || message.type === MessageType.List) {
    const row = buildDiscordSelectRow(message as ListMessage, message.extra?.customId ? String(message.extra.customId) : undefined);
    if (row && components.length < 5) components.push(row);
  }

  const attachedSelects: ListMessage[] = Array.isArray(message.extra?.discordSelects)
    ? message.extra.discordSelects
    : (message.extra?.discordSelect ? [message.extra.discordSelect] : []);
  for (const sel of attachedSelects) {
    if (components.length >= 5) break;
    if (!sel || typeof sel !== 'object') continue;
    const row = buildDiscordSelectRow(sel);
    if (row) components.push(row);
  }

  const rawText = typeof message.text === 'string' ? message.text : '';
  if (rawText && !(message instanceof PollMessage || message.type === MessageType.Poll)) {
    payload.content = rawText.slice(0, 2000);
  } else if (embeds.length === 0 && components.length === 0 && files.length === 0 && !payload.poll) {
    payload.content = rawText || '\u200b';
  }

  if (embeds.length > 0) payload.embeds = embeds;
  if (components.length > 0) payload.components = components;
  if (files.length > 0) payload.files = files;
  return payload;
}

export default class DiscordBot extends BotEvents implements IBot {
  public readonly platform = 'discord' as const;
  public auth: IAuth | string = '';
  public discord: DiscordJSClient;
  public options: DiscordBotOptions;

  public id: string = '';
  public status: BotStatus = BotStatus.Offline;
  public phoneNumber: string = '';
  public name: string = '';
  public profileUrl: string = '';

  private interactions = new Map<string, { interaction: any; createdAt: number }>();
  private messageInteractions = new Map<string, string>();
  private answeredInteractions = new Set<string>();
  private clientDestroyed = false;
  public musicManager: DiscordMusicManager;

  constructor(options: DiscordBotOptions = {}) {
    super();
    this.options = options;
    this.musicManager = new DiscordMusicManager({
      resolveGuild: (target) => this.resolveGuild(target),
      onEvent: (event) => this.handleMusicEvent(event),
    });
    this.discord = this.createClient(options.intents);
  }

  private createClient(intentsInput?: string[] | number | null): DiscordJSClient {
    const intents = resolveDiscordIntents(intentsInput ?? this.options.intents);
    const client = new DiscordJSClient({
      intents,
      partials: [Partials.Channel, Partials.Message, Partials.Reaction, Partials.GuildMember, Partials.User],
    });
    this.clientDestroyed = false;
    this.attachEvents(client);
    return client;
  }

  private buildGuildMeta(guild: any, channel?: any) {
    return {
      guildId: guild?.id ? String(guild.id) : '',
      guildName: String(guild?.name || ''),
      guildIcon: typeof guild?.iconURL === 'function' ? guild.iconURL() || '' : '',
      guildMemberCount: Number(guild?.memberCount ?? 0),
      guildOwnerId: String(guild?.ownerId || ''),
      channelId: channel?.id ? String(channel.id) : '',
      channelName: String(channel?.name || ''),
    };
  }

  private storeInteraction(interaction: any): string {
    const id = String(interaction?.id || '');
    if (!id) return '';
    const now = Date.now();
    this.interactions.set(id, { interaction, createdAt: now });
    if (this.interactions.size > 500) {
      for (const [k, v] of this.interactions.entries()) {
        if (now - v.createdAt > 15 * 60_000 || this.interactions.size > 500) {
          this.interactions.delete(k);
        }
      }
    }
    return id;
  }

  private toRompotChat(channel: any, guild?: any): Chat {
    const channelId = String(channel?.id || '');
    const isDM = channel?.isDMBased?.() || channel?.type === ChannelType.DM;
    const chat = new Chat(channelId, isDM ? ChatType.PV : ChatType.Group);
    chat.name = String(channel?.name || guild?.name || '');
    chat.description = String(channel?.topic || '');
    return chat;
  }

  private toRompotUser(author: any, member?: any): User {
    const id = String(author?.id || member?.id || '');
    const displayName = String(member?.displayName || author?.globalName || author?.username || id);
    const avatarUrl = typeof author?.displayAvatarURL === 'function' ? author.displayAvatarURL() : '';
    const user = new User(id, displayName);
    user.nickname = String(author?.username || '');
    user.profileUrl = avatarUrl || '';
    return user;
  }

  private attachEvents(client: DiscordJSClient): void {
    client.on(Events.ClientReady, (readyClient) => {
      this.id = String(readyClient.user?.id || '');
      this.name = String(readyClient.user?.username || '');
      this.profileUrl = readyClient.user?.displayAvatarURL() || '';
      this.status = BotStatus.Online;
      const primaryGuild = readyClient.guilds.cache.first();
      this.emit('open', {
        isNewLogin: false,
        ...(primaryGuild ? this.buildGuildMeta(primaryGuild) : {}),
      });
    });

    client.on(Events.MessageCreate, async (dMsg) => {
      if (dMsg.author?.bot) return;
      const converted = await this.convertIncomingMessage(dMsg);
      this.emit('message', converted);
    });

    client.on(Events.MessageUpdate, async (_oldMsg, newMsg) => {
      if (newMsg.partial) {
        try { newMsg = await newMsg.fetch(); } catch { return; }
      }
      if (newMsg.author?.bot) return;
      const converted = await this.convertIncomingMessage(newMsg as DiscordJSMessage);
      converted.isEdited = true;
      this.emit('message', converted);
    });

    client.on(Events.MessageDelete, (dMsg) => {
      const chat = this.toRompotChat(dMsg.channel, dMsg.guild);
      const user = dMsg.author ? this.toRompotUser(dMsg.author, dMsg.member) : new User('');
      const meta = this.buildGuildMeta(dMsg.guild, dMsg.channel);
      this.emit('discord-message-delete', {
        ...meta,
        messageId: String(dMsg.id || ''),
        channelId: String(dMsg.channelId || meta.channelId),
        guildId: dMsg.guildId ? String(dMsg.guildId) : meta.guildId || undefined,
        text: String(dMsg.content || ''),
        chat,
        user,
      });
    });

    const handleReaction = async (reaction: any, dUser: any, isAdd: boolean) => {
      if (dUser?.bot) return;
      if (reaction.partial) {
        try { reaction = await reaction.fetch(); } catch {}
      }
      const channel = reaction.message?.channel;
      const guild = reaction.message?.guild;
      const chat = this.toRompotChat(channel, guild);
      const user = this.toRompotUser(dUser);
      const emoji = String(reaction.emoji?.name || reaction.emoji?.id || '');
      this.emit('message-reaction', {
        ...this.buildGuildMeta(guild, channel),
        chat,
        user,
        messageId: String(reaction.message?.id || ''),
        emoji,
        action: isAdd ? 'add' : 'remove',
        added: isAdd && emoji ? [emoji] : [],
        removed: !isAdd && emoji ? [emoji] : [],
      });
    };

    client.on(Events.MessageReactionAdd, (reaction, dUser) => {
      void handleReaction(reaction, dUser, true);
    });
    client.on(Events.MessageReactionRemove, (reaction, dUser) => {
      void handleReaction(reaction, dUser, false);
    });

    const handlePollVote = async (pollAnswer: any, userId: string, isAdd: boolean) => {
      if (String(userId) === this.id) return;
      const message = pollAnswer?.poll?.message;
      const channel = message?.channel;
      const guild = message?.guild;
      const chat = this.toRompotChat(channel || { id: message?.channelId || '', type: guild ? ChannelType.GuildText : ChannelType.DM }, guild);
      const dUser = await this.discord.users.fetch(String(userId)).catch(() => ({ id: String(userId) }));
      if ((dUser as any)?.bot) return;
      const user = this.toRompotUser(dUser);
      const answerId = String(pollAnswer?.id ?? '');
      const answerText = String(pollAnswer?.text || answerId);
      const msgId = String(message?.id || '');
      const pollUpdate = PollUpdateMessage.fromJSON({
        type: MessageType.PollUpdate,
        id: msgId,
        chat,
        user,
        selected: answerText || answerId,
        text: answerText,
        action: isAdd ? PollAction.Add : PollAction.Remove,
        extra: {
          ...this.buildGuildMeta(guild, channel),
          pollCreationMessageId: msgId,
          pollId: msgId,
          answerId,
        },
      });
      this.emit('message', pollUpdate);
    };
    if ((Events as any).MessagePollVoteAdd) {
      client.on((Events as any).MessagePollVoteAdd, (pollAnswer: any, userId: string) => {
        void handlePollVote(pollAnswer, userId, true);
      });
    }
    if ((Events as any).MessagePollVoteRemove) {
      client.on((Events as any).MessagePollVoteRemove, (pollAnswer: any, userId: string) => {
        void handlePollVote(pollAnswer, userId, false);
      });
    }

    client.on(Events.GuildMemberAdd, (member) => {
      const chat = new Chat(String(member.guild?.id || ''), ChatType.Group);
      chat.name = member.guild?.name || '';
      const user = this.toRompotUser(member.user, member);
      const meta = this.buildGuildMeta(member.guild);
      this.emit('user', {
        ...meta,
        action: 'join' as UserAction,
        event: 'add' as UserEvent,
        chat,
        user,
        fromUser: user,
      } as any);
      this.emit('user', {
        ...meta,
        action: 'add' as UserAction,
        event: 'add' as UserEvent,
        chat,
        user,
        fromUser: user,
      } as any);
    });

    client.on(Events.GuildMemberRemove, (member) => {
      const chat = new Chat(String(member.guild?.id || ''), ChatType.Group);
      chat.name = member.guild?.name || '';
      const user = this.toRompotUser(member.user, member);
      const meta = this.buildGuildMeta(member.guild);
      this.emit('user', {
        ...meta,
        action: 'leave' as UserAction,
        event: 'remove' as UserEvent,
        chat,
        user,
        fromUser: user,
      } as any);
      this.emit('user', {
        ...meta,
        action: 'remove' as UserAction,
        event: 'remove' as UserEvent,
        chat,
        user,
        fromUser: user,
      } as any);
    });

    client.on(Events.VoiceStateUpdate, (oldState, newState) => {
      this.musicManager.handleVoiceStateUpdate(oldState, newState, this.discord?.user?.id);
      const oldChannelId = oldState.channelId ? String(oldState.channelId) : undefined;
      const newChannelId = newState.channelId ? String(newState.channelId) : '';
      const action: 'join' | 'leave' | 'switch' | 'update' = !oldChannelId && newChannelId
        ? 'join'
        : oldChannelId && !newChannelId
          ? 'leave'
          : oldChannelId && newChannelId && oldChannelId !== newChannelId
            ? 'switch'
            : 'update';
      const channel = newState.channel || oldState.channel;
      const guild = newState.guild || oldState.guild;
      const user = this.toRompotUser(newState.member?.user || { id: newState.id }, newState.member);
      const chat = new Chat(newChannelId || oldChannelId || String(guild?.id || ''), ChatType.Group);
      chat.name = channel?.name || guild?.name || '';
      this.emit('discord-voice', {
        ...this.buildGuildMeta(guild, channel),
        action,
        guildId: String(guild?.id || ''),
        channelId: newChannelId,
        oldChannelId,
        selfMute: Boolean(newState.selfMute),
        selfDeaf: Boolean(newState.selfDeaf),
        serverMute: Boolean(newState.serverMute),
        serverDeaf: Boolean(newState.serverDeaf),
        chat,
        user,
      });
    });

    const emitRole = (role: any, action: 'create' | 'update' | 'delete') => {
      const chat = new Chat(String(role.guild?.id || ''), ChatType.Group);
      chat.name = role.guild?.name || '';
      const roleId = String(role.id || '');
      const roleName = String(role.name || '');
      const color = String(role.hexColor || '');
      this.emit('discord-role-update', {
        ...this.buildGuildMeta(role.guild),
        action,
        guildId: String(role.guild?.id || ''),
        roleId,
        roleName,
        color,
        role: { id: roleId, name: roleName, color },
        chat,
      });
    };
    client.on(Events.GuildRoleCreate, (r) => emitRole(r, 'create'));
    client.on(Events.GuildRoleUpdate, (_o, n) => emitRole(n, 'update'));
    client.on(Events.GuildRoleDelete, (r) => emitRole(r, 'delete'));

    client.on(Events.InteractionCreate, async (interaction) => {
      await this.handleInteraction(interaction);
    });

    client.on(Events.ShardDisconnect, (closeEvent) => {
      this.status = BotStatus.Offline;
      this.emit('close', { reason: closeEvent?.code ?? 'disconnect' });
    });

    client.on(Events.ShardReconnecting, () => {
      this.emit('reconnecting', {});
    });

    client.on(Events.ShardResume, () => {
      this.status = BotStatus.Online;
      this.emit('open', { isNewLogin: false });
    });

    client.on(Events.Invalidated, () => {
      this.status = BotStatus.Offline;
      this.clientDestroyed = true;
      this.musicManager.destroyAll();
      this.emit('stop', { isLogout: true, reason: 'invalidated' });
    });

    client.on(Events.Error, (err) => {
      this.emit('error', err instanceof Error ? err : new Error(String(err)));
    });
  }

  private async handleInteraction(interaction: Interaction): Promise<void> {
    const interactionId = this.storeInteraction(interaction);
    const channel: any = interaction.channel || { id: interaction.channelId, type: interaction.guildId ? ChannelType.GuildText : ChannelType.DM };
    const chat = this.toRompotChat(channel, interaction.guild);
    const user = this.toRompotUser(interaction.user, interaction.member);
    const guildMeta = {
      ...this.buildGuildMeta(interaction.guild, channel),
      channelId: String(interaction.channelId || ''),
      userTag: String(interaction.user?.tag || interaction.user?.username || ''),
      userGlobalName: String(interaction.user?.globalName || interaction.user?.username || ''),
      userIsBot: Boolean(interaction.user?.bot),
      interactionId,
    };

    if (interaction.isChatInputCommand()) {
      const optionsMap: Record<string, any> = {};
      const argParts: string[] = [];
      let firstSlashAttachment: any = null;
      const baseSlashExtra = { ...guildMeta, isSlashCommand: true, commandName: interaction.commandName };
      const collectOption = (opt: any) => {
        if (opt?.attachment) {
          if (!firstSlashAttachment) firstSlashAttachment = opt.attachment;
          optionsMap[opt.name] = this.buildAttachmentMediaMessage(chat, '', opt.attachment, {
            id: interactionId, user, fromMe: false, timestamp: Math.floor(interaction.createdTimestamp / 1000), extra: baseSlashExtra,
          });
          return;
        }
        optionsMap[opt.name] = opt.value ?? '';
        if (opt.value !== undefined) argParts.push(String(opt.value));
      };
      for (const opt of interaction.options.data) {
        if (opt.type === 1 || opt.type === 2) {
          for (const subOpt of opt.options || []) {
            if (subOpt.type === 1 && Array.isArray(subOpt.options)) {
              for (const leafOpt of subOpt.options) collectOption(leafOpt);
            } else collectOption(subOpt);
          }
        } else collectOption(opt);
      }
      if (!firstSlashAttachment) {
        firstSlashAttachment = (interaction.options as any)?.resolved?.attachments?.first?.() || null;
      }
      const subcommand = interaction.options.getSubcommand(false) || undefined;
      const commandText = "/" + interaction.commandName + (argParts.length ? " " + argParts.join(" ") : "");
      const slashExtra = { ...baseSlashExtra, subcommand, slashOptions: optionsMap };
      this.scheduleAutoDefer(interactionId, interaction, 'reply');
      this.emit('discord-interaction', {
        kind: 'slash', commandName: interaction.commandName, subcommand, options: optionsMap,
        ...guildMeta, chat, user, raw: interaction,
      });
      const ts = Math.floor(interaction.createdTimestamp / 1000);
      const msg = firstSlashAttachment
        ? this.buildAttachmentMediaMessage(chat, commandText, firstSlashAttachment, { id: interactionId, user, fromMe: false, timestamp: ts, extra: slashExtra })
        : new TextMessage(chat, commandText, { id: interactionId, user, fromMe: false, timestamp: ts, extra: slashExtra });
      this.emit('message', msg);
      return;
    }

    if (interaction.isButton()) {
      const customId = String(interaction.customId || '');
      if (interaction.message?.id) {
        this.messageInteractions.set(String(interaction.message.id), interactionId);
        if (this.messageInteractions.size > 500) {
          const firstKey = this.messageInteractions.keys().next().value;
          if (firstKey !== undefined) this.messageInteractions.delete(firstKey);
        }
      }
      const buttonText = String((interaction as any).component?.label || '');
      const bMsg = new ButtonMessage(chat, String(interaction.message?.content || ''), [], {
        id: String(interaction.message?.id || interactionId),
        user,
        selected: customId,
        extra: {
          ...guildMeta,
          customId,
          buttonText,
          messageId: String(interaction.message?.id || ''),
        },
      });
      this.scheduleAutoDefer(interactionId, interaction, 'update');
      this.emit('discord-interaction', {
        kind: 'button',
        customId,
        buttonText,
        messageId: String(interaction.message?.id || ''),
        ...guildMeta,
        chat,
        user,
        raw: interaction,
      });
      this.emit('message', bMsg);
      return;
    }

    if (interaction.isAnySelectMenu()) {
      const customId = String(interaction.customId || '');
      if (interaction.message?.id) {
        this.messageInteractions.set(String(interaction.message.id), interactionId);
        if (this.messageInteractions.size > 500) {
          const firstKey = this.messageInteractions.keys().next().value;
          if (firstKey !== undefined) this.messageInteractions.delete(firstKey);
        }
      }
      const values = Array.isArray(interaction.values) ? interaction.values.map(String) : [];
      const firstValue = values[0] || '';
      const lMsg = new ListMessage(chat, String(interaction.message?.content || ''), [], {
        id: String(interaction.message?.id || interactionId),
        user,
        selected: firstValue,
        extra: {
          ...guildMeta,
          customId,
          values,
          listMessageId: String(interaction.message?.id || ''),
        },
      });
      this.scheduleAutoDefer(interactionId, interaction, 'update');
      this.emit('discord-interaction', {
        kind: 'select',
        customId,
        values,
        messageId: String(interaction.message?.id || ''),
        ...guildMeta,
        chat,
        user,
        raw: interaction,
      });
      this.emit('message', lMsg);
      return;
    }

    if (interaction.isModalSubmit()) {
      const fields: Record<string, string> = {};
      for (const [key, comp] of interaction.fields.fields.entries()) {
        if ('value' in comp) fields[key] = String((comp as any).value ?? '');
      }
      this.scheduleAutoDefer(interactionId, interaction, 'modal');
      this.emit('discord-modal', {
        modalId: String(interaction.customId || ''),
        fields,
        messageId: String((interaction as any).message?.id || ''),
        ...guildMeta,
        chat,
        user,
        raw: interaction,
      });
    }
  }

  private scheduleAutoDefer(interactionId: string, interaction: any, mode: 'reply' | 'update' | 'modal' = 'update'): void {
    const timer = setTimeout(() => {
      if (this.answeredInteractions.has(interactionId)) return;
      if (!interaction || interaction.replied || interaction.deferred) return;
      if (mode === 'reply') {
        if (typeof interaction.deferReply === 'function') {
          void interaction.deferReply().catch(() => {});
        }
      } else if (mode === 'modal') {
        if (interaction.isFromMessage?.() && typeof interaction.deferUpdate === 'function') {
          void interaction.deferUpdate().catch(() => {});
        } else if (typeof interaction.deferReply === 'function') {
          void interaction.deferReply().catch(() => {});
        }
      } else if (typeof interaction.deferUpdate === 'function') {
        void interaction.deferUpdate().catch(() => {});
      }
    }, 1800);
    (timer as any).unref?.();
  }

  private buildAttachmentMediaMessage(
    chat: Chat,
    text: string,
    att: any,
    base: { id: string; user: User; mentions?: string[]; fromMe?: boolean; timestamp: number; extra?: Record<string, any> },
  ): MediaMessage {
    const url = String(att?.url || att?.proxyURL || '');
    const proxyURL = String(att?.proxyURL || '');
    const name = String(att?.name || 'file');
    const mime = String(att?.contentType || 'application/octet-stream');
    const size = toMediaNumber(att?.size);
    const width = toMediaNumber(att?.width);
    const height = toMediaNumber(att?.height);
    const duration = toMediaNumber(att?.duration);
    const media: Media = {
      stream: { url, proxyURL, name, contentType: mime, mimetype: mime, size, width, height, duration },
    };
    const common = {
      ...base, file: media, name, mimetype: mime, size, width, height, duration,
      isGIF: mime === 'image/gif',
      extra: { ...(base.extra || {}), url, proxyURL },
    };
    if (mime.startsWith('image/')) return new ImageMessage(chat, text, media, common as any);
    if (mime.startsWith('video/')) return new VideoMessage(chat, text, media, common as any);
    if (mime.startsWith('audio/')) return new AudioMessage(chat, media, common as any);
    return new FileMessage(chat, text, media, common as any);
  }

  private async convertIncomingMessage(dMsg: DiscordJSMessage, depth: number = 0): Promise<Message> {
    const chat = this.toRompotChat(dMsg.channel, dMsg.guild);
    const user = this.toRompotUser(dMsg.author, dMsg.member);
    const mentions = Array.from(dMsg.mentions.users.keys()).map(String);
    const baseExtra = {
      ...this.buildGuildMeta(dMsg.guild, dMsg.channel),
      channelId: String(dMsg.channelId || ''),
      userTag: String(dMsg.author?.tag || dMsg.author?.username || ''),
      userGlobalName: String(dMsg.author?.globalName || dMsg.author?.username || ''),
      userIsBot: Boolean(dMsg.author?.bot),
      threadId: dMsg.channel?.isThread?.() ? String(dMsg.channelId) : '',
    };
    const timestamp = Math.floor(dMsg.createdTimestamp / 1000);
    const fromMe = Boolean(dMsg.author?.id && this.id && String(dMsg.author.id) === String(this.id));
    const firstAtt = dMsg.attachments?.first?.();
    const firstSticker = !firstAtt ? dMsg.stickers?.first?.() : undefined;
    let rompotMsg: Message;
    if (firstAtt) {
      rompotMsg = this.buildAttachmentMediaMessage(chat, String(dMsg.content || ''), firstAtt, {
        id: String(dMsg.id), user, mentions, fromMe, timestamp, extra: baseExtra,
      });
    } else if (firstSticker?.url) {
      const stickerUrl = String(firstSticker.url);
      const stickerName = String(firstSticker.name || 'sticker') + '.png';
      const stickerMedia: Media = {
        stream: { url: stickerUrl, name: stickerName, contentType: 'image/png', mimetype: 'image/png' },
      };
      rompotMsg = new StickerMessage(chat, stickerMedia, {
        id: String(dMsg.id), user, mentions, fromMe, timestamp, name: stickerName, mimetype: 'image/png',
        extra: { ...baseExtra, url: stickerUrl },
      } as any);
    } else {
      rompotMsg = new TextMessage(chat, String(dMsg.content || ''), {
        id: String(dMsg.id), user, mentions, fromMe, timestamp, extra: baseExtra,
      });
    }
    if (depth < 1 && dMsg.reference?.messageId) {
      try {
        const refMsg = await dMsg.fetchReference();
        rompotMsg.mention = await this.convertIncomingMessage(refMsg, depth + 1);
      } catch {}
    }
    return rompotMsg;
  }

  public async connect(auth: IAuth | string): Promise<void> {
    this.status = BotStatus.Offline;
    this.emit('connecting', {});
    this.auth = auth;
    const token = typeof auth === 'string' ? auth : await auth.get('BOT_TOKEN');
    if (!token) throw new Error('Token do Discord não informado.');
    if (this.clientDestroyed) {
      this.discord = this.createClient(this.options.intents);
    }
    try {
      await this.discord.login(String(token).trim());
    } catch (err) {
      this.clientDestroyed = true;
      try { await this.discord.destroy(); } catch {}
      throw err;
    }
  }

  public async reconnect(_alert?: boolean): Promise<void> {
    this.status = BotStatus.Offline;
    this.emit('reconnecting', {});
    this.clientDestroyed = true;
    this.musicManager.destroyAll();
    try { await this.discord.destroy(); } catch {}
    this.discord = this.createClient(this.options.intents);
    await this.connect(this.auth);
  }

  public async stop(_reason?: any): Promise<void> {
    this.status = BotStatus.Offline;
    this.clientDestroyed = true;
    this.musicManager.destroyAll();
    try { await this.discord.destroy(); } catch {}
    this.emit('stop', { isLogout: false });
  }

  public async logout(): Promise<void> {
    this.status = BotStatus.Offline;
    this.clientDestroyed = true;
    this.musicManager.destroyAll();
    try { await this.discord.destroy(); } catch {}
    this.emit('stop', { isLogout: true });
  }

  public async send(message: Message): Promise<Message> {
    const payload = await this.preparePayloadWithMedia(message);
    const interactionId = String(message.extra?.interactionId || message.mention?.extra?.interactionId || '');
    const stored = interactionId ? this.interactions.get(interactionId)?.interaction : undefined;

    if (stored && (message.extra?.replyAsInteraction || message.mention?.extra?.isSlashCommand)) {
      this.answeredInteractions.add(interactionId);
      if (message.extra?.ephemeral) {
        payload.flags = mergeMessageFlags(payload.flags, MessageFlags.Ephemeral);
      }
      try {
        let sent: any;
        if (stored.replied || stored.deferred) {
          sent = await stored.followUp({ ...payload, withResponse: true }).catch(() => stored.editReply(payload));
        } else {
          const res = await stored.reply({ ...payload, withResponse: true });
          sent = res?.resource?.message ?? await stored.fetchReply().catch((): any => null);
        }
        const msgId = String(sent?.id || interactionId);
        return new Message(message.chat, payload.content || message.text || '', {
          id: msgId,
          fromMe: true,
          extra: { ...message.extra, channelId: String(message.chat?.id || ''), interactionId },
        });
      } catch {
        // Se a interação já expirou no Discord, faz fallback para envio normal no canal.
      }
    }

    if (message.mention?.id && !message.mention?.extra?.isSlashCommand && !payload.reply) {
      payload.reply = { messageReference: String(message.mention.id), failIfNotExists: false };
    }

    const channel = await this.fetchSendableChannel(String(message.chat?.id || ''));
    const sent = await channel.send(payload);
    const resolvedChannelId = String(sent?.channelId || channel?.id || message.chat?.id || '');
    const isDM = Boolean(channel?.isDMBased?.() || channel?.type === ChannelType.DM);
    const returnedChat = resolvedChannelId && resolvedChannelId !== String(message.chat?.id || '')
      ? new Chat(resolvedChannelId, isDM ? ChatType.PV : (message.chat?.type || ChatType.Group))
      : message.chat;
    return new Message(returnedChat, String(sent?.content || message.text || ''), {
      id: String(sent.id),
      fromMe: true,
      extra: { ...message.extra, channelId: resolvedChannelId },
    });
  }

  private async preparePayloadWithMedia(message: Message): Promise<Record<string, any>> {
    const payload = buildDiscordPayload(message);
    if (
      message instanceof ImageMessage || message instanceof VideoMessage || message instanceof AudioMessage
      || message instanceof FileMessage || message instanceof StickerMessage
      || message.type === MessageType.Image || message.type === MessageType.Video || message.type === MessageType.Audio
      || message.type === MessageType.File || message.type === MessageType.Sticker
    ) {
      const mediaMsg = message as MediaMessage;
      const fallbackSource = Buffer.isBuffer(mediaMsg.file) || typeof mediaMsg.file === 'string'
        ? mediaMsg.file
        : DiscordBot.extractMediaUrl(mediaMsg.file) || message.extra?.url;
      const source = Buffer.isBuffer(mediaMsg.file)
        ? mediaMsg.file
        : typeof mediaMsg.getStream === 'function'
          ? await mediaMsg.getStream().catch(() => fallbackSource)
          : fallbackSource;
      if (source) {
        const defaultName = message.type === MessageType.Image ? 'image.png'
          : message.type === MessageType.Sticker ? 'sticker.png'
          : message.type === MessageType.Video ? 'video.mp4'
          : message.type === MessageType.Audio ? 'audio.mp3'
          : 'file.bin';
        const fileName = (mediaMsg as any).name || defaultName;
        payload.files = [...(payload.files || []), new AttachmentBuilder(source as any, { name: String(fileName) })];
        if (payload.content === '​' && !message.text) delete payload.content;
      }
      if ((mediaMsg as any).caption && !payload.content && !isComponentsV2Payload(payload)) {
        payload.content = String((mediaMsg as any).caption).slice(0, 2000);
      }
    }
    if (isComponentsV2Payload(payload)) {
      delete payload.content;
      delete payload.embeds;
      delete payload.poll;
    }
    return payload;
  }

  private async fetchSendableChannel(targetId: string): Promise<any> {
    if (!targetId) throw new Error('ID do canal ou usuário Discord não informado.');
    const ch = await this.discord.channels.fetch(targetId).catch((): any => null);
    if (ch && typeof (ch as any).send === 'function') return ch;
    const dUser = await this.discord.users.fetch(targetId).catch((): any => null);
    if (dUser) return await dUser.createDM();
    throw new Error(`Canal ou usuário Discord não encontrado: ${targetId}`);
  }

  private getPendingComponentInteraction(messageId: string, explicitInteractionId?: string): { id: string; interaction: any } | null {
    const candidateId = explicitInteractionId || (messageId ? this.messageInteractions.get(messageId) : '') || '';
    if (!candidateId || this.answeredInteractions.has(candidateId)) return null;
    const entry = this.interactions.get(candidateId);
    if (!entry || Date.now() - entry.createdAt > 2800) return null;
    const interaction = entry.interaction;
    if (!interaction || interaction.replied || interaction.deferred) return null;
    return { id: candidateId, interaction };
  }

  public async editMessage(message: Message): Promise<void> {
    const payload = await this.preparePayloadWithMedia(message);
    if (!isComponentsV2Payload(payload)) {
      if (!payload.embeds) payload.embeds = [];
      if (!payload.components) payload.components = [];
      if (payload.content === undefined) {
        payload.content = typeof message.text === 'string' ? message.text.slice(0, 2000) : '';
      }
    }

    const interactionId = String(message.extra?.interactionId || '');
    const storedInteraction = interactionId ? this.interactions.get(interactionId)?.interaction : undefined;
    if (storedInteraction && (message.extra?.ephemeral || String(message.id || '') === interactionId)) {
      this.answeredInteractions.add(interactionId);
      await storedInteraction.editReply(payload);
      return;
    }

    const pendingComp = this.getPendingComponentInteraction(String(message.id || ''), interactionId);
    if (pendingComp && typeof pendingComp.interaction.update === 'function') {
      this.answeredInteractions.add(pendingComp.id);
      const updated = await pendingComp.interaction.update(payload).then(() => true).catch(() => false);
      if (updated) return;
    }

    const channel = await this.fetchSendableChannel(String(message.chat?.id || ''));
    const dMsg = await channel.messages?.fetch?.(String(message.id || '')).catch((): any => null);
    if (dMsg) {
      await dMsg.edit(payload);
      return;
    }
    if (storedInteraction && typeof storedInteraction.editReply === 'function') {
      await storedInteraction.editReply(payload);
      return;
    }
    throw new Error('Mensagem Discord não encontrada para edição.');
  }

  public async deleteMessage(message: Message): Promise<void> {
    const pendingComp = this.getPendingComponentInteraction(String(message.id || ''), String(message.extra?.interactionId || ''));
    if (pendingComp && typeof pendingComp.interaction.deferUpdate === 'function') {
      this.answeredInteractions.add(pendingComp.id);
      await pendingComp.interaction.deferUpdate().catch(() => {});
    }
    const channel = await this.fetchSendableChannel(String(message.chat?.id || ''));
    const dMsg = await channel.messages?.fetch?.(String(message.id || ''));
    if (dMsg) await dMsg.delete();
  }

  public async removeMessage(message: Message): Promise<void> {
    await this.deleteMessage(message);
  }

  public async addReaction(message: ReactionMessage): Promise<void> {
    const channel = await this.fetchSendableChannel(String(message.chat?.id || ''));
    const targetId = String(message.extra?.targetId || (message as any).message?.id || message.id || '');
    const dMsg = await channel.messages?.fetch?.(targetId);
    if (dMsg && message.text) await dMsg.react(message.text);
  }

  public async removeReaction(message: ReactionMessage): Promise<void> {
    const channel = await this.fetchSendableChannel(String(message.chat?.id || ''));
    const targetId = String(message.extra?.targetId || (message as any).message?.id || message.id || '');
    const dMsg = await channel.messages?.fetch?.(targetId);
    if (!dMsg) return;
    if (message.text) {
      const r = dMsg.reactions.resolve(message.text);
      await r?.users.remove(this.id).catch(() => {});
    } else {
      await dMsg.reactions.removeAll().catch(() => {});
    }
  }

  public async pinMessage(message: Message, duration?: number): Promise<void> {
    if (duration === 0) return await this.unpinMessage(message);
    const channel = await this.fetchSendableChannel(String(message.chat?.id || ''));
    const dMsg = await channel.messages?.fetch?.(String(message.id || ''));
    if (dMsg) await dMsg.pin();
  }

  public async unpinMessage(message: Message): Promise<void> {
    const channel = await this.fetchSendableChannel(String(message.chat?.id || ''));
    const dMsg = await channel.messages?.fetch?.(String(message.id || ''));
    if (dMsg) await dMsg.unpin();
  }

  public async readMessage(_message: Message): Promise<void> {}

  private static extractMediaUrl(media: any): string {
    if (!media) return '';
    if (typeof media === 'string') return isHttpUrl(media) ? media.trim() : '';
    const candidate = media?.stream?.url || media?.stream?.proxyURL
      || (typeof media?.stream === 'string' ? media.stream : '')
      || media?.extra?.url || media?.extra?.proxyURL
      || (typeof media?.file === 'string' ? media.file : media?.file?.stream?.url || media?.file?.stream?.proxyURL)
      || '';
    return isHttpUrl(candidate) ? String(candidate).trim() : '';
  }

  private static assertDeclaredMediaSize(media: any, options?: MediaDownloadOptions): void {
    const maxBytes = getMediaMaxBytes(options);
    const declaredSize = toMediaNumber(media?.stream?.size ?? media?.size);
    if (maxBytes && declaredSize > maxBytes) throw createMediaTooLargeError(maxBytes, declaredSize);
  }

  public async downloadStreamMessage(media: Media, options?: MediaDownloadOptions): Promise<Buffer> {
    const url = DiscordBot.extractMediaUrl(media);
    if (!url) return Buffer.alloc(0);
    DiscordBot.assertDeclaredMediaSize(media, options);
    return await downloadMediaFromURL(url, options, 'Discord');
  }

  public async downloadMediaToFile(media: Media, filePath: string, options?: MediaDownloadOptions): Promise<void> {
    const url = DiscordBot.extractMediaUrl(media);
    if (!url) throw new Error('A mensagem não tem um arquivo do Discord para baixar.');
    DiscordBot.assertDeclaredMediaSize(media, options);
    await downloadMediaFromURLToFile(url, filePath, options, 'Discord');
  }

  public async getBotName(): Promise<string> {
    return this.discord.user?.username || this.name || '';
  }

  public async setBotName(name: string): Promise<void> {
    await this.discord.user?.setUsername(String(name).slice(0, 32));
    this.name = name;
  }

  public async getBotDescription(): Promise<string> {
    return '';
  }

  public async setBotDescription(_description: string): Promise<void> {}

  public async getBotProfile(): Promise<Buffer> {
    const url = await this.getBotProfileUrl();
    if (!url) return Buffer.alloc(0);
    const res = await fetch(url);
    return Buffer.from(await res.arrayBuffer());
  }

  public async getBotProfileUrl(): Promise<string> {
    return this.discord.user?.displayAvatarURL({ size: 512 }) || this.profileUrl || '';
  }

  public async setBotProfile(image: Buffer): Promise<void> {
    await this.discord.user?.setAvatar(image);
  }

  public async setBotActivity(text: string, type: string = 'playing', status: 'online' | 'idle' | 'dnd' | 'invisible' = 'online'): Promise<void> {
    const actType = ACTIVITY_TYPES[String(type || 'playing').toLowerCase()] ?? ActivityType.Playing;
    this.discord.user?.setPresence({
      status,
      activities: text ? [{ name: String(text).slice(0, 128), type: actType }] : [],
    });
  }

  public async getChat(chat: Chat): Promise<Chat | null> {
    const ch: any = await this.discord.channels.fetch(String(chat.id)).catch((): any => null);
    if (!ch) return null;
    return this.toRompotChat(ch, ch.guild);
  }

  public async updateChat(_chat: { id: string } & Partial<Chat>): Promise<void> {}
  public async removeChat(chat: Chat): Promise<void> { await this.deleteGuildChannel(String(chat.id)); }
  public async addUserInChat(_chat: Chat, _user: User): Promise<void> {}
  public async removeUserInChat(chat: Chat, user: User): Promise<void> { await this.kickMember(String(chat.id), String(user.id)); }
  public async promoteUserInChat(_chat: Chat, _user: User): Promise<void> {}
  public async demoteUserInChat(_chat: Chat, _user: User): Promise<void> {}

  public async changeChatStatus(chat: Chat, status: ChatStatus): Promise<void> {
    if (status === ChatStatus.Typing) {
      const ch = await this.fetchSendableChannel(String(chat.id)).catch((): any => null);
      await ch?.sendTyping?.();
    }
  }

  public async createChat(_chat: Chat): Promise<void> {}
  public async leaveChat(chat: Chat): Promise<void> {
    const guild = await this.discord.guilds.fetch(String(chat.id)).catch((): any => null);
    await guild?.leave();
  }

  public async getChatName(chat: Chat): Promise<string> {
    const ch: any = await this.discord.channels.fetch(String(chat.id)).catch((): any => null);
    return String(ch?.name || ch?.guild?.name || '');
  }

  public async setChatName(chat: Chat, name: string): Promise<void> {
    const ch: any = await this.discord.channels.fetch(String(chat.id)).catch((): any => null);
    if (ch?.setName) await ch.setName(String(name).slice(0, 100));
  }

  public async getChatDescription(chat: Chat): Promise<string> {
    const ch: any = await this.discord.channels.fetch(String(chat.id)).catch((): any => null);
    return String(ch?.topic || '');
  }

  public async setChatDescription(chat: Chat, description: string): Promise<void> {
    await this.setChannelTopic(String(chat.id), description);
  }

  public async getChatProfile(chat: Chat): Promise<Buffer> {
    const url = await this.getChatProfileUrl(chat);
    if (!url) return Buffer.alloc(0);
    const res = await fetch(url);
    return Buffer.from(await res.arrayBuffer());
  }

  public async getChatProfileUrl(chat: Chat): Promise<string> {
    const ch: any = await this.discord.channels.fetch(String(chat.id)).catch((): any => null);
    if (ch?.guild?.iconURL) return ch.guild.iconURL({ size: 512 }) || '';
    const guild = await this.discord.guilds.fetch(String(chat.id)).catch((): any => null);
    return guild?.iconURL({ size: 512 }) || '';
  }

  public async setChatProfile(_chat: Chat, _profile: Buffer): Promise<void> {}

  public async getChatUsers(chat: Chat): Promise<string[]> {
    const ch: any = await this.discord.channels.fetch(String(chat.id)).catch((): any => null);
    const guild = ch?.guild || await this.discord.guilds.fetch(String(chat.id)).catch((): any => null);
    if (!guild) return [];
    const members = await guild.members.fetch().catch(() => guild.members.cache);
    return Array.from(members.keys()).map(String);
  }

  public async getChatAdmins(chat: Chat): Promise<string[]> {
    const ch: any = await this.discord.channels.fetch(String(chat.id)).catch((): any => null);
    const guild = ch?.guild || await this.discord.guilds.fetch(String(chat.id)).catch((): any => null);
    if (!guild) return [];
    const members = await guild.members.fetch().catch(() => guild.members.cache);
    return Array.from(members.values())
      .filter((m: any) => m.permissions?.has(PermissionFlagsBits.Administrator))
      .map((m: any) => String(m.id));
  }

  public async getChatLeader(chat: Chat): Promise<string> {
    const ch: any = await this.discord.channels.fetch(String(chat.id)).catch((): any => null);
    const guild = ch?.guild || await this.discord.guilds.fetch(String(chat.id)).catch((): any => null);
    return String(guild?.ownerId || '');
  }

  public async getChats(): Promise<string[]> {
    return Array.from(this.discord.channels.cache.keys()).map(String);
  }
  public async setChats(_chats: Chat[]): Promise<void> {}
  public async joinChat(_code: string): Promise<void> {}

  public async getChatInvite(chat: Chat): Promise<string> {
    const ch: any = await this.discord.channels.fetch(String(chat.id)).catch((): any => null);
    if (!ch?.createInvite) return '';
    const invite = await ch.createInvite({ maxAge: 0, maxUses: 0 });
    return invite?.url || '';
  }
  public async revokeChatInvite(_chat: Chat): Promise<string> { return ''; }
  public async rejectCall(_call: Call): Promise<void> {}

  public async getUser(user: User): Promise<User | null> {
    const dUser = await this.discord.users.fetch(String(user.id)).catch((): any => null);
    if (!dUser) return null;
    return this.toRompotUser(dUser);
  }
  public async updateUser(_user: { id: string } & Partial<User>): Promise<void> {}
  public async removeUser(_user: User): Promise<void> {}
  public async getUserName(user: User): Promise<string> {
    const u = await this.getUser(user);
    return u?.name || '';
  }
  public async setUserName(_user: User, _name: string): Promise<void> {}
  public async getUserDescription(_user: User): Promise<string> { return ''; }
  public async setUserDescription(_user: User, _description: string): Promise<void> {}
  public async getUserProfile(user: User): Promise<Buffer> {
    const url = await this.getUserProfileUrl(user);
    if (!url) return Buffer.alloc(0);
    const res = await fetch(url);
    return Buffer.from(await res.arrayBuffer());
  }
  public async getUserProfileUrl(user: User): Promise<string> {
    const dUser = await this.discord.users.fetch(String(user.id)).catch((): any => null);
    return dUser?.displayAvatarURL({ size: 512 }) || '';
  }
  public async setUserProfile(_user: User, _profile: Buffer): Promise<void> {}
  public async unblockUser(_user: User): Promise<void> {}
  public async blockUser(_user: User): Promise<void> {}
  public async getUsers(): Promise<string[]> {
    return Array.from(this.discord.users.cache.keys()).map(String);
  }
  public async setUsers(_users: User[]): Promise<void> {}

  // ==================== DISCORD NATIVE EXTENSIONS ====================

  public async replyInteraction(
    interactionId: string,
    contentOrPayload: any,
    ephemeral: boolean = false,
  ): Promise<any> {
    const stored = this.interactions.get(String(interactionId))?.interaction;
    if (!stored) throw new Error('Interação Discord não encontrada ou expirada.');
    this.answeredInteractions.add(String(interactionId));
    const payload = typeof contentOrPayload === 'string'
      ? { content: contentOrPayload }
      : buildDiscordPayload(contentOrPayload);
    if (ephemeral || (typeof contentOrPayload === 'object' && contentOrPayload?.extra?.ephemeral)) {
      payload.flags = mergeMessageFlags(payload.flags, MessageFlags.Ephemeral);
    }
    if (stored.replied || stored.deferred) {
      return await stored.followUp(payload).catch(() => stored.editReply(payload));
    }
    return await stored.reply(payload);
  }

  public async updateInteraction(interactionId: string, contentOrPayload: any): Promise<any> {
    const stored = this.interactions.get(String(interactionId))?.interaction;
    if (!stored) throw new Error('Interação Discord não encontrada ou expirada.');
    this.answeredInteractions.add(String(interactionId));
    const payload = typeof contentOrPayload === 'string'
      ? { content: contentOrPayload, embeds: [], components: [] }
      : (() => {
          const built = buildDiscordPayload(contentOrPayload);
          return isComponentsV2Payload(built)
            ? built
            : { embeds: [], components: [], content: '', ...built };
        })();
    if (typeof stored.update === 'function' && !stored.replied && !stored.deferred) {
      return await stored.update(payload);
    }
    if (typeof stored.editReply === 'function') {
      return await stored.editReply(payload);
    }
    throw new Error('$interaction_update: esta interação não suporta atualizar mensagem.');
  }

  public async getChannelMessages(channelId: string, limit: number = 50): Promise<Array<Record<string, any>>> {
    const ch: any = await this.fetchSendableChannel(String(channelId));
    if (!ch?.messages?.fetch) return [];
    const fetched = await ch.messages.fetch({ limit: Math.min(100, Math.max(1, Math.floor(limit || 50))) });
    const list: any[] = Array.from(fetched?.values?.() || []);
    list.sort((a, b) => Number(a?.createdTimestamp ?? 0) - Number(b?.createdTimestamp ?? 0));
    return list.map((m: any) => ({
      id: String(m.id || ''),
      user_id: String(m.author?.id || ''),
      username: String(m.author?.username || ''),
      tag: String(m.author?.tag || m.author?.username || ''),
      is_bot: Boolean(m.author?.bot),
      text: String(m.content || ''),
      timestamp: Math.floor(Number(m.createdTimestamp || 0) / 1000),
      attachments: Array.from(m.attachments?.values?.() || []).map((a: any) => String(a.url || '')),
    }));
  }

  public async deferInteraction(interactionId: string, ephemeral: boolean = false): Promise<void> {
    const stored = this.interactions.get(String(interactionId))?.interaction;
    if (!stored || stored.replied || stored.deferred) return;
    this.answeredInteractions.add(String(interactionId));
    if (typeof stored.deferReply === 'function') {
      await stored.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : undefined);
    } else if (typeof stored.deferUpdate === 'function') {
      await stored.deferUpdate();
    }
  }

  public async showDiscordModal(
    interactionId: string,
    modalSpec: {
      id: string;
      title: string;
      inputs: Array<{ id: string; label: string; style?: string; required?: boolean; placeholder?: string; value?: string; minLength?: number; maxLength?: number }>;
    },
  ): Promise<void> {
    const stored = this.interactions.get(String(interactionId))?.interaction;
    if (!stored || typeof stored.showModal !== 'function') {
      throw new Error('$show_modal: esta interação não suporta abrir um modal (ou já foi respondida).');
    }
    this.answeredInteractions.add(String(interactionId));
    const modal = new ModalBuilder()
      .setCustomId(String(modalSpec.id || 'modal').slice(0, 100))
      .setTitle(String(modalSpec.title || 'Formulário').slice(0, 45));

    for (const input of (modalSpec.inputs || []).slice(0, 5)) {
      const style = String(input.style || 'short').toLowerCase() === 'paragraph'
        ? TextInputStyle.Paragraph
        : TextInputStyle.Short;
      const field = new TextInputBuilder()
        .setCustomId(String(input.id).slice(0, 100))
        .setLabel(String(input.label).slice(0, 45))
        .setStyle(style)
        .setRequired(input.required !== false);
      if (input.placeholder) field.setPlaceholder(String(input.placeholder).slice(0, 100));
      if (input.value) field.setValue(String(input.value).slice(0, 4000));
      if (input.minLength !== undefined) field.setMinLength(Number(input.minLength));
      if (input.maxLength !== undefined) field.setMaxLength(Number(input.maxLength));
      modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(field));
    }
    await stored.showModal(modal);
  }

  public async registerSlashCommands(commands: Array<{ name: string; description: string; options?: any[] }>, guildId?: string): Promise<any> {
    if (!this.discord.application) throw new Error('Aplicação Discord não inicializada.');
    const payload = commands.map((cmd) => ({
      name: String(cmd.name).replace(/^\/+/, '').toLowerCase().slice(0, 32),
      description: String(cmd.description || 'Comando').slice(0, 100),
      options: Array.isArray(cmd.options) ? cmd.options.map(normalizeSlashOption) : [],
    }));
    if (guildId) {
      return await this.discord.application.commands.set(payload, String(guildId));
    }
    return await this.discord.application.commands.set(payload);
  }

  private async resolveGuild(guildOrChannelId: string): Promise<any> {
    const id = String(guildOrChannelId || '').trim();
    const direct = await this.discord.guilds.fetch(id).catch((): any => null);
    if (direct) return direct;
    const ch: any = await this.discord.channels.fetch(id).catch((): any => null);
    if (ch?.guild) return ch.guild;
    throw new Error(`Servidor Discord não encontrado para ID ${id}`);
  }

  public async addRoleToUser(guildOrChannelId: string, userId: string, roleId: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    await member.roles.add(String(roleId));
  }

  public async removeRoleFromUser(guildOrChannelId: string, userId: string, roleId: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    await member.roles.remove(String(roleId));
  }

  public async userHasRole(guildOrChannelId: string, userId: string, roleId: string): Promise<boolean> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    return member.roles.cache.has(String(roleId));
  }

  public async getMemberRoles(guildOrChannelId: string, userId: string): Promise<string[]> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    return Array.from(member.roles.cache.keys()).map(String);
  }

  private static resolvePermissionKeys(input?: string | string[]): Array<keyof typeof PermissionFlagsBits> {
    if (!input) return [];
    const rawList = Array.isArray(input) ? input : String(input).split(/[|,;]+/);
    const byNorm = new Map<string, keyof typeof PermissionFlagsBits>();
    for (const key of Object.keys(PermissionFlagsBits) as Array<keyof typeof PermissionFlagsBits>) {
      byNorm.set(key.toLowerCase(), key);
    }
    const out: Array<keyof typeof PermissionFlagsBits> = [];
    for (const raw of rawList) {
      const cleaned = String(raw ?? '').trim().replace(/_/g, '').toLowerCase();
      if (!cleaned) continue;
      const match = byNorm.get(cleaned);
      if (match && !out.includes(match)) out.push(match);
    }
    return out;
  }

  public async createGuildRole(guildOrChannelId: string, name: string, color?: string, hoist?: boolean, mentionable?: boolean, permissions?: string | string[]): Promise<string> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const resolvedPerms = DiscordBot.resolvePermissionKeys(permissions);
    const role = await guild.roles.create({
      name: String(name),
      ...(color ? { color } : {}),
      ...(hoist !== undefined ? { hoist: Boolean(hoist) } : {}),
      ...(mentionable !== undefined ? { mentionable: Boolean(mentionable) } : {}),
      ...(resolvedPerms.length > 0 ? { permissions: resolvedPerms } : {}),
    });
    return String(role.id);
  }

  public async deleteGuildRole(guildOrChannelId: string, roleId: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const role = await guild.roles.fetch(String(roleId)).catch((): any => null);
    if (!role) return;
    try {
      await role.delete();
    } catch (error: any) {
      if (error?.code !== 10011) throw error;
    }
  }

  public async userHasPermission(guildOrChannelId: string, userId: string, permission: string): Promise<boolean> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    const resolved = DiscordBot.resolvePermissionKeys(permission);
    if (resolved.length > 0) {
      return member.permissions.has(resolved);
    }
    return member.permissions.has(permission as any);
  }

  public async timeoutMember(guildOrChannelId: string, userId: string, seconds: number, reason?: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    await member.timeout(seconds > 0 ? seconds * 1000 : null, reason);
  }

  public async kickMember(guildOrChannelId: string, userId: string, reason?: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    await member.kick(reason);
  }

  public async banGuildMember(guildOrChannelId: string, userId: string, deleteMessageSeconds?: number, reason?: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    await guild.members.ban(String(userId), {
      ...(deleteMessageSeconds ? { deleteMessageSeconds } : {}),
      ...(reason ? { reason } : {}),
    });
  }

  public async unbanGuildMember(guildOrChannelId: string, userId: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    await guild.members.unban(String(userId));
  }

  public async setMemberNickname(guildOrChannelId: string, userId: string, nickname: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    await member.setNickname(nickname || null);
  }

  public async purgeMessages(channelId: string, count: number): Promise<number> {
    const ch: any = await this.discord.channels.fetch(String(channelId));
    if (!ch?.bulkDelete) throw new Error('Este canal não suporta limpeza em lote ($purge_messages).');
    const deleted = await ch.bulkDelete(Math.min(100, Math.max(1, Math.floor(count))), true);
    return Number(deleted?.size ?? 0);
  }

  public async createGuildChannel(guildOrChannelId: string, name: string, type: string = 'text', parentId?: string): Promise<string> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const typeMap: Record<string, ChannelType> = {
      text: ChannelType.GuildText,
      voice: ChannelType.GuildVoice,
      category: ChannelType.GuildCategory,
      forum: ChannelType.GuildForum,
      announcement: ChannelType.GuildAnnouncement,
    };
    const created = await guild.channels.create({
      name: String(name).slice(0, 100),
      type: typeMap[String(type).toLowerCase()] ?? ChannelType.GuildText,
      ...(parentId ? { parent: String(parentId) } : {}),
    });
    return String(created.id);
  }

  public async deleteGuildChannel(channelId: string): Promise<void> {
    const ch: any = await this.discord.channels.fetch(String(channelId)).catch((): any => null);
    if (!ch?.delete) return;
    try {
      await ch.delete();
    } catch (error: any) {
      if (error?.code !== 10003) throw error;
    }
  }

  public async setChannelTopic(channelId: string, topic: string): Promise<void> {
    const ch: any = await this.discord.channels.fetch(String(channelId));
    if (ch?.setTopic) await ch.setTopic(String(topic));
  }

  public async setChannelSlowmode(channelId: string, seconds: number): Promise<void> {
    const ch: any = await this.discord.channels.fetch(String(channelId));
    if (ch?.setRateLimitPerUser) await ch.setRateLimitPerUser(Math.max(0, Math.min(21600, Math.floor(seconds))));
  }

  public async setChannelPermission(channelId: string, targetId: string, allow: boolean, permission: string | string[]): Promise<void> {
    const ch: any = await this.discord.channels.fetch(String(channelId));
    if (!ch?.permissionOverwrites) throw new Error('Canal não suporta alteração de permissões.');
    const resolved = DiscordBot.resolvePermissionKeys(permission);
    const overwrites: Record<string, boolean> = {};
    if (resolved.length > 0) {
      for (const permKey of resolved) overwrites[permKey] = Boolean(allow);
    } else {
      overwrites[String(permission)] = Boolean(allow);
    }
    await ch.permissionOverwrites.edit(String(targetId), overwrites);
  }

  public async createThread(channelOrMessageId: string, name: string, messageId?: string, autoArchiveMinutes: number = 1440): Promise<string> {
    const ch: any = await this.discord.channels.fetch(String(channelOrMessageId));
    if (messageId && ch?.messages) {
      const msg = await ch.messages.fetch(String(messageId));
      const thread = await msg.startThread({ name: String(name).slice(0, 100), autoArchiveDuration: autoArchiveMinutes as any });
      return String(thread.id);
    }
    const thread = await ch.threads.create({ name: String(name).slice(0, 100), autoArchiveDuration: autoArchiveMinutes as any });
    return String(thread.id);
  }

  public async archiveThread(threadId: string, archived: boolean = true): Promise<void> {
    const th: any = await this.discord.channels.fetch(String(threadId));
    if (th?.setArchived) await th.setArchived(archived);
  }

  public async lockThread(threadId: string, locked: boolean = true): Promise<void> {
    const th: any = await this.discord.channels.fetch(String(threadId));
    if (th?.setLocked) await th.setLocked(locked);
  }

  public async sendDiscordWebhook(url: string, contentOrEmbed: any, username?: string, avatarURL?: string): Promise<any> {
    const webhook = new WebhookClient({ url: String(url) });
    const payload = typeof contentOrEmbed === 'string'
      ? { content: contentOrEmbed }
      : buildDiscordPayload(contentOrEmbed);
    return await webhook.send({
      ...payload,
      ...(isComponentsV2Payload(payload) ? { withComponents: true } : {}),
      ...(username ? { username: String(username) } : {}),
      ...(avatarURL ? { avatarURL: String(avatarURL) } : {}),
    });
  }

  public async moveVoiceMember(guildOrChannelId: string, userId: string, voiceChannelId: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    await member.voice.setChannel(voiceChannelId ? String(voiceChannelId) : null);
  }

  public async muteVoiceMember(guildOrChannelId: string, userId: string, muted: boolean = true): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    await member.voice.setMute(muted);
  }

  public async deafenVoiceMember(guildOrChannelId: string, userId: string, deafened: boolean = true): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId));
    await member.voice.setDeaf(deafened);
  }

  public async disconnectVoiceMember(guildOrChannelId: string, userId: string): Promise<void> {
    await this.moveVoiceMember(guildOrChannelId, userId, '');
  }

  // ==================== SERVER (GUILD) MANAGEMENT ====================

  public async isServerAdmin(guildOrChannelId: string, userId: string): Promise<boolean> {
    const guild = await this.resolveGuild(guildOrChannelId);
    if (String(guild.ownerId || '') === String(userId)) return true;
    const member = await guild.members.fetch(String(userId)).catch((): any => null);
    if (!member) return false;
    return Boolean(
      member.permissions?.has(PermissionFlagsBits.Administrator)
      || member.permissions?.has(PermissionFlagsBits.ManageGuild),
    );
  }

  public async isServerMember(guildOrChannelId: string, userId: string): Promise<boolean> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const member = await guild.members.fetch(String(userId)).catch((): any => null);
    return Boolean(member);
  }

  public async getServerMembers(guildOrChannelId: string): Promise<string[]> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const members = await guild.members.fetch().catch(() => guild.members.cache);
    return Array.from(members.keys()).map(String);
  }

  public async getServerAdmins(guildOrChannelId: string): Promise<string[]> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const members = await guild.members.fetch().catch(() => guild.members.cache);
    return Array.from(members.values())
      .filter((m: any) => (
        String(m.id) === String(guild.ownerId || '')
        || m.permissions?.has(PermissionFlagsBits.Administrator)
        || m.permissions?.has(PermissionFlagsBits.ManageGuild)
      ))
      .map((m: any) => String(m.id));
  }

  public async getServerChannels(guildOrChannelId: string, typeFilter: string = 'all'): Promise<string[]> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const fetched = await guild.channels.fetch().catch(() => guild.channels.cache);
    const allChannels = Array.from(fetched?.values?.() || []).filter(Boolean) as any[];
    const norm = String(typeFilter || 'all').trim().toLowerCase();
    const typeMap: Record<string, ChannelType[]> = {
      text: [ChannelType.GuildText],
      voice: [ChannelType.GuildVoice],
      category: [ChannelType.GuildCategory],
      forum: [ChannelType.GuildForum],
      announcement: [ChannelType.GuildAnnouncement],
      stage: [ChannelType.GuildStageVoice],
    };
    let filtered = allChannels;
    if (norm === 'channels' || norm === 'non_category' || norm === 'no_category') {
      filtered = allChannels.filter((c) => c.type !== ChannelType.GuildCategory);
    } else if (norm === 'deletable') {
      const isCommunity = Array.isArray(guild.features) && guild.features.includes('COMMUNITY');
      const protectedIds = isCommunity
        ? new Set([guild.rulesChannelId, guild.publicUpdatesChannelId, guild.safetyAlertsChannelId].filter(Boolean).map(String))
        : new Set<string>();
      filtered = allChannels.filter((c) => !protectedIds.has(String(c.id)) && c.deletable !== false);
    } else if (norm && norm !== 'all' && typeMap[norm]) {
      const allowed = typeMap[norm];
      filtered = allChannels.filter((c) => allowed.includes(c.type));
    }
    filtered.sort((a, b) => {
      const aCat = a.type === ChannelType.GuildCategory ? 1 : 0;
      const bCat = b.type === ChannelType.GuildCategory ? 1 : 0;
      if (aCat !== bCat) return aCat - bCat;
      return Number(a.rawPosition ?? a.position ?? 0) - Number(b.rawPosition ?? b.position ?? 0);
    });
    return filtered.map((c) => String(c.id));
  }

  public async getServerRoles(guildOrChannelId: string, filter: string = 'all'): Promise<string[]> {
    const guild = await this.resolveGuild(guildOrChannelId);
    const fetched = await guild.roles.fetch().catch(() => guild.roles.cache);
    const norm = String(filter || 'all').trim().toLowerCase();
    const botMember = guild.members?.me || (this.id ? await guild.members?.fetch?.(this.id).catch((): any => null) : null);
    const botHighest = botMember?.roles?.highest;
    const isDeletable = (role: any): boolean => {
      if (!role || String(role.id) === String(guild.id) || role.managed) return false;
      if (typeof role.editable === 'boolean') return role.editable;
      if (botHighest && typeof botHighest.comparePositionTo === 'function') {
        return botHighest.comparePositionTo(role) > 0;
      }
      return true;
    };
    const roles = Array.from(fetched?.values?.() || [])
      .filter((r: any) => r && String(r.id) !== String(guild.id))
      .filter((r: any) => (norm === 'deletable' || norm === 'editable' ? isDeletable(r) : true));
    roles.sort((a: any, b: any) => Number(a.position ?? 0) - Number(b.position ?? 0));
    return roles.map((r: any) => String(r.id));
  }

  public async getServerInvite(guildOrChannelId: string): Promise<string> {
    const id = String(guildOrChannelId || '').trim();
    const directChannel: any = await this.discord.channels.fetch(id).catch((): any => null);
    if (directChannel?.createInvite) {
      const invite = await directChannel.createInvite({ maxAge: 0, maxUses: 0 });
      return invite?.url || '';
    }
    const guild = await this.resolveGuild(id);
    const channels = await guild.channels.fetch().catch(() => guild.channels.cache);
    const candidate: any = guild.systemChannel
      || guild.rulesChannel
      || Array.from(channels.values()).find((ch: any) => typeof ch?.createInvite === 'function');
    if (!candidate?.createInvite) return '';
    const invite = await candidate.createInvite({ maxAge: 0, maxUses: 0 });
    return invite?.url || '';
  }

  public async setServerName(guildOrChannelId: string, name: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    await guild.setName(String(name).slice(0, 100));
  }

  public async setServerDescription(guildOrChannelId: string, description: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    await guild.setDescription(description ? String(description).slice(0, 120) : null);
  }

  public async setServerIcon(guildOrChannelId: string, icon: Buffer): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    await guild.setIcon(icon);
  }

  public async leaveServer(guildOrChannelId: string): Promise<void> {
    const guild = await this.resolveGuild(guildOrChannelId);
    await guild.leave();
  }

  public getBotPing(): number {
    const ping = Number(this.discord?.ws?.ping ?? -1);
    return Number.isFinite(ping) && ping >= 0 ? Math.round(ping) : 0;
  }

  public async getDiscordUserInfo(userId: string): Promise<{
    id: string; username: string; name: string; global_name: string; tag: string; mention: string; avatar_url: string; bot: boolean;
  } | null> {
    const cleanId = String(userId ?? '').trim().replace(/^<@!?(d+)>$/, '$1');
    if (!cleanId) return null;
    const dUser: any = await this.discord.users.fetch(cleanId).catch((): any => null);
    if (!dUser) return null;
    const id = String(dUser.id || cleanId);
    const username = String(dUser.username || '');
    const globalName = String(dUser.globalName || '');
    const name = globalName || username || id;
    const tag = String(dUser.tag || username || id);
    const avatarUrl = typeof dUser.displayAvatarURL === 'function' ? (dUser.displayAvatarURL({ size: 512 }) || '') : '';
    return { id, username, name, global_name: globalName, tag, mention: `<@${id}>`, avatar_url: avatarUrl, bot: Boolean(dUser.bot) };
  }

  private assertVoiceIntent(): void {
    const intents: any = this.discord?.options?.intents;
    if (intents && typeof intents.has === 'function' && !intents.has(GatewayIntentBits.GuildVoiceStates)) {
      throw new Error('Intent GuildVoiceStates não está ativada nas configurações do bot Discord.');
    }
  }

  private async handleMusicEvent(event: MusicEventPayload): Promise<void> {
    this.emit('discord-music', event);
    if (!event.announceChannelId || !event.autoAdvance) return;

    const channel: any = this.discord.channels.cache.get(event.announceChannelId)
      ?? await this.discord.channels.fetch(event.announceChannelId).catch((): any => null);
    if (!channel || typeof channel.send !== 'function') return;

    if (event.action === 'start' && event.track) {
      const t = event.track;
      const embed = new EmbedBuilder()
        .setColor(0x00d46a)
        .setTitle('🎶 Tocando agora')
        .setDescription(t.url ? `[**${t.title}**](${t.url})` : `**${t.title}**`)
        .addFields(
          { name: 'Artista / Canal', value: t.author || 'Desconhecido', inline: true },
          { name: 'Duração', value: t.duration || '00:00', inline: true },
          ...(t.requestedBy ? [{ name: 'Pedido por', value: t.requestedBy, inline: true }] : []),
        );
      if (t.thumbnail) embed.setThumbnail(t.thumbnail);
      await channel.send({ embeds: [embed] }).catch(() => {});
    } else if (event.action === 'end') {
      await channel.send({
        embeds: [
          new EmbedBuilder()
            .setColor(0x64748b)
            .setDescription('⏹️ **Fila encerrada.** Adicione novas faixas com `!play` ou `/play`.'),
        ],
      }).catch(() => {});
    } else if (event.action === 'error' && event.error) {
      const title = event.track?.title ? `**${event.track.title}**` : 'a faixa atual';
      await channel.send({
        embeds: [
          new EmbedBuilder()
            .setColor(0xef4444)
            .setDescription(`⚠️ Não foi possível reproduzir ${title}: ${event.error}`),
        ],
      }).catch(() => {});
    }
  }

  public getMemberVoiceChannel(guildOrChannelId: string, userId: string): Promise<{
    guildId: string;
    channelId: string | null;
    channelName: string;
  }> {
    return this.musicManager.getMemberVoiceChannelId(guildOrChannelId, userId);
  }

  public joinVoiceChannel(
    guildOrChannelId: string,
    voiceChannelId: string,
    announceChannelId?: string,
  ): Promise<{ guildId: string; channelId: string; channelName: string }> {
    this.assertVoiceIntent();
    return this.musicManager.joinVoice(guildOrChannelId, voiceChannelId, announceChannelId);
  }

  public leaveVoiceChannel(guildOrChannelId: string): Promise<boolean> {
    return this.musicManager.leaveVoice(guildOrChannelId);
  }

  public playMusicTrack(
    guildOrChannelId: string,
    voiceChannelId: string,
    track: MusicTrackInput,
    options?: { announceChannelId?: string; front?: boolean; replaceCurrent?: boolean },
  ): Promise<MusicPlayResult> {
    this.assertVoiceIntent();
    return this.musicManager.enqueueAndPlay(guildOrChannelId, voiceChannelId, track, options);
  }

  public pauseMusic(guildOrChannelId: string): Promise<boolean> {
    return this.musicManager.pauseMusic(guildOrChannelId);
  }

  public resumeMusic(guildOrChannelId: string): Promise<boolean> {
    return this.musicManager.resumeMusic(guildOrChannelId);
  }

  public togglePauseMusic(guildOrChannelId: string): Promise<{ paused: boolean }> {
    return this.musicManager.togglePauseMusic(guildOrChannelId);
  }

  public skipMusic(guildOrChannelId: string, count?: number): Promise<{
    skipped: MusicTrackSnapshot | null;
    next: MusicTrackSnapshot | null;
  }> {
    return this.musicManager.skipMusic(guildOrChannelId, count);
  }

  public stopMusic(guildOrChannelId: string, disconnect?: boolean): Promise<boolean> {
    return this.musicManager.stopMusic(guildOrChannelId, disconnect);
  }

  public setMusicVolume(guildOrChannelId: string, volumePercent: number): Promise<number> {
    return this.musicManager.setMusicVolume(guildOrChannelId, volumePercent);
  }

  public setMusicLoop(guildOrChannelId: string, mode: string): Promise<'off' | 'track' | 'queue'> {
    return this.musicManager.setMusicLoop(guildOrChannelId, mode);
  }

  public shuffleMusicQueue(guildOrChannelId: string): Promise<number> {
    return this.musicManager.shuffleMusicQueue(guildOrChannelId);
  }

  public removeMusicQueueItem(guildOrChannelId: string, index: number): Promise<MusicTrackSnapshot | null> {
    return this.musicManager.removeMusicQueueItem(guildOrChannelId, index);
  }

  public clearMusicQueue(guildOrChannelId: string): Promise<number> {
    return this.musicManager.clearMusicQueue(guildOrChannelId);
  }

  public seekMusic(guildOrChannelId: string, seconds: number): Promise<MusicTrackSnapshot | null> {
    return this.musicManager.seekMusic(guildOrChannelId, seconds);
  }

  public setMusicAnnounce(
    guildOrChannelId: string,
    channelId: string | null,
    stayConnected?: boolean,
  ): Promise<{ announceChannelId: string; stayConnected: boolean }> {
    return this.musicManager.setMusicAnnounce(guildOrChannelId, channelId, stayConnected);
  }

  public getMusicStatus(guildOrChannelId: string): Promise<MusicStatusSnapshot> {
    return this.musicManager.getMusicStatus(guildOrChannelId);
  }

  public getMusicQueue(guildOrChannelId: string): Promise<MusicTrackSnapshot[]> {
    return this.musicManager.getMusicQueue(guildOrChannelId);
  }


  // ==================== NEW FUNCTIONS - USER INFORMATION ====================

  public async getUserInfo(userId: string, guildId?: string): Promise<any> {
    try {
      const user = await this.discord.users.fetch(String(userId));
      const info: any = {
        id: String(user.id),
        username: String(user.username || ''),
        discriminator: String(user.discriminator || '0'),
        globalName: String(user.globalName || user.username || ''),
        bot: Boolean(user.bot),
        system: Boolean(user.system),
        flags: user.flags?.bitfield || 0,
        avatar: user.displayAvatarURL({ size: 512 }) || '',
        banner: user.bannerURL({ size: 1024 }) || null,
        accentColor: user.hexAccentColor || null,
        createdAt: user.createdAt?.toISOString() || '',
        createdTimestamp: user.createdTimestamp || 0,
      };

      if (guildId) {
        try {
          const guild = await this.resolveGuild(guildId);
          const member = await guild.members.fetch(String(userId));
          info.nickname = member.nickname || null;
          info.joinedAt = member.joinedAt?.toISOString() || null;
          info.joinedTimestamp = member.joinedTimestamp || null;
          info.roles = member.roles.cache.map((r: any) => String(r.id));
          info.permissions = member.permissions.bitfield.toString();
        } catch {}
      }

      return info;
    } catch (error) {
      throw new Error(`getUserInfo: Falha ao buscar informações do usuário ${userId}`);
    }
  }

  public async getUserAvatar(userId: string, size: number = 128): Promise<string> {
    try {
      const user = await this.discord.users.fetch(String(userId));
      const validSize = Math.min(4096, Math.max(16, Math.floor(size)));
      return user.displayAvatarURL({ size: validSize as any }) || '';
    } catch (error) {
      throw new Error(`getUserAvatar: Falha ao buscar avatar do usuário ${userId}`);
    }
  }

  public async getUserBanner(userId: string, size: number = 512): Promise<string> {
    try {
      const user = await this.discord.users.fetch(String(userId), { force: true });
      if (!user.banner) return '';
      const validSize = Math.min(4096, Math.max(16, Math.floor(size)));
      return user.bannerURL({ size: validSize as any }) || '';
    } catch (error) {
      return '';
    }
  }

  public async getUserCreatedAt(userId: string): Promise<number> {
    try {
      const user = await this.discord.users.fetch(String(userId));
      return user.createdTimestamp || 0;
    } catch (error) {
      throw new Error(`getUserCreatedAt: Falha ao buscar data de criação do usuário ${userId}`);
    }
  }

  public async getUserJoinedAt(guildId: string, userId: string): Promise<number> {
    try {
      const guild = await this.resolveGuild(guildId);
      const member = await guild.members.fetch(String(userId));
      return member.joinedTimestamp || 0;
    } catch (error) {
      throw new Error(`getUserJoinedAt: Falha ao buscar data de entrada do usuário ${userId}`);
    }
  }

  public async findUser(query: string, guildId?: string): Promise<string> {
    try {
      const searchQuery = String(query).trim().toLowerCase();
      
      if (guildId) {
        const guild = await this.resolveGuild(guildId);
        const members = await guild.members.fetch().catch(() => guild.members.cache);
        
        for (const [id, member] of members) {
          const username = member.user.username.toLowerCase();
          const globalName = (member.user.globalName || '').toLowerCase();
          const tag = `${member.user.username}#${member.user.discriminator}`.toLowerCase();
          const nickname = (member.nickname || '').toLowerCase();
          
          if (username === searchQuery || tag === searchQuery || 
              globalName === searchQuery || nickname === searchQuery) {
            return String(id);
          }
        }
        
        for (const [id, member] of members) {
          const username = member.user.username.toLowerCase();
          const globalName = (member.user.globalName || '').toLowerCase();
          const nickname = (member.nickname || '').toLowerCase();
          
          if (username.includes(searchQuery) || globalName.includes(searchQuery) || 
              nickname.includes(searchQuery)) {
            return String(id);
          }
        }
      } else {
        for (const [id, user] of this.discord.users.cache) {
          const username = user.username.toLowerCase();
          const globalName = (user.globalName || '').toLowerCase();
          const tag = `${user.username}#${user.discriminator}`.toLowerCase();
          
          if (username === searchQuery || tag === searchQuery || globalName === searchQuery) {
            return String(id);
          }
        }
      }
      
      return '';
    } catch (error) {
      return '';
    }
  }

  // ==================== NEW FUNCTIONS - SERVER INFORMATION ====================

  public async getServerInfo(guildId: string): Promise<any> {
    try {
      const guild = await this.resolveGuild(guildId);
      
      return {
        id: String(guild.id),
        name: String(guild.name),
        description: guild.description || '',
        icon: guild.iconURL({ size: 512 }) || '',
        iconHash: guild.icon || null,
        banner: guild.bannerURL({ size: 1024 }) || null,
        splash: guild.splashURL({ size: 1024 }) || null,
        discoverySplash: guild.discoverySplashURL({ size: 1024 }) || null,
        ownerId: String(guild.ownerId),
        region: guild.preferredLocale || '',
        afkChannelId: guild.afkChannelId ? String(guild.afkChannelId) : null,
        afkTimeout: guild.afkTimeout || 0,
        systemChannelId: guild.systemChannelId ? String(guild.systemChannelId) : null,
        rulesChannelId: guild.rulesChannelId ? String(guild.rulesChannelId) : null,
        publicUpdatesChannelId: guild.publicUpdatesChannelId ? String(guild.publicUpdatesChannelId) : null,
        verificationLevel: guild.verificationLevel || 0,
        explicitContentFilter: guild.explicitContentFilter || 0,
        mfaLevel: guild.mfaLevel || 0,
        premiumTier: guild.premiumTier || 0,
        premiumSubscriptionCount: guild.premiumSubscriptionCount || 0,
        memberCount: guild.memberCount || 0,
        maxMembers: guild.maxMembers || 0,
        maxVideoChannelUsers: guild.maxVideoChannelUsers || 0,
        approximateMemberCount: guild.approximateMemberCount || null,
        approximatePresenceCount: guild.approximatePresenceCount || null,
        vanityURLCode: guild.vanityURLCode || null,
        features: guild.features || [],
        createdAt: guild.createdAt?.toISOString() || '',
        createdTimestamp: guild.createdTimestamp || 0,
      };
    } catch (error) {
      throw new Error(`getServerInfo: Falha ao buscar informações do servidor ${guildId}`);
    }
  }

  public async getBotServers(): Promise<string[]> {
    return Array.from(this.discord.guilds.cache.keys()).map(String);
  }

  public async getBotMemberCount(): Promise<number> {
    let total = 0;
    for (const guild of this.discord.guilds.cache.values()) {
      total += Math.max(0, Number(guild?.memberCount ?? 0) || 0);
    }
    return total;
  }

  // ==================== NEW FUNCTIONS - PERMISSIONS ====================

  public async getUserPermissions(guildId: string, userId: string): Promise<string[]> {
    try {
      const guild = await this.resolveGuild(guildId);
      const member = await guild.members.fetch(String(userId));
      
      const perms = [];
      for (const [perm, has] of Object.entries(PermissionFlagsBits)) {
        if (typeof has === 'bigint' && member.permissions.has(has)) {
          perms.push(perm);
        }
      }
      
      return perms;
    } catch (error) {
      throw new Error(`getUserPermissions: Falha ao buscar permissões do usuário ${userId}`);
    }
  }

  public async getRolePermissions(guildId: string, roleId: string): Promise<string[]> {
    try {
      const guild = await this.resolveGuild(guildId);
      const role = await guild.roles.fetch(String(roleId));
      
      if (!role) {
        throw new Error('Cargo não encontrado');
      }
      
      const perms = [];
      for (const [perm, has] of Object.entries(PermissionFlagsBits)) {
        if (typeof has === 'bigint' && role.permissions.has(has)) {
          perms.push(perm);
        }
      }
      
      return perms;
    } catch (error) {
      throw new Error(`getRolePermissions: Falha ao buscar permissões do cargo ${roleId}`);
    }
  }

  // ==================== NEW FUNCTIONS - AUDIT LOG ====================

  public async getAuditLog(guildId: string, actionType?: string, limit: number = 50): Promise<any[]> {
    try {
      const guild = await this.resolveGuild(guildId);
      const validLimit = Math.max(1, Math.min(100, Math.floor(limit)));
      
      const options: any = { limit: validLimit };
      
      const actionMap: Record<string, any> = {
        'GUILD_UPDATE': 1, 'CHANNEL_CREATE': 10, 'CHANNEL_UPDATE': 11, 'CHANNEL_DELETE': 12,
        'MEMBER_KICK': 20, 'MEMBER_BAN_ADD': 22, 'MEMBER_BAN_REMOVE': 23, 'MEMBER_UPDATE': 24,
        'ROLE_CREATE': 30, 'ROLE_UPDATE': 31, 'ROLE_DELETE': 32,
        'MESSAGE_DELETE': 72, 'MESSAGE_BULK_DELETE': 73,
      };
      
      if (actionType && actionMap[actionType.toUpperCase()]) {
        options.type = actionMap[actionType.toUpperCase()];
      }
      
      const auditLogs = await guild.fetchAuditLogs(options);
      
      return auditLogs.entries.map((entry: any) => ({
        id: String(entry.id),
        action: entry.action,
        actionType: entry.actionType,
        targetId: entry.targetId ? String(entry.targetId) : null,
        targetType: entry.targetType,
        executorId: entry.executorId ? String(entry.executorId) : null,
        reason: entry.reason || null,
        createdAt: entry.createdAt?.toISOString() || '',
        createdTimestamp: entry.createdTimestamp || 0,
        changes: entry.changes || [],
      }));
    } catch (error) {
      throw new Error(`getAuditLog: Falha ao buscar logs de auditoria`);
    }
  }

  // ==================== NEW FUNCTIONS - EMOJIS ====================

  public async getServerEmojis(guildId: string): Promise<string[]> {
    try {
      const guild = await this.resolveGuild(guildId);
      const emojis = await guild.emojis.fetch().catch(() => guild.emojis.cache);
      return Array.from(emojis.keys()).map(String);
    } catch (error) {
      throw new Error(`getServerEmojis: Falha ao buscar emojis do servidor`);
    }
  }

  public async createEmoji(guildId: string, name: string, image: Buffer, roles?: string[]): Promise<string> {
    try {
      const guild = await this.resolveGuild(guildId);
      const emojiName = String(name).trim().replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 32);
      
      if (!emojiName) {
        throw new Error('Nome do emoji inválido');
      }
      
      const options: any = { name: emojiName, attachment: image };
      
      if (roles && Array.isArray(roles) && roles.length > 0) {
        options.roles = roles.map(String);
      }
      
      const emoji = await guild.emojis.create(options);
      return String(emoji.id);
    } catch (error) {
      throw new Error(`createEmoji: Falha ao criar emoji - ${error}`);
    }
  }

  public async deleteEmoji(guildId: string, emojiId: string): Promise<void> {
    try {
      const guild = await this.resolveGuild(guildId);
      const emoji = await guild.emojis.fetch(String(emojiId));
      
      if (!emoji) {
        throw new Error('Emoji não encontrado');
      }
      
      await emoji.delete();
    } catch (error) {
      throw new Error(`deleteEmoji: Falha ao deletar emoji ${emojiId}`);
    }
  }

  // ==================== NEW FUNCTIONS - STICKERS ====================

  public async getServerStickers(guildId: string): Promise<string[]> {
    try {
      const guild = await this.resolveGuild(guildId);
      const stickers = await guild.stickers.fetch().catch(() => guild.stickers.cache);
      return Array.from(stickers.keys()).map(String);
    } catch (error) {
      throw new Error(`getServerStickers: Falha ao buscar stickers do servidor`);
    }
  }

  public async createSticker(guildId: string, name: string, description: string, tags: string, image: Buffer): Promise<string> {
    try {
      const guild = await this.resolveGuild(guildId);
      
      const options: any = {
        name: String(name).slice(0, 30),
        description: String(description).slice(0, 100) || name,
        tags: String(tags).slice(0, 200),
        file: image,
      };
      
      const sticker = await guild.stickers.create(options);
      return String(sticker.id);
    } catch (error) {
      throw new Error(`createSticker: Falha ao criar sticker - ${error}`);
    }
  }

  public async deleteSticker(guildId: string, stickerId: string): Promise<void> {
    try {
      const guild = await this.resolveGuild(guildId);
      const sticker = await guild.stickers.fetch(String(stickerId));
      
      if (!sticker) {
        throw new Error('Sticker não encontrado');
      }
      
      await sticker.delete();
    } catch (error) {
      throw new Error(`deleteSticker: Falha ao deletar sticker ${stickerId}`);
    }
  }

  // ==================== NEW FUNCTIONS - SCHEDULED EVENTS ====================

  public async createScheduledEvent(
    guildId: string,
    name: string,
    description: string,
    startTime: string,
    endTime?: string,
    location?: string
  ): Promise<string> {
    try {
      const guild = await this.resolveGuild(guildId);
      
      const options: any = {
        name: String(name).slice(0, 100),
        description: String(description).slice(0, 1000),
        scheduledStartTime: new Date(startTime),
        privacyLevel: 2,
        entityType: location ? 2 : 3,
      };
      
      if (endTime) {
        options.scheduledEndTime = new Date(endTime);
      }
      
      if (location) {
        const channelId = String(location).replace(/[<#>]/g, '');
        if (/^\d{15,22}$/.test(channelId)) {
          options.channel = channelId;
          options.entityType = 2;
        } else {
          options.entityMetadata = { location: String(location).slice(0, 100) };
          options.entityType = 3;
        }
      } else {
        options.entityMetadata = { location: 'Discord' };
        options.entityType = 3;
      }
      
      const event = await guild.scheduledEvents.create(options);
      return String(event.id);
    } catch (error) {
      throw new Error(`createScheduledEvent: Falha ao criar evento - ${error}`);
    }
  }

  public async getServerEvents(guildId: string): Promise<any[]> {
    try {
      const guild = await this.resolveGuild(guildId);
      const events = await guild.scheduledEvents.fetch().catch(() => guild.scheduledEvents.cache);
      
      return Array.from(events.values()).map((event: any) => ({
        id: String(event.id),
        name: String(event.name),
        description: event.description || '',
        scheduledStartTime: event.scheduledStartAt?.toISOString() || '',
        scheduledEndTime: event.scheduledEndAt?.toISOString() || null,
        privacyLevel: event.privacyLevel,
        status: event.status,
        entityType: event.entityType,
        entityId: event.entityId ? String(event.entityId) : null,
        userCount: event.userCount || 0,
        creatorId: event.creatorId ? String(event.creatorId) : null,
        location: event.entityMetadata?.location || null,
        image: event.coverImageURL() || null,
      }));
    } catch (error) {
      throw new Error(`getServerEvents: Falha ao buscar eventos do servidor`);
    }
  }

  public async deleteScheduledEvent(guildId: string, eventId: string): Promise<void> {
    try {
      const guild = await this.resolveGuild(guildId);
      const event = await guild.scheduledEvents.fetch(String(eventId));
      
      if (!event) {
        throw new Error('Evento não encontrado');
      }
      
      await event.delete();
    } catch (error) {
      throw new Error(`deleteScheduledEvent: Falha ao deletar evento ${eventId}`);
    }
  }

  // ==================== NEW FUNCTIONS - AUTOMOD ====================

  public async createAutoModRule(
    guildId: string,
    name: string,
    eventType: string,
    triggerType: string,
    actions: any
  ): Promise<string> {
    try {
      const guild = await this.resolveGuild(guildId);
      
      const triggerTypeMap: Record<string, number> = {
        'keyword': 1, 'spam': 3, 'keyword_preset': 4, 'mention_spam': 5,
      };
      
      const presetTypeMap: Record<string, number> = {
        'profanity': 1, 'sexual_content': 2, 'slurs': 3,
      };
      
      const options: any = {
        name: String(name).slice(0, 100),
        eventType: 1,
        triggerType: triggerTypeMap[String(triggerType).toLowerCase()] || 1,
        actions: [],
      };
      
      let parsedActions = actions;
      if (typeof actions === 'string') {
        try { parsedActions = JSON.parse(actions); } catch {}
      }
      
      if (typeof parsedActions === 'object') {
        if (parsedActions.blockMessage) {
          options.actions.push({ type: 1 });
        }
        if (parsedActions.sendAlertMessage) {
          options.actions.push({ type: 2, metadata: { channelId: parsedActions.alertChannelId || null } });
        }
        if (parsedActions.timeout) {
          options.actions.push({ type: 3, metadata: { durationSeconds: parsedActions.timeoutDuration || 60 } });
        }
      }
      
      if (options.triggerType === 1) {
        options.triggerMetadata = { keywordFilter: parsedActions.keywords || [] };
      } else if (options.triggerType === 4) {
        options.triggerMetadata = {
          presets: (parsedActions.presets || ['profanity']).map((p: string) => presetTypeMap[p.toLowerCase()] || 1),
        };
      } else if (options.triggerType === 5) {
        options.triggerMetadata = { mentionTotalLimit: parsedActions.mentionLimit || 10 };
      }
      
      if (options.actions.length === 0) {
        options.actions.push({ type: 1 });
      }
      
      const rule = await guild.autoModerationRules.create(options);
      return String(rule.id);
    } catch (error) {
      throw new Error(`createAutoModRule: Falha ao criar regra - ${error}`);
    }
  }

  public async getAutoModRules(guildId: string): Promise<any[]> {
    try {
      const guild = await this.resolveGuild(guildId);
      const rules = await guild.autoModerationRules.fetch().catch(() => guild.autoModerationRules.cache);
      
      return Array.from(rules.values()).map((rule: any) => ({
        id: String(rule.id),
        name: String(rule.name),
        creatorId: String(rule.creatorId),
        eventType: rule.eventType,
        triggerType: rule.triggerType,
        enabled: rule.enabled,
        exemptRoles: rule.exemptRoles?.map(String) || [],
        exemptChannels: rule.exemptChannels?.map(String) || [],
        actions: rule.actions || [],
      }));
    } catch (error) {
      throw new Error(`getAutoModRules: Falha ao buscar regras de AutoMod`);
    }
  }

  public async deleteAutoModRule(guildId: string, ruleId: string): Promise<void> {
    try {
      const guild = await this.resolveGuild(guildId);
      const rule = await guild.autoModerationRules.fetch(String(ruleId));
      
      if (!rule) {
        throw new Error('Regra não encontrada');
      }
      
      await rule.delete();
    } catch (error) {
      throw new Error(`deleteAutoModRule: Falha ao deletar regra ${ruleId}`);
    }
  }

  // ==================== NEW FUNCTIONS - MESSAGES & POLLS ====================

  public async suppressEmbeds(channelId: string, messageId: string, suppress: boolean = true): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      const message = await channel.messages.fetch(messageId);
      await message.edit({ flags: suppress ? [MessageFlags.SuppressEmbeds] : [] });
    } catch (error) {
      throw new Error(`suppressEmbeds: Falha ao suprimir embeds da mensagem ${messageId}`);
    }
  }

  public async getMessages(channelId: string, limit: number = 50): Promise<any[]> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      const messages = await channel.messages.fetch({ limit: Math.min(limit, 100) });
      return messages.map((m: any) => ({
        id: m.id,
        content: m.content,
        authorId: m.author.id,
        authorUsername: m.author.username,
        createdTimestamp: m.createdTimestamp,
        attachments: m.attachments.map((a: any) => ({ url: a.url, name: a.name })),
      }));
    } catch (error) {
      throw new Error(`getMessages: Falha ao buscar mensagens do canal ${channelId}`);
    }
  }

  public async getPinnedMessages(channelId: string): Promise<any[]> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      const pinned = await channel.messages.fetchPinned();
      return pinned.map((m: any) => ({
        id: m.id,
        content: m.content,
        authorId: m.author.id,
        createdTimestamp: m.createdTimestamp,
      }));
    } catch (error) {
      throw new Error(`getPinnedMessages: Falha ao buscar mensagens fixadas`);
    }
  }

  public async deleteMessages(channelId: string, messageIds: string[]): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      if (messageIds.length === 1 && messageIds[0]) {
        await channel.messages.delete(messageIds[0]);
      } else if (messageIds.length > 1) {
        await channel.bulkDelete(messageIds.filter(Boolean).slice(0, 100), true);
      }
    } catch (error) {
      throw new Error(`deleteMessages: Falha ao deletar mensagens`);
    }
  }

  public async searchMessages(channelId: string, query: string, limit: number = 25): Promise<any[]> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      const messages = await channel.messages.fetch({ limit: 100 });
      const filtered = messages.filter((m: any) => 
        m.content.toLowerCase().includes(query.toLowerCase())
      ).first(Math.min(limit, 100));
      return filtered.map((m: any) => ({
        id: m.id,
        content: m.content,
        authorId: m.author.id,
        createdTimestamp: m.createdTimestamp,
      }));
    } catch (error) {
      throw new Error(`searchMessages: Falha ao buscar mensagens`);
    }
  }

  public async removeUserReaction(channelId: string, messageId: string, emoji: string, userId: string): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      const message = await channel.messages.fetch(messageId);
      const reaction = message.reactions.cache.find((r: any) => r.emoji.name === emoji || r.emoji.id === emoji);
      if (reaction) {
        await reaction.users.remove(userId);
      }
    } catch (error) {
      throw new Error(`removeUserReaction: Falha ao remover reação`);
    }
  }

  public async getPollResult(channelId: string, messageId: string): Promise<any> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      const message = await channel.messages.fetch(messageId);
      if (!(message as any).poll) {
        throw new Error('Mensagem não contém enquete');
      }
      return {
        question: (message as any).poll.question.text,
        answers: (message as any).poll.answers.map((a: any) => ({
          id: a.answerId,
          text: a.text,
          voteCount: a.voteCount || 0,
        })),
        expiresAt: (message as any).poll.expiresAt,
        allowMultiselect: (message as any).poll.allowMultiselect,
      };
    } catch (error) {
      throw new Error(`getPollResult: Falha ao obter resultado da enquete`);
    }
  }

  public async getPollVoters(channelId: string, messageId: string, answerId: string): Promise<any[]> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      const message = await channel.messages.fetch(messageId);
      if (!(message as any).poll) {
        throw new Error('Mensagem não contém enquete');
      }
      const answer = (message as any).poll.answers.find((a: any) => String(a.answerId) === String(answerId));
      if (!answer) {
        throw new Error('Resposta não encontrada');
      }
      const voters = await answer.fetchVoters();
      return voters.map((user: any) => ({
        id: user.id,
        username: user.username,
        discriminator: user.discriminator,
      }));
    } catch (error) {
      throw new Error(`getPollVoters: Falha ao obter votantes`);
    }
  }

  public async endPoll(channelId: string, messageId: string): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      const message = await channel.messages.fetch(messageId);
      if ((message as any).poll) {
        await (message as any).poll.end();
      }
    } catch (error) {
      throw new Error(`endPoll: Falha ao encerrar enquete`);
    }
  }

  // ==================== NEW FUNCTIONS - THREADS ====================

  public async joinThread(threadId: string): Promise<void> {
    try {
      const thread = await this.discord.channels.fetch(threadId) as ThreadChannel;
      await thread.join();
    } catch (error) {
      throw new Error(`joinThread: Falha ao entrar na thread ${threadId}`);
    }
  }

  public async leaveThread(threadId: string): Promise<void> {
    try {
      const thread = await this.discord.channels.fetch(threadId) as ThreadChannel;
      await thread.leave();
    } catch (error) {
      throw new Error(`leaveThread: Falha ao sair da thread ${threadId}`);
    }
  }

  public async getThreadMembers(threadId: string): Promise<any[]> {
    try {
      const thread = await this.discord.channels.fetch(threadId) as ThreadChannel;
      const members = await thread.members.fetch();
      return members.map((m: any) => ({
        id: m.id,
        userId: m.userId,
        joinedTimestamp: m.joinTimestamp,
      }));
    } catch (error) {
      throw new Error(`getThreadMembers: Falha ao listar membros da thread`);
    }
  }

  public async getActiveThreads(guildId: string): Promise<any[]> {
    try {
      const guild = await this.resolveGuild(guildId);
      const threads = await guild.channels.fetchActiveThreads();
      return threads.threads.map((t: any) => ({
        id: t.id,
        name: t.name,
        parentId: t.parentId,
        ownerId: t.ownerId,
        messageCount: t.messageCount,
        memberCount: t.memberCount,
        archived: t.archived,
        createdTimestamp: t.createdTimestamp,
      }));
    } catch (error) {
      throw new Error(`getActiveThreads: Falha ao listar threads ativas`);
    }
  }

  public async getArchivedThreads(channelId: string, type: string = 'public'): Promise<any[]> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      const archived = type === 'private' 
        ? await channel.threads.fetchArchived({ type: 'private' })
        : await channel.threads.fetchArchived({ type: 'public' });
      return archived.threads.map((t: any) => ({
        id: t.id,
        name: t.name,
        parentId: t.parentId,
        ownerId: t.ownerId,
        archived: t.archived,
        archiveTimestamp: t.archiveTimestamp,
      }));
    } catch (error) {
      throw new Error(`getArchivedThreads: Falha ao listar threads arquivadas`);
    }
  }

  // ==================== NEW FUNCTIONS - CHANNELS ====================

  public async getChannelData(channelId: string): Promise<any> {
    try {
      const channel = await this.discord.channels.fetch(channelId);
      if (!channel) throw new Error('Canal não encontrado');
      return {
        id: channel.id,
        name: (channel as any).name || null,
        type: channel.type,
        parentId: (channel as any).parentId || null,
        position: (channel as any).position || null,
        topic: (channel as any).topic || null,
        nsfw: (channel as any).nsfw || false,
        rateLimitPerUser: (channel as any).rateLimitPerUser || 0,
        bitrate: (channel as any).bitrate || null,
        userLimit: (channel as any).userLimit || null,
        createdTimestamp: channel.createdTimestamp,
      };
    } catch (error) {
      throw new Error(`getChannelData: Falha ao obter dados do canal ${channelId}`);
    }
  }

  public async modifyVoiceChannel(channelId: string, options: any): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as VoiceChannel;
      await channel.edit(options);
    } catch (error) {
      throw new Error(`modifyVoiceChannel: Falha ao modificar canal de voz`);
    }
  }

  public async deleteChannelPermissions(channelId: string, targetId: string): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as TextChannel;
      await channel.permissionOverwrites.delete(targetId);
    } catch (error) {
      throw new Error(`deleteChannelPermissions: Falha ao deletar permissões`);
    }
  }

  public async followChannel(newsChannelId: string, targetChannelId: string): Promise<string> {
    try {
      const newsChannel = await this.discord.channels.fetch(newsChannelId) as NewsChannel;
      const webhook = await newsChannel.addFollower(targetChannelId);
      return webhook.id;
    } catch (error) {
      throw new Error(`followChannel: Falha ao seguir canal de anúncios`);
    }
  }

  // ==================== NEW FUNCTIONS - FORUMS ====================

  public async startForumPost(forumId: string, name: string, message: any, tags: string[] = []): Promise<string> {
    try {
      const forum = await this.discord.channels.fetch(forumId) as ForumChannel;
      const thread = await forum.threads.create({
        name,
        message: typeof message === 'string' ? { content: message } : message,
        appliedTags: tags,
      });
      return thread.id;
    } catch (error) {
      throw new Error(`startForumPost: Falha ao criar post no fórum`);
    }
  }

  public async getForumTags(forumId: string): Promise<any[]> {
    try {
      const forum = await this.discord.channels.fetch(forumId) as ForumChannel;
      return forum.availableTags.map((tag: any) => ({
        id: tag.id,
        name: tag.name,
        moderated: tag.moderated,
        emoji: tag.emoji ? { id: tag.emoji.id, name: tag.emoji.name } : null,
      }));
    } catch (error) {
      throw new Error(`getForumTags: Falha ao listar tags do fórum`);
    }
  }

  public async addForumTag(forumId: string, name: string, emoji?: string): Promise<string> {
    try {
      const forum = await this.discord.channels.fetch(forumId) as ForumChannel;
      const tags = [...forum.availableTags];
      const newTag: any = { name };
      if (emoji) {
        newTag.emoji = { name: emoji };
      }
      tags.push(newTag);
      await forum.edit({ availableTags: tags });
      const updatedForum = await this.discord.channels.fetch(forumId) as ForumChannel;
      const createdTag = updatedForum.availableTags[updatedForum.availableTags.length - 1];
      return createdTag?.id || '';
    } catch (error) {
      throw new Error(`addForumTag: Falha ao adicionar tag ao fórum`);
    }
  }

  public async deleteForumTag(forumId: string, tagId: string): Promise<void> {
    try {
      const forum = await this.discord.channels.fetch(forumId) as ForumChannel;
      const tags = forum.availableTags.filter((t: any) => t.id !== tagId);
      await forum.edit({ availableTags: tags });
    } catch (error) {
      throw new Error(`deleteForumTag: Falha ao deletar tag do fórum`);
    }
  }

  public async setPostTags(threadId: string, tagIds: string[]): Promise<void> {
    try {
      const thread = await this.discord.channels.fetch(threadId) as ThreadChannel;
      await thread.setAppliedTags(tagIds);
    } catch (error) {
      throw new Error(`setPostTags: Falha ao definir tags do post`);
    }
  }

  public async modifyForum(forumId: string, options: any): Promise<void> {
    try {
      const forum = await this.discord.channels.fetch(forumId) as ForumChannel;
      await forum.edit(options);
    } catch (error) {
      throw new Error(`modifyForum: Falha ao modificar fórum`);
    }
  }

  // ==================== NEW FUNCTIONS - STAGE ====================

  public async startStage(channelId: string, topic: string): Promise<string> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as StageChannel;
      const instance = await channel.createStageInstance({ topic });
      return instance.id;
    } catch (error) {
      throw new Error(`startStage: Falha ao iniciar Stage`);
    }
  }

  public async endStage(channelId: string): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as StageChannel;
      if (channel.stageInstance) {
        await channel.stageInstance.delete();
      }
    } catch (error) {
      throw new Error(`endStage: Falha ao encerrar Stage`);
    }
  }

  public async setStageTopic(channelId: string, topic: string): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as StageChannel;
      if (channel.stageInstance) {
        await channel.stageInstance.setTopic(topic);
      }
    } catch (error) {
      throw new Error(`setStageTopic: Falha ao definir tópico do Stage`);
    }
  }

  public async inviteToSpeak(channelId: string, userId: string): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as StageChannel;
      const guild = channel.guild;
      const member = await guild.members.fetch(userId);
      await member.voice.setSuppressed(false);
    } catch (error) {
      throw new Error(`inviteToSpeak: Falha ao convidar para falar`);
    }
  }

  public async setVoiceStatus(channelId: string, status: string): Promise<void> {
    try {
      const channel = await this.discord.channels.fetch(channelId);
      if (channel && 'setVoiceStatus' in channel && typeof channel.setVoiceStatus === 'function') {
        await (channel as any).setVoiceStatus(status);
      }
    } catch (error) {
      throw new Error(`setVoiceStatus: Falha ao definir status do canal de voz`);
    }
  }

  // ==================== NEW FUNCTIONS - VOICE ====================

  public async getVoiceMembers(channelId: string): Promise<any[]> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as VoiceChannel;
      return channel.members.map((m: any) => ({
        id: m.id,
        username: m.user.username,
        deaf: m.voice.deaf,
        mute: m.voice.mute,
        selfDeaf: m.voice.selfDeaf,
        selfMute: m.voice.selfMute,
        serverDeaf: m.voice.serverDeaf,
        serverMute: m.voice.serverMute,
      }));
    } catch (error) {
      throw new Error(`getVoiceMembers: Falha ao listar membros do canal de voz`);
    }
  }

  public async getVoiceUserCount(channelId: string): Promise<number> {
    try {
      const channel = await this.discord.channels.fetch(channelId) as VoiceChannel;
      return channel.members.size;
    } catch (error) {
      throw new Error(`getVoiceUserCount: Falha ao contar usuários no voz`);
    }
  }

  // ==================== NEW FUNCTIONS - SOUNDBOARD ====================

  public async getSoundboardSounds(guildId: string): Promise<any[]> {
    try {
      const guild = await this.resolveGuild(guildId);
      const sounds = await guild.soundboards.fetch();
      return sounds.map((s: any) => ({
        id: s.soundId,
        name: s.name,
        volume: s.volume,
        emoji: s.emoji ? { id: s.emoji.id, name: s.emoji.name } : null,
        available: s.available,
      }));
    } catch (error) {
      return []; // Soundboard é novo, pode não estar disponível
    }
  }

  public async addSoundboardSound(guildId: string, name: string, sound: any): Promise<string> {
    try {
      const guild = await this.resolveGuild(guildId);
      const created = await guild.soundboards.create({ name, sound });
      return created.soundId;
    } catch (error) {
      throw new Error(`addSoundboardSound: Falha ao adicionar som ao soundboard`);
    }
  }

  public async deleteSoundboardSound(guildId: string, soundId: string): Promise<void> {
    try {
      const guild = await this.resolveGuild(guildId);
      await guild.soundboards.delete(soundId);
    } catch (error) {
      throw new Error(`deleteSoundboardSound: Falha ao deletar som do soundboard`);
    }
  }
}
