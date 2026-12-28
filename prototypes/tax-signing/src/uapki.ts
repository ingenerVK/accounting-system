import createUapkiModule, { type UapkiModule } from '../vendor/uapki/uapki.js';
import { fromBase64, toBase64 } from './bytes.ts';

export class UapkiError extends Error {
  constructor(readonly method: string, readonly code: number, readonly detail: string) {
    super(`UAPKI ${method}: ${detail} (${code})`);
  }
}

// ДСТУ 4145 із гешем ГОСТ 34.311 і шифрування ГОСТ 28147: набір, сумісний з бібліотекою ІІТ.
const DSTU4145_GOST34311 = '1.2.804.2.1.1.1.1.3.1.1';
const GOST28147_CFB = '1.2.804.2.1.1.1.1.1.1.3';
const COFACTOR_DH_GOST34311_KDF = '1.2.804.2.1.1.1.1.3.4';

const KEY_USAGE_OID = '2.5.29.15';

interface KeyInfo { id: string }
interface CertInfo { extensions: { extnId: string; decoded?: { value?: Record<string, boolean> } }[] }

/** Обгортка над UAPKI. Однаково працює в Node.js і в браузері. */
export class Uapki {
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(private readonly m: UapkiModule, private readonly process: (p: number) => Promise<number>) {}

  static async create(): Promise<Uapki> {
    const m = await createUapkiModule();
    const u = new Uapki(m, m.cwrap('process', 'number', ['number'], { async: true }));
    await u.call('INIT', { cmProviders: { allowedProviders: [{ lib: 'cm-pkcs12' }] }, offline: true });
    return u;
  }

  /** Бібліотека не допускає одночасних викликів, тому вони йдуть по черзі. */
  call<T>(method: string, parameters?: object): Promise<T> {
    const run = this.queue.then(async () => {
      const req = this.m.stringToNewUTF8(JSON.stringify({ method, parameters }));
      let res = 0;
      try {
        res = await this.process(req);
        const r = JSON.parse(this.m.UTF8ToString(res));
        if (r.errorCode !== 0) throw new UapkiError(method, r.errorCode, r.error ?? 'unknown');
        return r.result as T;
      } finally {
        this.m._free(req);
        if (res) this.m._json_free(res);
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async addCert(der: Uint8Array): Promise<string> {
    const r = await this.call<{ added: { errorCode: number; certId?: string }[] }>('ADD_CERT', {
      certificates: [toBase64(der)],
    });
    const c = r.added[0];
    if (!c?.certId) throw new UapkiError('ADD_CERT', c?.errorCode ?? -1, 'certificate rejected');
    return c.certId;
  }

  /** Відкриває файловий ключ. Сертифікати, яких немає в контейнері, передаються окремо. */
  async openKey(container: Uint8Array, password: string): Promise<void> {
    await this.call('OPEN', {
      provider: 'PKCS12',
      storage: 'file://memory',
      password,
      mode: 'RO',
      openParams: { bytes: toBase64(container) },
    });
  }

  closeKey(): Promise<void> {
    return this.call('CLOSE');
  }

  /** У контейнері зазвичай два ключі: для підпису і для шифрування. Обираємо за призначенням у сертифікаті. */
  async selectKey(usage: 'digitalSignature' | 'keyAgreement'): Promise<Uint8Array> {
    const { keys } = await this.call<{ keys: KeyInfo[] }>('KEYS');
    for (const { id } of keys) {
      const { certificate } = await this.call<{ certificate?: string }>('SELECT_KEY', { id });
      if (!certificate) continue;
      const info = await this.call<CertInfo>('CERT_INFO', { bytes: certificate });
      const ku = info.extensions.find((e) => e.extnId === KEY_USAGE_OID)?.decoded?.value;
      if (ku?.[usage]) return fromBase64(certificate);
    }
    throw new Error(`У сховищі немає ключа із сертифікатом для ${usage}`);
  }

  /** Підпис, що містить у собі дані й сертифікат підписувача (CAdES-BES). */
  async sign(data: Uint8Array, opts: { allowExpiredCert?: boolean } = {}): Promise<Uint8Array> {
    const r = await this.call<{ signatures: { bytes: string }[] }>('SIGN', {
      signParams: {
        signatureFormat: 'CAdES-BES',
        signAlgo: DSTU4145_GOST34311,
        detachedData: false,
        includeCert: true,
        includeTime: true,
      },
      dataTbs: [{ id: 'doc', bytes: toBase64(data) }],
      options: { ignoreCertStatus: opts.allowExpiredCert ?? false },
    });
    return fromBase64(r.signatures[0]!.bytes);
  }

  async verify(signature: Uint8Array): Promise<{ data: Uint8Array; valid: boolean }> {
    const r = await this.call<{
      content: { bytes: string };
      signatureInfos: { statusSignature: string; statusMessageDigest: string }[];
    }>('VERIFY', { signature: { bytes: toBase64(signature) } });
    const valid =
      r.signatureInfos.length > 0 &&
      r.signatureInfos.every((s) => s.statusSignature === 'VALID' && s.statusMessageDigest === 'VALID');
    return { data: fromBase64(r.content.bytes), valid };
  }

  async encrypt(data: Uint8Array, recipientCertId: string): Promise<Uint8Array> {
    const r = await this.call<{ bytes: string }>('ENCRYPT', {
      content: { bytes: toBase64(data), encryptionAlgo: GOST28147_CFB },
      recipientInfos: [{ certId: recipientCertId, kdfAlgo: COFACTOR_DH_GOST34311_KDF }],
    });
    return fromBase64(r.bytes);
  }

  async decrypt(envelope: Uint8Array): Promise<Uint8Array> {
    const r = await this.call<{ content: { bytes: string } }>('DECRYPT', { bytes: toBase64(envelope) });
    return fromBase64(r.content.bytes);
  }
}
