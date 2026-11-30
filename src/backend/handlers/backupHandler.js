/**
 * IPC handlers for project backup and restore operations.
 * @namespace backend.handlers.backupHandler
 * @memberof backend.handlers
 */
import { dialog } from 'electron';
import { createWriteStream } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createProjectBackup, restoreProjectBackup, inspectBackupFile } from '../services/backupService.js';
import { removePathRobust } from '../utils/fsUtils.js';

const SAMPLE_BACKUP_URL = 'https://github.com/digitalbenin/okpan-app/releases/download/sample-project/okpan-sample-project.dctx';
let sampleImport;

export function handleImportSampleProject(event, _options, { db }) {
  const { sender } = event;
  if (sampleImport) {
    if (sampleImport.sender !== sender) throw new Error('A sample import is already running');
    return sampleImport.promise;
  }

  const controller = new AbortController();
  const job = { sender, controller, canCancel: true };
  const reportProgress = (progress) => {
    if (progress.phase === 'commit') job.canCancel = false;
    if (!controller.signal.aborted && !sender.isDestroyed()) {
      sender.send('sample-import-progress', progress);
    }
  };
  job.promise = importSampleProject(db, reportProgress, controller.signal)
    .catch((error) => {
      if (controller.signal.aborted && error === controller.signal.reason) return { canceled: true };
      throw error;
    })
    .finally(() => {
      sampleImport = undefined;
    });
  sampleImport = job;
  return job.promise;
}

export function handleCancelSampleImport({ sender }) {
  if (!sampleImport || sampleImport.sender !== sender || !sampleImport.canCancel) return { accepted: false };
  sampleImport.controller.abort();
  return { accepted: true };
}

async function importSampleProject(db, reportProgress, signal) {
  const directory = await mkdtemp(join(tmpdir(), 'okpan-sample-'));
  const filePath = join(directory, 'okpan-sample-project.dctx');

  try {
    await downloadSampleBackup(filePath, reportProgress, signal);

    reportProgress({ phase: 'check' });
    const { metadata, projectExists } = await inspectBackupFile(filePath, { db, signal });
    signal.throwIfAborted();
    if (projectExists) {
      reportProgress({ phase: 'commit' });
      return { project_id: metadata.project_id };
    }
    return await restoreProjectBackup({
      filePath,
      strategy: 'overwrite',
      onProgress: reportProgress,
      signal
    }, { db });
  } finally {
    await removePathRobust(directory, { recursive: true });
  }
}

async function downloadSampleBackup(filePath, reportProgress, signal) {
  const downloadSignal = AbortSignal.any([signal, AbortSignal.timeout(10 * 60 * 1000)]);
  try {
    const response = await fetch(SAMPLE_BACKUP_URL, { signal: downloadSignal });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`Sample project download failed (HTTP ${response.status})`);
    }

    const total = Number(response.headers.get('content-length'));
    let downloaded = 0;
    let lastPercent = 0;
    await pipeline(response.body, async function* (chunks) {
      for await (const chunk of chunks) {
        downloaded += chunk.length;
        const percent = total > 0 ? Math.min(100, Math.floor(downloaded / total * 100)) : null;
        if (percent !== lastPercent) {
          reportProgress({ phase: 'download', percent });
          lastPercent = percent;
        }
        yield chunk;
      }
    }, createWriteStream(filePath), { signal: downloadSignal });
  } catch (error) {
    downloadSignal.throwIfAborted();
    throw error;
  }
  signal.throwIfAborted();
}

/**
 * Create a backup file for a project.
 * @memberof backend.handlers.backupHandler
 * @param {Electron.IpcMainInvokeEvent} event - IPC event.
 * @param {Object} options - Backup options.
 * @param {Object} options.db - Database connection.
 * @returns {Promise.<{canceled: (boolean|undefined), success: (boolean|undefined), error: (string|undefined)}>}
 */
export async function handleCreateBackup(event, options, { db }) {
  try {
    const { project_id } = options || {};

    if (!project_id) {
      throw new Error('project_id is required');
    }

    // open save dialog to select backup file path
    const result = await dialog.showSaveDialog({
      title: 'Save Project Backup',
      defaultPath: `backup-${project_id}-${Date.now()}.dctx`,
      filters: [
        { name: 'DB Connection Tool Backup', extensions: ['dctx'] },
        { name: 'All Files', extensions: ['*'] }
      ],
      properties: ['createDirectory', 'showOverwriteConfirmation']
    });

    if (result.canceled) {
      return { canceled: true };
    }

    // create backup file
    const backupResult = await createProjectBackup(
      { project_id, filePath: result.filePath },
      { db }
    );

    return {
      success: true,
      ...backupResult
    };
  } catch (error) {
    console.error('Error creating backup:', error);
    throw error;
  }
}

/**
 * Open a file picker for selecting a backup archive.
 * @memberof backend.handlers.backupHandler
 * @param {Electron.IpcMainInvokeEvent} event - IPC event.
 * @returns {Promise.<{canceled: (boolean|undefined), success: (boolean|undefined), filePath: (string|undefined), error: (string|undefined)}>}
 */
export async function handleSelectBackupFile(event) {
  try {
    const result = await dialog.showOpenDialog({
      title: 'Select Project Backup File',
      filters: [
        { name: 'DB Connection Tool Backup', extensions: ['dctx'] },
        { name: 'All Files', extensions: ['*'] }
      ],
      properties: ['openFile']
    });

    if (result.canceled) {
      return { canceled: true };
    }

    return {
      success: true,
      filePath: result.filePaths[0]
    };
  } catch (error) {
    console.error('Error selecting backup file:', error);
    throw error;
  }
}

/**
 * Inspect a backup file and return its validation details.
 * @memberof backend.handlers.backupHandler
 * @param {Electron.IpcMainInvokeEvent} event - IPC event.
 * @param {Object} options - Inspection options.
 * @param {Object} options.db - Database connection.
 * @returns {Promise.<{success: (boolean|undefined), error: (string|undefined)}>}
 */
export async function handleCheckBackupFile(event, options, { db }) {
  const { filePath } = options || {};

  if (!filePath) {
    throw new Error('filePath is required');
  }

  try {
    return await inspectBackupFile(filePath, { db });
  } catch (error) {
    console.error('Error checking backup file:', error);
    throw error;
  }
}

/**
 * Restore a project backup using the selected merge strategy.
 * @memberof backend.handlers.backupHandler
 * @param {Electron.IpcMainInvokeEvent} event - IPC event.
 * @param {Object} options - Restore options.
 * @param {Object} options.db - Database connection.
 * @returns {Promise.<{success: (boolean|undefined), error: (string|undefined)}>}
 */
export async function handleRestoreBackup(event, options, { db }) {
  try {
    const { filePath, strategy = 'merge' } = options || {};

    if (!filePath) {
      throw new Error('filePath is required');
    }

    if (!['merge', 'overwrite'].includes(strategy)) {
      throw new Error('strategy must be "merge" or "overwrite"');
    }

    const restoreResult = await restoreProjectBackup(
      { filePath, strategy },
      { db }
    );

    return {
      success: true,
      ...restoreResult
    };
  } catch (error) {
    console.error('Error restoring backup:', error);
    throw error;
  }
}
