import crypto from 'node:crypto';
import fs from 'node:fs/promises';

/**
 * Atomically written file: write to a temporary file first, fsync, then rename.
 * A crash in the middle of writing therefore never leaves a half-written file.
 */
export async function writeFileAtomic(file: string, data: string | Buffer, mode = 0o600): Promise<void> {
  const tmp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const handle = await fs.open(tmp, 'w', mode);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmp, file);
}
