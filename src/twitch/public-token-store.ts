import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Node-RED only saves its credential file on deploy. Store rotated tokens
 * separately, encrypted with a key derived from the deployed credential. */
export class PublicTokenStore {
  private readonly path: string;
  private readonly key: Buffer;
  private readonly generation: string;

  constructor(userDir: string, id: string, clientId: string, userId: string, seed: string) {
    const directory = join(userDir, 'twitch-public-tokens');
    this.path = join(directory, digest(id));
    const account = JSON.stringify([id, clientId, userId]);
    this.key = Buffer.from(hkdfSync('sha256', seed, account, 'node-red-twitch refresh token', 32));
    this.generation = digest(JSON.stringify([account, seed]));
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  }

  read(): string | undefined {
    let contents: string;
    try {
      contents = readFileSync(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    const { generation, iv, tag, data } = JSON.parse(contents);
    // A fresh login (or a different account) takes precedence over old rotations.
    if (generation !== this.generation) return undefined;
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }

  save(token: string): void {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    const temp = `${this.path}.${randomBytes(8).toString('hex')}.tmp`;
    const file = openSync(temp, 'wx', 0o600);
    try {
      try {
        writeFileSync(file, JSON.stringify({
          generation: this.generation,
          iv: iv.toString('base64'),
          tag: cipher.getAuthTag().toString('base64'),
          data: data.toString('base64'),
        }));
        fsyncSync(file);
      } finally {
        closeSync(file);
      }
      renameSync(temp, this.path);
    } finally {
      rmSync(temp, { force: true });
    }
  }

  static remove(userDir: string, id: string): void {
    rmSync(join(userDir, 'twitch-public-tokens', digest(id)), { force: true });
  }
}
