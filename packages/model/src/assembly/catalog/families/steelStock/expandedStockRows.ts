import type { CatalogSteelStock } from '../../types.js';

interface ExpandedProfile {
  readonly longPitch: number;
  readonly shortPitch: number;
  readonly strandThickness: number;
  readonly strandWidth: number;
}

export const EXPANDED_PROFILES = {
  XS31: {"longPitch": 30.5, "shortPitch": 12, "strandThickness": 1.2, "strandWidth": 1.5},
  XS32: {"longPitch": 30.5, "shortPitch": 12, "strandThickness": 1.6, "strandWidth": 2},
  XS33: {"longPitch": 30.5, "shortPitch": 12, "strandThickness": 2.3, "strandWidth": 3},
  XS41: {"longPitch": 50.8, "shortPitch": 22, "strandThickness": 1.6, "strandWidth": 2},
  XS42: {"longPitch": 50.8, "shortPitch": 22, "strandThickness": 2.3, "strandWidth": 2.5},
  XS43: {"longPitch": 50.8, "shortPitch": 22, "strandThickness": 3.2, "strandWidth": 3.5},
  XS61: {"longPitch": 76.2, "shortPitch": 34, "strandThickness": 2.3, "strandWidth": 3},
  XS62: {"longPitch": 76.2, "shortPitch": 34, "strandThickness": 3.2, "strandWidth": 4},
  XS63: {"longPitch": 76.2, "shortPitch": 34, "strandThickness": 4.5, "strandWidth": 5},
  XG21: {"longPitch": 101.6, "shortPitch": 36, "strandThickness": 4.5, "strandWidth": 7},
  XG22: {"longPitch": 101.6, "shortPitch": 36, "strandThickness": 6, "strandWidth": 7},
} as const satisfies Readonly<Record<string, ExpandedProfile>>;

export interface ExpandedStockRow {
  readonly key: string;
  readonly designation: keyof typeof EXPANDED_PROFILES;
  readonly sheet: string;
  readonly firstMm: number;
  readonly secondMm: number;
  readonly availability: CatalogSteelStock['availability'];
  readonly cell: string;
  readonly finish?: string;
}

export const EXPANDED_ROWS: readonly ExpandedStockRow[] = [
  {"key": "expanded-0c9ed2a2a654650f", "designation": "XS31", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/3/3"},
  {"key": "expanded-a50a4d65120d7286", "designation": "XS32", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/4/3"},
  {"key": "expanded-934c69b931ce31db", "designation": "XS32", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/4/4"},
  {"key": "expanded-fd09de3989e16af9", "designation": "XS32", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/4/5"},
  {"key": "expanded-1148dc51e775ee37", "designation": "XS32", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/4/6"},
  {"key": "expanded-30e5da4155e9e04c", "designation": "XS33", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/5/3"},
  {"key": "expanded-2d7afc1358af10e1", "designation": "XS33", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/5/4"},
  {"key": "expanded-81baa2da6616db43", "designation": "XS41", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/6/3"},
  {"key": "expanded-49e96242f893e80f", "designation": "XS41", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/6/4"},
  {"key": "expanded-9e8c6bf563f2029c", "designation": "XS41", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/6/5"},
  {"key": "expanded-985e1bd2b6dd475c", "designation": "XS41", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/6/6"},
  {"key": "expanded-5402617f773ec425", "designation": "XS42", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/7/3"},
  {"key": "expanded-0781a7e88c5e0bc5", "designation": "XS42", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/7/4"},
  {"key": "expanded-62bf0782e28b1abb", "designation": "XS42", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/7/5"},
  {"key": "expanded-e2a55dc178d440fc", "designation": "XS42", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/7/6"},
  {"key": "expanded-9a0aad2a8780166a", "designation": "XS43", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/8/3"},
  {"key": "expanded-df071d2341a52281", "designation": "XS43", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/8/4"},
  {"key": "expanded-14c85264beb28e28", "designation": "XS43", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/8/5"},
  {"key": "expanded-b7d43cf2567d8364", "designation": "XS43", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/8/6"},
  {"key": "expanded-f6d38baadbc66c8e", "designation": "XS61", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/9/3"},
  {"key": "expanded-f603cd4ef4896bc9", "designation": "XS61", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/9/4"},
  {"key": "expanded-0860edd1fc3c064b", "designation": "XS62", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/10/3"},
  {"key": "expanded-09a5ca199fe0857e", "designation": "XS62", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/10/4"},
  {"key": "expanded-29cd885e7bd26f6e", "designation": "XS62", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/10/5"},
  {"key": "expanded-4a56eb6a9385a49f", "designation": "XS62", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/10/6"},
  {"key": "expanded-e38ec4be48e2cea0", "designation": "XS63", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/11/3"},
  {"key": "expanded-102c3ebdbf231d9f", "designation": "XS63", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/11/4"},
  {"key": "expanded-7dcb69c3f9ab11bf", "designation": "XS63", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/11/5"},
  {"key": "expanded-4e456353cb8a4a2a", "designation": "XS63", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/11/6"},
  {"key": "expanded-ee3e941304cb9123", "designation": "XG21", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/12/3"},
  {"key": "expanded-3bef01861f2576ad", "designation": "XG21", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/12/4"},
  {"key": "expanded-c734d89ea855d322", "designation": "XG21", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/12/5"},
  {"key": "expanded-437763416e0f946e", "designation": "XG21", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/12/6"},
  {"key": "expanded-39f24931cb4c0184", "designation": "XG21", "sheet": "10×5", "firstMm": 3048, "secondMm": 1524, "availability": "marked", "cell": "15/12/7"},
  {"key": "expanded-9e552948a604e955", "designation": "XG22", "sheet": "3×6", "firstMm": 914, "secondMm": 1829, "availability": "marked", "cell": "15/13/3"},
  {"key": "expanded-9abc51dc334a3779", "designation": "XG22", "sheet": "4×8", "firstMm": 1219, "secondMm": 2438, "availability": "marked", "cell": "15/13/4"},
  {"key": "expanded-aa96a7215a8add33", "designation": "XG22", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/13/5"},
  {"key": "expanded-538f42e01d69eca7", "designation": "XG22", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/13/6"},
  {"key": "expanded-60a659c05df06f7a", "designation": "XG22", "sheet": "10×5", "firstMm": 3048, "secondMm": 1524, "availability": "marked", "cell": "15/13/7"},
  {"key": "expanded-e49f7907868f27d1", "designation": "XG21", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/14/5", "finish": "メッキ"},
  {"key": "expanded-c10bff6e04ff55ff", "designation": "XG21", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/14/6", "finish": "メッキ"},
  {"key": "expanded-09686714ca0aeeb1", "designation": "XG22", "sheet": "6×3", "firstMm": 1829, "secondMm": 914, "availability": "marked", "cell": "15/15/5", "finish": "メッキ"},
  {"key": "expanded-10c2fcd7c2f91257", "designation": "XG22", "sheet": "8×4", "firstMm": 2438, "secondMm": 1219, "availability": "marked", "cell": "15/15/6", "finish": "メッキ"},
];
