import { useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { useSettings } from "./settings";
import remarkGfm from "remark-gfm";

/**
 * AI answers as formatted text (headings, lists, tables, code).
 * Safe: react-markdown does not render raw HTML from the text, and links only
 * open in a new tab without access to this page. Links to other sites show
 * their real destination; links carrying a lot of data get a warning (an
 * injected prompt could try to smuggle chat content out through a link).
 */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => <SafeLink href={href}>{children}</SafeLink>,
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

/** Long query strings / path segments are typical for data hidden in a link. */
const carriesData = (u: URL) => u.search.length + u.hash.length > 60 || u.pathname.split("/").some((p) => p.length > 60);

function SafeLink({ href, children }: { href?: string; children?: ReactNode }) {
  const { t } = useSettings();
  let url: URL | null = null;
  try {
    url = href ? new URL(href, location.href) : null;
  } catch {
    url = null;
  }
  const external = !!url && /^https?:$/.test(url.protocol) && url.host !== location.host;
  const suspicious = external && carriesData(url!);
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={suspicious ? "link-warn" : undefined}
      title={suspicious ? t("linkWarning", { host: url!.host }) : url?.href}
    >
      {children}
      {external && <span className="link-host">{suspicious ? " ⚠" : ""} ↗ {url!.host.replace(/^www\./, "")}</span>}
    </a>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const { t } = useSettings();
  const [copied, setCopied] = useState(false);
  const copy = (e: React.MouseEvent<HTMLButtonElement>) => {
    const code = e.currentTarget.parentElement?.querySelector("code")?.textContent ?? "";
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="code">
      <button className="copy" onClick={copy}>
        {copied ? t("copied") : t("copy")}
      </button>
      <pre>{children}</pre>
    </div>
  );
}

export function CopyButton({ text }: { text: string }) {
  const { t } = useSettings();
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="icon"
      title={t("copyAnswer")}
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? `✓ ${t("copied")}` : `⧉ ${t("copy")}`}
    </button>
  );
}
