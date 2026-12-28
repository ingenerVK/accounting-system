export interface UapkiModule {
  cwrap(name: string, ret: string | null, args: string[], opts?: { async?: boolean }): (...a: number[]) => Promise<number>;
  stringToNewUTF8(s: string): number;
  UTF8ToString(ptr: number): string;
  _free(ptr: number): void;
  _json_free(ptr: number): void;
}
export default function createUapkiModule(opts?: object): Promise<UapkiModule>;
