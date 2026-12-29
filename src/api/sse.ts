import type { ChatCompletionChunk } from './types';

/** Читает поток SSE (`data: {...}\n\n` ... `data: [DONE]`) и отдаёт кусочки по одному. */
export async function* readChunks(stream: ReadableStream<Uint8Array>): AsyncGenerator<ChatCompletionChunk> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep: number;
      while ((sep = buffer.indexOf('\n\n')) !== -1) {
        const event = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        for (const line of event.split('\n')) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') return;
          const chunk = JSON.parse(data) as ChatCompletionChunk;
          if (chunk.error) throw new Error(chunk.error.message);
          yield chunk;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
