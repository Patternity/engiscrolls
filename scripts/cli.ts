import { check } from './github';
import { validateEvent, writeCatalog } from './publication';

const action = process.argv[2];
const run = action === 'validate' ? validateEvent : action === 'catalog' ? writeCatalog : undefined;
check(run, 'Expected validate or catalog');
run().catch((error: unknown) => {
  console.error(JSON.stringify(error instanceof Error ? error.message : 'Validation failed'));
  process.exitCode = 1;
});
