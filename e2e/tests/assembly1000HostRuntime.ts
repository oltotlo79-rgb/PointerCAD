import { readAssemblyStats } from './assemblyTestSupport.js';
import { openTarget } from './electronAppFlow.js';
import { openSaveFlowFile, saveFlowFile } from './saveResponsivenessFlow.js';

export const assembly1000HostRuntime = { readAssemblyStats, openTarget, openSaveFlowFile, saveFlowFile };
