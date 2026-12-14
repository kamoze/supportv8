// @vitest-environment jsdom
// SupportV8 chat surfaces follow ServiceV8 Runtime's chat design (messages and composer).
import React, { act } from "react";
import { readFileSync } from "node:fs";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatMessage, PlainChatText } from "@/components/chat-ui/ChatMessage";
import { ChatTranscript, FOLLOW_THRESHOLD_PX, isNearBottom } from "@/components/chat-ui/ChatTranscript";
import { FormattedChatMessage } from "@/components/chat-ui/FormattedChatMessage";
import { SupportChatWidget } from "@/components/chat/SupportChatWidget";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
const source = (path: string) => readFileSync(`${process.cwd()}/${path}`, "utf8");

function mount(ui: React.ReactElement) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(ui));
  return container;
}
function type(textarea: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => { setter.call(textarea, value); textarea.dispatchEvent(new Event("input", { bubbles: true })); });
}
function key(textarea: HTMLTextAreaElement, init: KeyboardEventInit & { isComposing?: boolean }) {
  act(() => { textarea.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
}
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });

beforeEach(() => {
  vi.stubGlobal("MutationObserver", class { observe() {} disconnect() {} });
});
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("message anatomy", () => {
  it("puts the metadata row (portrait, name, role, time) before the body of an assistant reply", () => {
    const c = mount(
      <ChatMessage kind="assistant" author="Sophia" role="Senior Support Employee" time="09:41" portrait={{ name: "Sophia", role: "Senior Support Employee" }}>
        <FormattedChatMessage content={"## Next steps\n- Check the **gateway**\n- Run `sync`"} />
      </ChatMessage>,
    );
    const bubble = c.querySelector("article.chat-bubble.assistant")!;
    expect([...bubble.children].map((el) => el.className)).toEqual(["chat-meta", "chat-body"]);
    const meta = bubble.querySelector(".chat-meta")!;
    expect(meta.querySelector(".chat-author-name")!.textContent).toBe("Sophia");
    expect(meta.querySelector(".chat-author-role")!.textContent).toBe("Senior Support Employee");
    expect(meta.lastElementChild!.className).toBe("chat-time");
    expect(meta.lastElementChild!.tagName).toBe("TIME");
    const portrait = meta.querySelector("img.employee-avatar") as HTMLImageElement;
    expect(portrait.getAttribute("alt")).toBe("");
    expect(portrait.getAttribute("width")).toBe("28");
    expect(portrait.getAttribute("src")).toBe("/avatars/beaver-sophia-28.webp");
    expect(portrait.getAttribute("srcset")).toBe("/avatars/beaver-sophia-28.webp 1x, /avatars/beaver-sophia-56.webp 2x");
    // Formatting is rendered as elements and text, never raw HTML.
    expect(bubble.querySelector("h3.chat-heading-2")!.textContent).toBe("Next steps");
    expect(bubble.querySelectorAll(".chat-bullet-list li")).toHaveLength(2);
    expect(bubble.querySelector(".chat-body strong")!.textContent).toBe("gateway");
    expect(bubble.querySelector("code.chat-inline-code")!.textContent).toBe("sync");
  });

  it("keeps a visible You on the reader's own messages, with no portrait, and renders typed text as text", () => {
    const c = mount(<ChatMessage kind="user" author="You" time="09:42"><PlainChatText content={"<b>hi</b>\nsecond line"} /></ChatMessage>);
    const bubble = c.querySelector("article.chat-bubble.user")!;
    expect(bubble.querySelector(".chat-author-name")!.textContent).toBe("You");
    expect(bubble.querySelector("img")).toBeNull();
    expect(bubble.querySelector("b")).toBeNull();
    expect(bubble.querySelector(".chat-plain")!.textContent).toBe("<b>hi</b>\nsecond line");
  });

  it("gives system notices the warning treatment", () => {
    const c = mount(<ChatMessage kind="system" author="SupportV8" time="09:43"><FormattedChatMessage content="Switched to **Sophia**" /></ChatMessage>);
    expect(c.querySelector("article.chat-bubble.system .chat-author-name")!.textContent).toBe("SupportV8");
    const css = source("src/app/support-chat.css");
    expect(css).toMatch(/\.chat-bubble\.system \{[^}]*var\(--sv8-warning-text\)[^}]*var\(--sv8-warning-bg\)/);
    expect(css).toMatch(/\.chat-bubble \{[^}]*max-width: min\(680px, 95%\);[^}]*padding: 16px 18px;[^}]*var\(--sv8-radius-md\)[^}]*overflow-wrap: anywhere;[^}]*box-shadow: none;/);
    expect(css).toMatch(/\.chat-bubble\.user \{[^}]*align-self: flex-end;[^}]*var\(--sv8-selected\)/);
  });
});

