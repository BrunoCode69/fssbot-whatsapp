import ConnectionConfig from '../configs/ConnectionConfig';
import Message from '../messages/Message';
import MediaMessage from '../messages/MediaMessage';
import ChatStatus from '../modules/chat/ChatStatus';
import Chat from '../modules/chat/Chat';
import User from '../modules/user/User';
import ClientEvents, { ClientEventsMap } from './ClientEvents';
import IAuth from './IAuth';
import IBot from '../bot/IBot';
import { type MediaDownloadOptions } from '../utils/MediaUtils';
import MessageHandler, { type MessageHandlerConfig } from '../utils/MessageHandler';
import Call from '../models/Call';
export default class Client<Bot extends IBot = IBot> extends ClientEvents {
    funcHandler: any;
    messageHandler: MessageHandler;
    reconnectTimes: number;
    config: ConnectionConfig;
    bot: Bot;
    id: string;
    constructor(bot: Bot, config?: Partial<ConnectionConfig>);
    configEvents(): void;
    /**
     * Espera antes da reconexão número `attempt` (0 = a primeira): dobra a cada tentativa até
     * `maxReconnectTimeout`, com até 20% de variação para vários bots não voltarem ao mesmo tempo.
     */
    static reconnectDelay(attempt: number, config: Pick<ConnectionConfig, 'reconnectTimeout' | 'maxReconnectTimeout'>): number;
    connect(auth: IAuth | string): Promise<void>;
    reconnect(alert?: boolean): Promise<void>;
    stop(reason?: any): Promise<void>;
    logout(): Promise<void>;
    awaitEvent<T extends keyof ClientEventsMap>(eventName: T, maxTimeout?: number): Promise<ClientEventsMap[T]>;
    awaitConnectionOpen(): Promise<void>;
    deleteMessage(message: Message): Promise<void>;
    removeMessage(message: Message): Promise<void>;
    readMessage(message: Message): Promise<void>;
    editMessage(message: Message, text: string): Promise<void>;
    addReaction(message: Message, reaction: string): Promise<void>;
    removeReaction(message: Message): Promise<void>;
    addAnimatedReaction(message: Message, reactions: string[], interval?: number, maxTimeout?: number): (reactionStop?: string) => Promise<void>;
    send(message: Message): Promise<Message>;
    sendMessage(chat: Chat | string, message: string | Message, mention?: Message): Promise<Message>;
    awaitMessage(chat: Chat | string, config?: Partial<MessageHandlerConfig>): Promise<Message>;
    downloadStreamMessage(message: MediaMessage, options?: MediaDownloadOptions): Promise<Buffer>;
    downloadMediaToFile(message: MediaMessage, filePath: string, options?: MediaDownloadOptions): Promise<void>;
    getBotName(): Promise<string>;
    setBotName(name: string): any;
    getBotDescription(): any;
    setBotDescription(description: string): any;
    getBotProfile(lowQuality?: boolean): any;
    setBotProfile(profile: Buffer): any;
    getChat(chat: Chat | string): Promise<Chat | null>;
    updateChat(id: string, chat: Partial<Chat>): Promise<void>;
    getChats(): Promise<Chat[]>;
    setChats(chats: Chat[]): Promise<void>;
    removeChat(chat: string | Chat): Promise<void>;
    createChat(chat: Chat): any;
    leaveChat(chat: Chat | string): any;
    getChatName(chat: Chat | string): any;
    setChatName(chat: Chat | string, name: string): any;
    getChatDescription(chat: Chat | string): any;
    setChatDescription(chat: Chat | string, description: string): any;
    getChatProfile(chat: Chat | string, lowQuality?: boolean): any;
    setChatProfile(chat: Chat | string, profile: Buffer): any;
    getChatLeader(chat: Chat | string): Promise<User>;
    getChatUsers(chat: Chat | string): Promise<string[]>;
    getChatAdmins(chat: Chat | string): Promise<string[]>;
    addUserInChat(chat: Chat | string, user: User | string): any;
    removeUserInChat(chat: Chat | string, user: User | string): any;
    promoteUserInChat(chat: Chat | string, user: User | string): any;
    demoteUserInChat(chat: Chat | string, user: User | string): any;
    changeChatStatus(chat: Chat | string, status: ChatStatus): Promise<void>;
    joinChat(code: string): Promise<void>;
    getChatInvite(chat: Chat | string): Promise<string>;
    revokeChatInvite(chat: Chat | string): Promise<string>;
    rejectCall(call: Call | string): Promise<void>;
    getUsers(): Promise<User[]>;
    getSavedUsers(): Promise<User[]>;
    setUsers(users: User[]): any;
    getUser(user: User | string): Promise<User | null>;
    updateUser(id: string, user: Partial<User>): Promise<void>;
    removeUser(user: User | string): any;
    getUserName(user: User | string): any;
    setUserName(user: User | string, name: string): any;
    getUserDescription(user: User | string): any;
    setUserDescription(user: User | string, description: string): any;
    getUserProfile(user: User | string, lowQuality?: boolean): any;
    setUserProfile(user: User | string, profile: Buffer): any;
    unblockUser(user: User | string): any;
    blockUser(user: User | string): any;
    /** Retorna o método opcional do bot ou lança erro se a plataforma não suporta. */
    private feature;
    /** Verifica se a plataforma atual oferece um recurso opcional. */
    supports(name: keyof IBot): boolean;
    private linkChat;
    private linkUser;
    /**
     * ID único de um usuário ou chat.
     * No WhatsApp: número (`...@s.whatsapp.net`) quando conhecido, senão o LID (`...@lid`).
     */
    resolveId(id: User | Chat | string): Promise<string>;
    /** Todos os identificadores conhecidos de um usuário (ID único, número e LID). */
    getUserIdentity(user: User | string): Promise<any>;
    /** Só administradores podem enviar mensagens (`true`) ou todos podem (`false`). */
    setChatAnnounce(chat: Chat | string, enabled: boolean): Promise<void>;
    /** Só administradores podem editar nome, descrição e foto (`true`). */
    setChatLocked(chat: Chat | string, enabled: boolean): Promise<void>;
    /** Mensagens temporárias em segundos (0 desativa). */
    setChatEphemeral(chat: Chat | string, seconds: number): Promise<void>;
    /** Qualquer membro pode adicionar participantes (`true`) ou só administradores (`false`). */
    setChatMemberAddMode(chat: Chat | string, allMembers: boolean): Promise<void>;
    /** A entrada no grupo exige aprovação de um administrador (`true`). */
    setChatJoinApproval(chat: Chat | string, enabled: boolean): Promise<void>;
    /** Pedidos de entrada pendentes no grupo. */
    getChatJoinRequests(chat: Chat | string): Promise<any>;
    /** Aprova pedidos de entrada. Retorna os IDs aprovados. */
    approveChatJoinRequests(chat: Chat | string, users: (User | string)[]): Promise<string[]>;
    /** Recusa pedidos de entrada. Retorna os IDs recusados. */
    rejectChatJoinRequests(chat: Chat | string, users: (User | string)[]): Promise<string[]>;
    /** Dados de um grupo a partir do código ou link de convite, sem entrar nele. */
    getChatInviteInfo(code: string): Promise<Chat | null>;
    /**
     * Fixa uma mensagem no chat.
     * @param duration - Segundos: 86400 (24 h), 604800 (7 dias) ou 2592000 (30 dias). Use 0 para desafixar.
     */
    pinMessage(message: Message, duration?: number): Promise<void>;
    /** Desafixa uma mensagem. */
    unpinMessage(message: Message): Promise<void>;
    /** Marca (`true`) ou desmarca (`false`) uma mensagem com estrela. */
    starMessage(message: Message, star?: boolean): Promise<void>;
    /** Encaminha uma mensagem para outro chat. */
    forwardMessage(chat: Chat | string, message: Message): Promise<Message>;
    /** Passa a receber o evento `presence` (digitando, gravando, online) deste chat. */
    subscribePresence(chat: Chat | string): Promise<void>;
    /** IDs dos usuários bloqueados. */
    getBlockedUsers(): Promise<string[]>;
    /** Verifica se um número ou ID existe no WhatsApp. */
    isOnWhatsApp(id: User | string): Promise<{
        exists: boolean;
        id: string;
    }>;
    private callBot;
    pinChat(chat: Chat | string, pinned?: boolean): Promise<void>;
    muteChat(chat: Chat | string, muted?: boolean, durationMs?: number): Promise<void>;
    archiveChat(chat: Chat | string, archived?: boolean): Promise<void>;
    markChatAsRead(chat: Chat | string, read?: boolean): Promise<void>;
    clearChat(chat: Chat | string): Promise<void>;
    deleteChat(chat: Chat | string): Promise<void>;
    lockChat(chat: Chat | string, locked?: boolean): Promise<void>;
    deleteMessageForMe(message: Message): Promise<void>;
    sendRaw(chat: Chat | string, payload: any, options?: any): Promise<any>;
    sendStatusText(text: string, recipients?: string[]): Promise<any>;
    sendStatusMedia(media: string | Buffer, type?: 'image' | 'video' | 'audio', caption?: string, recipients?: string[]): Promise<any>;
    revokeStatus(messageId: string, recipients?: string[]): Promise<any>;
    getNewsletterInfo(jid: string): Promise<any>;
    followNewsletter(jid: string): Promise<void>;
    unfollowNewsletter(jid: string): Promise<void>;
    muteNewsletter(jid: string, muted?: boolean): Promise<void>;
    sendNewsletterMessage(jid: string, content: any): Promise<any>;
    createCommunity(subject: string, description?: string): Promise<any>;
    deactivateCommunity(communityJid: string): Promise<void>;
    linkCommunitySubGroups(communityJid: string, subGroupJids: string[]): Promise<any>;
    unlinkCommunitySubGroups(communityJid: string, subGroupJids: string[], removeOrphaned?: boolean): Promise<any>;
    getCommunitySubGroups(communityJid: string): Promise<any>;
    setGroupMemberLinkMode(chat: Chat | string, allMembers: boolean): Promise<void>;
    setGroupHistoryShareMode(chat: Chat | string, shareHistory: boolean): Promise<void>;
    getPrivacySettings(): Promise<any>;
    setPrivacySetting(setting: any, value: any): Promise<any>;
    getDefaultDisappearingMode(jid: string): Promise<any>;
    setDefaultDisappearingMode(seconds: number): Promise<void>;
    resolveWhatsAppUsername(username: string): Promise<any>;
    getBusinessProfile(jid: string): Promise<any>;
    editBusinessProfile(input: any): Promise<void>;
    setBroadcastList(id: string, name: string, recipients: string[]): Promise<void>;
    removeBroadcastList(id: string): Promise<void>;
    sendBroadcastList(listJid: string, content: any, recipients: string[]): Promise<any>;
    answerCallbackQuery(queryId: string, text?: string, showAlert?: boolean, url?: string): Promise<boolean>;
    answerInlineQuery(queryId: string, results: any[], options?: any): Promise<boolean>;
    sendInvoice(chat: Chat | string, title: string, description: string, payload: string, providerToken: string, currency: string, prices: Array<{
        label: string;
        amount: number;
    }>, options?: any): Promise<Message>;
    answerPreCheckoutQuery(queryId: string, ok: boolean, errorMessage?: string): Promise<boolean>;
    sendMediaGroup(chat: Chat | string, media: any[], options?: any): Promise<Message[]>;
    restrictUserInChat(chat: Chat | string, user: User | string, permissions: any, untilDate?: number): Promise<void>;
    banUserInChat(chat: Chat | string, user: User | string, untilDate?: number): Promise<void>;
    createForumTopic(chat: Chat | string, name: string, iconColor?: number): Promise<any>;
    closeForumTopic(chat: Chat | string, threadId: number): Promise<boolean>;
    reopenForumTopic(chat: Chat | string, threadId: number): Promise<boolean>;
    replyInteraction(interactionId: string, content: any, ephemeral?: boolean): Promise<any>;
    deferInteraction(interactionId: string, ephemeral?: boolean): Promise<void>;
    showDiscordModal(interactionId: string, modalSpec: any): Promise<void>;
    registerSlashCommands(commands: any[], guildId?: string): Promise<any>;
    setBotActivity(text: string, type?: string, status?: 'online' | 'idle' | 'dnd' | 'invisible'): Promise<void>;
    addRoleToUser(guildOrChannelId: string, userId: string, roleId: string): Promise<void>;
    removeRoleFromUser(guildOrChannelId: string, userId: string, roleId: string): Promise<void>;
    userHasRole(guildOrChannelId: string, userId: string, roleId: string): Promise<boolean>;
    getMemberRoles(guildOrChannelId: string, userId: string): Promise<string[]>;
    createGuildRole(guildOrChannelId: string, name: string, color?: string, hoist?: boolean, mentionable?: boolean): Promise<string>;
    deleteGuildRole(guildOrChannelId: string, roleId: string): Promise<void>;
    userHasPermission(guildOrChannelId: string, userId: string, permission: string): Promise<boolean>;
    timeoutMember(guildOrChannelId: string, userId: string, seconds: number, reason?: string): Promise<void>;
    kickMember(guildOrChannelId: string, userId: string, reason?: string): Promise<void>;
    banGuildMember(guildOrChannelId: string, userId: string, deleteMessageSeconds?: number, reason?: string): Promise<void>;
    unbanGuildMember(guildOrChannelId: string, userId: string): Promise<void>;
    setMemberNickname(guildOrChannelId: string, userId: string, nickname: string): Promise<void>;
    purgeMessages(channelId: string, count: number): Promise<number>;
    createGuildChannel(guildOrChannelId: string, name: string, type?: string, parentId?: string): Promise<string>;
    deleteGuildChannel(channelId: string): Promise<void>;
    setChannelTopic(channelId: string, topic: string): Promise<void>;
    setChannelSlowmode(channelId: string, seconds: number): Promise<void>;
    setChannelPermission(channelId: string, targetId: string, allow: boolean, permission: string): Promise<void>;
    createThread(channelId: string, name: string, messageId?: string, autoArchiveMinutes?: number): Promise<string>;
    archiveThread(threadId: string, archived?: boolean): Promise<void>;
    lockThread(threadId: string, locked?: boolean): Promise<void>;
    sendDiscordWebhook(url: string, content: any, username?: string, avatarURL?: string): Promise<any>;
    moveVoiceMember(guildOrChannelId: string, userId: string, voiceChannelId: string): Promise<void>;
    muteVoiceMember(guildOrChannelId: string, userId: string, muted?: boolean): Promise<void>;
    deafenVoiceMember(guildOrChannelId: string, userId: string, deafened?: boolean): Promise<void>;
    disconnectVoiceMember(guildOrChannelId: string, userId: string): Promise<void>;
    isServerAdmin(guildOrChannelId: string, userId: string): Promise<boolean>;
    isServerMember(guildOrChannelId: string, userId: string): Promise<boolean>;
    getServerMembers(guildOrChannelId: string): Promise<string[]>;
    getServerAdmins(guildOrChannelId: string): Promise<string[]>;
    getServerInvite(guildOrChannelId: string): Promise<string>;
    setServerName(guildOrChannelId: string, name: string): Promise<void>;
    setServerDescription(guildOrChannelId: string, description: string): Promise<void>;
    setServerIcon(guildOrChannelId: string, icon: Buffer): Promise<void>;
    leaveServer(guildOrChannelId: string): Promise<void>;
    getBotPing(): Promise<number>;
    getDiscordUserInfo(userId: string): Promise<any>;
    static getClients(): Record<string, Client<IBot>>;
    static saveClients(clients: Record<string, Client<IBot>>): void;
    static getClient(id: string): Client<IBot>;
    static saveClient(client: Client<IBot>): void;
    static generateId(): string;
}
