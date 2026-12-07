import { useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import { useSettings } from "./settings";
import remarkGfm from "remark-gfm";

/**
 * AI answers as formatted text (headings, lists, tables, code).
 * Safe: react-markdown does not render raw HTML from the text, and links only
 * open in a new tab without access to this page.
 */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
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
