/**
 * Countries by ISO 3166 code with their international dialling code (ITU E.164). Names come from the browser in the
 * person's language (Intl.DisplayNames), flags from the code (flag-icons, <Flag>): only the codes live here.
 */

const DIAL =
  'AF93 AL355 DZ213 AS1684 AD376 AO244 AI1264 AG1268 AR54 AM374 AW297 AU61 AT43 AZ994 BS1242 BH973 BD880 BB1246 BY375 ' +
  'BE32 BZ501 BJ229 BM1441 BT975 BO591 BA387 BW267 BR55 IO246 VG1284 BN673 BG359 BF226 BI257 KH855 CM237 CA1 CV238 ' +
  'KY1345 CF236 TD235 CL56 CN86 CO57 KM269 CG242 CD243 CK682 CR506 CI225 HR385 CU53 CW599 CY357 CZ420 DK45 DJ253 ' +
  'DM1767 DO1809 EC593 EG20 SV503 GQ240 ER291 EE372 SZ268 ET251 FK500 FO298 FJ679 FI358 FR33 GF594 PF689 GA241 GM220 ' +
  'GE995 DE49 GH233 GI350 GR30 GL299 GD1473 GP590 GU1671 GT502 GG44 GN224 GW245 GY592 HT509 HN504 HK852 HU36 IS354 ' +
  'IN91 ID62 IR98 IQ964 IE353 IM44 IL972 IT39 JM1876 JP81 JE44 JO962 KZ7 KE254 KI686 XK383 KW965 KG996 LA856 LV371 ' +
  'LB961 LS266 LR231 LY218 LI423 LT370 LU352 MO853 MG261 MW265 MY60 MV960 ML223 MT356 MH692 MQ596 MR222 MU230 YT262 ' +
  'MX52 FM691 MD373 MC377 MN976 ME382 MS1664 MA212 MZ258 MM95 NA264 NR674 NP977 NL31 NC687 NZ64 NI505 NE227 NG234 ' +
  'NU683 NF672 KP850 MK389 MP1670 NO47 OM968 PK92 PW680 PS970 PA507 PG675 PY595 PE51 PH63 PL48 PT351 PR1787 QA974 ' +
  'RE262 RO40 RU7 RW250 BL590 SH290 KN1869 LC1758 MF590 PM508 VC1784 WS685 SM378 ST239 SA966 SN221 RS381 SC248 SL232 ' +
  'SG65 SX1721 SK421 SI386 SB677 SO252 ZA27 KR82 SS211 ES34 LK94 SD249 SR597 SE46 CH41 SY963 TW886 TJ992 TZ255 TH66 ' +
  'TL670 TG228 TK690 TO676 TT1868 TN216 TR90 TM993 TC1649 TV688 VI1340 UG256 UA380 AE971 GB44 US1 UY598 UZ998 VU678 ' +
  'VA39 VE58 VN84 WF681 YE967 ZM260 ZW263';

export type Country = { code: string; dial: string };

export const COUNTRIES: Country[] = DIAL.split(' ').map((x) => ({ code: x.slice(0, 2), dial: x.slice(2) }));

/** The country a shared code means when nothing else says (+1 → the US, +44 → the UK, +7 → Russia…). */
const MAIN: Record<string, string> = { '1': 'US', '44': 'GB', '7': 'RU', '39': 'IT', '262': 'RE', '590': 'GP', '599': 'CW' };

export const countryByCode = (code: string) => COUNTRIES.find((c) => c.code === code.toUpperCase());

/** "Cambodia" (or "កម្ពុជា") from KH, in the person's language. */
export function countryName(code: string, locale: string) {
  try {
    return new Intl.DisplayNames([locale, 'en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * A stored phone ("+855 12345678", "+85512345678" or a local "012 345 678") as its country and the rest of the
 * number. ``prefer``: the country already chosen, kept when its code fits (so Canada stays Canada, not the US).
 */
export function splitPhone(value: string, fallback: string, prefer?: string): { country: string; national: string } {
  const text = (value ?? '').trim();
  if (!text.startsWith('+')) return { country: prefer ?? fallback, national: text };
  const digits = text.slice(1).replace(/[^\d ]/g, '');
  const spaced = /^(\d{1,4}) (.*)$/.exec(digits);
  const fits = (dial: string) => (spaced ? spaced[1] === dial : digits.replace(/ /g, '').startsWith(dial));
  const kept = prefer ? countryByCode(prefer) : undefined;
  if (kept && fits(kept.dial)) return { country: kept.code, national: rest(digits, kept.dial, spaced) };
  const match = COUNTRIES.filter((c) => fits(c.dial)).sort((a, b) => b.dial.length - a.dial.length)[0];
  if (!match) return { country: prefer ?? fallback, national: text };
  const code = MAIN[match.dial] ?? match.code;
  return { country: code, national: rest(digits, match.dial, spaced) };
}

function rest(digits: string, dial: string, spaced: RegExpExecArray | null) {
  return (spaced ? spaced[2] : digits.replace(/ /g, '').slice(dial.length)).trim();
}

/** The number to store: "+855 12345678" (a local leading 0 dropped); empty when no number was typed. */
export function joinPhone(country: string, national: string) {
  const number = national.trim().replace(/^0+/, '');
  if (!number) return '';
  const c = countryByCode(country);
  return c ? `+${c.dial} ${number}` : number;
}
