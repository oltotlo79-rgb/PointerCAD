/** 資料2 PDF 246頁。別読の断面図、切り売りの共通行と材質・単位質量欄。 */
export const RESIN_PIPE_ORACLE = {
  page: '246',
  cutLength: '100〜4000',
  rows: [
    { key: 'pvc-38x31', outside: 'φ38', inside: 'φ31', material: '塩ビ', gramsPerMetre: '518' },
    { key: 'pc-34x31', outside: 'φ34', inside: 'φ31', material: 'ポリカーボネート', gramsPerMetre: '190' },
  ],
} as const;