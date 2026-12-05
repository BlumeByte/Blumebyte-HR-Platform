import { useEffect, useState } from 'react';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '../components/ui/alert-dialog';

/**
 * In-app replacement for window.confirm():
 *   if (!(await confirmAction('Delete this file?'))) return;
 * Renders through <ConfirmHost />, mounted once in the root layout.
 */

interface ConfirmOptions {
  title?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
}

interface Pending extends ConfirmOptions {
  message: string;
  resolve: (ok: boolean) => void;
}

let show: ((p: Pending) => void) | null = null;

const DESTRUCTIVE = /\b(delete|remove|reset|overwrite|permanently|erase|revoke|disable)\b/i;

function defaultsFor(message: string) {
  const destructive = DESTRUCTIVE.test(message);
  const verb = message.match(/^\s*(delete|remove|reset|approve|send|revoke)\b/i)?.[1];
  const label = verb ? verb[0].toUpperCase() + verb.slice(1).toLowerCase() : destructive ? 'Delete' : 'Continue';
  return { destructive, confirmLabel: label, title: destructive ? 'Are you sure?' : 'Please confirm' };
}

export function confirmAction(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  if (!show) return Promise.resolve(window.confirm(message));
  return new Promise((resolve) => show!({ ...defaultsFor(message), ...options, message, resolve }));
}

export function ConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);

  useEffect(() => {
    show = (p) => setPending((current) => {
      current?.resolve(false);
      return p;
    });
    return () => { show = null; };
  }, []);

  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };

  return (
    <AlertDialog open={!!pending} onOpenChange={(open) => { if (!open) close(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{pending?.title}</AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-line">{pending?.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => close(false)}>{pending?.cancelLabel || 'Cancel'}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => close(true)}
            className={pending?.destructive ? 'bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-600' : undefined}
          >
            {pending?.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
