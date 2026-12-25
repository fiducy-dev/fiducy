import { RATE_LIMITED_API_KEY_MARK, REVOKED_API_KEY_MARK } from './fixtures';

const PROVIDER_REFUSALS = {
  openai: {
    status: 401,
    body: {
      error: {
        message:
          'Incorrect API key provided: sk-proj-*********************0000. You can find your API key at https://platform.openai.com/account/api-keys.',
        type: 'invalid_request_error',
        param: null,
        code: 'invalid_api_key'
      }
    }
  },
  anthropic: {
    status: 401,
    body: {
      type: 'error',
      error: { type: 'authentication_error', message: 'invalid x-api-key' },
      request_id: 'req_011CiP9NzV9dSCsvwPu1drgu'
    }
  },
  gemini: {
    status: 400,
    body: {
      error: {
        code: 400,
        message: 'API key not valid. Please pass a valid API key.',
        status: 'INVALID_ARGUMENT',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: 'API_KEY_INVALID',
            domain: 'googleapis.com',
            metadata: { service: 'generativelanguage.googleapis.com' }
          }
        ]
      }
    }
  },
  openrouter: { status: 401, body: { error: { message: 'User not found.', code: 401 } } }
};

function findCheckedProvider(
  path: string,
  headers: Headers
): keyof typeof PROVIDER_REFUSALS | null {
  if (path === '/v1/models') return headers.has('x-api-key') ? 'anthropic' : 'openai';
  if (path === '/v1beta/models') return 'gemini';
  if (path === '/api/v1/key') return 'openrouter';
  return null;
}

function readSentKey(headers: Headers): string {
  return (
    headers.get('authorization') ?? headers.get('x-api-key') ?? headers.get('x-goog-api-key') ?? ''
  );
}

export function answerKeyCheck(path: string, headers: Headers): Response | null {
  const provider = findCheckedProvider(path, headers);
  if (!provider) return null;
  const sentKey = readSentKey(headers);
  if (sentKey.includes(RATE_LIMITED_API_KEY_MARK)) {
    return Response.json({ error: { message: 'Rate limit reached' } }, { status: 429 });
  }
  if (!sentKey.includes(REVOKED_API_KEY_MARK)) return Response.json({ data: [] });
  const refusal = PROVIDER_REFUSALS[provider];
  return Response.json(refusal.body, { status: refusal.status });
}
