"use client";

import "@n8n/chat/style.css";
import { createChat } from "@n8n/chat";
import { useEffect, useRef } from "react";

type Props = {
  webhookUrl: string;
  tournamentSlug: string;
  locale: "fr" | "en";
  labels: { title: string; subtitle: string; footer: string; getStarted: string; inputPlaceholder: string; closeButtonTooltip: string; welcome: string };
};

// Native n8n chat widget (@n8n/chat), connected to the Chat Trigger of workflow WF04.
// Security notes: the browser only sends the user's message plus two harmless hints (tournament slug and
// language). The workflow validates both and never trusts them for access: it only reads public data.
export function ChatWidget({ webhookUrl, tournamentSlug, locale, labels }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  // The page refreshes itself on live updates and passes a new `labels` object each time: depend on its
  // content, not on its identity, or the open conversation would be reset at every refresh.
  const labelsKey = JSON.stringify(labels);

  useEffect(() => {
    if (!containerRef.current) return;
    const text: Props["labels"] = JSON.parse(labelsKey);
    const app = createChat({
      webhookUrl,
      target: containerRef.current,
      mode: "window",
      showWelcomeScreen: false,
      loadPreviousSession: false, // the Chat Trigger is used without session restore: memory lives in the workflow
      defaultLanguage: "en", // the widget only types 'en'; the texts below are already in the chosen language
      initialMessages: [text.welcome],
      metadata: { tournamentSlug, locale },
      i18n: { en: text },
      enableStreaming: false,
    });
    return () => app.unmount();
  }, [webhookUrl, tournamentSlug, locale, labelsKey]);

  return <div ref={containerRef} />;
}
