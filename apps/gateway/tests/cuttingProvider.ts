import { OPENAI_STREAM_CHUNKS, answerMockProviderRequest } from '@fiducy/testing';

import { isRecord } from './responseReaders';

const encoder = new TextEncoder();
const CUT_DELAY_MILLISECONDS = 50;

export const CUT_STREAM_CHUNKS = OPENAI_STREAM_CHUNKS.slice(0, -1);

export const CUT_STREAM_USAGE = { inputTokens: 41, outputTokens: 17 };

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

function isStreamRequested(body: string): boolean {
  try {
    const parsed: unknown = JSON.parse(body);
    return isRecord(parsed) && parsed.stream === true;
  } catch {
    return false;
  }
}

async function answerWithCut(path: string, body: string): Promise<Response> {
  if (isStreamRequested(body))
    return new Response(sendThenCut(CUT_STREAM_CHUNKS), {
      headers: { 'content-type': 'text/event-stream' }
    });
  const recordedReply = await answerMockProviderRequest(path, body).text();
  const replyStart = recordedReply.slice(0, Math.floor(recordedReply.length / 2));
  return new Response(sendThenCut([replyStart]), {
    headers: { 'content-type': 'application/json' }
  });
}

export function startCuttingProvider() {
  const receivedPaths: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const path = new URL(request.url).pathname;
      receivedPaths.push(path);
      return answerWithCut(path, await request.text());
    }
  });
  return {
    receivedPaths,
    baseURL: `http://localhost:${server.port}`,
    stop: () => server.stop(true)
  };
}
