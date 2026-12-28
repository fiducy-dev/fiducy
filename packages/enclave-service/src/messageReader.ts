import { fail, succeed } from '@fiducy/core';

import type { MessageReader } from './types.ts';

export function createMessageReader(maximumTotalBytes: number): MessageReader {
  let totalBytes = 0;

  return async (request, maximumBytes, answer) => {
    const declaredBytes = Number(request.headers.get('content-length') ?? 0);
    if (!(declaredBytes <= maximumBytes)) return answer(fail('message-too-large'));
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for await (const chunk of request.body ?? []) {
        length += chunk.length;
        totalBytes += chunk.length;
        if (length > maximumBytes) return await answer(fail('message-too-large'));
        if (totalBytes > maximumTotalBytes) return await answer(fail('gateway-busy'));
        chunks.push(chunk);
      }
      return await answer(succeed(joinChunks(chunks.splice(0), length)));
    } finally {
      totalBytes -= length;
    }
  };
}

function joinChunks(chunks: Uint8Array[], length: number) {
  const message = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    message.set(chunk, offset);
    offset += chunk.length;
  }
  return message;
}
