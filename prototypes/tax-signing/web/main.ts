import { Uapki } from '../src/uapki.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const read = async (f: File) => new Uint8Array(await f.arrayBuffer());
const uapki = Uapki.create();

$<HTMLFormElement>('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const result = $<HTMLOutputElement>('result');
  const link = $<HTMLAnchorElement>('download');
  const password = $<HTMLInputElement>('password');
  const doc = $<HTMLInputElement>('document').files![0]!;
  link.hidden = true;
  result.textContent = 'Підписую…';
  try {
    const u = await uapki;
    for (const c of $<HTMLInputElement>('certs').files ?? []) await u.addCert(await read(c));
    await u.openKey(await read($<HTMLInputElement>('key').files![0]!), password.value);
    try {
      await u.selectKey('digitalSignature');
      const started = performance.now();
      const signed = await u.sign(await read(doc), { allowExpiredCert: $<HTMLInputElement>('expired').checked });
      const ms = Math.round(performance.now() - started);
      const { valid } = await u.verify(signed);
      result.textContent = valid ? `Підписано за ${ms} мс, підпис правильний.` : 'Підпис створено, але перевірка його не підтвердила.';
      URL.revokeObjectURL(link.href);
      link.href = URL.createObjectURL(new Blob([signed as BlobPart], { type: 'application/pkcs7-signature' }));
      link.download = `${doc.name}.p7s`;
      link.hidden = false;
    } finally {
      await u.closeKey();
    }
  } catch (err) {
    result.textContent = `Не вдалося підписати: ${(err as Error).message}`;
  } finally {
    password.value = '';
  }
});
