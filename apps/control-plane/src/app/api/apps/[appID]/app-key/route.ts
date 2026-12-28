import { createEndpoint } from '@farm.js/core/api';

import { findOwnedApp } from '@/lib/appService';
import { getGatewayClient } from '@/lib/gatewayClient';
import { requireOwner, requireRecentSignIn } from '@/lib/middleware';
import { respondWith, respondWithFailure } from '@/lib/responses';
import { getControlStore } from '@/lib/storage';
import { appKeyApprovalSchema } from '@/lib/validators';

export const GET = createEndpoint({ middleware: [requireOwner] }, async ({ context, params }) => {
  const owned = await findOwnedApp(getControlStore(), context.ownerID, String(params.appID));
  if (!owned.ok) return respondWithFailure(owned.error);
  const appKey = await getGatewayClient().readAppKey(owned.value.appID);
  if (!appKey.ok) return respondWithFailure(appKey.error);
  return respondWith(200, appKey.value, 'The key of your app server');
});

export const POST = createEndpoint(
  { body: appKeyApprovalSchema, middleware: [requireRecentSignIn] },
  async ({ body, context, params }) => {
    const owned = await findOwnedApp(getControlStore(), context.ownerID, String(params.appID));
    if (!owned.ok) return respondWithFailure(owned.error);
    const approved = await getGatewayClient().approveAppKey(owned.value.appID, body.fingerprint);
    if (!approved.ok) return respondWithFailure(approved.error);
    return respondWith(200, null, 'Approved. New user keys are locked to this server key');
  }
);
