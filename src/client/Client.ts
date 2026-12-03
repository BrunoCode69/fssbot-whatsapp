import { readFileSync, statSync } from 'fs';
import { copyFile, writeFile } from 'fs/promises';

import ChatNotDefinedError from '../errors/ChatNotDefinedError';

import { DEFAULT_CONNECTION_CONFIG } from '../configs/Defaults';
import type ConnectionConfig from '../configs/ConnectionConfig';

import Message, { MessageStatus, MessageType } from '../messages/Message';
import ErrorMessage from '../messages/ErrorMessage';
import MediaMessage from '../messages/MediaMessage';
import ReactionMessage from '../messages/ReactionMessage';

import ChatStatus from '../modules/chat/ChatStatus';
import Chat from '../modules/chat/Chat';
import User from '../modules/user/User';

import ClientEvents, { type ClientEventsMap } from './ClientEvents';
import type IAuth from './IAuth';
import type IClient from './IClient';
import ClientFunctionHandler from './ClientFunctionHandler';

import { BotStatus } from '../bot/BotStatus';
import type IBot from '../bot/IBot';
import BotBase from '../bot/BotBase';

import { sleep, getError } from '../utils/Generic';
import {
  type MediaDownloadOptions,
  createMediaTooLargeError,
  downloadMediaFromURL,
  downloadMediaFromURLToFile,
  getMediaMaxBytes,
  isHttpUrl,
} from '../utils/MediaUtils';
import MessageHandler, { type MessageHandlerConfig } from '../utils/MessageHandler';
import Call from '../models/Call';

