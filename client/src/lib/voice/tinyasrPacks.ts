/**
 * TinyASR's model files for the browser's own voice to text, each pinned to the upstream commit the WebAssembly in
 * public/voice was built from (see its README.md), with its gzipped size and SHA-256. Generated from that commit's
 * models/ folder; change all of it together.
 */
export const TINYASR_COMMIT = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84';
const BASE = `https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_COMMIT}/models`;

export type ModelFile = { url: string; sha256: string; size: number };
const file = (name: string, sha256: string, size: number): ModelFile => ({ url: `${BASE}/${name}`, sha256, size });

/** Finds speech and pauses. */
export const VAD = file('silero_vad.onnx.gz', '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13', 1936861);
/** Tells which of a pack's languages is spoken. */
export const LID = file('tinylid.bin.gz', '3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79', 3878012);

/** One recognizer per pack; its languages are its name's parts (`en-km`: English and Khmer). */
export const PACKS: Record<string, ModelFile> = {
  'am': file('am.tzf.gz', '51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827', 36730123),
  'ar': file('ar.tzf.gz', '5fe1ead077de58c3ad899b9ca8f25bf64797872ca8f8a380d41a8ed927e8cbb4', 31288207),
  'be': file('be.tzf.gz', '550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744', 36771925),
  'bg-sr-hr-bs-sl-mk': file('bg-sr-hr-bs-sl-mk.tzf.gz', '633afa5ce0d5f8395bf340c40d74135e8c688e9039d7a29b2f3793ceb1fe55a9', 36792926),
  'bn': file('bn.tzf.gz', 'acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791', 35834382),
  'el': file('el.tzf.gz', 'd3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361', 35845004),
  'en-es-it-pt': file('en-es-it-pt.tzf.gz', '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20', 32201841),
  'en-fa': file('en-fa.tzf.gz', '026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411', 30111631),
  'en-km': file('en-km.tzf.gz', '3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590', 30127841),
  'en-ru-uk': file('en-ru-uk.tzf.gz', '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53', 33400935),
  'fa': file('fa.tzf.gz', 'aaec798b1752cac92070a21f76ade1eb5773d118990345006f92891978a81514', 35815700),
  'fr-de': file('fr-de.tzf.gz', 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226', 32274593),
  'gu-bn-pa-si-or-as': file('gu-bn-pa-si-or-as.tzf.gz', '5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d', 38290793),
  'he': file('he.tzf.gz', 'dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365', 37799563),
  'hi-mr-ur': file('hi-mr-ur.tzf.gz', '5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840', 31845599),
  'hu-fi-et': file('hu-fi-et.tzf.gz', '1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353', 37774766),
  'id-ms': file('id-ms.tzf.gz', '6182c427226c7ac59e92690fb86cde8414eba8ecb41af1d048bfb19d0e552756', 31307751),
  'ja': file('ja.tzf.gz', 'a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7', 38764152),
  'ka-hy': file('ka-hy.tzf.gz', '28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b', 36813389),
  'kk-ky': file('kk-ky.tzf.gz', '8cebf29c2f128fbbeed46a93681f47303dc80d0418a723671ba56fe2c2da1f06', 37766871),
  'ko': file('ko.tzf.gz', '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0', 37771646),
  'ku': file('ku.tzf.gz', '9036cad19914bbdef6e57e75632c397bfea8a38fa2c247ac07098deb73e4b04a', 36787172),
  'lt-lv': file('lt-lv.tzf.gz', '908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991', 36807639),
  'mn': file('mn.tzf.gz', '4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295', 36715471),
  'my': file('my.tzf.gz', 'd0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce', 35838550),
  'nl-sv-no-da-is-af': file('nl-sv-no-da-is-af.tzf.gz', 'f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234', 38278216),
  'pl-cs-sk': file('pl-cs-sk.tzf.gz', '571550b959e5214de3d8426db75cf108eda63bb532795200c32f0838fbb91849', 31813790),
  'ro-sq': file('ro-sq.tzf.gz', '3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91', 36809390),
  'ta-te-kn-ml': file('ta-te-kn-ml.tzf.gz', '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853', 38749394),
  'tg': file('tg.tzf.gz', '33eaf337b15c98673606e8865be06aa5847c329aed16fd623ac80cdf46592785', 36742404),
  'th-lo': file('th-lo.tzf.gz', 'eb8454822468b5d6b84846cd51ad92b1714278d435cefb818f8b43de68916e5c', 36804890),
  'tk': file('tk.tzf.gz', '17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967', 36778359),
  'tr-az': file('tr-az.tzf.gz', '84120b4649fa4d0d44888ef149d03cac9e4cdfd895d3dd17739f07cc63c85f67', 31313514),
  'tt-ba': file('tt-ba.tzf.gz', 'ef115fb5378a2dfed47504c39383fb64a57561fdc417044e1732a2959b7feb7c', 37754690),
  'uz': file('uz.tzf.gz', '525696fb30a35ca5adb5615faec55553f451b9c2aa5401b33fa15bec2ae833b6', 34192850),
  'vi': file('vi.tzf.gz', '3181dd5e2382c447fb09e204b90dd43f5cf93d44dab32ee20bb2b162cee139bb', 36794081),
  'yue': file('yue.tzf.gz', '8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e', 39728127),
  'zh': file('zh.tzf.gz', '5c381dab6ed388ac485c957835e3fe0d67edaebf00c98163b0666dabab478eea', 37248441),
};

/** English is in several packs: English with Khmer is the one for this product's people. */
const PREFERRED: Record<string, string> = { en: 'en-km' };

/** The pack for a speech language (`km-KH` → `en-km`): the preferred one, else the one with the fewest other languages. */
export function packFor(lang: string): string | null {
  const base = (lang.split(/[-_]/)[0] ?? '').toLowerCase();
  if (PREFERRED[base]) return PREFERRED[base];
  const having = Object.keys(PACKS)
    .filter((id) => id.split('-').includes(base))
    .sort((a, b) => a.split('-').length - b.split('-').length);
  return having[0] ?? null;
}

/** What a pack needs, in the order the worker loads them: the recognizer, the voice detector, the language detector. */
export function filesFor(pack: string): ModelFile[] {
  const asr = PACKS[pack];
  if (!asr) return [];
  return pack.includes('-') ? [asr, VAD, LID] : [asr, VAD];
}
