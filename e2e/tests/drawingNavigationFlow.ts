import type { ElectronApplication, Page, TestInfo } from '@playwright/test';
import { readDocumentBundle, readDrawingBundle, writeDrawingBundle } from '../../packages/io/src/index.js';
import { createDrawingDocument, embedDrawingSource, emptyDrawingSourceLibrary, partLibraryOfBundle,
  type DrawingDocument, type DrawingSourceInput } from '../../packages/model/src/index.js';



export type { DrawingDocument, DrawingSourceInput };
export { readDocumentBundle, readDrawingBundle, writeDrawingBundle, createDrawingDocument, embedDrawingSource, emptyDrawingSourceLibrary, partLibraryOfBundle };
export async function openNavigationDrawing(page: Page, info: TestInfo, app?: ElectronApplication): Promise<string> {
  const { drawingNavigationRuntime } = await import('./drawingNavigationRuntime.js');
  return drawingNavigationRuntime.openNavigationDrawing(page, info, app);
}

export async function drawingNavigationFlow(page: Page, info: TestInfo, app?: ElectronApplication): Promise<void> {
  const { drawingNavigationRuntime } = await import('./drawingNavigationRuntime.js');
  return drawingNavigationRuntime.drawingNavigationFlow(page, info, app);
}
