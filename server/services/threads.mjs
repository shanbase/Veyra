import { pool } from '../core/db.mjs';

// Bump the parent message's reply counter when a message lands in a thread
// conversation. The subquery resolves the thread's parent in one statement —
// non-thread conversations match nothing and the UPDATE is a no-op.
export async function bumpThreadReplyCount(conversationId) {
  if (!conversationId) return;
  await pool.execute(
    `UPDATE \`messages\` SET \`thread_reply_count\` = \`thread_reply_count\` + 1
     WHERE \`id\` = (SELECT \`thread_parent_message_id\` FROM \`conversations\` WHERE \`id\` = ? AND \`kind\` = 'thread')`,
    [conversationId],
  );
}
