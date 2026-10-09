import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

const url = process.env.SUPABASE_URL ?? '';
const anonKey = process.env.SUPABASE_ANON_KEY ?? '';

describe('local API smoke', () => {
  it('reaches the backend with the anon key and calls check_version', async () => {
    const client = createClient(url, anonKey);
    const { data, error } = await client.rpc('check_version', { p_client_version: '0.0.0' });
    expect(error).toBeNull();
    expect(data).toBeTruthy();
  });
});
