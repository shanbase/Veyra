import { supabase } from "@/integrations/supabase/client";

const rpc = (name: string, args?: Record<string, unknown>) =>
  (supabase.rpc as unknown as (n: string, a?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>)(name, args);

export interface ServerSummary {
  id: string;
  name: string;
  icon_url: string | null;
  banner_url: string | null;
  banner_gradient?: string | null;
  description?: string | null;
  traits?: string[];
  tag_name?: string | null;
  tag_badge?: string | null;
  tag_color?: string | null;
  owner_id: string | null;
  is_public?: boolean;
  is_verified?: boolean;
  unread_count?: number;
  mention_count?: number;
  last_channel_id?: string | null;
  position?: number;
  created_at: string;
  joined_at: string;
  nickname: string | null;
  member_count: number;
}

export function parseTraits(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((t): t is string => typeof t === "string");
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((t) => typeof t === "string") : [];
  } catch {
    return [];
  }
}

function normalizeServer<T extends { traits?: unknown }>(server: T): T & { traits: string[] } {
  return { ...server, traits: parseTraits(server.traits) };
}

export function bannerGradientCss(gradient: string | null | undefined): string | undefined {
  if (!gradient) return undefined;
  return `linear-gradient(135deg, ${gradient}, color-mix(in srgb, ${gradient} 55%, black))`;
}

export interface ServerMember {
  user_id: string;
  nickname: string | null;
  joined_at: string;
  timeout_until?: string | null;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
  tag_server_id?: string | null;
  role_ids?: string[];
}

export interface BannedMember {
  id: string;
  user_id: string;
  reason: string | null;
  created_at: string;
  banned_by: string | null;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}

export interface ServerRole {
  id: string;
  server_id: string;
  name: string;
  color: string | null;
  icon_url?: string | null;
  permissions: string;
  position: number;
  hoist: boolean;
  mentionable: boolean;
  is_everyone: boolean;
}

export interface ServerCategory {
  id: string;
  server_id: string;
  name: string;
  position: number;
  created_at: string;
}

export interface ServerChannel {
  id: string;
  name: string;
  topic: string | null;
  category_id: string | null;
  position: number;
  kind: "channel" | "thread" | "voice";
  server_id: string;
  last_message_at: string;
  unread_count: number;
  permissions: string;
  is_private?: boolean;
  mention_count?: number;
  is_announcement?: boolean;
  rate_limit_per_user?: number;
  user_limit?: number;
  voice_occupants?: string[];
}

/** Servers are parked while Veyra focuses on DMs/global/announcements.
 *  Flip to true to restore the rail, sidebar, members panel, and routes.
 *  Server-side creation/join are blocked to match (see rpc/servers.mjs). */
export const SERVERS_ENABLED = false;

export const VOICE_USER_LIMIT_OPTIONS: Array<[number, string]> = [
  [0, "Unlimited"],
  [5, "5"],
  [10, "10"],
  [25, "25"],
  [50, "50"],
  [99, "99"],
];

export interface ServerThread {
  id: string;
  name: string;
  parent_channel_id: string;
  is_private: boolean;
  last_message_at: string;
  unread_count: number;
  mention_count?: number;
  permissions: string;
}

export interface ServerInvite {
  id: string;
  code: string;
  channel_id: string | null;
  channel_name: string | null;
  uses: number;
  max_uses: number | null;
  expires_at: string | null;
  created_at: string;
}

export interface ServerDetail {
  server: {
    id: string;
    name: string;
    icon_url: string | null;
    banner_url: string | null;
    banner_gradient?: string | null;
    description?: string | null;
    traits?: string[];
    tag_name?: string | null;
    tag_badge?: string | null;
    tag_color?: string | null;
    is_public?: boolean;
    verification_level?: number;
    default_message_notifications?: number;
    explicit_content_filter?: number;
    age_restricted?: boolean;
    system_channel_id?: string | null;
    rules_channel_id?: string | null;
    is_verified?: boolean;
    owner_id: string | null;
    created_at?: string;
  };
  members: ServerMember[];
  roles: ServerRole[];
  my_role_ids: string[];
  is_owner: boolean;
  my_permissions: string;
}

export async function listMyServers(): Promise<ServerSummary[]> {
  const { data, error } = await rpc("list_my_servers");
  if (error) throw error;
  return ((data as ServerSummary[]) || []).map(normalizeServer);
}

