"use client";

/**
 * Support's Chat page: the one shared AgenticOS chat (owner platform rule 4), the vendored
 * @kamoze/servicev8-agenticos-chat element (public/vendor/agenticos-chat/VERSION), served from Support's own origin and
 * given the full height of the main section. Support adds no chat code of its own: the element talks only to Support's
 * backend under /agenticos-chat/v1 (src/lib/agenticos-chat/handler.ts). Outside a Runtime workspace there is no session
 * for it, so the page says so instead.
 */
import React, { useEffect, useState } from "react";

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      "sv8-agenticos-chat": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        endpoint?: string;
        "app-name"?: string;
        brand?: string;
        "csrf-token"?: string;
      };
    }
  }
}

export const AGENTICOS_CHAT_SCRIPT = "/vendor/agenticos-chat/agenticos-chat.js";

function loadChatElement(): void {
  if (typeof document === "undefined" || customElements.get("sv8-agenticos-chat")) return;
  if (document.querySelector(`script[src="${AGENTICOS_CHAT_SCRIPT}"]`)) return;
  const script = document.createElement("script");
  script.type = "module";
  script.src = AGENTICOS_CHAT_SCRIPT;
  document.head.appendChild(script);
}

export function AgenticosChatMount() {
  const [csrfToken, setCsrfToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/agenticos-chat/session", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as { csrfToken?: unknown } | null;
        if (!live) return;
        if (response.ok && typeof body?.csrfToken === "string") {
          setCsrfToken(body.csrfToken);
          loadChatElement();
        } else {
          setFailed(true);
        }
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  if (failed) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <p className="text-sm text-[#8E9AA8] max-w-md text-center">
          Chat is available when you open Support from your Runtime workspace.
        </p>
      </div>
    );
  }
  if (!csrfToken) return <div className="flex-1" aria-busy="true" />;
  return (
    <div className="flex-1 min-h-0 flex flex-col" data-shared-chat="true">
      <sv8-agenticos-chat
        endpoint="/agenticos-chat/v1"
        app-name="SupportV8"
        brand="support"
        csrf-token={csrfToken}
        style={{ flex: 1, minHeight: 0, display: "block" }}
      />
    </div>
  );
}
