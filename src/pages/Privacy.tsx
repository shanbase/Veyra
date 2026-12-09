import LegalShell, { LegalList, LegalSection } from "@/components/legal/LegalShell";

export default function Privacy() {
  return (
    <LegalShell
      title="Privacy Policy"
      intro="This page explains, in plain language, what Veyra collects, why, who can see it, and the parts of that we would rather tell you ourselves than have you guess. No marketing words: where something might worry you, we say it directly."
      toc={[
        { id: "who-we-are", label: "Who we are" },
        { id: "what-we-collect", label: "What you give us" },
        { id: "encryption", label: "Encryption" },
        { id: "admins-and-dashboard", label: "Admins & the dashboard" },
        { id: "automatic-info", label: "Automatic information" },
        { id: "how-we-use", label: "How we use it" },
        { id: "processors", label: "Who runs the servers" },
        { id: "retention", label: "Retention" },
        { id: "your-choices", label: "Your choices" },
        { id: "security", label: "Security" },
        { id: "children", label: "Children" },
        { id: "changes", label: "Changes" },
      ]}
      summary={
        <LegalList
          items={[
            "Messages are encrypted on our servers, but not end-to-end — admins can read them for moderation. We would rather you know that than find out later.",
            "The admin dashboard shows totals, daily activity, and top-user rankings. It does not track your location or replay your clicks.",
            "Server logs record your IP, approximate country, pages visited, and browser. Used for security only — never ads, never sold.",
            "Delete anytime in Settings → Account. Deleted accounts are anonymized; your messages and their files stay in conversations under the deleted name.",
          ]}
        />
      }
    >
      <LegalSection id="who-we-are" title="1. Who we are">
        <p>
          Veyra is a real-time messaging service (web, Windows, and Android) run by a small team.
          In this policy, "we" means the people who operate Veyra, including its administrators.
          You can reach the admin team through the app itself.
        </p>
      </LegalSection>

      <LegalSection id="what-we-collect" title="2. Information you give us">
        <LegalList
          items={[
            <>Account details: your email address, username, and display name. Passwords are stored only as <strong className="text-foreground">scrypt hashes</strong> — we can never see your actual password.</>,
            <>Profile information you choose to add: avatar, banner, bio, pronouns, interests, languages, links, a profile song, custom status, and badges earned or granted.</>,
            <><strong className="text-foreground">Messages and media you send</strong> — direct messages, group chats, server channels, global chat, and announcements — including text, images, videos, voice messages, and files up to 25 MB.</>,
            <>How you use Veyra: reactions, poll votes, friends, blocks, pins, aliases/nicknames, and notification preferences.</>,
          ]}
        />
      </LegalSection>

      <LegalSection id="encryption" title="3. Encryption — the honest version">
        <p>
          Message text and poll questions are encrypted on our servers with AES-256-GCM before being
          stored, using keys held by the Veyra server. That protects the database itself (for example,
          if a backup leaked). It is <strong className="text-foreground">not end-to-end encryption</strong>:
          because the keys live on our server, Veyra administrators can read message content when they
          need to operate or moderate the service. Please do not send anything through Veyra that you
          could not tolerate an administrator reading during an investigation.
        </p>
      </LegalSection>

      <LegalSection id="admins-and-dashboard" title="4. Administrators and the admin dashboard — no surprises">
        <p>
          Veyra has a small admin team (shown in the app with Mod and Admin roles). They have an admin
          dashboard. Here is exactly what it is for, and exactly what it can and cannot do:
        </p>
        <p className="font-medium text-foreground">What the dashboard shows:</p>
        <LegalList
          items={[
            <>Aggregate counts: total users, messages, conversations, servers, groups, and similar totals.</>,
            <>Daily activity charts (new signups and messages per day) and a "top users" list ranked by message count.</>,
            <>A member list with usernames, roles, and badges, so admins can manage roles and grant badges.</>,
            <>A server list, used to grant or remove server verification.</>,
            <>An audit log recording admin actions (who changed a role, granted a badge, etc.).</>,
          ]}
        />
        <p className="font-medium text-foreground">What administrators can do:</p>
        <LegalList
          items={[
            <>Read message content (including direct messages) when moderating or investigating reports — see section 3.</>,
            <>Delete other people's messages when they break the rules.</>,
            <>Change user roles, grant or remove profile badges, and verify or unverify servers.</>,
            <>Post in the admin-only Announcements channel, and restrict accounts that break the rules, up to removing their access entirely.</>,
          ]}
        />
        <p className="font-medium text-foreground">What the dashboard does <em>not</em> do:</p>
        <LegalList
          items={[
            <>There is no live "who is online right now" tracking feed, no location tracking, and no panel showing your IP address or last-seen time in the dashboard.</>,
            <>Analytics are totals and rankings, not a click-by-click replay of your activity.</>,
            <>We do not stalk users. Admin tools exist to run the service, stop abuse, and fix problems.</>,
          ]}
        />
        <p>
          Two honest caveats. First, like any chat app, your <strong className="text-foreground">online status and typing indicator are visible to friends and server members</strong> — that is a product feature, not admin surveillance. Second, our servers keep standard access logs (next section), and the operator can read those logs. We would rather tell you that here than pretend otherwise.
        </p>
      </LegalSection>

      <LegalSection id="automatic-info" title="5. Automatic information we collect">
        <LegalList
          items={[
            <><strong className="text-foreground">Visit logs.</strong> When the app loads, our server records one visit line: your IP address, approximate country (from your connection), the page path, the referring page, and your browser/device type. If you are signed in, it also records your user ID. These logs are used for security, abuse prevention, and understanding whether the site is up and healthy.</>,
            <><strong className="text-foreground">Performance and usage analytics.</strong> We use Vercel Analytics and Speed Insights (from our host, Vercel) to measure page views and load performance. This is about how fast pages load, not advertising profiles.</>,
            <><strong className="text-foreground">Sessions.</strong> Browser sign-in uses an HttpOnly session cookie that lasts 30 days. Native apps store a session token on your device. You can review and revoke active sessions in your account settings, and changing your password revokes them.</>,
            <><strong className="text-foreground">On your device only.</strong> The web app caches your recent chat history (up to the last 50 messages per conversation, for 24 hours) in your browser's local storage so chats open quickly. This stays on your device.</>,
            <><strong className="text-foreground">Push tokens.</strong> If you use the Android app and enable notifications, your device's push token is stored so we can notify you. Push delivery uses Firebase Cloud Messaging.</>,
          ]}
        />
      </LegalSection>

      <LegalSection id="how-we-use" title="6. How we use information">
        <LegalList
          items={[
            "To provide the service: deliver messages, media, presence, and notifications.",
            "To keep accounts secure: sign-in sessions, email confirmation, password resets, rate limits, and bot checks (hCaptcha on auth forms).",
            "To moderate and keep Veyra safe: investigating reports, removing rule-breaking content, and restricting abusive accounts.",
            "To operate and improve the service: aggregate analytics, error logs, and the admin dashboard described above.",
          ]}
        />
        <p>
          We do <strong className="text-foreground">not</strong> sell personal information. We do not run ads. We do not build advertising profiles or track you across other websites and apps.
        </p>
      </LegalSection>

      <LegalSection id="processors" title="7. Who we use to run Veyra (processors)">
        <p>Your data passes through a small number of infrastructure providers, only to run the service:</p>
        <LegalList
          items={[
            <>Database and hosting are operated on servers in Singapore and Amsterdam (EU), including read replicas that serve some pages faster from your region.</>,
            <>Supabase provides object storage (for avatars, banners, and chat files) and real-time presence/typing transport. A self-hosted storage service may be used instead in some deployments.</>,
            <>Vercel hosts the web app and provides analytics and performance monitoring.</>,
            <>Sequenzy sends account emails (confirmation and password resets).</>,
            <>Firebase Cloud Messaging sends push notifications to the Android app.</>,
            <>Google is involved only if you choose "Continue with Google" sign-in.</>,
            <>Apple's iTunes Search API is contacted from your browser only when you search for a profile song.</>,
          ]}
        />
      </LegalSection>

      <LegalSection id="retention" title="8. Retention">
        <LegalList
          items={[
            <>Your account data stays while your account exists. You can disable your account (you can sign back in to reactivate it) or delete it at any time in Settings → Account.</>,
            <>When an account is deleted, the profile is anonymized ("Deleted User") and sign-in details are wiped, but messages you sent remain in conversations under the deleted name so history still makes sense.</>,
            <>Uploaded chat files are kept with your messages — no automatic deletion is enabled. If a retention limit is ever introduced, older attachments would be replaced with an "expired attachment" placeholder and this policy would be updated first.</>,
            <>Sessions expire after 30 days or when revoked. Server and visit logs are kept for as long as we need them for security and operations.</>,
          ]}
        />
      </LegalSection>

      <LegalSection id="your-choices" title="9. Your choices and rights">
        <LegalList
          items={[
            "Edit or clear your profile information at any time in Settings.",
            "Block or ignore other users so their messages are hidden from you.",
            "Change your email (we confirm the new address before switching), update your password, disable your account, or delete it permanently — all in Settings → Account.",
            "Revoke individual sign-in sessions or sign out everywhere.",
            "We do not currently offer a one-click data export. If you need your data, contact the admin team through the app and we will help.",
          ]}
        />
      </LegalSection>

      <LegalSection id="security" title="10. Security — and its limits">
        <p>
          Passwords use scrypt hashing, session and pairing tokens are stored as hashes, connections use
          HTTPS, and message content is encrypted at rest. No online service is perfectly secure, and we
          will not pretend otherwise: if we ever discover a breach affecting your account, we will tell
          affected users through the app or by email.
        </p>
      </LegalSection>

      <LegalSection id="children" title="11. Children">
        <p>
          Veyra is not for anyone under 13. If you believe a child under 13 has an account, contact the
          admin team through the app and we will remove it.
        </p>
      </LegalSection>

      <LegalSection id="changes" title="12. Changes to this policy">
        <p>
          If we change how we handle your data, we will update this page and its date. Material changes
          will be announced in the app. Continuing to use Veyra after a change means you accept the
          updated policy.
        </p>
      </LegalSection>
    </LegalShell>
  );
}
