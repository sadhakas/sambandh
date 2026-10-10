export interface CallingCode {
  calling_code: string;
  trunk_prefix: string | null;
}

/**
 * Copy of the server's `country_calling_codes` (migration 20260101000021), so a phone the
 * user just typed is normalised exactly as the server will normalise it. A parity test
 * compares it with the live table.
 */
export const COUNTRY_CALLING_CODES: Readonly<Record<string, CallingCode>> = {
  US: { calling_code: '1', trunk_prefix: null },
  CA: { calling_code: '1', trunk_prefix: null },
  GB: { calling_code: '44', trunk_prefix: '0' },
  IE: { calling_code: '353', trunk_prefix: '0' },
  IN: { calling_code: '91', trunk_prefix: '0' },
  AU: { calling_code: '61', trunk_prefix: '0' },
  NZ: { calling_code: '64', trunk_prefix: '0' },
  SG: { calling_code: '65', trunk_prefix: null },
  MY: { calling_code: '60', trunk_prefix: '0' },
  LK: { calling_code: '94', trunk_prefix: '0' },
  NP: { calling_code: '977', trunk_prefix: '0' },
  BD: { calling_code: '880', trunk_prefix: '0' },
  PK: { calling_code: '92', trunk_prefix: '0' },
  AE: { calling_code: '971', trunk_prefix: '0' },
  SA: { calling_code: '966', trunk_prefix: '0' },
  ZA: { calling_code: '27', trunk_prefix: '0' },
  NG: { calling_code: '234', trunk_prefix: '0' },
  KE: { calling_code: '254', trunk_prefix: '0' },
  DE: { calling_code: '49', trunk_prefix: '0' },
  FR: { calling_code: '33', trunk_prefix: '0' },
  ES: { calling_code: '34', trunk_prefix: null },
  IT: { calling_code: '39', trunk_prefix: null },
  NL: { calling_code: '31', trunk_prefix: '0' },
  BE: { calling_code: '32', trunk_prefix: '0' },
  CH: { calling_code: '41', trunk_prefix: '0' },
  AT: { calling_code: '43', trunk_prefix: '0' },
  SE: { calling_code: '46', trunk_prefix: '0' },
  NO: { calling_code: '47', trunk_prefix: null },
  DK: { calling_code: '45', trunk_prefix: null },
  FI: { calling_code: '358', trunk_prefix: '0' },
  PT: { calling_code: '351', trunk_prefix: null },
  PL: { calling_code: '48', trunk_prefix: null },
  BR: { calling_code: '55', trunk_prefix: '0' },
  MX: { calling_code: '52', trunk_prefix: null },
  AR: { calling_code: '54', trunk_prefix: '0' },
  JP: { calling_code: '81', trunk_prefix: '0' },
  KR: { calling_code: '82', trunk_prefix: '0' },
  CN: { calling_code: '86', trunk_prefix: '0' },
  HK: { calling_code: '852', trunk_prefix: null },
  PH: { calling_code: '63', trunk_prefix: '0' },
  ID: { calling_code: '62', trunk_prefix: '0' },
  TH: { calling_code: '66', trunk_prefix: '0' },
  VN: { calling_code: '84', trunk_prefix: '0' },
  IL: { calling_code: '972', trunk_prefix: '0' },
  TR: { calling_code: '90', trunk_prefix: '0' },
};
