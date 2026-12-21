export type ViewMode = 'source' | 'preview' | string;

/** Reading view renumbers footnotes by page order; Live Preview and Source show the Markdown label. */
export function pickDisplayNumber(mode: ViewMode | undefined, readingNumber: number | null | undefined, labelNumber: number | null): number | null {
  if (mode === 'preview' && readingNumber !== null && readingNumber !== undefined && Number.isFinite(readingNumber)) return readingNumber;
  return labelNumber;
}
