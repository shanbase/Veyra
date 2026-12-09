import { adminCheck } from './rpc/shared.mjs';
import { userDmList, userGroupList, userConversationLists, createGroupChat, renameGroup, addGroupMembers, removeGroupMember, setMemberRole, transferOwnership, leaveGroup } from './rpc/conversations.mjs';
import { ensureDirectMessage, getOrCreateRequestDm, getUserMessageRequests, respondMessageRequest, closeDm } from './rpc/dm.mjs';
import { getOrCreateFriendCode, rotateFriendCode, setFriendCodeAutoAccept, revokeFriendCode, redeemFriendCode } from './rpc/friend-codes.mjs';
import { createPoll, finalizePoll } from './rpc/polls.mjs';
import { markMessage, markConversationRead, markConversationDelivered, markGlobalMentionsRead, markCategoryRead } from './rpc/receipts.mjs';
import { getUserRoleForAdmin, getAdminAnalyticsCounts, getAdminDailyStats, getAdminTopUsers, adminSetProfileBadges, getAdminServers, adminSetServerVerified } from './rpc/admin.mjs';
import {
  createServer, listMyServers, getServer, updateServer, deleteServer,
  listServerChannels, createChannel, updateChannel, deleteChannel,
  createCategory, updateCategory, deleteCategory,
  createInvite, listInvites, revokeInvite, joinServerByCode, leaveServer,
  createRole, updateRole, deleteRole, reorderServerRoles, setMemberRoles, kickMember,
  banMember, unbanMember, listBannedMembers, timeoutMember,
  setMemberNickname, transferOwnership as transferServerOwnership,
  setChannelOverwrite, deleteChannelOverwrite, createThread, listChannelOverwrites,
  listServerEmojis, createServerEmoji, deleteServerEmoji, listServerAuditLog,
  listServerStickers, createServerSticker, deleteServerSticker, listMyExpressions,
  reorderServerLayout, listPublicServers, joinPublicServer, deleteServerMessage, setServerMessagePinned,
  reorderMyServers, setLastChannel,
  setCategoryOverwrite, listCategoryOverwrites, deleteCategoryOverwrite,
} from './rpc/servers.mjs';

export { ensureDirectMessage };

