import { check } from './github';
import { readLocalPackage, validatePackage } from './validate-package';
import { certificateFile } from '../src/v31/core';

async function main() {
  check(process.argv.length === 3, 'Usage: npm run package:validate -- DIRECTORY');
  const files = await readLocalPackage(process.argv[2]);
  // A merged 3.1 certificate is repository metadata, never part of the package, exactly as in the certification decision.
  files.delete(certificateFile);
  const result = validatePackage(files);
  console.log(JSON.stringify({ id: result.manifest.id, version: result.manifest.version, files: result.inventory }, null, 2));
}
main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
