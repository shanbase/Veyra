import { adminCheck } from './rpc/shared.mjs';
import { userDmList, userGroupList, userConversationLists, createGroupChat, renameGroup, addGroupMembers, removeGroupMember, setMemberRole, transferOwnership, leaveGroup } from './rpc/conversations.mjs';
import { ensureDirectMessage } from './rpc/dm.mjs';
import { getOrCreateFriendCode, rotateFriendCode, setFriendCodeAutoAccept, revokeFriendCode, redeemFriendCode } from './rpc/friend-codes.mjs';
import { createPoll, finalizePoll } from './rpc/polls.mjs';
import { markMessage, markConversationRead, markConversationDelivered, markGlobalMentionsRead } from './rpc/receipts.mjs';
import { getUserRoleForAdmin, getAdminAnalyticsCounts, getAdminDailyStats, getAdminTopUsers, adminSetProfileBadges } from './rpc/admin.mjs';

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
    case 'get_or_create_dm': return ensureDirectMessage(userId, args._other_user_id);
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
    case 'get_user_sessions':
    case 'revoke_user_session':
      throw new Error('Session management is not available through the data RPC API.');
    default: throw new Error(`Unsupported database action: ${name}`);
  }
}