export async function callRpc(userId, name, args = {}) {
  switch (name) {
    case 'get_user_dm_list': return userDmList(userId);
    case 'get_user_group_list': return userGroupList(userId);
    case 'get_user_conversation_lists': return userConversationLists(userId);
    case 'get_user_role_for_admin': return getUserRoleForAdmin(userId, args._target_user_id);
    case 'get_admin_analytics_counts': return getAdminAnalyticsCounts(userId);
    case 'get_admin_daily_stats': return getAdminDailyStats(userId, args.days_count);
    case 'get_admin_top_users': return getAdminTopUsers(userId, args.limit_count);
    case 'get_admin_servers': return getAdminServers(userId);
    case 'admin_set_server_verified': return adminSetServerVerified(userId, args._server_id, args._verified);
    case 'get_or_create_dm': return ensureDirectMessage(userId, args._other_user_id);
    case 'get_or_create_request_dm': return getOrCreateRequestDm(userId, args._other_user_id);
    case 'get_user_message_requests': return getUserMessageRequests(userId);
    case 'respond_message_request': return respondMessageRequest(userId, args._conversation_id, args._accept);
    case 'close_dm': return closeDm(userId, args._conversation_id);
    case 'create_group_chat': return createGroupChat(userId, args._name, args._member_ids || []);
    case 'rename_group': return renameGroup(userId, args._conv, args._name);
    case 'add_group_members': return addGroupMembers(userId, args._conv, args._user_ids || []);
    case 'remove_group_member': return removeGroupMember(userId, args._conv, args._user_id);
    case 'set_member_role': return setMemberRole(userId, args._conv, args._user_id, args._role);
    case 'transfer_group_ownership': return transferOwnership(userId, args._conv, args._new_owner);
    case 'leave_group': return leaveGroup(userId, args._conv);
    case 'mark_message_read': return markMessage(userId, args._message_id, 'read_at');
    case 'mark_message_delivered': return markMessage(userId, args._message_id, 'delivered_at');
    case 'mark_conversation_read': return markConversationRead(userId, args._conversation_id);
    case 'mark_category_read': return markCategoryRead(userId, args._server_id, args._category_id);
    case 'mark_conversation_delivered': return markConversationDelivered(userId, args._conversation_id);
    case 'mark_global_mentions_read': return markGlobalMentionsRead(userId);
    case 'create_poll': return createPoll(userId, args);
    case 'finalize_poll': return finalizePoll(userId, args._poll_id, await adminCheck(userId));
    case 'get_my_friend_code': return getOrCreateFriendCode(userId);
    case 'rotate_friend_code': return rotateFriendCode(userId);
    case 'set_friend_code_auto_accept': return setFriendCodeAutoAccept(userId, args._enabled);
    case 'revoke_friend_code': return revokeFriendCode(userId);
    case 'redeem_friend_code': return redeemFriendCode(userId, args._code);
    case 'admin_set_profile_badges': return adminSetProfileBadges(userId, args._target_user_id, args._badges);
    case 'create_server': return createServer(userId, args._name, args._icon_url || null, args._template || null);
    case 'list_my_servers': return listMyServers(userId);
    case 'reorder_my_servers': return reorderMyServers(userId, args._server_ids);
    case 'set_last_channel': return setLastChannel(userId, args._server_id, args._channel_id || null);
    case 'get_server': return getServer(userId, args._server_id);
    case 'update_server': return updateServer(userId, args._server_id, args._fields || {});
    case 'delete_server': return deleteServer(userId, args._server_id);
    case 'list_server_channels': return listServerChannels(userId, args._server_id);
    case 'create_channel': return createChannel(userId, args._server_id, args._name, args._options || {});
    case 'update_channel': return updateChannel(userId, args._channel_id, args._fields || {});
    case 'delete_channel': return deleteChannel(userId, args._channel_id);
    case 'create_category': return createCategory(userId, args._server_id, args._name);
    case 'update_category': return updateCategory(userId, args._category_id, args._fields || {});
    case 'delete_category': return deleteCategory(userId, args._category_id);
    case 'create_server_invite': return createInvite(userId, args._server_id, args._channel_id || null, args._options || {});
    case 'list_server_invites': return listInvites(userId, args._server_id);
    case 'revoke_server_invite': return revokeInvite(userId, args._invite_id);
    case 'join_server_by_code': return joinServerByCode(userId, args._code, args._channel_id || null);
    case 'list_public_servers': return listPublicServers(userId);
    case 'join_public_server': return joinPublicServer(userId, args._server_id);
    case 'leave_server': return leaveServer(userId, args._server_id);
    case 'create_server_role': return createRole(userId, args._server_id, args._name, args._options || {});
    case 'update_server_role': return updateRole(userId, args._role_id, args._fields || {});
    case 'delete_server_role': return deleteRole(userId, args._role_id);
    case 'reorder_server_roles': return reorderServerRoles(userId, args._server_id, args._role_ids || []);
    case 'reorder_server_layout': return reorderServerLayout(userId, args._server_id, args._layout || {});
    case 'list_category_overwrites': return listCategoryOverwrites(userId, args._category_id);
    case 'set_category_overwrite': return setCategoryOverwrite(userId, args._category_id, args._target || {}, args._allow || 0, args._deny || 0);
    case 'delete_category_overwrite': return deleteCategoryOverwrite(userId, args._overwrite_id);
    case 'set_server_member_roles': return setMemberRoles(userId, args._server_id, args._user_id, args._role_ids || []);
    case 'kick_server_member': return kickMember(userId, args._server_id, args._user_id);
    case 'ban_server_member': return banMember(userId, args._server_id, args._user_id, args._reason);
    case 'unban_server_member': return unbanMember(userId, args._server_id, args._user_id);
    case 'list_banned_members': return listBannedMembers(userId, args._server_id);
    case 'timeout_server_member': return timeoutMember(userId, args._server_id, args._user_id, args._minutes);
    case 'set_server_member_nickname': return setMemberNickname(userId, args._server_id, args._user_id, args._nickname ?? null);
    case 'transfer_server_ownership': return transferServerOwnership(userId, args._server_id, args._user_id);
    case 'set_channel_overwrite': return setChannelOverwrite(userId, args._channel_id, args._target || {}, args._allow || 0, args._deny || 0);
    case 'delete_channel_overwrite': return deleteChannelOverwrite(userId, args._overwrite_id);
    case 'create_thread': return createThread(userId, args._message_id, args._options || {});
    case 'delete_server_message': return deleteServerMessage(userId, args._message_id);
    case 'set_message_pinned': return setServerMessagePinned(userId, args._message_id, args._pinned);
    case 'list_channel_overwrites': return listChannelOverwrites(userId, args._channel_id);
    case 'list_server_emojis': return listServerEmojis(userId, args._server_id);
    case 'create_server_emoji': return createServerEmoji(userId, args._server_id, args._name, args._url);
    case 'delete_server_emoji': return deleteServerEmoji(userId, args._emoji_id);
    case 'list_server_stickers': return listServerStickers(userId, args._server_id);
    case 'create_server_sticker': return createServerSticker(userId, args._server_id, args._name, args._url);
    case 'delete_server_sticker': return deleteServerSticker(userId, args._sticker_id);
    case 'list_my_expressions': return listMyExpressions(userId);
    case 'list_server_audit_log': return listServerAuditLog(userId, args._server_id, args._limit, args._offset);
    case 'get_user_sessions':
    case 'revoke_user_session':
      throw new Error('Session management is not available through the data RPC API.');
    default: throw new Error(`Unsupported database action: ${name}`);
  }
}
