import { concat } from './bytes.ts';
import type { Uapki } from './uapki.ts';

/**
 * Транспортний контейнер ДПС: послідовність блоків «мітка, нульовий байт, довжина (4 байти, little-endian), дані».
 * Розкладку відтворено за відкритими реалізаціями, на живому сервері ДПС її ще не перевірено.
 */
export interface Block { tag: string; data: Uint8Array }

export const encodeBlocks = (blocks: Block[]): Uint8Array =>
  concat(
    blocks.flatMap(({ tag, data }) => {
      const head = new Uint8Array(tag.length + 5);
      for (let i = 0; i < tag.length; i++) head[i] = tag.charCodeAt(i);
      new DataView(head.buffer).setUint32(tag.length + 1, data.length, true);
      return [head, data];
    }),
  );

export const decodeBlocks = (bytes: Uint8Array): Block[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Block[] = [];
  let at = 0;
  while (at < bytes.length) {
    const zero = bytes.indexOf(0, at);
    if (zero < 0 || zero + 5 > bytes.length) throw new Error('Пошкоджений контейнер: немає заголовка блоку');
    const start = zero + 5;
    const end = start + view.getUint32(zero + 1, true);
    if (end > bytes.length) throw new Error('Пошкоджений контейнер: блок довший за дані');
    out.push({ tag: String.fromCharCode(...bytes.subarray(at, zero)), data: bytes.subarray(start, end) });
    at = end;
  }
  return out;
};

export interface PackOptions {
  fileName: string;
  taxpayerCode: string;
  /** Сертифікат ДПС для шифрування. */
  recipientCert: Uint8Array;
  /** Лише для випробувань зі старим тестовим ключем. */
  allowExpiredCert?: boolean;
}

/** Підписати звіт, зашифрувати для ДПС і скласти контейнер. Ключ має бути вже відкритий. */
export const packReport = async (uapki: Uapki, xml: Uint8Array, o: PackOptions): Promise<Uint8Array> => {
  const senderEncryptionCert = await uapki.selectKey('keyAgreement');
  await uapki.selectKey('digitalSignature');
  const signed = await uapki.sign(xml, { allowExpiredCert: o.allowExpiredCert });
  const recipient = await uapki.addCert(o.recipientCert);
  const envelope = await uapki.encrypt(encodeBlocks([{ tag: 'UA1_SIGN', data: signed }]), recipient);
  const header = ['PRG_TYPE=ACCOUNTING', 'PRG_VER=0.1', `FILENAME=${o.fileName}`, `EDRPOU=${o.taxpayerCode}`, 'STTYPE=1', ''];
  if (header.some((l) => /[^\x20-\x7e]/.test(l))) throw new Error('Заголовок контейнера має містити лише латиницю');
  return encodeBlocks([
    { tag: 'TRANSPORTABLE', data: new TextEncoder().encode(header.join('\r\n')) },
    { tag: 'CERTCRYPT', data: senderEncryptionCert },
    { tag: 'UA1_CRYPT', data: envelope },
  ]);
};
