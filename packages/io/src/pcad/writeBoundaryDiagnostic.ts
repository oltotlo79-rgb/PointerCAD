const LEGACY_WRITE_FAILURES = {
  meshChunkLength: { message: '三角形の区切りの長さが合いません。', ErrorType: Error },
  storedPrefix: { message: 'ZIP の非圧縮先頭ブロックの指定が正しくありません。', ErrorType: Error },
  entryNameLength: { message: 'ZIP の項目名が長すぎます。', ErrorType: Error },
  drawingParameterTableVersion: { message: '係数の表を保存するには保存形式の版24が必要です。', ErrorType: RangeError },
} as const;

type WriteBoundaryReason = keyof typeof LEGACY_WRITE_FAILURES;

export function writeBoundaryError(reason: WriteBoundaryReason, message?: string): Error {
  const legacy = LEGACY_WRITE_FAILURES[reason];
  return new legacy.ErrorType(message ?? legacy.message);
}
