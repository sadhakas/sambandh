// Seeds a local demo: one org with pools, levels, contacts, notes and reminders, plus a demo login.
// Local Supabase only (service role from the environment). Safe to rerun: reuses users and the org.
// Demo login (local test account): demo@sambandh.test / DemoPass-2026
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, noSession);
const must = (r) => { if (r.error) throw new Error(r.error.message); return r.data; };

const PASSWORD = 'DemoPass-2026';
async function user(email) {
  // The test suites create thousands of users, so page through all of them.
  for (let page = 1; ; page++) {
    const data = must(await admin.auth.admin.listUsers({ page, perPage: 1000 }));
    const found = data.users.find((u) => u.email === email);
    if (found) return found;
    if (data.users.length < 1000) break;
  }
  return must(await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })).user;
}
const demo = await user('demo@sambandh.test');
const ownerU = await user('demo-owner@sambandh.test');

const ORG = 'Seva Trust (demo)';
const existing = must(await admin.from('orgs').select('id').eq('name', ORG));
if (existing.length) { console.log('demo org already exists; nothing to do'); process.exit(0); }

const orgId = must(await admin.from('orgs').insert({ name: ORG, default_country: 'IN' }).select('id').single()).id;
must(await admin.from('org_members').insert([
  { org_id: orgId, user_id: ownerU.id, role: 'owner' },
  { org_id: orgId, user_id: demo.id, role: 'admin' },
]));
const pools = must(await admin.from('pools').insert([
  { org_id: orgId, name: 'Students', color: '#2563eb' },
  { org_id: orgId, name: 'Parents', color: '#16a34a' },
  { org_id: orgId, name: 'Volunteers', color: '#ea580c' },
]).select('id, name'));
const pool = (n) => pools.find((p) => p.name === n).id;

const owner = createClient(url, process.env.SUPABASE_ANON_KEY, noSession);
must(await owner.auth.signInWithPassword({ email: 'demo-owner@sambandh.test', password: PASSWORD }));

const levels = {};
for (const name of ['Lead', 'Active', 'Alumni']) {
  levels[name] = randomUUID();
  must(await owner.rpc('create_level', { p_id: levels[name], p_org_id: orgId, p_name: name }));
}
const people = [
  ['Asha Rao', 'Students', '+919876500001', 'Active'],
  ['Bala Krishnan', 'Students', '+919876500002', 'Lead'],
  ['Chitra Menon', 'Parents', '+919876500003', 'Active'],
  ['Dev Patel', 'Volunteers', '+919876500004', null],
  ['Esha Nair', 'Students', '+919876500005', 'Alumni'],
  ['Farhan Ali', 'Parents', '+919876500006', 'Lead'],
];
const ids = {};
for (const [name, p, phone, level] of people) {
  const id = randomUUID();
  ids[name] = id;
  must(await owner.rpc('create_contact', { p_id: id, p_pool_id: pool(p), p_full_name: name }));
  must(await owner.rpc('add_contact_phone', { p_id: randomUUID(), p_contact_id: id, p_value: phone, p_label: 'mobile' }));
  if (level) must(await owner.rpc('set_contact_level', { p_contact_id: id, p_level_id: levels[level] }));
}
for (const [who, body] of [
  ['Asha Rao', 'Met at the Saturday class. Interested in the weekend batch.'],
  ['Asha Rao', 'Called her mother, will confirm fees on Monday.'],
  ['Chitra Menon', 'Prefers WhatsApp over calls.'],
]) must(await owner.rpc('add_note', { p_id: randomUUID(), p_contact_id: ids[who], p_body: body }));
const today = new Date().toISOString().slice(0, 10);
must(await owner.rpc('create_reminder', { p_id: randomUUID(), p_contact_id: ids['Asha Rao'], p_title: 'Confirm fees with Asha', p_due_date: today, p_visibility: 'shared', p_timezone: 'Asia/Kolkata' }));
must(await owner.rpc('create_reminder', { p_id: randomUUID(), p_contact_id: ids['Farhan Ali'], p_title: 'Send brochure to Farhan', p_due_date: '2026-10-01', p_visibility: 'shared', p_timezone: 'Asia/Kolkata' }));
console.log('demo seeded');
