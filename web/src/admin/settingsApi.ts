import type { definitions } from '@/db/types.gen';
import { AdminError } from './errors';

export type FieldType = definitions['field_definitions']['type'];

/** Calls one server function; refusals and failed requests throw AdminError. */
export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export interface NewField {
  id: string;
  orgId: string;
  name: string;
  type: FieldType;
  /** Select and multi-select only; each option keeps its id for good (§4.1). */
  options: readonly { id: string; label: string }[];
}

export interface OptionChange {
  id: string;
  fieldId: string;
  label: string;
  archived: boolean;
}

export interface LevelDelete {
  /** Where contacts at the deleted level go; null with `clear` leaves them without a level (§6.6). */
  moveTo: string | null;
  clear: boolean;
}

/** Field definitions, field groups and levels of an org (§2.4, §4.1, §4.2, §6.6): org owners and admins. */
export interface OrgSettingsApi {
  createField(field: NewField): Promise<void>;
  renameField(fieldId: string, name: string): Promise<void>;
  setFieldArchived(fieldId: string, archived: boolean): Promise<void>;
  /** Adds an option, or renames or archives one by its id. */
  saveOption(option: OptionChange): Promise<void>;
  createGroup(id: string, orgId: string, name: string): Promise<void>;
  renameGroup(groupId: string, name: string): Promise<void>;
  /** Replaces the group's fields with exactly these. */
  setGroupFields(groupId: string, fieldIds: readonly string[]): Promise<void>;
  deleteGroup(groupId: string): Promise<void>;
  createLevel(id: string, orgId: string, name: string): Promise<void>;
  renameLevel(levelId: string, name: string): Promise<void>;
  /** Every level of the org, in the new order. */
  reorderLevels(orgId: string, levelIds: readonly string[]): Promise<void>;
  deleteLevel(levelId: string, choice: LevelDelete): Promise<void>;
  /** The country phones without a country code are read in (§3.8); null clears it. */
  setDefaultCountry(orgId: string, country: string | null): Promise<void>;
}

export function checkName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const trimmed = name.trim();
  if (!trimmed) throw new AdminError('invalid_name');
  return trimmed;
}

const named = (name: string) => checkName(name) as string;

export function orgSettingsApi(rpc: Rpc): OrgSettingsApi {
  return {
    async createField(f) {
      const options = f.type === 'select' || f.type === 'multi_select' ? f.options.map((o) => ({ id: o.id, label: named(o.label) })) : [];
      await rpc('create_field', { p_id: f.id, p_org_id: f.orgId, p_name: named(f.name), p_type: f.type, p_options: options });
    },
    async renameField(fieldId, name) {
      await rpc('update_field', { p_field_id: fieldId, p_name: named(name) });
    },
    async setFieldArchived(fieldId, archived) {
      await rpc('set_field_archived', { p_field_id: fieldId, p_archived: archived });
    },
    async saveOption(o) {
      await rpc('upsert_field_option', { p_id: o.id, p_field_id: o.fieldId, p_label: named(o.label), p_archived: o.archived });
    },
    async createGroup(id, orgId, name) {
      await rpc('create_field_group', { p_id: id, p_org_id: orgId, p_name: named(name) });
    },
    async renameGroup(groupId, name) {
      await rpc('update_field_group', { p_group_id: groupId, p_name: named(name) });
    },
    async setGroupFields(groupId, fieldIds) {
      await rpc('set_field_group_members', { p_group_id: groupId, p_field_ids: [...fieldIds] });
    },
    async deleteGroup(groupId) {
      await rpc('delete_field_group', { p_group_id: groupId });
    },
    async createLevel(id, orgId, name) {
      await rpc('create_level', { p_id: id, p_org_id: orgId, p_name: named(name) });
    },
    async renameLevel(levelId, name) {
      await rpc('update_level', { p_level_id: levelId, p_name: named(name) });
    },
    async reorderLevels(orgId, levelIds) {
      await rpc('reorder_levels', { p_org_id: orgId, p_level_ids: [...levelIds] });
    },
    async deleteLevel(levelId, choice) {
      await rpc('delete_level', { p_level_id: levelId, p_move_to: choice.moveTo, p_clear: choice.moveTo === null && choice.clear });
    },
    async setDefaultCountry(orgId, country) {
      await rpc('set_org_default_country', { p_org_id: orgId, p_country: country ? country.trim().toUpperCase() : null });
    },
  };
}
