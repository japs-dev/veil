/// <reference lib="webworker" />
import type { ImportOptions, ImportWorkerMessage } from '../types';
import { streamParseLocationFile } from './importParser';

interface WorkerInput {
  file: File;
  options: ImportOptions;
}

self.onmessage = async (event: MessageEvent<WorkerInput>) => {
  const { file, options } = event.data;

  try {
    const result = await streamParseLocationFile(file, options, {
      onProgress: (stage, percent, pointsFound, cellsFound, detail) => {
        const msg: ImportWorkerMessage = {
          type: 'progress',
          stage,
          percent,
          pointsFound,
          cellsFound,
          detail,
        };
        self.postMessage(msg);
      },
      onBatch: (batch) => {
        const transferables = batch.chunks.map((c) => c.data);
        const msg: ImportWorkerMessage = {
          type: 'batch',
          chunks: batch.chunks,
          cells: batch.cells,
          distanceDeltaKm: batch.distanceDeltaKm,
        };
        self.postMessage(msg, transferables);
      },
    });

    const doneMsg: ImportWorkerMessage = {
      type: 'done',
      format: result.format,
      totalPoints: result.totalPoints,
      totalCells: result.totalCells,
      distanceDeltaKm: result.distanceDeltaKm,
      skippedNonWalking: result.skippedNonWalking,
    };
    self.postMessage(doneMsg);
  } catch (err) {
    const errMsg: ImportWorkerMessage = {
      type: 'error',
      message: err instanceof Error ? err.message : 'Failed to parse location file.',
    };
    self.postMessage(errMsg);
  }
};
