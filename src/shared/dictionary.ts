/**
 * Fast local predictive dictionary + T9-style cluster matching.
 * Supports both Vietnamese/English search terms, common e-commerce queries,
 * and URLs without requiring any remote API call (< 2ms latency).
 */

export interface KeyCluster {
  id: string;
  label: string;
  chars: string[];
}

export const KEY_CLUSTERS: KeyCluster[] = [
  { id: 'c1', label: 'A B C D', chars: ['a', 'b', 'c', 'd'] },
  { id: 'c2', label: 'E F G H', chars: ['e', 'f', 'g', 'h'] },
  { id: 'c3', label: 'I J K L M', chars: ['i', 'j', 'k', 'l', 'm'] },
  { id: 'c4', label: 'N O P Q R', chars: ['n', 'o', 'p', 'q', 'r'] },
  { id: 'c5', label: 'S T U V', chars: ['s', 't', 'u', 'v'] },
  { id: 'c6', label: 'W X Y Z', chars: ['w', 'x', 'y', 'z'] },
];

export const EXTRA_CLUSTERS: KeyCluster[] = [
  { id: 'd1', label: '0 1 2 3 4', chars: ['0', '1', '2', '3', '4'] },
  { id: 'd2', label: '5 6 7 8 9', chars: ['5', '6', '7', '8', '9'] },
  { id: 'sym', label: '@ . - _ / +', chars: ['@', '.', '-', '_', '/', '+'] },
];

export const ALL_CLUSTERS: KeyCluster[] = [...KEY_CLUSTERS, ...EXTRA_CLUSTERS];

const CHAR_TO_CLUSTER = new Map<string, string>();
for (const c of KEY_CLUSTERS) {
  for (const ch of c.chars) {
    CHAR_TO_CLUSTER.set(ch, c.id);
  }
}

export interface DictionaryEntry {
  text: string;
  ascii: string;
  weight: number;
  isUrl?: boolean;
}

const RAW_DICTIONARY: Array<[string, string, number, boolean?]> = [
  // Common Vietnamese & English queries + e-commerce + accessibility
  ['tai nghe', 'tai nghe', 95],
  ['tai nghe khong day', 'tai nghe khong day', 90],
  ['ban phim', 'ban phim', 88],
  ['dien thoai', 'dien thoai', 92],
  ['laptop', 'laptop', 86],
  ['thuoc', 'thuoc', 85],
  ['thuc pham', 'thuc pham', 82],
  ['nuoc uong', 'nuoc uong', 80],
  ['ao khoac', 'ao khoac', 78],
  ['giay the thao', 'giay the thao', 76],
  ['sach', 'sach', 84],
  ['nhac thu gian', 'nhac thu gian', 88],
  ['tin tuc hom nay', 'tin tuc hom nay', 86],
  ['thoi tiet ha noi', 'thoi tiet ha noi', 84],
  ['cach nau pho', 'cach nau pho', 82],
  ['ho tro khach hang', 'ho tro khach hang', 80],
  ['gio hang', 'gio hang', 85],
  ['theo doi don hang', 'theo doi don hang', 88],
  ['search', 'search', 90],
  ['music', 'music', 89],
  ['news', 'news', 87],
  ['weather', 'weather', 85],
  ['youtube.com', 'youtube.com', 96, true],
  ['google.com', 'google.com', 95, true],
  ['wikipedia.org', 'wikipedia.org', 90, true],
  ['vnexpress.net', 'vnexpress.net', 88, true],
  ['headphones', 'headphones', 86],
  ['keyboard', 'keyboard', 84],
  ['mouse', 'mouse', 82],
  ['coffee', 'coffee', 80],
  ['water', 'water', 85],
  ['help', 'help', 88],
  ['home', 'home', 86],
  ['order', 'order', 85],
  ['cart', 'cart', 84],
  ['minh anh', 'minh anh', 90],
  ['ha noi', 'ha noi', 88],
  ['ho chi minh', 'ho chi minh', 86],
];

const DICT: DictionaryEntry[] = RAW_DICTIONARY.map(([text, ascii, weight, isUrl]) => ({
  text,
  ascii: ascii.toLowerCase(),
  weight,
  isUrl,
}));

export function normalizeAscii(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

/**
 * Given a sequence of cluster IDs for the current word being composed,
 * plus the already-typed prefix text, return top predicted words/phrases.
 */
export function predictFromClusters(
  clusterSequence: string[],
  typedPrefix: string = '',
  limit: number = 4
): string[] {
  const cleanPrefix = normalizeAscii(typedPrefix).trimStart();
  const hasTrailingSpace = /\s$/.test(typedPrefix);
  const words = cleanPrefix.trim().split(/\s+/).filter(Boolean);
  const activeToken = hasTrailingSpace ? '' : words[words.length - 1] ?? '';

  // If no clusters selected yet, suggest smart starters or completions for typedPrefix / activeToken
  if (clusterSequence.length === 0) {
    if (!cleanPrefix.trim()) {
      return ['headphones', 'relaxing music', 'today news', 'youtube.com'].slice(0, limit);
    }
    const directMatches = DICT.filter((e) => e.ascii.startsWith(cleanPrefix.trim()))
      .sort((a, b) => b.weight - a.weight)
      .map((e) => e.text);
    if (directMatches.length > 0) return directMatches.slice(0, limit);

    if (activeToken) {
      const tokenMatches = DICT.filter((e) => e.ascii.startsWith(activeToken))
        .sort((a, b) => b.weight - a.weight)
        .map((e) => {
          const base = typedPrefix.slice(0, typedPrefix.length - activeToken.length);
          return `${base}${e.text}`;
        });
      return tokenMatches.slice(0, limit);
    }
    return [];
  }

  // Match cluster sequence against dictionary entries (full phrase OR trailing token)
  const results: Array<{ text: string; score: number }> = [];
  const prefixNoTrail = cleanPrefix.trim();

  for (const entry of DICT) {
    // 1. Try matching full prefix + cluster sequence
    let candidateStr = prefixNoTrail
      ? entry.ascii.startsWith(prefixNoTrail)
        ? entry.ascii.slice(prefixNoTrail.length).trimStart()
        : ''
      : entry.ascii;
    let outText = entry.text;

    // 2. Fallback: match trailing token + cluster sequence against dictionary entry
    if (!candidateStr && activeToken && entry.ascii.startsWith(activeToken)) {
      candidateStr = entry.ascii.slice(activeToken.length).trimStart();
      const base = typedPrefix.slice(0, typedPrefix.length - activeToken.length);
      outText = `${base}${entry.text}`;
    } else if (!candidateStr && hasTrailingSpace) {
      candidateStr = entry.ascii;
      outText = `${typedPrefix}${entry.text}`;
    }

    if (!candidateStr) continue;

    // Match cluster sequence against start of candidateStr (ignoring spaces)
    const compact = candidateStr.replace(/[^a-z0-9]/g, '');
    if (compact.length < clusterSequence.length) continue;

    let matched = true;
    for (let i = 0; i < clusterSequence.length; i++) {
      const ch = compact[i];
      if (CHAR_TO_CLUSTER.get(ch) !== clusterSequence[i]) {
        matched = false;
        break;
      }
    }

    if (matched) {
      const lengthBonus = compact.length === clusterSequence.length ? 20 : 0;
      results.push({
        text: outText,
        score: entry.weight + lengthBonus,
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  const unique = new Set<string>();
  for (const r of results) {
    unique.add(r.text);
    if (unique.size >= limit) break;
  }
  return Array.from(unique);
}
