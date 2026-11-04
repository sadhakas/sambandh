import { env } from './env';

export interface MailMessage {
  id: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  created: number;
}

interface MailpitSummary {
  ID: string;
  Created: string;
  Subject: string;
  To: { Address: string }[];
}

interface MailpitMessage {
  Text: string;
  HTML: string;
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${env.mailpit()}${path}`);
  if (!res.ok) throw new Error(`Mailpit ${path} returned ${res.status}`);
  return (await res.json()) as T;
}

export async function listMessages(to: string): Promise<MailMessage[]> {
  const q = encodeURIComponent(`to:${to}`);
  const { messages } = await getJson<{ messages: MailpitSummary[] }>(`/api/v1/search?query=${q}`);
  return Promise.all(
    messages.map(async (m) => {
      const full = await getJson<MailpitMessage>(`/api/v1/message/${m.ID}`);
      return {
        id: m.ID,
        to: m.To.map((t) => t.Address.toLowerCase()),
        subject: m.Subject,
        text: full.Text,
        html: full.HTML,
        created: Date.parse(m.Created),
      };
    }),
  );
}

/** Newest message to `to` created at or after `sinceMs`; polls until timeout. */
export async function waitForMessage(to: string, sinceMs = 0, timeoutMs = 10_000): Promise<MailMessage> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = (await listMessages(to)).filter((m) => m.created >= sinceMs - 1000);
    const newest = found.sort((a, b) => b.created - a.created)[0];
    if (newest) return newest;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`No mail for ${to} within ${timeoutMs}ms`);
}

/** First http(s) link in a message body (magic link). */
export function extractLink(msg: MailMessage): string {
  const link = /https?:\/\/[^\s"'<>]+/.exec(msg.text || msg.html)?.[0];
  if (!link) throw new Error('No link found in mail');
  return link.replace(/&amp;/g, '&');
}

/** The 6-digit code in a sign-in, confirmation or reset mail (supabase/templates). */
export function extractCode(msg: MailMessage): string {
  const code = /\b(\d{6})\b/.exec(msg.text || msg.html)?.[1];
  if (!code) throw new Error('No 6-digit code found in mail');
  return code;
}
