const DEEPSEEK_BASE = process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com'
const CHAT_MODEL = process.env.DEEPSEEK_CHAT_MODEL ?? 'deepseek-chat'
const EMBED_MODEL = process.env.EMBEDDING_MODEL ?? 'text-embedding-3-small'
const EMBED_BASE = process.env.EMBEDDING_BASE_URL ?? 'https://api.openai.com'
const EMBED_DIM = 1536

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

function deepseekKey() {
  const key = process.env.DEEPSEEK_API_KEY
  if (!key) throw new Error('DEEPSEEK_API_KEY is not configured on Netlify.')
  return key
}

export async function deepseekChat(
  messages: ChatMessage[],
  options?: { temperature?: number; json?: boolean },
): Promise<string> {
  const res = await fetch(`${DEEPSEEK_BASE}/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${deepseekKey()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: CHAT_MODEL,
      messages,
      temperature: options?.temperature ?? 0.2,
      ...(options?.json ? { response_format: { type: 'json_object' } } : {}),
    }),
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`DeepSeek chat failed (${res.status}): ${text.slice(0, 400)}`)
  }

  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>
  }
  const content = body.choices?.[0]?.message?.content?.trim()
  if (!content) throw new Error('DeepSeek returned an empty response.')
  return content
}

export async function deepseekChatJson<T>(
  messages: ChatMessage[],
  options?: { temperature?: number },
): Promise<T> {
  const raw = await deepseekChat(messages, { ...options, json: true })
  return JSON.parse(raw) as T
}

/** OpenAI-compatible embeddings when EMBEDDING_API_KEY is set; otherwise null (keyword retrieval). */
export async function embedTexts(texts: string[]): Promise<number[][] | null> {
  const key = process.env.EMBEDDING_API_KEY
  if (!key || texts.length === 0) return null

  const res = await fetch(`${EMBED_BASE}/v1/embeddings`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: EMBED_MODEL,
      input: texts,
    }),
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Embedding failed (${res.status}): ${text.slice(0, 400)}`)
  }

  const body = (await res.json()) as {
    data?: Array<{ embedding: number[]; index: number }>
  }
  const rows = body.data ?? []
  return rows
    .sort((a, b) => a.index - b.index)
    .map((row) => {
      const emb = row.embedding
      if (emb.length === EMBED_DIM) return emb
      if (emb.length > EMBED_DIM) return emb.slice(0, EMBED_DIM)
      return [...emb, ...Array(EMBED_DIM - emb.length).fill(0)]
    })
}

export function chunkText(text: string, maxChars = 1800, overlap = 200): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (!cleaned) return []
  if (cleaned.length <= maxChars) return [cleaned]

  const chunks: string[] = []
  let start = 0
  while (start < cleaned.length) {
    const end = Math.min(cleaned.length, start + maxChars)
    chunks.push(cleaned.slice(start, end).trim())
    if (end >= cleaned.length) break
    start = Math.max(0, end - overlap)
  }
  return chunks.filter(Boolean)
}

export { CHAT_MODEL, EMBED_MODEL, EMBED_DIM }
