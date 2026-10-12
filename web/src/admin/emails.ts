export interface EmailList {
  /** Lowercased, in pasted order, each once. */
  emails: string[];
  /** Entries that are not an email, as typed. */
  invalid: string[];
  /** How many entries repeated an earlier email. */
  repeated: number;
}

/** The same rule the server applies (`invite_create_internal`). */
const EMAIL = /^[^@\s]+@[^@\s]+$/;

/**
 * Reads one email or a pasted list (§1.7): separated by commas, semicolons, spaces or lines,
 * and "Name <email>" entries as copied from a mail program.
 */
export function parseEmailList(text: string): EmailList {
  const out: EmailList = { emails: [], invalid: [], repeated: 0 };
  const seen = new Set<string>();
  for (const segment of text.split(/[,;\n]+/)) {
    const bracketed = /<([^<>]*)>/.exec(segment);
    const entries = bracketed ? [bracketed[1]!.trim()] : segment.split(/\s+/);
    for (const entry of entries) {
      if (!entry) continue;
      if (!EMAIL.test(entry)) {
        out.invalid.push(entry);
        continue;
      }
      const email = entry.toLowerCase();
      if (seen.has(email)) out.repeated++;
      else {
        seen.add(email);
        out.emails.push(email);
      }
    }
  }
  return out;
}