describe("transcript", () => {
  it("is a focusable polite log named Messages", () => {
    const c = mount(<ChatTranscript><p>one</p></ChatTranscript>);
    const log = c.querySelector(".chat-transcript")!;
    expect(log.getAttribute("role")).toBe("log");
    expect(log.getAttribute("aria-live")).toBe("polite");
    expect(log.getAttribute("aria-label")).toBe("Messages");
    expect(log.getAttribute("tabindex")).toBe("0");
  });

  it("follows only within 64px of the bottom", () => {
    expect(FOLLOW_THRESHOLD_PX).toBe(64);
    expect(isNearBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 536 })).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 535 })).toBe(false);
  });
});


// Portrait resolution and files: test/portraits-canonical.test.tsx.



describe("customer chat widget", () => {
  const storage = new Map<string, string>();
  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k), clear: () => storage.clear() });
    vi.stubGlobal("EventSource", class { addEventListener() {} removeEventListener() {} close() {} });
    storage.set("supportv8_client_session_acme", JSON.stringify({ email: "sam@example.com", name: "Sam", tenantSlug: "acme" }));
  });
  async function openWidget() {
    const c = mount(<SupportChatWidget tenantSlug="acme" />);
    await flush();
    await act(async () => { window.dispatchEvent(new CustomEvent("supportv8:open-chat", { detail: { stream: "customers" } })); });
    await flush();
    return c;
  }

  it("renders the conversation as a polite log with a labelled composer", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ session: null }) }));
    const c = await openWidget();
    const log = document.body.querySelector('[role="log"][aria-label="Messages"]');
    expect(log).not.toBeNull();
    expect(document.body.querySelector("label[for='support-widget-message']")).not.toBeNull();
    expect(c).toBeTruthy();
  });

  it("keeps the customer's draft, read-only while sending, and after a failed send with the error beside it", async () => {
    let fail!: () => void;
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      if (String(url).includes("/api/chat/session")) return new Promise((_, reject) => { fail = () => reject(new Error("Unable to start a durable chat session")); });
      return Promise.resolve({ ok: true, json: async () => ({ session: null }) });
    }));
    await openWidget();
    const textarea = document.body.querySelector("#support-widget-message") as HTMLTextAreaElement;
    type(textarea, "My order is late");
    // No keyboard shortcut sends (owner rule): Enter adds a line; only the Send button sends.
    key(textarea, { key: "Enter" });
    expect(textarea.readOnly).toBe(false);
    act(() => { (document.body.querySelector('button[aria-label="Send message"]') as HTMLButtonElement).click(); });
    await flush();
    expect(textarea.readOnly).toBe(true);
    expect(textarea.value).toBe("My order is late");
    expect(document.body.querySelector(".chat-bubble.user .chat-author-name")!.textContent).toBe("You");
    await act(async () => { fail(); });
    await flush();
    expect(textarea.readOnly).toBe(false);
    expect(textarea.value).toBe("My order is late");
    expect(document.body.querySelector("#support-widget-error")!.textContent).toContain("Unable to start");
  });
});

describe("operator workdesk conversation", () => {
  const view = source("src/components/views/FocusedWorkspaceView.tsx");
  it("renders the live chat as a polite log with Runtime's message anatomy and 64px follow rule", () => {
    expect(view).toMatch(/className="chat-transcript compact[^"]*"\s+role="log"\s+aria-live="polite"\s+aria-label="Messages"\s+tabIndex=\{0\}/);
    expect(view).toContain("isNearLiveChatEdge(event.currentTarget, FOLLOW_THRESHOLD_PX)");
    expect(view).toMatch(/kind="user"\s+author=\{!msg.senderName \|\| msg.senderName === operatorName \? "You" : msg.senderName\}/);
    expect(view).toContain('portrait={isAi ? { name: msg.senderName || "", src: (msg as { senderAvatar?: string }).senderAvatar } : null}');
  });
  it("keeps the live reply draft on failure and sends only from the Send button", () => {
    expect(view).toContain('setLiveReplyError("Your reply was not sent. Your draft is still here; try again.")');
    expect(view).not.toContain("handleChatComposerKeyDown");
    expect(view).not.toContain("Enter to send");
    expect(view).toContain("readOnly={isSendingOperatorReply}");
  });
});
