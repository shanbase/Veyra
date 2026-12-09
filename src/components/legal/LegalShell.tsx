import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export interface TocItem {
  id: string;
  label: string;
}

export function LegalSection({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mt-10 scroll-mt-24">
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <div className="mt-2 space-y-3 text-sm leading-6 text-zinc-300">{children}</div>
    </section>
  );
}

export function LegalList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

export default function LegalShell({
  title,
  intro,
  toc,
  summary,
  children,
}: {
  title: string;
  intro: string;
  toc?: TocItem[];
  summary?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-white/10 bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4">
          <Link to="/" className="flex items-center gap-2.5 font-bold">
            <img src="/favicon.svg" alt="Veyra logo" className="h-8 w-8 rounded-lg" />
            Veyra
          </Link>
          <Link to="/" className="text-sm text-zinc-400 transition-colors hover:text-foreground">
            Back to home
          </Link>
        </div>
      </header>
      <div className="mx-auto grid max-w-5xl gap-4 px-4 pb-16 pt-10 lg:grid-cols-[210px_minmax(0,1fr)] lg:gap-10">
        {toc && (
          <>
            <aside className="hidden lg:block">
              <nav className="sticky top-24 space-y-1 text-sm" aria-label="On this page">
                <p className="pb-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">On this page</p>
                {toc.map((item) => (
                  <a
                    key={item.id}
                    href={`#${item.id}`}
                    className="block rounded-md px-2.5 py-1.5 text-zinc-400 transition-colors hover:bg-white/5 hover:text-foreground"
                  >
                    {item.label}
                  </a>
                ))}
              </nav>
            </aside>
            <nav className="flex gap-2 overflow-x-auto pb-2 lg:hidden" aria-label="On this page">
              {toc.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  className="shrink-0 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-zinc-300"
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </>
        )}

        <main className="min-w-0">
          <h1 className="text-3xl font-bold">{title}</h1>
          <p className="mt-2 inline-block rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-xs text-zinc-400">
            Last updated December 9, 2026
          </p>
          <p className="mt-5 text-sm leading-6 text-zinc-300">{intro}</p>
          {summary && (
            <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-foreground">The short version</h2>
              <div className="mt-2 text-sm leading-6 text-zinc-300">{summary}</div>
            </div>
          )}
          {children}
        </main>
      </div>
      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-6 text-sm text-zinc-400">
          <span className="flex items-center gap-2">
            <img src="/favicon.svg" alt="" className="h-5 w-5 rounded" />
            © 2026 Veyra
          </span>
          <Link to="/terms" className="transition-colors hover:text-foreground">Terms of Service</Link>
          <Link to="/privacy" className="transition-colors hover:text-foreground">Privacy Policy</Link>
          <Link to="/auth" className="transition-colors hover:text-foreground">Sign in</Link>
        </div>
      </footer>
    </div>
  );
}
