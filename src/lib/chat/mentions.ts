const USERNAME_RE_SOURCE = "(?:[A-Za-z0-9_]{2,32})";

const PRE = "(^|\\s)";
const POST = "(?=$|[^A-Za-z0-9_])";

export const MENTION_TOKEN_RE = new RegExp(
  `${PRE}@(everyone|here|${USERNAME_RE_SOURCE})${POST}`,
  "g",
);

export const ROLE_MENTION_RE = /<@&([0-9a-fA-F-]{36})>/g;
export const CHANNEL_MENTION_RE = /<#([0-9a-fA-F-]{36})>/g;

export interface ParsedMentions {
  usernames: string[];
  everyone: boolean;
  here: boolean;
  roleIds: string[];
  channelIds: string[];
}

export function parseMentions(
  content: string,
  knownUsernames?: Set<string>,
): ParsedMentions {
  const re = new RegExp(MENTION_TOKEN_RE.source, "g");
  const result: ParsedMentions = { usernames: [], everyone: false, here: false, roleIds: [], channelIds: [] };
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const raw = m[2];
    const lower = raw.toLowerCase();
    if (lower === "everyone") {
      result.everyone = true;
      continue;
    }
    if (lower === "here") {
      result.here = true;
      continue;
    }
    if (knownUsernames && !knownUsernames.has(lower)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    result.usernames.push(lower);
  }
  const roleSeen = new Set<string>();
  for (const hit of content.matchAll(new RegExp(ROLE_MENTION_RE.source, "g"))) {
    if (!roleSeen.has(hit[1])) { roleSeen.add(hit[1]); result.roleIds.push(hit[1]); }
  }
  const channelSeen = new Set<string>();
  for (const hit of content.matchAll(new RegExp(CHANNEL_MENTION_RE.source, "g"))) {
    if (!channelSeen.has(hit[1])) { channelSeen.add(hit[1]); result.channelIds.push(hit[1]); }
  }
  return result;
}

export function messageMentionsUser(content: string, username: string): boolean {
  if (!username) return false;
  const re = new RegExp(
    `${PRE}@${username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${POST}`,
    "i",
  );
  return re.test(content);
}

export function messageMentionsEveryone(content: string): boolean {
  return new RegExp(`${PRE}@everyone${POST}`, "i").test(content);
}

export function messageMentionsHere(content: string): boolean {
  return new RegExp(`${PRE}@here${POST}`, "i").test(content);
}

export function messageMentionsRole(content: string, roleId: string): boolean {
  return content.includes(`<@&${roleId}>`);
}

export function messageMentionsMe(
  content: string,
  myUsername: string | null | undefined,
  myRoleIds?: ReadonlySet<string> | readonly string[] | null,
): boolean {
  if (!content) return false;
  if (messageMentionsEveryone(content) || messageMentionsHere(content)) return true;
  if (myUsername && messageMentionsUser(content, myUsername)) return true;
  const roleSet = myRoleIds ? (myRoleIds instanceof Set ? myRoleIds : new Set<string>(myRoleIds)) : new Set<string>();
  if (roleSet.size > 0) {
    for (const hit of content.matchAll(new RegExp(ROLE_MENTION_RE.source, "g"))) {
      if (roleSet.has(hit[1])) return true;
    }
  }
  return false;
}

export function mentionIlikePatterns(myUsername: string | null | undefined): string[] {
  const patterns = ["%@everyone%", "%@here%", "%<@&%"];
  if (myUsername) patterns.push(`%@${myUsername}%`);
  return patterns;
}
