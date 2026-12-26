import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importDataset, runImportCli } from '../server/src/scripts/importDataset.js';
export { importDataset };
const __filename = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
    runImportCli();
}
