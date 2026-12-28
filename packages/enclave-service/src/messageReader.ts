import { fail, succeed } from '@fiducy/core';

import type { MessageReader } from './types.ts';

export function createMessageReader(freeBytes: number, maximumSenderBytes: number): MessageReader {
  const bytesBySender = new Map<string, number>();

  const count = (sender: string, bytes: number) => {
    const total = (bytesBySender.get(sender) ?? 0) + bytes;
    if (total > 0) bytesBySender.set(sender, total);
    else bytesBySender.delete(sender);
    return total;
  };

  return async (request, { maximumBytes, sender }, answer) => {
    const declaredBytes = Number(request.headers.get('content-length') ?? 0);
    if (!(declaredBytes <= maximumBytes)) return answer(fail('message-too-large'));
    const chunks: Uint8Array[] = [];
    let length = 0;
    let countedBytes = 0;
    try {
      for await (const chunk of request.body ?? []) {
        length += chunk.length;
        if (length > maximumBytes) return await answer(fail('message-too-large'));
        const newBytes = Math.max(0, length - freeBytes) - countedBytes;
        countedBytes += newBytes;
        if (newBytes > 0 && count(sender, newBytes) > maximumSenderBytes) {
          return await answer(fail('gateway-busy'));
        }
        chunks.push(chunk);
      }
      return await answer(succeed(joinChunks(chunks.splice(0), length)));
    } finally {
      if (countedBytes > 0) count(sender, -countedBytes);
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
