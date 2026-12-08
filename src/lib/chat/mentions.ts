const USERNAME_RE_SOURCE = "(?:[A-Za-z0-9_]{2,32})";

const PRE = "(^|\\s)";
const POST = "(?=$|[^A-Za-z0-9_])";

export const MENTION_TOKEN_RE = new RegExp(
  `${PRE}@(everyone|${USERNAME_RE_SOURCE})${POST}`,
  "g",
);

export interface ParsedMentions {
  usernames: string[];
  everyone: boolean;
}

export function parseMentions(
  content: string,
  knownUsernames?: Set<string>,
): ParsedMentions {
  const re = new RegExp(MENTION_TOKEN_RE.source, "g");
  const result: ParsedMentions = { usernames: [], everyone: false };
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    const raw = m[2];
    const lower = raw.toLowerCase();
    if (lower === "everyone") {
      result.everyone = true;
      continue;
    }
    if (knownUsernames && !knownUsernames.has(lower)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    result.usernames.push(lower);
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

export function messageMentionsMe(
  content: string,
  myUsername: string | null | undefined,
): boolean {
  if (!content) return false;
  if (messageMentionsEveryone(content)) return true;
  if (myUsername && messageMentionsUser(content, myUsername)) return true;
  return false;
}

export function mentionIlikePatterns(myUsername: string | null | undefined): string[] {
  const patterns = ["%@everyone%"];
  if (myUsername) patterns.push(`%@${myUsername}%`);
  return patterns;
}