export async function getServer(serverId: string): Promise<ServerDetail> {
  const { data, error } = await rpc("get_server", { _server_id: serverId });
  if (error) throw error;
  const detail = data as ServerDetail;
  if (detail?.server) detail.server = normalizeServer(detail.server);
  return detail;
}

export async function listServerChannels(serverId: string): Promise<{ categories: ServerCategory[]; channels: ServerChannel[]; threads: ServerThread[] }> {
  const { data, error } = await rpc("list_server_channels", { _server_id: serverId });
  if (error) throw error;
  const result = data as { categories: ServerCategory[]; channels: ServerChannel[]; threads?: ServerThread[] };
  return { categories: result.categories, channels: result.channels, threads: result.threads || [] };
}

export async function createServer(name: string, iconUrl?: string | null, template?: string | null) {
  const { data, error } = await rpc("create_server", {
    _name: name,
    _icon_url: iconUrl ?? null,
    _template: template ?? null,
  });
  if (error) throw error;
  const result = data as { server_id: string; channel_id: string; server?: ServerSummary };
  if (result.server) result.server = normalizeServer(result.server);
  return result;
}

export async function updateServer(serverId: string, fields: {
  name?: string;
  icon_url?: string | null;
  banner_url?: string | null;
  banner_gradient?: string | null;
  description?: string | null;
  traits?: string[] | null;
  tag_name?: string | null;
  tag_badge?: string | null;
  tag_color?: string | null;
  is_public?: boolean;
  verification_level?: number;
  default_message_notifications?: number;
  explicit_content_filter?: number;
  age_restricted?: boolean;
  system_channel_id?: string | null;
  rules_channel_id?: string | null;
}) {
  const { error } = await rpc("update_server", { _server_id: serverId, _fields: fields });
  if (error) throw error;
}

export async function deleteServer(serverId: string) {
  const { error } = await rpc("delete_server", { _server_id: serverId });
  if (error) throw error;
}

export async function createChannel(serverId: string, name: string, options?: { category_id?: string | null; topic?: string | null; private?: boolean; is_announcement?: boolean; rate_limit_per_user?: number; kind?: "channel" | "voice"; user_limit?: number; overwrites?: { role_id?: string; member_id?: string; allow: string; deny: string }[] }) {
  const { data, error } = await rpc("create_channel", { _server_id: serverId, _name: name, _options: options || {} });
  if (error) throw error;
  return data as string;
}

export async function updateChannel(channelId: string, fields: { name?: string; topic?: string | null; category_id?: string | null; position?: number; rate_limit_per_user?: number; is_announcement?: boolean; kind?: "channel" | "voice"; user_limit?: number }) {
  const { error } = await rpc("update_channel", { _channel_id: channelId, _fields: fields });
  if (error) throw error;
}

export async function deleteChannel(channelId: string) {
  const { error } = await rpc("delete_channel", { _channel_id: channelId });
  if (error) throw error;
}

export async function createCategory(serverId: string, name: string) {
  const { data, error } = await rpc("create_category", { _server_id: serverId, _name: name });
  if (error) throw error;
  return data as string;
}

export async function updateCategory(categoryId: string, fields: { name?: string; position?: number }) {
  const { error } = await rpc("update_category", { _category_id: categoryId, _fields: fields });
  if (error) throw error;
}

export async function deleteCategory(categoryId: string) {
  const { error } = await rpc("delete_category", { _category_id: categoryId });
  if (error) throw error;
}

export interface ServerLayoutGroup {
  id: string | null;
  channels: string[];
}

export async function reorderServerLayout(
  serverId: string,
  layout: { categories: ServerLayoutGroup[]; uncategorized: string[] },
) {
  const { error } = await rpc("reorder_server_layout", { _server_id: serverId, _layout: layout });
  if (error) throw error;
}

export async function createServerInvite(serverId: string, channelId?: string | null, options?: { max_uses?: number; expires_in_hours?: number }) {
  const { data, error } = await rpc("create_server_invite", { _server_id: serverId, _channel_id: channelId ?? null, _options: options || {} });
  if (error) throw error;
  return data as { id: string; code: string };
}

export async function listServerInvites(serverId: string): Promise<ServerInvite[]> {
  const { data, error } = await rpc("list_server_invites", { _server_id: serverId });
  if (error) throw error;
  return (data as ServerInvite[]) || [];
}

export async function revokeServerInvite(inviteId: string) {
  const { error } = await rpc("revoke_server_invite", { _invite_id: inviteId });
  if (error) throw error;
}

