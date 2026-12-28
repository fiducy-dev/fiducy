'use client';

import { Button } from '@/components/ui/button';
import { isSignedOut, signInAgain } from '@/lib/client';
import { useAppServerKey, useApproveAppKey } from '@/lib/queries';

import { ErrorAlert } from './ErrorAlert';
import { Panel } from './Panel';
import { formatRelativeTime } from './format';

import type { AppProps, FingerprintProps } from './types';

function Fingerprint({ label, savedAt, fingerprint }: FingerprintProps) {
  return (
    <div className="grid gap-1">
      <p className="text-ink-quiet text-xs">
        {label} {formatRelativeTime(new Date(savedAt).toISOString())}
      </p>
      <code className="text-foreground text-sm">{fingerprint}</code>
    </div>
  );
}

export function AppServerKeyPanel({ app }: AppProps) {
  const appKey = useAppServerKey(app.appID);
  const approveKey = useApproveAppKey(app.appID);
  if (!appKey.data && !appKey.error) return null;
  const { approved = null, pending = null } = appKey.data ?? {};

  function approve(fingerprint: string) {
    approveKey.mutate(fingerprint, {
      onError: (error) => {
        if (isSignedOut(error)) signInAgain(app.appID);
      }
    });
  }

  return (
    <Panel
      title="App server key"
      description="Every new user key is locked to this, so only your server can use its part."
    >
      {approved ? <Fingerprint label="Approved" {...approved} /> : null}
      {pending ? (
        <div className="grid justify-items-start gap-3">
          <Fingerprint label="Sent" {...pending} />
          <p className="text-muted-foreground text-xs">
            Approve it only if your server printed the same fingerprint.
            {approved ? ' It replaces the approved key.' : ''}
          </p>
          <Button
            size="sm"
            loading={approveKey.isPending}
            onClick={() => approve(pending.fingerprint)}
          >
            Approve key
          </Button>
        </div>
      ) : null}
      {appKey.data && !approved && !pending ? (
        <p className="text-muted-foreground text-xs">
          No key yet. Your server registers one when it starts.
        </p>
      ) : null}
      <ErrorAlert error={approveKey.error ?? appKey.error} />
    </Panel>
  );
}