export default class Client<Bot extends IBot = IBot>
  extends ClientEvents
{
  public funcHandler: ClientFunctionHandler<Bot, any> = new ClientFunctionHandler(this as any, {
    bot: [],
    chat: [],
    user: [],
    message: [],
    sendMessage: [],
    sendMediaMessage: [],
    downloadMedia: [],
  });
  public messageHandler: MessageHandler = new MessageHandler();
  public reconnectTimes: number = 0;

  public config: ConnectionConfig;
  public bot: Bot;
  public id: string;

  constructor(bot: Bot, config: Partial<ConnectionConfig> = {}) {
    super();

    this.config = { ...DEFAULT_CONNECTION_CONFIG, ...config };
    this.id = Client.generateId();
    this.bot = bot;

    this.configEvents();

    Client.saveClient(this);
  }

  public configEvents() {
    this.bot.on('message', async (message: Message) => {
      try {
        message.inject({ clientId: this.id, botId: this.bot.id });

        if (!message.fromMe && !this.config.disableAutoRead) {
          if (!message.isDeleted && !message.isUpdate) {
            await message.read();
          }
        }

        message.user = (await this.getUser(message.user)) || message.user;
        message.chat = (await this.getChat(message.chat)) || message.chat;

        if (
          !message.chat.timestamp ||
          message.timestamp > message.chat.timestamp
        ) {
          message.chat.timestamp = message.timestamp;
        }

        if (message.mention) {
          if (message.mention.chat.id != message.chat.id) {
            message.mention.chat =
              (await this.getChat(message.mention.chat)) ||
              message.mention.chat;
          } else {
            message.mention.chat = message.chat;
          }

          if (message.mention.user.id != message.user.id) {
            message.mention.user =
              (await this.getUser(message.mention.user)) ||
              message.mention.user;
          } else {
            message.mention.user = message.user;
          }
        }

        if (this.messageHandler.resolveMessage(message)) return;

        this.emit('message', message);
      } catch (err) {
        console.error('[Rompot client] message handling failed', {
          type: message.type,
          messageId: message.id,
          chatId: message.chat?.id,
          error: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined,
        });
        this.emit('message', new ErrorMessage(message.chat, err as Error));
      }
    });

    this.bot.on('open', (update) => {
      try {
        this.reconnectTimes = 0;

        this.emit('open', update);
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('reconnecting', (update) => {
      try {
        this.emit('reconnecting', update);
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('connecting', (update) => {
      try {
        this.emit('connecting', update);
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('close', async (update) => {
      try {
        this.emit('close', update);

        if (this.reconnectTimes < this.config.maxReconnectTimes) {
          const delay = Client.reconnectDelay(this.reconnectTimes, this.config);
          this.reconnectTimes++;

          await sleep(delay);

          this.reconnect();
        } else {
          // Sem isso o bot ficava desconectado para sempre com o processo vivo.
          // Quem usa a lib decide o que fazer (o runtime do BDFW encerra e o Docker reinicia).
          this.emit('stop', { isLogout: false, reason: 'reconnect_failed' });
        }
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('stop', async (update) => {
      try {
        this.emit('stop', update);
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('qr', (qr) => {
      try {
        this.emit('qr', qr);
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('code', (code) => {
      try {
        this.emit('code', code);
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('chat', (update) => {
      this.emit('chat', {
        ...update,
        chat: { ...update.chat, clientId: this.id, botId: this.bot.id },
      });
    });

    this.bot.on('user', (update) => {
      try {
        this.emit('user', {
          event: update.event,
          action: update.action,
          chat: Chat.apply(update.chat, {
            clientId: this.id,
            botId: this.bot.id,
          }),
          user: User.apply(update.user, {
            clientId: this.id,
            botId: this.bot.id,
          }),
          fromUser: User.apply(update.fromUser, {
            clientId: this.id,
            botId: this.bot.id,
          }),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('call', (call) => {
      this.emit(
        'call',
        Call.apply(call, { clientId: this.id, botId: this.bot.id }),
      );
    });

    const link = { clientId: this.id, botId: this.bot.id };
    const linkUser = (user?: User) => (user ? User.apply(user, link) : undefined);

    this.bot.on('group-update', (update) => {
      try {
        this.emit('group-update', {
          ...update,
          chat: Chat.apply(update.chat, link),
          fromUser: linkUser(update.fromUser),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('group-join-request', (update) => {
      try {
        this.emit('group-join-request', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
          fromUser: linkUser(update.fromUser),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('presence', (update) => {
      try {
        this.emit('presence', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('blocklist', (update) => this.emit('blocklist', update));
    this.bot.on('id-mapping', (update) => this.emit('id-mapping', update));
    this.bot.on('receipt', (update) => this.emit('receipt', update));
    this.bot.on('chatstate', (update) => {
      try {
        this.emit('chatstate', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('message-unavailable', (update) => {
      try {
        this.emit('message-unavailable', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('message-protocol', (update) => this.emit('message-protocol', update));
    this.bot.on('picture', (update) => this.emit('picture', update));
    this.bot.on('newsletter', (update) => this.emit('newsletter', update));
    this.bot.on('inline-query', (update) => {
      try {
        this.emit('inline-query', { ...update, user: User.apply(update.user, link) });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('pre-checkout-query', (update) => {
      try {
        this.emit('pre-checkout-query', { ...update, user: User.apply(update.user, link) });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('payment-success', (update) => {
      try {
        this.emit('payment-success', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('message-reaction', (update) => {
      try {
        this.emit('message-reaction', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('discord-interaction', (update) => {
      try {
        this.emit('discord-interaction', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('discord-modal', (update) => {
      try {
        this.emit('discord-modal', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('discord-voice', (update) => {
      try {
        this.emit('discord-voice', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('discord-message-delete', (update) => {
      try {
        this.emit('discord-message-delete', {
          ...update,
          chat: Chat.apply(update.chat, link),
          user: User.apply(update.user, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
    this.bot.on('discord-role-update', (update) => {
      try {
        this.emit('discord-role-update', {
          ...update,
          chat: Chat.apply(update.chat, link),
        });
      } catch (err) {
        this.emit('error', getError(err));
      }
    });

    this.bot.on('error', (err) => {
      try {
        this.emit('error', getError(err));
      } catch (err) {
        this.emit('error', getError(err));
      }
    });
  }

  /**
   * Espera antes da reconexão número `attempt` (0 = a primeira): dobra a cada tentativa até
   * `maxReconnectTimeout`, com até 20% de variação para vários bots não voltarem ao mesmo tempo.
   */
  public static reconnectDelay(
    attempt: number,
    config: Pick<ConnectionConfig, 'reconnectTimeout' | 'maxReconnectTimeout'>,
  ): number {
    const base = Math.max(0, config.reconnectTimeout);
    const max = Math.max(base, config.maxReconnectTimeout ?? base);
    const delay = Math.min(max, base * 2 ** Math.min(attempt, 30));
    return Math.round(delay * (0.8 + Math.random() * 0.2));
  }

  public async connect(auth: IAuth | string) {
    await this.bot.connect(auth);
  }

  public async reconnect(alert?: boolean) {
    await this.bot.reconnect(alert);
  }

  public async stop(reason?: any) {
    await this.bot.stop(reason);
  }

  public async logout(): Promise<void> {
    await this.bot.logout();
  }

  public async awaitEvent<T extends keyof ClientEventsMap>(
    eventName: T,
    maxTimeout?: number,
  ): Promise<ClientEventsMap[T]> {
    return new Promise<ClientEventsMap[T]>((res, rej) => {
      let timeout: NodeJS.Timeout;

      if (maxTimeout) {
        timeout = setTimeout(() => {
          rej('Wait event time out');
        }, maxTimeout);
      }

      const listener = (arg: ClientEventsMap[T]) => {
        if (timeout) {
          clearTimeout(timeout);
        }

        this.ev.removeListener(eventName, listener);

        res(arg);
      };

      this.ev.on(eventName, listener);
    });
  }

  public async awaitConnectionOpen(): Promise<void> {
    if (this.bot.status != BotStatus.Online) {
      await this.awaitEvent('open', this.config.maxTimeout);
    }
  }



  public deleteMessage(message: Message): Promise<void> {
    return this.funcHandler.exec('message', this.bot.deleteMessage, message);
  }

  public removeMessage(message: Message): Promise<void> {
    return this.funcHandler.exec('message', this.bot.removeMessage, message);
  }

  public async readMessage(message: Message): Promise<void> {
    await this.funcHandler.exec('message', this.bot.readMessage, message);

    if (
      message.status == MessageStatus.Sending ||
      message.status == MessageStatus.Sended ||
      message.status == MessageStatus.Received
    ) {
      if (message.type == MessageType.Audio) {
        message.status = MessageStatus.Played;
      } else {
        message.status = MessageStatus.Readed;
      }
    }

    if (message.timestamp == message.chat.timestamp) {
      message.chat.unreadCount = (message.chat.unreadCount || 0) - 1 || 0;
    }
  }

  public editMessage(message: Message, text: string): Promise<void> {
    message.text = text;
    message.isEdited = true;

    return this.funcHandler.exec('message', this.bot.editMessage, message);
  }

  public addReaction(message: Message, reaction: string): Promise<void> {
    return this.funcHandler.exec(
      'message',
      this.bot.addReaction,
      new ReactionMessage(message.chat, reaction, message, {
        user: message.user,
        fromMe: message.fromMe,
        extra: message.extra?.key ? { key: message.extra.key } : {},
      }),
    );
  }

  public removeReaction(message: Message): Promise<void> {
    return this.funcHandler.exec(
      'message',
      this.bot.removeReaction,
      new ReactionMessage(message.chat, '', message, {
        user: message.user,
        fromMe: message.fromMe,
        extra: message.extra?.key ? { key: message.extra.key } : {},
      }),
    );
  }

  public addAnimatedReaction(
    message: Message,
    reactions: string[],
    interval: number = 2000,
    maxTimeout: number = 60000,
  ): (reactionStop?: string) => Promise<void> {
    let isStoped: boolean = false;
    const now = Date.now();

    const stop = async (reactionStop?: string) => {
      if (isStoped) return;

      isStoped = true;

      if (!reactionStop) {
        await this.removeReaction(message);
      } else {
        await this.addReaction(message, reactionStop);
      }
    };

    const addReaction = async (index: number) => {
      if (isStoped || now + maxTimeout < Date.now()) {
        return stop();
      }

      if (reactions[index]) {
        await this.addReaction(message, reactions[index]);
      }

      await sleep(interval);

      addReaction(index + 1 >= reactions.length ? 0 : index + 1);
    };

    addReaction(0);

    return stop;
  }

  public async send(message: Message): Promise<Message> {
    message = Message.apply(message, { clientId: this.id, botId: this.bot.id });

    if (!this.config.disableAutoTyping) {
      await this.changeChatStatus(
        message.chat,
        message.type == 'audio' ? ChatStatus.Recording : ChatStatus.Typing,
      );
    }

    try {
      if ('file' in message) {
        return Message.apply(
          await this.funcHandler.exec('sendMediaMessage', this.bot.send, message),
          { clientId: this.id, botId: this.bot.id },
        );
      }
      return Message.apply(
        await this.funcHandler.exec('sendMessage', this.bot.send, message),
        { clientId: this.id, botId: this.bot.id },
      );
    } finally {
      if (!this.config.disableAutoTyping) {
        await this.changeChatStatus(message.chat, ChatStatus.Paused);
      }
    }
  }

  public async sendMessage(
    chat: Chat | string,
    message: string | Message,
    mention?: Message,
  ): Promise<Message> {
    if (Message.isValid(message)) {
      message = Message.apply(message, {
        clientId: this.id,
        botId: this.bot.id,
      });
      message.chat = Chat.apply(chat, {
        clientId: this.id,
        botId: this.bot.id,
      });
      message.mention = mention;

      return await this.send(message);
    }

    return await this.send(new Message(chat, message, { mention }));
  }

  public async awaitMessage(
    chat: Chat | string,
    config: Partial<MessageHandlerConfig> = {},
  ): Promise<Message> {
    const chatId = Chat.getId(chat);

    if (!chatId) {
      throw new ChatNotDefinedError();
    }

    const message = await this.messageHandler.addMessage(chatId, config);

    return Message.apply(message, {
      clientId: this.id,
      botId: this.bot.id,
    });
  }

  public async downloadStreamMessage(
    message: MediaMessage,
    options?: MediaDownloadOptions,
  ): Promise<Buffer> {
    if (!message.file) return Buffer.from('');

    const maxBytes = getMediaMaxBytes(options);

    if (Buffer.isBuffer(message.file)) {
      if (maxBytes && message.file.length > maxBytes) {
        throw createMediaTooLargeError(maxBytes, message.file.length);
      }

      return message.file;
    }

    if (typeof message.file == 'string') {
      if (isHttpUrl(message.file)) {
        return await downloadMediaFromURL(message.file, options);
      }

      if (maxBytes) {
        const size = statSync(message.file).size;
        if (size > maxBytes) throw createMediaTooLargeError(maxBytes, size);
      }

      return readFileSync(message.file);
    }

    return this.funcHandler.exec(
      'downloadMedia',
      this.bot.downloadStreamMessage,
      message.file,
      options,
    );
  }

  public async downloadMediaToFile(
    message: MediaMessage,
    filePath: string,
    options?: MediaDownloadOptions,
  ): Promise<void> {
    if (!message?.file) {
      throw new Error('A mensagem não tem mídia para baixar.');
    }

    const maxBytes = getMediaMaxBytes(options);

    if (Buffer.isBuffer(message.file)) {
      if (maxBytes && message.file.length > maxBytes) {
        throw createMediaTooLargeError(maxBytes, message.file.length);
      }

      const file = message.file;
      await writeFile(
        filePath,
        new Uint8Array(file.buffer, file.byteOffset, file.byteLength),
      );
      return;
    }

    if (typeof message.file == 'string') {
      if (isHttpUrl(message.file)) {
        await downloadMediaFromURLToFile(message.file, filePath, options);
        return;
      }

      const size = statSync(message.file).size;
      if (maxBytes && size > maxBytes) {
        throw createMediaTooLargeError(maxBytes, size);
      }

      await copyFile(message.file, filePath);
      return;
    }

    if (typeof this.bot.downloadMediaToFile != 'function') {
      throw new Error(
        'Este bot não permite baixar mídia direto para arquivo (downloadMediaToFile).',
      );
    }

    await this.funcHandler.exec(
      'downloadMedia',
      this.bot.downloadMediaToFile,
      message.file,
      filePath,
      options,
    );
  }

  public getBotName(): Promise<string> {
    return this.funcHandler.exec('bot', this.bot.getBotName);
  }

  public setBotName(name: string) {
    return this.funcHandler.exec('bot', this.bot.setBotName, name);
  }

  public getBotDescription() {
    return this.funcHandler.exec('bot', this.bot.getBotDescription);
  }

  public setBotDescription(description: string) {
    return this.funcHandler.exec(
      'bot',
      this.bot.setBotDescription,
      description,
    );
  }

  public getBotProfile(lowQuality?: boolean) {
    return this.funcHandler.exec('bot', this.bot.getBotProfile, lowQuality);
  }

  public setBotProfile(profile: Buffer) {
    return this.funcHandler.exec('bot', this.bot.setBotProfile, profile);
  }

  public async getChat(chat: Chat | string): Promise<Chat | null> {
    const chatData = await this.funcHandler.exec(
      'chat',
      this.bot.getChat,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );

    if (chatData == null) return null;

    return Chat.apply(chatData, { clientId: this.id, botId: this.bot.id });
  }

  public updateChat(id: string, chat: Partial<Chat>): Promise<void> {
    return this.funcHandler.exec('chat', this.bot.updateChat, { ...chat, id });
  }

  public async getChats(): Promise<Chat[]> {
    const ids: string[] = await this.funcHandler.exec(
      'chat',
      this.bot.getChats,
    );
    const chats: Chat[] = [];

    await Promise.all(
      ids.map(async (id) => {
        const chat = await this.funcHandler.exec(
          'chat',
          this.bot.getChat,
          new Chat(id),
        );

        if (chat == null) return;

        chats.push(Chat.apply(chat, { clientId: this.id, botId: this.bot.id }));
      }),
    );

    return chats;
  }

  public setChats(chats: Chat[]): Promise<void> {
    return this.funcHandler.exec('chat', this.bot.setChats, chats);
  }

  public removeChat(chat: string | Chat): Promise<void> {
    return this.funcHandler.exec(
      'chat',
      this.bot.removeChat,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public createChat(chat: Chat) {
    return this.funcHandler.exec(
      'chat',
      this.bot.createChat,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public leaveChat(chat: Chat | string) {
    return this.funcHandler.exec(
      'chat',
      this.bot.leaveChat,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public getChatName(chat: Chat | string) {
    return this.funcHandler.exec(
      'chat',
      this.bot.getChatName,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public setChatName(chat: Chat | string, name: string) {
    return this.funcHandler.exec(
      'chat',
      this.bot.setChatName,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      name,
    );
  }

  public getChatDescription(chat: Chat | string) {
    return this.funcHandler.exec(
      'chat',
      this.bot.getChatDescription,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public setChatDescription(chat: Chat | string, description: string) {
    return this.funcHandler.exec(
      'chat',
      this.bot.setChatDescription,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      description,
    );
  }

  public getChatProfile(chat: Chat | string, lowQuality?: boolean) {
    return this.funcHandler.exec(
      'chat',
      this.bot.getChatProfile,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      lowQuality,
    );
  }

  public setChatProfile(chat: Chat | string, profile: Buffer) {
    return this.funcHandler.exec(
      'chat',
      this.bot.setChatProfile,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      profile,
    );
  }

  public async getChatLeader(chat: Chat | string): Promise<User> {
    return User.apply(
      await this.funcHandler.exec(
        'chat',
        this.bot.getChatLeader,
        Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      ),
      { clientId: this.id, botId: this.bot.id },
    );
  }

  public async getChatUsers(chat: Chat | string): Promise<string[]> {
    return await this.funcHandler.exec(
      'chat',
      this.bot.getChatUsers,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public async getChatAdmins(chat: Chat | string): Promise<string[]> {
    return await this.funcHandler.exec(
      'chat',
      this.bot.getChatAdmins,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public addUserInChat(chat: Chat | string, user: User | string) {
    return this.funcHandler.exec(
      'chat',
      this.bot.addUserInChat,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public removeUserInChat(chat: Chat | string, user: User | string) {
    return this.funcHandler.exec(
      'chat',
      this.bot.removeUserInChat,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public promoteUserInChat(chat: Chat | string, user: User | string) {
    return this.funcHandler.exec(
      'chat',
      this.bot.promoteUserInChat,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public demoteUserInChat(chat: Chat | string, user: User | string) {
    return this.funcHandler.exec(
      'chat',
      this.bot.demoteUserInChat,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public changeChatStatus(
    chat: Chat | string,
    status: ChatStatus,
  ): Promise<void> {
    return this.funcHandler.exec(
      'chat',
      this.bot.changeChatStatus,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
      status,
    );
  }

  public joinChat(code: string): Promise<void> {
    return this.funcHandler.exec('chat', this.bot.joinChat, code);
  }

  public getChatInvite(chat: Chat | string): Promise<string> {
    return this.funcHandler.exec(
      'chat',
      this.bot.getChatInvite,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public revokeChatInvite(chat: Chat | string): Promise<string> {
    return this.funcHandler.exec(
      'chat',
      this.bot.revokeChatInvite,
      Chat.apply(chat, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public rejectCall(call: Call | string): Promise<void> {
    return this.funcHandler.exec('chat', this.bot.rejectCall, Call.apply(call));
  }

  public async getUsers(): Promise<User[]> {
    const ids: string[] = await this.funcHandler.exec(
      'user',
      this.bot.getUsers,
    );
    const users: User[] = [];

    await Promise.all(
      ids.map(async (id) => {
        const user = await this.funcHandler.exec(
          'user',
          this.bot.getUser,
          new User(id),
        );

        if (user == null) return;

        users.push(User.apply(user, { clientId: this.id, botId: this.bot.id }));
      }),
    );

    return users;
  }

  public async getSavedUsers(): Promise<User[]> {
    const ids: string[] = await this.funcHandler.exec(
      'user',
      this.bot.getUsers,
    );
    const users: User[] = [];

    await Promise.all(
      ids.map(async (id) => {
        const user = await this.funcHandler.exec(
          'user',
          this.bot.getUser,
          new User(id),
        );

        if (user == null || !user.savedName) return;

        users.push(User.apply(user, { clientId: this.id, botId: this.bot.id }));
      }),
    );

    return users;
  }

  public setUsers(users: User[]) {
    return this.funcHandler.exec('user', this.bot.setUsers, users);
  }

  public async getUser(user: User | string): Promise<User | null> {
    const userData = await this.funcHandler.exec(
      'user',
      this.bot.getUser,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );

    if (userData == null) return null;

    return User.apply(userData, { clientId: this.id, botId: this.bot.id });
  }

  public updateUser(id: string, user: Partial<User>): Promise<void> {
    return this.funcHandler.exec('user', this.bot.updateUser, { ...user, id });
  }

  public removeUser(user: User | string) {
    return this.funcHandler.exec(
      'user',
      this.bot.removeUser,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public getUserName(user: User | string) {
    if (User.getId(user) == this.id) return this.getBotName();

    return this.funcHandler.exec(
      'user',
      this.bot.getUserName,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public setUserName(user: User | string, name: string) {
    if (User.getId(user) == this.id) return this.setBotName(name);

    return this.funcHandler.exec(
      'user',
      this.bot.setUserName,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
      name,
    );
  }

  public getUserDescription(user: User | string) {
    if (User.getId(user) == this.id) return this.getBotDescription();

    return this.funcHandler.exec(
      'user',
      this.bot.getUserDescription,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public setUserDescription(user: User | string, description: string) {
    if (User.getId(user) == this.id) return this.setBotDescription(description);

    return this.funcHandler.exec(
      'user',
      this.bot.setUserDescription,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
      description,
    );
  }

  public getUserProfile(user: User | string, lowQuality?: boolean) {
    if (User.getId(user) == this.id) return this.getBotProfile(lowQuality);

    return this.funcHandler.exec(
      'user',
      this.bot.getUserProfile,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
      lowQuality,
    );
  }

  public setUserProfile(user: User | string, profile: Buffer) {
    if (User.getId(user) == this.id) return this.setBotProfile(profile);

    return this.funcHandler.exec(
      'user',
      this.bot.setUserProfile,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
      profile,
    );
  }

  public unblockUser(user: User | string) {
    return this.funcHandler.exec(
      'user',
      this.bot.unblockUser,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );
  }

  public blockUser(user: User | string) {
    return this.funcHandler.exec(
      'user',
      this.bot.blockUser,
      User.apply(user, { clientId: this.id, botId: this.bot.id }),
    );
  }

  //! ************************* RECURSOS OPCIONAIS *************************

  /** Retorna o método opcional do bot ou lança erro se a plataforma não suporta. */
  private feature<K extends keyof IBot>(name: K): NonNullable<IBot[K]> {
    const fn = (this.bot as IBot)[name];

    if (typeof fn !== 'function') {
      throw new Error(`O recurso "${String(name)}" não está disponível nesta plataforma.`);
    }

    return fn as unknown as NonNullable<IBot[K]>;
  }

  /** Verifica se a plataforma atual oferece um recurso opcional. */
  public supports(name: keyof IBot): boolean {
    return typeof this.bot[name] === 'function';
  }

  private linkChat(chat: Chat | string) {
    return Chat.apply(chat, { clientId: this.id, botId: this.bot.id });
  }

  private linkUser(user: User | string) {
    return User.apply(user, { clientId: this.id, botId: this.bot.id });
  }

  /**
   * ID único de um usuário ou chat.
   * No WhatsApp: número (`...@s.whatsapp.net`) quando conhecido, senão o LID (`...@lid`).
   */
  public async resolveId(id: User | Chat | string): Promise<string> {
    const value = typeof id == 'string' ? id : id?.id || '';

    if (!this.supports('resolveId')) return value;

    return this.funcHandler.exec('user', this.feature('resolveId'), value);
  }

  /** Todos os identificadores conhecidos de um usuário (ID único, número e LID). */
  public async getUserIdentity(user: User | string) {
    const value = typeof user == 'string' ? user : user?.id || '';

    if (!this.supports('getIdentity')) {
      return { id: value, phoneNumber: '', pn: undefined, lid: undefined };
    }

    return this.funcHandler.exec('user', this.feature('getIdentity'), value);
  }

  /** Só administradores podem enviar mensagens (`true`) ou todos podem (`false`). */
  public setChatAnnounce(chat: Chat | string, enabled: boolean): Promise<void> {
    return this.funcHandler.exec('chat', this.feature('setChatAnnounce'), this.linkChat(chat), enabled);
  }

  /** Só administradores podem editar nome, descrição e foto (`true`). */
  public setChatLocked(chat: Chat | string, enabled: boolean): Promise<void> {
    return this.funcHandler.exec('chat', this.feature('setChatLocked'), this.linkChat(chat), enabled);
  }

  /** Mensagens temporárias em segundos (0 desativa). */
  public setChatEphemeral(chat: Chat | string, seconds: number): Promise<void> {
    return this.funcHandler.exec('chat', this.feature('setChatEphemeral'), this.linkChat(chat), seconds);
  }

  /** Qualquer membro pode adicionar participantes (`true`) ou só administradores (`false`). */
  public setChatMemberAddMode(chat: Chat | string, allMembers: boolean): Promise<void> {
    return this.funcHandler.exec('chat', this.feature('setChatMemberAddMode'), this.linkChat(chat), allMembers);
  }

  /** A entrada no grupo exige aprovação de um administrador (`true`). */
  public setChatJoinApproval(chat: Chat | string, enabled: boolean): Promise<void> {
    return this.funcHandler.exec('chat', this.feature('setChatJoinApproval'), this.linkChat(chat), enabled);
  }

  /** Pedidos de entrada pendentes no grupo. */
  public async getChatJoinRequests(chat: Chat | string) {
    const requests = await this.funcHandler.exec('chat', this.feature('getChatJoinRequests'), this.linkChat(chat));

    return (requests || []).map((request: any) => ({ ...request, user: this.linkUser(request.user) }));
  }

  /** Aprova pedidos de entrada. Retorna os IDs aprovados. */
  public approveChatJoinRequests(chat: Chat | string, users: (User | string)[]): Promise<string[]> {
    return this.funcHandler.exec(
      'chat',
      this.feature('updateChatJoinRequests'),
      this.linkChat(chat),
      users.map((user) => this.linkUser(user)),
      'approve',
    );
  }

  /** Recusa pedidos de entrada. Retorna os IDs recusados. */
  public rejectChatJoinRequests(chat: Chat | string, users: (User | string)[]): Promise<string[]> {
    return this.funcHandler.exec(
      'chat',
      this.feature('updateChatJoinRequests'),
      this.linkChat(chat),
      users.map((user) => this.linkUser(user)),
      'reject',
    );
  }

  /** Dados de um grupo a partir do código ou link de convite, sem entrar nele. */
  public async getChatInviteInfo(code: string): Promise<Chat | null> {
    const chat = await this.funcHandler.exec('chat', this.feature('getChatInviteInfo'), code);

    return chat ? this.linkChat(chat) : null;
  }

  /**
   * Fixa uma mensagem no chat.
   * @param duration - Segundos: 86400 (24 h), 604800 (7 dias) ou 2592000 (30 dias). Use 0 para desafixar.
   */
  public pinMessage(message: Message, duration: number = 604800): Promise<void> {
    return this.funcHandler.exec('message', this.feature('pinMessage'), message, duration);
  }

  /** Desafixa uma mensagem. */
  public unpinMessage(message: Message): Promise<void> {
    return this.funcHandler.exec('message', this.feature('pinMessage'), message, 0);
  }

  /** Marca (`true`) ou desmarca (`false`) uma mensagem com estrela. */
  public starMessage(message: Message, star: boolean = true): Promise<void> {
    return this.funcHandler.exec('message', this.feature('starMessage'), message, star);
  }

  /** Encaminha uma mensagem para outro chat. */
  public async forwardMessage(chat: Chat | string, message: Message): Promise<Message> {
    const sent = await this.funcHandler.exec('sendMessage', this.feature('forwardMessage'), this.linkChat(chat), message);

    return Message.apply(sent, { clientId: this.id, botId: this.bot.id });
  }

  /** Passa a receber o evento `presence` (digitando, gravando, online) deste chat. */
  public subscribePresence(chat: Chat | string): Promise<void> {
    return this.funcHandler.exec('chat', this.feature('subscribePresence'), this.linkChat(chat));
  }

  /** IDs dos usuários bloqueados. */
  public getBlockedUsers(): Promise<string[]> {
    return this.funcHandler.exec('user', this.feature('getBlockedUsers'));
  }

  /** Verifica se um número ou ID existe no WhatsApp. */
  public isOnWhatsApp(id: User | string): Promise<{ exists: boolean; id: string }> {
    const value = typeof id == 'string' ? id : id?.id || '';

    return this.funcHandler.exec('user', this.feature('onExists'), value);
  }

  private callBot<T = any>(method: string, ...args: any[]): Promise<T> {
    const fn = (this.bot as any)?.[method];
    if (typeof fn !== 'function') {
      return Promise.reject(new Error(`O adapter atual não oferece "${method}".`));
    }
    return Promise.resolve(fn.apply(this.bot, args));
  }

  public pinChat(chat: Chat | string, pinned: boolean = true): Promise<void> {
    return this.callBot('pinChat', this.linkChat(chat), pinned);
  }

  public muteChat(chat: Chat | string, muted: boolean = true, durationMs?: number): Promise<void> {
    return this.callBot('muteChat', this.linkChat(chat), muted, durationMs);
  }

  public archiveChat(chat: Chat | string, archived: boolean = true): Promise<void> {
    return this.callBot('archiveChat', this.linkChat(chat), archived);
  }

  public markChatAsRead(chat: Chat | string, read: boolean = true): Promise<void> {
    return this.callBot('markChatAsRead', this.linkChat(chat), read);
  }

  public clearChat(chat: Chat | string): Promise<void> {
    return this.callBot('clearChat', this.linkChat(chat));
  }

  public deleteChat(chat: Chat | string): Promise<void> {
    return this.callBot('deleteChat', this.linkChat(chat));
  }

  public lockChat(chat: Chat | string, locked: boolean = true): Promise<void> {
    return this.callBot('lockChat', this.linkChat(chat), locked);
  }

  public deleteMessageForMe(message: Message): Promise<void> {
    return this.callBot('deleteMessageForMe', message);
  }

  public sendRaw(chat: Chat | string, payload: any, options?: any): Promise<any> {
    const chatId = typeof chat === 'string' ? chat : chat?.id || '';
    return this.callBot('sendRaw', chatId, payload, options);
  }

  public sendStatusText(text: string, recipients?: string[]): Promise<any> {
    return this.callBot('sendStatusText', text, recipients);
  }

  public sendStatusMedia(media: string | Buffer, type: 'image' | 'video' | 'audio' = 'image', caption?: string, recipients?: string[]): Promise<any> {
    return this.callBot('sendStatusMedia', media, type, caption, recipients);
  }

  public revokeStatus(messageId: string, recipients?: string[]): Promise<any> {
    return this.callBot('revokeStatus', messageId, recipients);
  }

  public getNewsletterInfo(jid: string): Promise<any> {
    return this.callBot('getNewsletterInfo', jid);
  }

  public followNewsletter(jid: string): Promise<void> {
    return this.callBot('followNewsletter', jid);
  }

  public unfollowNewsletter(jid: string): Promise<void> {
    return this.callBot('unfollowNewsletter', jid);
  }

  public muteNewsletter(jid: string, muted: boolean = true): Promise<void> {
    return this.callBot('muteNewsletter', jid, muted);
  }

  public sendNewsletterMessage(jid: string, content: any): Promise<any> {
    return this.callBot('sendNewsletterMessage', jid, content);
  }

  public createCommunity(subject: string, description?: string): Promise<any> {
    return this.callBot('createCommunity', subject, description);
  }

  public deactivateCommunity(communityJid: string): Promise<void> {
    return this.callBot('deactivateCommunity', communityJid);
  }

  public linkCommunitySubGroups(communityJid: string, subGroupJids: string[]): Promise<any> {
    return this.callBot('linkCommunitySubGroups', communityJid, subGroupJids);
  }

  public unlinkCommunitySubGroups(communityJid: string, subGroupJids: string[], removeOrphaned: boolean = false): Promise<any> {
    return this.callBot('unlinkCommunitySubGroups', communityJid, subGroupJids, removeOrphaned);
  }

  public getCommunitySubGroups(communityJid: string): Promise<any> {
    return this.callBot('getCommunitySubGroups', communityJid);
  }

  public setGroupMemberLinkMode(chat: Chat | string, allMembers: boolean): Promise<void> {
    return this.callBot('setGroupMemberLinkMode', this.linkChat(chat), allMembers);
  }

  public setGroupHistoryShareMode(chat: Chat | string, shareHistory: boolean): Promise<void> {
    return this.callBot('setGroupHistoryShareMode', this.linkChat(chat), shareHistory);
  }

  public getPrivacySettings(): Promise<any> {
    return this.callBot('getPrivacySettings');
  }

  public setPrivacySetting(setting: any, value: any): Promise<any> {
    return this.callBot('setPrivacySetting', setting, value);
  }

  public getDefaultDisappearingMode(jid: string): Promise<any> {
    return this.callBot('getDisappearingMode', jid);
  }

  public setDefaultDisappearingMode(seconds: number): Promise<void> {
    return this.callBot('setDefaultDisappearingMode', seconds);
  }

  public resolveWhatsAppUsername(username: string): Promise<any> {
    return this.callBot('resolveUsername', username);
  }

  public getBusinessProfile(jid: string): Promise<any> {
    return this.callBot('getBusinessProfile', jid);
  }

  public editBusinessProfile(input: any): Promise<void> {
    return this.callBot('editBusinessProfile', input);
  }

  public setBroadcastList(id: string, name: string, recipients: string[]): Promise<void> {
    return this.callBot('setBroadcastList', id, name, recipients);
  }

  public removeBroadcastList(id: string): Promise<void> {
    return this.callBot('removeBroadcastList', id);
  }

  public sendBroadcastList(listJid: string, content: any, recipients: string[]): Promise<any> {
    return this.callBot('sendBroadcastList', listJid, content, recipients);
  }

  public answerCallbackQuery(queryId: string, text?: string, showAlert: boolean = false, url?: string): Promise<boolean> {
    return this.callBot('answerCallbackQuery', queryId, text, showAlert, url);
  }

  public answerInlineQuery(queryId: string, results: any[], options?: any): Promise<boolean> {
    return this.callBot('answerInlineQuery', queryId, results, options);
  }

  public sendInvoice(chat: Chat | string, title: string, description: string, payload: string, providerToken: string, currency: string, prices: Array<{ label: string; amount: number }>, options?: any): Promise<Message> {
    const chatId = typeof chat === 'string' ? chat : chat?.id || '';
    return this.callBot('sendInvoice', chatId, title, description, payload, providerToken, currency, prices, options);
  }

  public answerPreCheckoutQuery(queryId: string, ok: boolean, errorMessage?: string): Promise<boolean> {
    return this.callBot('answerPreCheckoutQuery', queryId, ok, errorMessage);
  }

  public sendMediaGroup(chat: Chat | string, media: any[], options?: any): Promise<Message[]> {
    const chatId = typeof chat === 'string' ? chat : chat?.id || '';
    return this.callBot('sendMediaGroup', chatId, media, options);
  }

  public restrictUserInChat(chat: Chat | string, user: User | string, permissions: any, untilDate?: number): Promise<void> {
    return this.callBot('restrictUserInChat', this.linkChat(chat), this.linkUser(user), permissions, untilDate);
  }

  public banUserInChat(chat: Chat | string, user: User | string, untilDate?: number): Promise<void> {
    return this.callBot('banUserInChat', this.linkChat(chat), this.linkUser(user), untilDate);
  }

  public createForumTopic(chat: Chat | string, name: string, iconColor?: number): Promise<any> {
    const chatId = typeof chat === 'string' ? chat : chat?.id || '';
    return this.callBot('createForumTopic', chatId, name, iconColor);
  }

  public closeForumTopic(chat: Chat | string, threadId: number): Promise<boolean> {
    const chatId = typeof chat === 'string' ? chat : chat?.id || '';
    return this.callBot('closeForumTopic', chatId, threadId);
  }

  public reopenForumTopic(chat: Chat | string, threadId: number): Promise<boolean> {
    const chatId = typeof chat === 'string' ? chat : chat?.id || '';
    return this.callBot('reopenForumTopic', chatId, threadId);
  }

  // ==================== DISCORD ====================

  public updateInteraction(interactionId: string, content: any): Promise<any> {
    return this.callBot('updateInteraction', interactionId, content);
  }
  public getChannelMessages(channelId: string, limit?: number): Promise<any[]> {
    return this.callBot('getChannelMessages', channelId, limit);
  }
  public replyInteraction(interactionId: string, content: any, ephemeral: boolean = false): Promise<any> {
    return this.callBot('replyInteraction', interactionId, content, ephemeral);
  }
  public deferInteraction(interactionId: string, ephemeral: boolean = false): Promise<void> {
    return this.callBot('deferInteraction', interactionId, ephemeral);
  }
  public showDiscordModal(interactionId: string, modalSpec: any): Promise<void> {
    return this.callBot('showDiscordModal', interactionId, modalSpec);
  }
  public registerSlashCommands(commands: any[], guildId?: string): Promise<any> {
    return this.callBot('registerSlashCommands', commands, guildId);
  }
  public setBotActivity(text: string, type?: string, status?: 'online' | 'idle' | 'dnd' | 'invisible'): Promise<void> {
    return this.callBot('setBotActivity', text, type, status);
  }
  public addRoleToUser(guildOrChannelId: string, userId: string, roleId: string): Promise<void> {
    return this.callBot('addRoleToUser', guildOrChannelId, userId, roleId);
  }
  public removeRoleFromUser(guildOrChannelId: string, userId: string, roleId: string): Promise<void> {
    return this.callBot('removeRoleFromUser', guildOrChannelId, userId, roleId);
  }
  public userHasRole(guildOrChannelId: string, userId: string, roleId: string): Promise<boolean> {
    return this.callBot('userHasRole', guildOrChannelId, userId, roleId);
  }
  public getMemberRoles(guildOrChannelId: string, userId: string): Promise<string[]> {
    return this.callBot('getMemberRoles', guildOrChannelId, userId);
  }
  public createGuildRole(guildOrChannelId: string, name: string, color?: string, hoist?: boolean, mentionable?: boolean, permissions?: string | string[]): Promise<string> {
    return this.callBot('createGuildRole', guildOrChannelId, name, color, hoist, mentionable, permissions);
  }
  public deleteGuildRole(guildOrChannelId: string, roleId: string): Promise<void> {
    return this.callBot('deleteGuildRole', guildOrChannelId, roleId);
  }
  public userHasPermission(guildOrChannelId: string, userId: string, permission: string): Promise<boolean> {
    return this.callBot('userHasPermission', guildOrChannelId, userId, permission);
  }
  public timeoutMember(guildOrChannelId: string, userId: string, seconds: number, reason?: string): Promise<void> {
    return this.callBot('timeoutMember', guildOrChannelId, userId, seconds, reason);
  }
  public kickMember(guildOrChannelId: string, userId: string, reason?: string): Promise<void> {
    return this.callBot('kickMember', guildOrChannelId, userId, reason);
  }
  public banGuildMember(guildOrChannelId: string, userId: string, deleteMessageSeconds?: number, reason?: string): Promise<void> {
    return this.callBot('banGuildMember', guildOrChannelId, userId, deleteMessageSeconds, reason);
  }
  public unbanGuildMember(guildOrChannelId: string, userId: string): Promise<void> {
    return this.callBot('unbanGuildMember', guildOrChannelId, userId);
  }
  public setMemberNickname(guildOrChannelId: string, userId: string, nickname: string): Promise<void> {
    return this.callBot('setMemberNickname', guildOrChannelId, userId, nickname);
  }
  public purgeMessages(channelId: string, count: number): Promise<number> {
    return this.callBot('purgeMessages', channelId, count);
  }
  public createGuildChannel(guildOrChannelId: string, name: string, type?: string, parentId?: string): Promise<string> {
    return this.callBot('createGuildChannel', guildOrChannelId, name, type, parentId);
  }
  public deleteGuildChannel(channelId: string): Promise<void> {
    return this.callBot('deleteGuildChannel', channelId);
  }
  public setChannelTopic(channelId: string, topic: string): Promise<void> {
    return this.callBot('setChannelTopic', channelId, topic);
  }
  public setChannelSlowmode(channelId: string, seconds: number): Promise<void> {
    return this.callBot('setChannelSlowmode', channelId, seconds);
  }
  public setChannelPermission(channelId: string, targetId: string, allow: boolean, permission: string): Promise<void> {
    return this.callBot('setChannelPermission', channelId, targetId, allow, permission);
  }
  public createThread(channelId: string, name: string, messageId?: string, autoArchiveMinutes?: number): Promise<string> {
    return this.callBot('createThread', channelId, name, messageId, autoArchiveMinutes);
  }
  public archiveThread(threadId: string, archived?: boolean): Promise<void> {
    return this.callBot('archiveThread', threadId, archived);
  }
  public lockThread(threadId: string, locked?: boolean): Promise<void> {
    return this.callBot('lockThread', threadId, locked);
  }
  public sendDiscordWebhook(url: string, content: any, username?: string, avatarURL?: string): Promise<any> {
    return this.callBot('sendDiscordWebhook', url, content, username, avatarURL);
  }
  public moveVoiceMember(guildOrChannelId: string, userId: string, voiceChannelId: string): Promise<void> {
    return this.callBot('moveVoiceMember', guildOrChannelId, userId, voiceChannelId);
  }
  public muteVoiceMember(guildOrChannelId: string, userId: string, muted?: boolean): Promise<void> {
    return this.callBot('muteVoiceMember', guildOrChannelId, userId, muted);
  }
  public deafenVoiceMember(guildOrChannelId: string, userId: string, deafened?: boolean): Promise<void> {
    return this.callBot('deafenVoiceMember', guildOrChannelId, userId, deafened);
  }
  public disconnectVoiceMember(guildOrChannelId: string, userId: string): Promise<void> {
    return this.callBot('disconnectVoiceMember', guildOrChannelId, userId);
  }
  public isServerAdmin(guildOrChannelId: string, userId: string): Promise<boolean> {
    return this.callBot('isServerAdmin', guildOrChannelId, userId);
  }
  public isServerMember(guildOrChannelId: string, userId: string): Promise<boolean> {
    return this.callBot('isServerMember', guildOrChannelId, userId);
  }
  public getServerMembers(guildOrChannelId: string): Promise<string[]> {
    return this.callBot('getServerMembers', guildOrChannelId);
  }
  public getServerAdmins(guildOrChannelId: string): Promise<string[]> {
    return this.callBot('getServerAdmins', guildOrChannelId);
  }
  public getServerChannels(guildOrChannelId: string, typeFilter?: string): Promise<string[]> {
    return this.callBot('getServerChannels', guildOrChannelId, typeFilter);
  }
  public getServerRoles(guildOrChannelId: string, filter?: string): Promise<string[]> {
    return this.callBot('getServerRoles', guildOrChannelId, filter);
  }
  public getServerInvite(guildOrChannelId: string): Promise<string> {
    return this.callBot('getServerInvite', guildOrChannelId);
  }
  public setServerName(guildOrChannelId: string, name: string): Promise<void> {
    return this.callBot('setServerName', guildOrChannelId, name);
  }
  public setServerDescription(guildOrChannelId: string, description: string): Promise<void> {
    return this.callBot('setServerDescription', guildOrChannelId, description);
  }
  public setServerIcon(guildOrChannelId: string, icon: Buffer): Promise<void> {
    return this.callBot('setServerIcon', guildOrChannelId, icon);
  }
  public leaveServer(guildOrChannelId: string): Promise<void> {
    return this.callBot("leaveServer", guildOrChannelId);
  }
  public getServerInfo(guildId: string): Promise<any> {
    return this.callBot("getServerInfo", guildId);
  }
  public getBotServers(): Promise<string[]> {
    return this.callBot("getBotServers");
  }
  public getBotMemberCount(): Promise<number> {
    return this.callBot("getBotMemberCount");
  }
  public getBotPing(): Promise<number> {
    return this.callBot("getBotPing");
  }
  public getDiscordUserInfo(userId: string): Promise<any> {
    return this.callBot("getDiscordUserInfo", userId);
  }
  public getMemberVoiceChannel(guildOrChannelId: string, userId: string): Promise<any> {
    return this.callBot("getMemberVoiceChannel", guildOrChannelId, userId);
  }
  public joinVoiceChannel(guildOrChannelId: string, voiceChannelId: string, announceChannelId?: string): Promise<any> {
    return this.callBot("joinVoiceChannel", guildOrChannelId, voiceChannelId, announceChannelId);
  }
  public leaveVoiceChannel(guildOrChannelId: string): Promise<boolean> {
    return this.callBot("leaveVoiceChannel", guildOrChannelId);
  }
  public playMusicTrack(guildOrChannelId: string, voiceChannelId: string, track: any, options?: any): Promise<any> {
    return this.callBot("playMusicTrack", guildOrChannelId, voiceChannelId, track, options);
  }
  public pauseMusic(guildOrChannelId: string): Promise<boolean> {
    return this.callBot("pauseMusic", guildOrChannelId);
  }
  public resumeMusic(guildOrChannelId: string): Promise<boolean> {
    return this.callBot("resumeMusic", guildOrChannelId);
  }
  public togglePauseMusic(guildOrChannelId: string): Promise<{ paused: boolean }> {
    return this.callBot("togglePauseMusic", guildOrChannelId);
  }
  public skipMusic(guildOrChannelId: string, count?: number): Promise<any> {
    return this.callBot("skipMusic", guildOrChannelId, count);
  }
  public stopMusic(guildOrChannelId: string, disconnect?: boolean): Promise<boolean> {
    return this.callBot("stopMusic", guildOrChannelId, disconnect);
  }
  public setMusicVolume(guildOrChannelId: string, volumePercent: number): Promise<number> {
    return this.callBot("setMusicVolume", guildOrChannelId, volumePercent);
  }
  public setMusicLoop(guildOrChannelId: string, mode: string): Promise<string> {
    return this.callBot("setMusicLoop", guildOrChannelId, mode);
  }
  public shuffleMusicQueue(guildOrChannelId: string): Promise<number> {
    return this.callBot("shuffleMusicQueue", guildOrChannelId);
  }
  public removeMusicQueueItem(guildOrChannelId: string, index: number): Promise<any> {
    return this.callBot("removeMusicQueueItem", guildOrChannelId, index);
  }
  public clearMusicQueue(guildOrChannelId: string): Promise<number> {
    return this.callBot("clearMusicQueue", guildOrChannelId);
  }
  public seekMusic(guildOrChannelId: string, seconds: number): Promise<any> {
    return this.callBot("seekMusic", guildOrChannelId, seconds);
  }
  public setMusicAnnounce(guildOrChannelId: string, channelId: string | null, stayConnected?: boolean): Promise<any> {
    return this.callBot("setMusicAnnounce", guildOrChannelId, channelId, stayConnected);
  }
  public getMusicStatus(guildOrChannelId: string): Promise<any> {
    return this.callBot("getMusicStatus", guildOrChannelId);
  }
  public getMusicQueue(guildOrChannelId: string): Promise<any[]> {
    return this.callBot("getMusicQueue", guildOrChannelId);
  }

  public static getClients(): Record<string, Client<IBot>> {
    if (
      !('rompot-clients' in global) ||
      typeof (global as any)['rompot-clients'] != 'object'
    ) {
      (global as any)['rompot-clients'] = {};
    }

    return (global as any)['rompot-clients'];
  }

  public static saveClients(clients: Record<string, Client<IBot>>): void {
    (global as any)['rompot-clients'] = clients;
  }

  public static getClient(id: string): Client<IBot> {
    const clients = Client.getClients();

    if (id in clients && typeof clients[id] == 'object') {
      return clients[id];
    }

    return new Client(new BotBase());
  }

  public static saveClient(client: Client<IBot>): void {
    if (
      !('rompot-clients' in global) ||
      typeof (global as any)['rompot-clients'] != 'object'
    ) {
      (global as any)['rompot-clients'] = {};
    }

    (global as any)['rompot-clients'][client.id] = client;
  }

  public static generateId(): string {
    return `${process.pid}-${Date.now()}-${
      Object.keys(Client.getClients()).length
    }`;
  }
}
