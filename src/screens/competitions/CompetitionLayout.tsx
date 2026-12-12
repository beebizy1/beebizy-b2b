import type { ReactNode } from "react";
import { ArrowRight, Check, LockKeyhole } from "lucide-react";
import { useData } from "@/data/provider";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import "./competition.css";

export function OrganizationMark({
  organization = "",
}: {
  organization?: string;
}) {
  return organization.trim().toLowerCase() === "santa clara university" ? (
    <img
      className="comp-school-mark"
      src="/santa-clara-university-logo.jpg"
      alt="Santa Clara University"
    />
  ) : organization ? (
    <span className="comp-organization">{organization}</span>
  ) : null;
}

export function CompetitionFrame({
  children,
  organization,
  role = "Pitch competitions",
}: {
  children: ReactNode;
  organization?: string;
  role?: string;
}) {
  const adapter = useData();
  return (
    <div className="competition-experience comp-public">
      <header className="comp-masthead">
        <a href="/" aria-label="Beebizy home">
          <img
            src="/beebizy-logo.png?v=20261212"
            alt="Beebizy"
            className="comp-beebizy-mark"
          />
        </a>
        <div className="comp-masthead-divider" aria-hidden="true" />
        <OrganizationMark organization={organization} />
        <span className="comp-role">{role}</span>
      </header>
      <main id="competition-main" className="comp-public-content">
        {adapter.kind === "memory" ? (
          <p role="status" className="comp-demo-note">
            Sample workspace. Changes stay in this browser; no emails or
            payments are sent.
          </p>
        ) : null}
        {children}
      </main>
      <footer className="comp-footer">
        <span>Made for the next great idea.</span>
        <span>
          <LockKeyhole size={14} /> Keep your application and judging links
          private.
        </span>
      </footer>
    </div>
  );
}

export function CompetitionIntro({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="comp-intro">
      <div>
        <p className="comp-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {description ? (
          <p className="comp-intro-description">{description}</p>
        ) : null}
      </div>
      {children}
    </header>
  );
}

export function Journey({
  stages,
  current,
}: {
  stages: string[];
  current: number;
}) {
  return (
    <ol className="comp-journey" aria-label="Competition journey">
      {stages.map((stage, i) => (
        <li
          key={stage}
          aria-current={i === current ? "step" : undefined}
          data-state={
            i < current ? "complete" : i === current ? "current" : "next"
          }
        >
          <span className="comp-journey-number">
            {i < current ? <Check size={13} /> : i + 1}
          </span>
          <span>{stage}</span>
          {i < stages.length - 1 ? (
            <ArrowRight
              className="comp-journey-arrow"
              size={14}
              aria-hidden="true"
            />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** Product confirmation with focus management; never blocks the browser with a native dialog. */
export function CompetitionConfirmation({
  open,
  onClose,
  onConfirm,
  title,
  description,
  action,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  action: string;
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <AlertDialogContent className="comp-confirmation">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            {action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
