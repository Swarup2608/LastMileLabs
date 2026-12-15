// vitest setupFile: shift this worker's Date by the offset the main process computed (see pin-clock.ts).
import { installFromEnv } from './pin-clock';

installFromEnv();
