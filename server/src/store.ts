// store.ts
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { encrypt, decrypt } from "./crypto.js";
export class TokenStore {
  private file: string;
  private pending: Promise<void> = Promise.resolve();
  private mutate(fn: (data: Record<string, string>) => void) {
    const next = this.pending.then(async () => {
      const data = await this.readAll();
      fn(data);
      await this.writeAll(data);
    });
    this.pending = next.catch(() => {});
    return next;
  }
  constructor(
    private dir: string,
    private secret: string,
  ) {
    this.file = join(dir, "tokens.json");
  }
  private async readAll(): Promise<Record<string, string>> {
    try {
      return JSON.parse(await readFile(this.file, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
  }
  private async writeAll(data: Record<string, string>) {
    await mkdir(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
    await rename(tmp, this.file);
  }
  async get<T>(k: string): Promise<T | null> {
    const v = (await this.readAll())[k];
    if (!v) return null;
    try {
      return JSON.parse(decrypt(v, this.secret)) as T;
    } catch {
      return null;
    }
  }
  async set(k: string, value: unknown) {
    return this.mutate((all) => {
      all[k] = encrypt(JSON.stringify(value), this.secret);
    });
  }
  async delete(k: string) {
    return this.mutate((all) => {
      delete all[k];
    });
  }
}
