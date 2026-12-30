import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import {
  canCollect,
  consentFor,
  setConsent,
  studioScreen,
  trackStudioClick,
  trackStudioPage,
  entryScope,
  entryScreen,
} from "./studioTracking";

export function StudioEntryAnalytics() {
  return <StudioAnalytics account={entryScope} demo={false} />;
}

export default function StudioAnalytics({
  account,
  demo,
}: {
  account: string;
  demo: boolean;
}) {
  const [path] = useLocation();
  const entry = account === entryScope;
  const screen = entry ? entryScreen(path) : studioScreen(path);
  const [choice, setChoice] = useState(() => consentFor(account));
  const [open, setOpen] = useState(() => !choice);
  const lastPage = useRef("");
  useEffect(() => {
    const changed = () => setChoice(consentFor(account));
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [account]);
  useEffect(() => {
    if (!canCollect() || choice !== "allowed" || !screen) {
      lastPage.current = "";
      return;
    }
    if (lastPage.current !== path) {
      trackStudioPage(account, demo, screen);
      lastPage.current = path;
    }
    const click = (event: MouseEvent) =>
      trackStudioClick(account, demo, screen, event);
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, [account, choice, demo, path, screen]);
  if (!screen || !canCollect()) return null;
  function choose(allow: boolean) {
    setConsent(account, allow);
    setChoice(consentFor(account));
    setOpen(false);
  }
  return (
    <div
      data-studio-preferences=""
      className="px-5 pb-4 text-sm text-muted-foreground"
    >
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="underline underline-offset-4"
        >
          Analytics preferences
        </button>
      )}
      {open && (
        <aside
          aria-label="Studio analytics"
          className={
            entry
              ? "space-y-3 rounded-xl border bg-card p-4 text-center text-xs leading-5"
              : "fixed inset-x-3 bottom-3 z-[70] mx-auto flex max-w-3xl flex-wrap items-center gap-3 rounded-xl border bg-card p-4 text-foreground shadow-lg"
          }
        >
          <p className="min-w-48 flex-1">
            {entry
              ? "Allow PostHog to count sign-in and access page visits and clicks on Request access using a random ID for this tab? Sign-in details stay private."
              : demo
                ? "Allow PostHog to measure demo screen visits and feature clicks using a random session ID?"
                : "Allow Beebizy to use PostHog to measure screen visits and feature clicks with your Studio account ID?"}{" "}
            You can change this in Analytics preferences.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => choose(false)}
            >
              Decline
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => choose(true)}
            >
              Allow analytics
            </Button>
          </div>
        </aside>
      )}
    </div>
  );
}
