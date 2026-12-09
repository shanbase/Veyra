import LegalShell, { LegalList, LegalSection } from "@/components/legal/LegalShell";

export default function Terms() {
  return (
    <LegalShell
      title="Terms of Service"
      intro="Welcome to Veyra. These terms are the agreement between you and the people who operate Veyra when you create an account or use the service. By creating an account, you agree to these terms and to our Privacy Policy."
      toc={[
        { id: "service", label: "The service" },
        { id: "accounts", label: "Accounts" },
        { id: "content", label: "Your content" },
        { id: "rules", label: "Rules" },
        { id: "moderation", label: "Moderation" },
        { id: "servers", label: "Servers & verification" },
        { id: "availability", label: "Availability" },
        { id: "ending", label: "Ending your account" },
        { id: "liability", label: "Liability" },
        { id: "term-changes", label: "Changes" },
        { id: "contact", label: "Contact" },
      ]}
      summary={
        <LegalList
          items={[
            "You own what you post. You give us a license to host and deliver it so Veyra can work.",
            "Be decent: no harassment, spam, scams, impersonation, or anything illegal — in DMs too, not just public chat.",
            "Moderators may read messages and remove rule-breaking content or accounts. Full detail is in the Privacy Policy.",
            "Your uploaded files stay in your messages — they are not automatically deleted. You can delete your account anytime in Settings → Account.",
          ]}
        />
      }
    >
      <LegalSection id="service" title="1. The service">
        <p>
          Veyra is a real-time messaging service with direct messages, group chats, servers with channels,
          global chat, announcements, polls, reactions, voice messages, and media sharing, available on
          the web, Windows, and Android. Features may change over time as the service develops.
        </p>
      </LegalSection>

      <LegalSection id="accounts" title="2. Accounts">
        <LegalList
          items={[
            "You must be at least 13 years old to use Veyra.",
            "You must provide a working email address and keep it up to date — password resets and account notices go there.",
            "You are responsible for activity under your account. Keep your password private, sign out on shared devices, and use a unique password.",
            "One account per person, please. Fake or automated accounts may be removed.",
            "You can delete your account at any time in Settings → Account. Deleting is permanent.",
          ]}
        />
      </LegalSection>

      <LegalSection id="content" title="3. Your content">
        <LegalList
          items={[
            "You keep ownership of the messages and media you post.",
            "To run Veyra, you grant us a license to host, store, copy, transmit, and display your content to the people you send it to (or, in global chat and public servers, to other users). This license ends when you delete the content or your account, except where copies remain in backups or in other users' conversation history.",
            "You are responsible for everything you post, and it must be yours to post — do not upload content you do not have the rights to share.",
          ]}
        />
      </LegalSection>

      <LegalSection id="rules" title="4. Rules — what you may not do">
        <LegalList
          items={[
            "Harass, threaten, bully, or intimidate other people, including doxxing (posting private personal information).",
            "Post illegal content of any kind. Sexual content involving minors is prohibited absolutely and will be removed and reported.",
            "Spam, run scams, or send mass unsolicited messages or friend requests.",
            "Impersonate other people or mislead others about who you are.",
            "Upload malware, or attempt to break into, probe, overload, or disrupt the service or other users' accounts.",
            "Use bots or automated tools against the service without permission, or resell access to Veyra.",
            "Try to access other users' accounts or data you are not entitled to see.",
          ]}
        />
        <p>
          These rules apply in DMs, servers, global chat, profiles, and anywhere else on Veyra — a private
          conversation is not a lawless zone.
        </p>
      </LegalSection>

      <LegalSection id="moderation" title="5. Moderation">
        <LegalList
          items={[
            "Administrators and moderators may read messages (including direct messages) and remove content that breaks these terms or the law, and may restrict or remove accounts that do so. See the Privacy Policy for the full, honest explanation of admin tools.",
            "Server owners and their staff moderate their own servers within these rules.",
            "If someone is harassing you, block them and report the message — reports go to the admin team.",
            "Moderation decisions are made by humans and can be appealed by contacting the admin team through the app.",
          ]}
        />
      </LegalSection>

      <LegalSection id="servers" title="6. Servers and verification">
        <LegalList
          items={[
            "Anyone can create a server and choose whether it is public (listed in Discover) or private.",
            "A blue checkmark means Veyra admins have verified that server. Verification recognizes notable or official communities; it is granted and can be removed at our discretion, and it does not mean we endorse everything said inside.",
            "Server owners are responsible for their servers. Illegal or rule-breaking servers will be removed.",
          ]}
        />
      </LegalSection>

      <LegalSection id="availability" title="7. Service changes and availability">
        <LegalList
          items={[
            "Veyra is provided \"as is\" and may change, pause, or shut down at any time. We will try to announce major changes in the app.",
            "Uploaded files are kept with your messages and are not automatically deleted. We may introduce a retention limit in the future — if we do, older attachments would be replaced with an \"expired\" marker and we will update this section first. Deleting your account does not remove files already delivered into other people's chats.",
            "We do not guarantee that messages will be delivered instantly or at all times, though we work hard to keep the service fast and reliable.",
          ]}
        />
      </LegalSection>

      <LegalSection id="ending" title="8. Ending your account">
        <p>
          You may delete your account at any time in Settings → Account. You may also disable it temporarily
          if you need a break; signing in again reactivates it. We may suspend or remove accounts that
          seriously or repeatedly break these terms, or where required by law. Sections 3, 7, and 9 survive
          account termination.
        </p>
      </LegalSection>

      <LegalSection id="liability" title="9. Liability">
        <p>
          To the maximum extent allowed by law, Veyra and its operators are not liable for indirect,
          incidental, or consequential damages arising from your use of the service, and our total
          liability is limited to what you paid us for the service in the past 12 months (Veyra is free,
          so in practice that is zero). Nothing in these terms limits liability that cannot legally be
          limited.
        </p>
      </LegalSection>

      <LegalSection id="term-changes" title="10. Changes to these terms">
        <p>
          We may update these terms as Veyra changes. The current version always lives on this page with
          its date. If a change is significant, we will announce it in the app. Continuing to use Veyra
          after a change takes effect means you accept it — if you do not agree, delete your account before
          continuing.
        </p>
      </LegalSection>

      <LegalSection id="contact" title="11. Contact">
        <p>
          Questions about these terms? Reach the admin team through the app. For privacy questions, see the{" "}
          <a href="/privacy" className="text-foreground underline underline-offset-4 hover:text-zinc-300">
            Privacy Policy
          </a>
          .
        </p>
      </LegalSection>
    </LegalShell>
  );
}