export async function joinServerByCode(code: string) {
  const { data, error } = await rpc("join_server_by_code", { _code: code });
  if (error) throw error;
  return data as { server_id: string; channel_id: string | null; already_member: boolean };
}

export interface PublicServer {
  id: string;
  name: string;
  icon_url: string | null;
  banner_url: string | null;
  banner_gradient: string | null;
  description: string | null;
  traits: string[] | string | null;
  is_verified?: boolean;
  created_at: string;
  member_count: number;
  is_member: boolean;
}

export async function listPublicServers(): Promise<PublicServer[]> {
  const { data, error } = await rpc("list_public_servers");
  if (error) throw error;
  return ((data as PublicServer[]) || []).map((server) => ({ ...server, traits: parseTraits(server.traits) }));
}

export async function joinPublicServer(serverId: string) {
  const { data, error } = await rpc("join_public_server", { _server_id: serverId });
  if (error) throw error;
  return data as { server_id: string; already_member: boolean };
}

export async function reorderMyServers(serverIds: string[]) {
  const { error } = await rpc("reorder_my_servers", { _server_ids: serverIds });
  if (error) throw error;
}

export async function setLastChannel(serverId: string, channelId: string | null) {
  const { error } = await rpc("set_last_channel", { _server_id: serverId, _channel_id: channelId });
  if (error) throw error;
}

export async function markCategoryRead(serverId: string, categoryId: string) {
  const { error } = await rpc("mark_category_read", { _server_id: serverId, _category_id: categoryId });
  if (error) throw error;
}

export async function leaveServer(serverId: string) {
  const { error } = await rpc("leave_server", { _server_id: serverId });
  if (error) throw error;
}

export async function createServerRole(serverId: string, name: string, options?: { color?: string; icon_url?: string | null; permissions?: number; hoist?: boolean; mentionable?: boolean }) {
  const { data, error } = await rpc("create_server_role", { _server_id: serverId, _name: name, _options: options || {} });
  if (error) throw error;
  return data as string;
}

export async function updateServerRole(roleId: string, fields: { name?: string; color?: string | null; icon_url?: string | null; permissions?: number | string; hoist?: boolean; mentionable?: boolean; position?: number }) {
  const { error } = await rpc("update_server_role", { _role_id: roleId, _fields: fields });
  if (error) throw error;
}

export async function deleteServerRole(roleId: string) {
  const { error } = await rpc("delete_server_role", { _role_id: roleId });
  if (error) throw error;
}

export async function reorderServerRoles(serverId: string, roleIds: string[]) {
  const { error } = await rpc("reorder_server_roles", { _server_id: serverId, _role_ids: roleIds });
  if (error) throw error;
}

export async function setServerMemberRoles(serverId: string, userId: string, roleIds: string[]) {
  const { error } = await rpc("set_server_member_roles", { _server_id: serverId, _user_id: userId, _role_ids: roleIds });
  if (error) throw error;
}

export async function kickServerMember(serverId: string, userId: string) {
  const { error } = await rpc("kick_server_member", { _server_id: serverId, _user_id: userId });
  if (error) throw error;
}

export async function banServerMember(serverId: string, userId: string, reason?: string | null) {
  const { error } = await rpc("ban_server_member", {
    _server_id: serverId,
    _user_id: userId,
    _reason: reason ?? null,
  });
  if (error) throw error;
}

export async function unbanServerMember(serverId: string, userId: string) {
  const { error } = await rpc("unban_server_member", { _server_id: serverId, _user_id: userId });
  if (error) throw error;
}

export async function listBannedMembers(serverId: string): Promise<BannedMember[]> {
  const { data, error } = await rpc("list_banned_members", { _server_id: serverId });
  if (error) throw error;
  return (data as BannedMember[]) || [];
}

export async function timeoutServerMember(serverId: string, userId: string, minutes: number) {
  const { error } = await rpc("timeout_server_member", {
    _server_id: serverId,
    _user_id: userId,
    _minutes: minutes,
  });
  if (error) throw error;
}

export async function setServerMemberNickname(serverId: string, userId: string, nickname: string | null) {
  const { error } = await rpc("set_server_member_nickname", { _server_id: serverId, _user_id: userId, _nickname: nickname });
  if (error) throw error;
}

export async function transferServerOwnership(serverId: string, userId: string) {
  const { error } = await rpc("transfer_server_ownership", { _server_id: serverId, _user_id: userId });
  if (error) throw error;
}

