// registry.ts
import type { Provider } from "./types.js";
import { AppError } from "../errors.js";
export class ProviderRegistry {
  private map = new Map<string, Provider>();
  add(p: Provider) {
    this.map.set(p.id, p);
  }
  get(id: string): Provider {
    const p = this.map.get(id);
    if (!p) throw new AppError("not_found", `Unknown provider ${id}`);
    return p;
  }
  all(): Provider[] {
    return [...this.map.values()];
  }
}
