const encoder = new TextEncoder();
const CUT_DELAY_MILLISECONDS = 50;

export const CUT_STREAM_CHUNKS = [
  'data: {"id":"chatcmpl-cut","choices":[{"index":0,"delta":{"role":"assistant","content":"Here is"}}]}\n\n',
  'data: {"id":"chatcmpl-cut","choices":[],"usage":{"prompt_tokens":11,"completion_tokens":5}}\n\n'
];

export const CUT_STREAM_USAGE = { inputTokens: 11, outputTokens: 5 };

const CUT_REPLY_START = '{"id":"chatcmpl-cut","object":"chat.completion","choices":[{"index":0,"me';

function sendThenCut(chunks: string[]): ReadableStream<Uint8Array> {
  let sentCount = 0;
  return new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      const chunk = chunks[sentCount];
      sentCount += 1;
      if (chunk !== undefined) {
        controller.enqueue(encoder.encode(chunk));
        return;
      }
      await Bun.sleep(CUT_DELAY_MILLISECONDS);
      controller.error(new Error('the provider cut the connection'));
    }
  });
}

function parseBody(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function isStreamRequested(body: string): boolean {
  const parsed = parseBody(body);
  if (typeof parsed !== 'object' || parsed === null) return false;
  return 'stream' in parsed && parsed.stream === true;
}

function answerWithCut(body: string): Response {
  if (isStreamRequested(body))
    return new Response(sendThenCut(CUT_STREAM_CHUNKS), {
      headers: { 'content-type': 'text/event-stream' }
    });
  return new Response(sendThenCut([CUT_REPLY_START]), {
    headers: { 'content-type': 'application/json' }
  });
}

export function startCuttingProvider() {
  const receivedPaths: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      receivedPaths.push(new URL(request.url).pathname);
      return answerWithCut(await request.text());
    }
  });
  return {
    receivedPaths,
    baseURL: `http://localhost:${server.port}`,
    stop: () => server.stop(true)
  };
}