export async function createThread(messageId: string, options?: { private?: boolean; member_ids?: string[] }) {
  const { data, error } = await rpc("create_thread", { _message_id: messageId, _options: options || {} });
  if (error) throw error;
  return data as { thread_id: string; existing: boolean };
}

export interface ChannelOverwrite {
  id: string;
  role_id: string | null;
  member_id: string | null;
  allow: string;
  deny: string;
  role_name?: string | null;
  role_color?: string | null;
  member_username?: string | null;
  member_display_name?: string | null;
  member_avatar_url?: string | null;
}

export async function listChannelOverwrites(channelId: string): Promise<ChannelOverwrite[]> {
  const { data, error } = await rpc("list_channel_overwrites", { _channel_id: channelId });
  if (error) throw error;
  return (data as ChannelOverwrite[]) || [];
}

export async function setChannelOverwrite(
  channelId: string,
  target: { role_id?: string; member_id?: string },
  allow: bigint,
  deny: bigint,
) {
  const { error } = await rpc("set_channel_overwrite", {
    _channel_id: channelId,
    _target: target,
    _allow: allow.toString(),
    _deny: deny.toString(),
  });
  if (error) throw error;
}

export async function deleteChannelOverwrite(overwriteId: string) {
  const { error } = await rpc("delete_channel_overwrite", { _overwrite_id: overwriteId });
  if (error) throw error;
}

export type CategoryOverwrite = ChannelOverwrite;

export async function listCategoryOverwrites(categoryId: string): Promise<CategoryOverwrite[]> {
  const { data, error } = await rpc("list_category_overwrites", { _category_id: categoryId });
  if (error) throw error;
  return (data as CategoryOverwrite[]) || [];
}

export async function setCategoryOverwrite(
  categoryId: string,
  target: { role_id?: string; member_id?: string },
  allow: bigint,
  deny: bigint,
) {
  const { error } = await rpc("set_category_overwrite", {
    _category_id: categoryId,
    _target: target,
    _allow: allow.toString(),
    _deny: deny.toString(),
  });
  if (error) throw error;
}

export async function deleteCategoryOverwrite(overwriteId: string) {
  const { error } = await rpc("delete_category_overwrite", { _overwrite_id: overwriteId });
  if (error) throw error;
}

export interface ServerEmoji {
  id: string;
  server_id?: string;
  name: string;
  url: string;
  created_by: string | null;
  created_at: string;
}

export async function listServerEmojis(serverId: string): Promise<ServerEmoji[]> {
  const { data, error } = await rpc("list_server_emojis", { _server_id: serverId });
  if (error) throw error;
  return (data as ServerEmoji[]) || [];
}

export async function createServerEmoji(serverId: string, name: string, url: string) {
  const { data, error } = await rpc("create_server_emoji", { _server_id: serverId, _name: name, _url: url });
  if (error) throw error;
  return data as string;
}

export async function deleteServerEmoji(emojiId: string) {
  const { error } = await rpc("delete_server_emoji", { _emoji_id: emojiId });
  if (error) throw error;
}

export interface ServerSticker {
  id: string;
  server_id: string;
  name: string;
  url: string;
  created_by: string | null;
  created_at: string;
}

export async function listServerStickers(serverId: string): Promise<ServerSticker[]> {
  const { data, error } = await rpc("list_server_stickers", { _server_id: serverId });
  if (error) throw error;
  return (data as ServerSticker[]) || [];
}

export async function createServerSticker(serverId: string, name: string, url: string) {
  const { data, error } = await rpc("create_server_sticker", { _server_id: serverId, _name: name, _url: url });
  if (error) throw error;
  return data as string;
}

export async function deleteServerSticker(stickerId: string) {
  const { error } = await rpc("delete_server_sticker", { _sticker_id: stickerId });
  if (error) throw error;
}

export async function listMyExpressions() {
  const { data, error } = await rpc("list_my_expressions");
  if (error) throw error;
  return (data as { emojis: ServerEmoji[]; stickers: ServerSticker[] }) || { emojis: [], stickers: [] };
}

export interface ServerAuditEntry {
  id: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
  actor_username: string | null;
  actor_display_name: string | null;
  actor_avatar_url: string | null;
}

export async function listServerAuditLog(serverId: string, limit = 50, offset = 0): Promise<ServerAuditEntry[]> {
  const { data, error } = await rpc("list_server_audit_log", { _server_id: serverId, _limit: limit, _offset: offset });
  if (error) throw error;
  return (data as ServerAuditEntry[]) || [];
}
